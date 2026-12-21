#import <Cocoa/Cocoa.h>

typedef void (*DHFolderPickerCallback)(const char *const *paths, size_t count, void *user_data);

static NSOpenPanel *g_dh_active_open_panel = nil;

static NSWindow *dh_dialog_find_main_window(void) {
    for (NSWindow *window in [NSApp windows]) {
        NSString *title = window.title ?: @"";
        if ([title containsString:@"Control Hub"]) continue;
        if ((window.styleMask & NSWindowStyleMaskTitled) != 0) {
            return window;
        }
    }
    return [NSApp keyWindow];
}

// Inspects macOS's saved NSOSPLastRootDirectory bookmark without UI and without mounting
// remote volumes. Intended to run OFF the main thread (with a short timeout in Rust).
// If the bookmark points to a deleted folder or an unmounted external/network volume,
// clears the stale key so NSOpenPanel does not stall trying to reconnect it.
void macos_sanitize_stale_last_open_directory(void) {
    @autoreleasepool {
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        NSData *bookmarkData = [defaults dataForKey:@"NSOSPLastRootDirectory"];
        if (bookmarkData == nil || bookmarkData.length == 0) {
            return;
        }

        BOOL isStale = NO;
        NSError *error = nil;
        NSURLBookmarkResolutionOptions opts =
            NSURLBookmarkResolutionWithoutUI | NSURLBookmarkResolutionWithoutMounting;
        NSURL *resolved = [NSURL URLByResolvingBookmarkData:bookmarkData
                                                    options:opts
                                              relativeToURL:nil
                                        bookmarkDataIsStale:&isStale
                                                      error:&error];
        if (resolved == nil || error != nil) {
            [defaults removeObjectForKey:@"NSOSPLastRootDirectory"];
            return;
        }

        NSString *path = resolved.path;
        if (path.length == 0 || ![[NSFileManager defaultManager] fileExistsAtPath:path]) {
            [defaults removeObjectForKey:@"NSOSPLastRootDirectory"];
        }
    }
}

void macos_focus_active_folder_panel(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (g_dh_active_open_panel != nil) {
            [g_dh_active_open_panel makeKeyAndOrderFront:nil];
            [NSApp activateIgnoringOtherApps:YES];
        }
    });
}

// Opens a non-blocking, standalone (non-sheet) NSOpenPanel via beginWithCompletionHandler:.
// Avoids rfd's beginSheetModalForWindow + CGShieldingWindowLevel() + PolicyManager::drop
// (which freeze the parent WKWebView window while openAndSavePanelService / FileProvider boots
// and stall WindowServer on modern macOS).
void macos_pick_folders(
    const char *title_cstr,
    const char *default_path_cstr,
    int multiple,
    int can_create_directories,
    DHFolderPickerCallback callback,
    void *user_data
) {
    NSString *title = title_cstr ? [NSString stringWithUTF8String:title_cstr] : nil;
    NSString *defaultPath = default_path_cstr ? [NSString stringWithUTF8String:default_path_cstr] : nil;

    dispatch_async(dispatch_get_main_queue(), ^{
        @autoreleasepool {
            if (g_dh_active_open_panel != nil) {
                [g_dh_active_open_panel makeKeyAndOrderFront:nil];
                [NSApp activateIgnoringOtherApps:YES];
                if (callback) {
                    callback(NULL, 0, user_data);
                }
                return;
            }

            NSOpenPanel *panel = [NSOpenPanel openPanel];
            panel.canChooseDirectories = YES;
            panel.canChooseFiles = NO;
            panel.allowsMultipleSelection = (multiple != 0);
            panel.canCreateDirectories = (can_create_directories != 0);
            panel.resolvesAliases = YES;
            panel.treatsFilePackagesAsDirectories = NO;

            if (title.length > 0) {
                panel.message = title;
            }

            if (defaultPath.length > 0) {
                panel.directoryURL = [NSURL fileURLWithPath:defaultPath isDirectory:YES];
            }

            NSWindow *mainWindow = dh_dialog_find_main_window();
            if (mainWindow && mainWindow.appearance) {
                panel.appearance = mainWindow.appearance;
            }

            g_dh_active_open_panel = panel;

            [panel beginWithCompletionHandler:^(NSModalResponse response) {
                @autoreleasepool {
                    NSMutableArray<NSString *> *selectedPaths = nil;
                    if (response == NSModalResponseOK) {
                        NSArray<NSURL *> *urls = panel.URLs;
                        selectedPaths = [NSMutableArray arrayWithCapacity:urls.count];
                        for (NSURL *url in urls) {
                            NSString *p = url.path;
                            if (p.length > 0) {
                                [selectedPaths addObject:p];
                            }
                        }
                    }

                    g_dh_active_open_panel = nil;

                    if (callback) {
                        NSUInteger count = selectedPaths.count;
                        if (count > 0) {
                            const char **c_paths = (const char **)calloc(count, sizeof(const char *));
                            if (c_paths != NULL) {
                                for (NSUInteger i = 0; i < count; i++) {
                                    c_paths[i] = selectedPaths[i].UTF8String;
                                }
                                callback(c_paths, (size_t)count, user_data);
                                free(c_paths);
                            } else {
                                callback(NULL, 0, user_data);
                            }
                        } else {
                            callback(NULL, 0, user_data);
                        }
                    }

                    dispatch_async(dispatch_get_main_queue(), ^{
                        NSWindow *win = dh_dialog_find_main_window();
                        if (win && win.isVisible && win.alphaValue > 0.05) {
                            [win makeKeyAndOrderFront:nil];
                        }
                    });
                }
            }];

            [panel makeKeyAndOrderFront:nil];
            [NSApp activateIgnoringOtherApps:YES];
        }
    });
}
