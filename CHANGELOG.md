# Lịch Sử Cập Nhật & Phát Hành (Changelog)

Tất cả các bản phát hành của **DH Studio Pro** (phát triển & thuộc sở hữu bản quyền của **Devhouse Software**) đều được ghi lại chi tiết tại đây. Mỗi bản cập nhật đều mang sứ mệnh nâng cao hiệu năng, ổn định hệ thống và mang lại trải nghiệm tối ưu nhất cho Studio & Photographer.

## [v4.3.2] - 2026-12-26

**Photo Picker Pro: Bộ lọc hàng loạt (Đã sẵn sàng / Chưa sẵn sàng), gộp gọn sau Quét tổng quan & chuyển khách liền mạch**

- **Bộ lọc trạng thái hàng đợi (chế độ Hàng loạt):** Thêm nút **Lọc** ngay cạnh ô tìm kiếm bên cột input với 2 lựa chọn checkbox **Đã sẵn sàng** và **Chưa sẵn sàng** (kèm số lượng từng nhóm).
- **Tự động đóng gộp khách sẵn sàng sau Quét tổng quan:** Sau khi bấm **Bắt đầu kế hoạch**, các thư mục không có lỗi được gộp gọn thành một thanh tóm tắt ở đầu danh sách (`Đã gộp N khách sẵn sàng · Mở xem`) để bạn chỉ tập trung rà soát những khách đang gặp lỗi; khi bấm **Hoàn tất quét** danh sách tự mở đầy đủ để sẵn sàng lọc tất cả.
- **Sửa lỗi nhảy ngược về thư mục đầu tiên:** Khi kiểm tra xong, bỏ qua (**Bỏ qua sang khách tiếp**) hoặc xoá thư mục lỗi trong hàng đợi, ứng dụng tự động chuyển tiếp sang **thư mục chưa sẵn sàng kế tiếp** (nạp ngay kết quả Quét tổng quan nếu có) thay vì quay lại thư mục đầu tiên, đồng thời bảo vệ dữ liệu của các khách đã sẵn sàng (chấm xanh).

*(EN Highlights: Adds a Ready / Not ready checkbox filter next to the Bulk queue search bar in Photo Picker Pro. After Overview Scan -> "Start plan", error-free ready folders automatically collapse into a compact summary bar at the top of the queue so you can focus exclusively on folders needing manual review. Fixes queue selection snapping back to folder #1 when skipping or removing error folders — selection now advances seamlessly to the next unready folder and preserves already-ready items.)*

---

## [v4.3.1] - 2026-12-21

**Photo Picker Pro: Quét tổng quan hàng loạt, chọn thư mục siêu mượt & chuẩn hoá nháy đỏ sai mã**

- **Quét tổng quan trong Lọc hàng loạt (Option 3):** Thêm nút **Quét tổng quan** ngay bên cạnh nút **Đưa vào hàng đợi**. Khi bật **Auto Find**, bấm Quét tổng quan sẽ tự quét toàn bộ thư mục khách đang có, hiển thị khung tổng hợp số **thư mục sẵn sàng** và **thư mục có lỗi** kèm nút **Bắt đầu kế hoạch** — mọi thư mục không có file lỗi (không thiếu, không trùng mã) được đưa thẳng vào hàng đợi (chấm xanh sẵn sàng), còn các thư mục lỗi được tự động nhảy vào kiểm tra và đưa vào hàng đợi thủ công.
- **Sửa triệt để chậm/đơ khi chọn thư mục đầu vào & đầu ra:** Thay hộp thoại modal sheet bị khóa luồng trên macOS bằng `NSOpenPanel` bất đồng bộ độc lập (`pick_folders_native`) kèm tự lọc bookmark hỏng ở luồng nền và chống bấm đúp; tối ưu đọc danh sách thư mục con không gọi `stat()` từng file (tăng tốc vượt trội trên Google Drive / ổ mạng) và đưa thao tác lưu cài đặt / phân rã thư mục sang luồng nền.
- **Chuẩn hoá nháy đỏ `Sai mã`:** Chỉ tô đỏ/gạch chân `Sai mã` cho các mã file ảnh thực sự bị thiếu; không còn báo sai mã cho các dòng chữ, tiêu đề hay số thứ tự thông thường (như `1`, `2`, `concept 1`, `Máy 2`).

*(EN Highlights: Adds "Overview scan" inside Photo Picker Pro's Bulk filter mode — with Auto Find enabled, it scans all unqueued customer folders, splits them into Ready (zero missing/duplicate errors) vs Error folders, and "Start plan" auto-queues every ready folder (green dot) while jumping straight into error folders for manual review. Permanently fixes folder picker lag/freezes via a non-blocking native macOS NSOpenPanel + zero-stat directory expansion + async settings I/O. Fixes red "Missing" line highlights so non-code headings/numbers like "1", "2", or "concept 1" are never flagged.)*

---

## [v4.3.0] - 2026-12-10

**Photo Picker Pro: Lọc hàng loạt — quét từng khách, lọc tất cả một lần**

- **Chế độ "Hàng loạt" mới:** Vẫn tự quét và kiểm tra mã từng khách; quét xong bấm **Đưa vào hàng đợi** (⌘⇧↩) để khách hiện chấm xanh. App tự chuyển sang khách chưa quét kế tiếp, xoá trắng ô mã, và hỏi lại khi còn mã sai hoặc trùng tên thư mục.
- **Hoàn tất quét → Lọc tất cả:** Chốt danh sách rồi chép ảnh mọi khách chấm xanh trong một lượt Rust duy nhất (song song trên SSD, tuần tự trên HDD), mỗi khách vào thư mục riêng; file trùng đích giữa hai khách cùng tên được bỏ qua, không ghi đè.
- **Tiến trình hai dòng & báo cáo theo khách:** "Đã lọc X/Y file" và "A/B thư mục khách", kèm tốc độ, thời gian còn lại và nút Dừng. Báo cáo cuối liệt kê file đã chép, bỏ qua, lỗi, mã sai và trạng thái Google Sheet; khách xong vào thùng rác, khách lỗi ở lại hàng đợi với chấm đỏ.
- **Giữ hàng đợi khi tắt app** và dùng lại kết quả quét gần đây khi quay lại khách cũ.
- **Sửa lỗi cập nhật nhầm dòng Google Sheet:** Đổi khách luôn bỏ dòng Sheet của khách trước (áp dụng cho cả chế độ 1 khách và Nhiều khách).

*(EN Highlights: New Bulk filter mode in Photo Picker Pro. Scan and check each customer, add them to the queue (green dot), press Finish scanning, then Filter all copies every ready customer in one Rust pass with two-line file/folder progress, Stop support and a per-customer report including Google Sheet status. The queue survives restarts, recent scans are cached, and switching customers no longer carries over the previous customer's Sheet row.)*

---

## [v4.2.5] - 2026-12-09

**Contact the Sheet: Sửa triệt để lỗi một số thư mục khách bị thiếu link Google Drive khi quét**

- **Đọc trực tiếp mã Drive gốc trên macOS (Tầng 0):** Khi quét thư mục đồng bộ từ Google Drive Desktop trên macOS, ứng dụng đọc trực tiếp thuộc tính `com.google.drivefs.item-id#S` và xác thực live qua Google Drive API (tồn tại, không trong thùng rác, không phải thư mục ảnh gốc/RAW, nằm đúng trong thư mục gốc đã cấu hình, là thư mục lá chứa ảnh và thuộc tài khoản đang kết nối). Link ra ngay tức thì, miễn nhiễm với dấu cách thừa ở cuối tên, emoji hay ký tự đặc biệt.
- **Sửa lỗi đường dẫn shortcut `.shortcut-targets-by-id` (Tầng 1):** Tự nhận biết và bỏ qua tên chính thư mục gốc của shortcut khi đi xuống cây thư mục cấu hình (tránh bị dừng ở thư mục ngoài như `Photoshop ` thay vì đi tới `Vương/Tháng 12/...`).
- **Sửa truy vấn tên có dấu cách thừa, emoji & thư mục lồng 2 tầng (Tầng 2):** Giữ nguyên tên gốc chưa `.trim()` khi truy vấn `name =`, bổ sung tìm kiếm theo từ khóa chữ/số sạch (bỏ emoji/gạch nối/gạch dưới) kèm lọc khớp tên chặt chẽ, và hỗ trợ cấu trúc `<Khách>/màu chuẩn/<Khách>`.
- **Ổn định tuyệt đối khi quét batch lớn:** Tự động retry có backoff cho HTTP 401/429/403 rate-limit/5xx, không cache kết quả lỗi, phân trang đầy đủ `nextPageToken` (>100 thư mục con), giới hạn 3 luồng đồng thời + lượt quét bù tuần tự và gộp refresh token đồng thời.

*(EN Highlights: Contact the Sheet permanently fixes missing Google Drive links on batch scans. Adds live-verified macOS Google Drive Desktop xattr item-ID lookup (Tier 0), fixes `.shortcut-targets-by-id` root segment skipping (Tier 1), preserves trailing spaces in Drive name queries with clean token-based fallback and 2-level `<Customer>/<wrapper>/<Customer>` support (Tier 2), plus retry/backoff, anti-cache-poisoning, `nextPageToken` pagination, concurrency capping, and a sequential recovery pass.)*

---

## [v4.2.4] - 2026-12-04

**Kết nối Google không còn khóa ứng dụng**

- **Dùng app trong lúc chờ xác thực:** Việc chờ Google trả kết quả chạy ngoài luồng chính. Có thêm nút **Hủy** và **Mở lại trình duyệt**; quá 5 phút thì tự dừng chờ.
- **Tự quay lại ứng dụng (macOS):** Trang xác thực thành công hỏi mở DH Studio Pro qua liên kết `dhstudiopro://` (tích ô luôn cho phép để lần sau tự mở). Nếu không bấm, cửa sổ app tự nổi lên sau khoảng 8 giây. Windows đưa cửa sổ app lên ngay.
- **Bảo mật đăng nhập:** Mã PKCE và `state` được tạo ngẫu nhiên an toàn; yêu cầu lạ gửi vào cổng loopback bị bỏ qua.

*(EN Highlights: Connecting Google no longer freezes the app: you can keep working, cancel, or reopen the browser, and the wait stops after 5 minutes. On macOS the success page offers to reopen DH Studio Pro via `dhstudiopro://` and the window comes forward on its own after about 8 seconds; on Windows it comes forward right away. PKCE and state values are now securely random.)*

---

## [v4.2.3] - 2026-12-01

**Nhãn "Máy chủ dự phòng" gọn gàng trong thanh bên**

- **Không còn che dòng tài khoản:** Khi đang dùng máy chủ dự phòng, nhãn trạng thái chuyển vào chân thanh bên (phía trên gói bản quyền) thay vì nổi ở góc trái dưới đè lên tên tài khoản; bấm vào để xem các giới hạn tạm thời. Khi thu gọn thanh bên, nhãn hiển thị dạng biểu tượng kèm chú thích. Ở màn hình đăng nhập (chưa có thanh bên), nhãn nằm giữa phía trên.
- **Màu cảnh báo theo giao diện:** Nhãn dùng màu cảnh báo chuẩn của ứng dụng nên rõ ràng ở cả chế độ Sáng và Tối.

*(EN Highlights: The "Backup server" indicator now lives in the sidebar footer above the plan badge instead of floating over the account row; it shows as an icon with a tooltip when the sidebar is collapsed, and as a small top-center pill on the sign-in screen. It uses the app's theme-aware warning color in both Light and Dark modes.)*

---

## [v4.2.2] - 2026-12-01

**Máy chủ dự phòng: đăng nhập và làm việc tiếp khi máy chủ chính gặp sự cố**

- **Nút "Chuyển sang máy chủ dự phòng":** Khi máy chủ chính `apidhstudio.devhouse.vn` không truy cập được (mất tên miền, server sập), màn hình bảo trì có thêm nút chuyển sang máy chủ dự phòng (`photo-picker-backend.onrender.com`). Trước khi chuyển, app nêu rõ giới hạn: chỉ tài khoản đã đăng ký mới đăng nhập được (tạm dừng đăng ký mới), tạm khóa thanh toán/gia hạn, không có đồng bộ thời gian thực. Nút chỉ hiện khi máy chủ chính sập; không hiện khi bảo trì có chủ đích (`"maintenance": true`).
- **Dùng chung tài khoản, tự quay về máy chủ chính:** Máy chủ dự phòng chạy cùng backend, dùng chung database MongoDB Atlas và khóa JWT, nên tài khoản, bản quyền và phiên đăng nhập được giữ nguyên khi chuyển qua lại. App vẫn kiểm tra máy chủ chính định kỳ và tự quay về ngay khi nó hoạt động lại (đã qua 2 lần kiểm tra); nếu máy chủ dự phòng cũng ngừng phản hồi, app hiện lại màn hình bảo trì. Thời gian chờ khi gọi máy chủ dự phòng được nới lên 75 giây vì máy chủ cần thời gian khởi động sau khi nghỉ.
- **Bật/tắt dự phòng từ xa:** Đặt `"fallbackApiUrl": ""` trong `photo-picker-status.json` để tắt dự phòng mà không cần phát hành bản mới (app chỉ chấp nhận đúng địa chỉ máy chủ dự phòng đã duyệt).

*(EN Highlights: New "Switch to Backup Server" option on the maintenance screen when the main server is unreachable (never during planned maintenance). The backup (`photo-picker-backend.onrender.com`) runs the same backend with the same MongoDB Atlas database and JWT secret, so accounts, licenses and sessions carry over both ways; the app switches back automatically once the main server passes two-stage verification, and allows up to 75s for the backup to wake from sleep. New sign-ups, payments and real-time sync are paused on the backup with clear bilingual notices. The backup can be switched off remotely via `"fallbackApiUrl": ""` in the status JSON.)*

---

## [v4.2.1] - 2026-11-27

**Giao diện sáng trắng trong chuẩn macOS, font chữ sắc nét & hệ nút Liquid Glass xanh dương**

- **Theme sáng trắng tinh khiết:** Làm sạch chế độ Sáng với nền xám lạnh thoáng (`#f4f5f7`), thẻ nội dung và ô nhập trắng tinh (`#ffffff`) cùng viền mảnh sắc nét, loại bỏ cảm giác đục xám giữa các lớp; giữ nguyên Dark Mode đen sâu obsidian.
- **Font chữ chuẩn macOS rõ nét hơn:** Nâng nhẹ cỡ chữ nền (`13.5px`), giữ độ dày nét gốc CoreText trên nền sáng (`-webkit-font-smoothing: auto`) và ưu tiên `ui-monospace` (`SF Mono`) cho cột mã số ảnh.
- **Hệ nút & Segmented Control Liquid Glass:** Nâng cấp toàn bộ nút chính (`.btn-primary`), nút phụ kiểu macOS (`.btn-secondary` / `.btn-macos`), thanh chuyển tab (`.macos-segmented`) và chip tùy chọn với hiệu ứng kính Liquid Glass cùng tông màu xanh dương chủ đạo quen thuộc; nút hành động ở Lọc ảnh Pro dạng pill nổi bật đúng bước thao tác (tự chuyển nổi bật sang **Sao chép** ngay khi khớp ảnh xong).

*(EN Highlights: Crisp pure-white macOS Light theme (`#f4f5f7` canvas, `#ffffff` cards and crisp hairline borders) while keeping the deep obsidian Dark theme; sharper native macOS typography (`13.5px` base scale, native CoreText weight on light surfaces, `ui-monospace` / SF Mono code editor); Liquid Glass blue primary buttons, tactile macOS secondary push buttons, high-contrast segmented controls, and pill action buttons across Photo Picker Pro.)*

---

## [v4.2.0] - 2026-11-26

**Hệ sinh thái DH: Cầu nối Lọc ảnh Pro (lọc 1 khách) cho DHbox Finder**

- **Cầu nối Photo Picker Pro cho DHbox (`photo_picker.*`):** Mở rộng cầu nối Unix domain socket để DHbox (từ v2.10.0) có thể chuột phải một thư mục khách trong Finder và chọn **DH Studio Pro: Lọc ảnh** (`DH Studio Pro: Photo picker`), tận dụng toàn bộ lõi xử lý của DH Studio Pro (kiểm tra bản quyền, quét ảnh vào RAM, chuẩn hóa mã dán, khớp tức thì, phân tích lỗi từng dòng, truy xuất mã đa tab Google Sheets, sao chép đa luồng/APFS, tự động cập nhật trạng thái `"Đã lọc"` và xuất báo cáo TXT/CSV) ở chế độ lọc 1 khách.
- **Hủy thao tác tức thì & chống timeout khi sao chép tệp lớn:** Xử lý trực tiếp `photo_picker.cancel` trong Rust (< 1ms) cho cả quét ảnh và sao chép; đổi timeout chuyển tiếp WebView sang inactivity timeout (tự gia hạn mỗi khi có sự kiện tiến độ) để sao chép lượng lớn tệp RAW qua cầu nối không bị ngắt giữa chừng.
- **Đồng bộ tài liệu hợp đồng cầu nối:** Cập nhật đồng bộ `docs/DH_BRIDGE.md` giữa hai kho mã nguồn DH Studio Pro và DHbox.

*(EN Highlights: Extended the DH Ecosystem Bridge (`photo_picker.*`) so DHbox v2.10.0+ can launch single-customer Photo Picker Pro right from Finder via **DH Studio Pro: Photo picker**, reusing the full DH Studio Pro engine—entitlement checks, pre-scan RAM cache, paste formatter, instant matching, per-line error analysis, multi-tab Google Sheets code extraction, fast copying, automatic Sheets status updates, and TXT/CSV export; added sub-millisecond direct Rust cancellation (`photo_picker.cancel`) and activity-based progress timeouts for large RAW transfers.)*

---

## [v4.1.0] - 2026-11-26

**Giao diện tối đen sâu (Obsidian Black) & Đồng bộ hoàn thiện Lọc ảnh Pro**

- **Theme tối đen sâu:** Chuyển nền tối toàn ứng dụng (canvas, sidebar, thẻ nội dung, popover và bảng điều khiển khay hệ thống) sang tông đen obsidian sâu, tách lớp sắc nét bằng viền hairline mảnh, giúp xem và lọc ảnh chính xác màu hơn. Chuẩn hóa dải màu trung tính tối (`zinc`/`neutral`/`stone`) bỏ hẳn ám xanh `slate`.
- **Đồng bộ giao diện Lọc ảnh Pro:** Thống nhất bo góc và kiểu tiêu đề của khối **Thư mục đầu vào / Hàng đợi khách** cùng bộ chuyển chế độ 1 khách / nhiều khách ở cột trái theo cùng ngôn ngữ tối giản của cột giữa và bảng điều khiển.
- **Giảm nhiễu thị giác & sửa lỗi tràn bố cục:** Làm dịu các thẻ tiến trình, kết quả sao chép, trạng thái Google Sheets, thùng rác đã lọc và thanh trạng thái dưới cùng (bỏ hiệu ứng nhấp nháy thừa); tiêu đề khung mã tự giãn chiều cao khi cửa sổ hẹp, thông báo nổi của `Auto Find` mở vào trong tránh tràn mép phải, và nhãn lỗi trên dòng mã có nền chắn rõ nét khi dòng mã dài.

*(EN Highlights: Deep obsidian black dark theme across canvas, panels, sidebar, popovers and tray hub with crisp hairline borders and neutral dark grays; unified Photo Picker left-panel header, segmented mode switcher, progress/copy/Sheets status cards, trash widget and bottom bar into the same calm visual system; fixed narrow-window header wrapping, inward-anchored Auto Find toast notifications, and opaque backing on inline error badges.)*

---

## [v4.0.2] - 2026-11-26

**Thời gian phiên đăng nhập áp dụng đúng cho mọi tài khoản dùng thử, gỡ hẳn tàn dư gói VIP/Premium**

- Gỡ cờ `isPremium` khỏi phiên đăng nhập, socket và phiên lưu trên máy. Mọi tài khoản (dùng thử hoặc có bản quyền) giờ đều theo thời gian phiên do quản trị viên cấu hình. Trước đây, tài khoản còn lưu cờ Premium từ bản cũ được miễn giới hạn thời gian phiên vĩnh viễn. Phiên cũ trên máy vẫn đọc bình thường, không bị đăng xuất.
- Xóa module chính sách Premium không còn dùng, các test VIP cũ, các file rác trong repo (bộ cài GitHub CLI, file test nháp) cùng icon, âm thanh và component không còn được tham chiếu.

*(EN Highlights: Removed the leftover `isPremium` flag from login, socket and on-disk sessions; every account now follows the admin-configured session duration (legacy Premium sessions were previously exempt forever). Old saved sessions still load without logging users out. Removed the unused Premium policy module, stale VIP tests, stray repo files and unreferenced assets/components.)*

---

## [v4.0.1] - 2026-11-25

**Lọc ảnh Pro: Sửa lỗi "Illegal byte sequence (os error 92)" khi lọc file**

- Khi tên thư mục khách chứa ký tự mà macOS không cho dùng trong tên thư mục (ký tự Unicode quá mới/chưa được gán, ký tự đặc biệt như U+FFFF), app không còn dừng với lỗi "Failed to create destination folder". App tự bỏ các ký tự đó khỏi tên thư mục đích (ví dụ `ngon quả□1cc` → `ngon quả 1cc`) rồi chép tiếp. Chữ tiếng Việt, chữ CJK và emoji thông dụng được giữ nguyên.

*(EN Highlights: Fixed "Illegal byte sequence (os error 92)" when filtering: if the OS rejects a destination folder name because of an unknown or invalid Unicode character, the offending characters are removed and copying continues; Vietnamese, CJK and common emoji are kept.)*

---

## [v4.0.0] - 2026-11-25

**Lọc ảnh Pro: Giao diện mới gọn & trung tính, quét thư mục nhanh hơn và chép file tự thích ứng theo loại ổ**

#### Tăng tốc quét file khi bật "Gồm thư mục con"

- Bỏ qua thư mục ẩn (`.Trashes`, `.Spotlight-V100`, `.fseventsd`...) và thư mục cache/catalog (`*.lrdata`, `*.photoslibrary`, `*.cocatalog`...) khi quét đệ quy.
- Bỏ qua file rác AppleDouble `._IMG_xxxx.CR2` do macOS tạo trên ổ exFAT/FAT/SMB (trước đây bị tính là ảnh và gây báo trùng file giả).
- Không quét lại thư mục đầu ra khi nó nằm bên trong thư mục khách, tránh khớp lại ảnh đã lọc trước đó.
- Khi bấm "Quét file" lần nữa mà còn mã thiếu, bước làm mới thư mục giờ hiện trạng thái "Đang quét" kèm tiến độ thay vì đứng im ở "Đang lọc".
- **Chép file tự thích ứng theo loại ổ:** tự nhận biết ổ nguồn/đích là SSD, ổ cứng cơ (HDD), ổ mạng hay thư mục Google Drive. Nếu một trong hai bên là HDD, app chép lần lượt từng file theo thứ tự thư mục để đầu đọc không phải nhảy qua lại. SSD, ổ mạng và Google Drive vẫn chép 4 file song song. Kết quả nhận diện được lưu theo từng ổ trong phiên chạy.

#### Giao diện Lọc ảnh Pro gọn và trung tính hơn

- Theme tối chuyển từ nền xanh navy có ánh xanh ngọc sang tông xám than trung tính; theme sáng bỏ các vệt màu nền. Màu xanh dương chỉ còn dùng làm màu nhấn.
- Gom chế độ so khớp, loại file (RAW/JPG), phạm vi quét và kế thừa đuôi file vào nút **"Tùy chọn lọc"** thu/bung, kèm dòng tóm tắt lựa chọn hiện tại. Trạng thái thu/bung được nhớ giữa các lần mở app.
- Bảng điều khiển: thống kê dạng lưới gọn; "Mã lỗi" và "Thư mục đầu ra" thành các nhóm thu/bung; bỏ cảnh báo lặp lại.
- Danh sách "Đã tìm thấy" / "Các file lỗi" ở cột trái bỏ các ô sao chép trùng với bảng điều khiển, dùng chấm màu nhỏ thay cho viền và chữ nhiều màu.
- Dòng mã lỗi trong khung nhập dùng nền tô nhạt cố định với vạch màu ở mép trái, thay cho hiệu ứng nhấp nháy liên tục.
- Đồng bộ cỡ chữ và icon (nét mảnh, cùng kích thước), thay font tiêu đề trang chào bằng font hệ thống.

*(EN Highlights: Faster recursive scans by skipping hidden folders, catalog/cache bundles, macOS `._` AppleDouble files and the output folder; the cached re-scan now shows scan progress instead of a silent "matching" state. File copying now adapts to the storage type: sequential, folder-ordered copies when a spinning HDD is involved, 4 parallel copies on SSD, network shares and cloud folders. Cleaner Photo Picker UI: neutral graphite dark theme, a collapsible "Filter options" button with a live summary, collapsible dashboard sections, calmer status colours, static error-line markers and consistent icon and type sizes.)*

---

## [v3.6.1] - 2026-11-24

**Lọc ảnh Pro: Tuỳ chọn bật/tắt Kế thừa hậu tố đuôi file & bộ lọc nhánh định dạng (`.CR2`, `.CR3`, `.ARW`, `.NEF`...)**

#### Cải thiện luồng lọc mặc định & Bộ chọn nhánh hậu tố đuôi file
- **Mặc định (không tích chọn):** Khôi phục hoàn toàn cơ chế lọc gốc — hệ thống tự động bỏ qua đuôi file trong danh sách khách gửi (ví dụ khách gửi mã `.JPG` vẫn lọc chính xác sang file RAW `.CR2`/`.CR3`/`.ARW`/`.NEF`).
- **Tuỳ chọn `Kế thừa hậu tố đuôi file`:** Bổ sung checkbox mới ở hàng tuỳ chọn bên dưới ô nhập mã; khi tích chọn sẽ mở ra dải nhánh định dạng (`.CR2`, `.CR3`, `.ARW`, `.NEF`, `.RAF`, `.DNG`, `.ORF`, `.RW2`, `.JPG`).
- **Lọc chuẩn theo nhánh định dạng:** Chỉ cho phép khớp các đuôi file đang được tích chọn trong dải nhánh (ví dụ chỉ tích `.CR3` sẽ loại trừ `.CR2` ngay cả khi không gõ đuôi trong ô mã), đồng thời vẫn hỗ trợ gắn hậu tố lên mã đầu cụm để kế thừa xuống dưới khi bật nhiều nhánh cùng lúc.

*(EN Highlights: Restored default extension-agnostic matching so customer `.JPG` lists filter RAW files seamlessly when "Inherit file extension" is unchecked, and added an opt-in "Inherit file extension" toggle with `.CR2`, `.CR3`, `.ARW`, `.NEF`, `.RAF`, `.DNG`, `.ORF`, `.RW2`, `.JPG` branch filters that strictly restrict matches to checked extensions.)*

---

## [v3.6.0] - 2026-11-23

**Lọc ảnh Pro: Tô sáng & nháy dòng mã lỗi trực tiếp, kế thừa hậu tố đuôi file (`.CR2`/`.CR3`), kéo chỉnh độ rộng 3 cột & giao diện Liquid Glass**

#### Lọc ảnh Pro — Tô màu, nháy sáng dòng mã lỗi & Nhảy thẳng tới vị trí lỗi
- Tô sáng & nháy dòng lỗi trực tiếp ngay trong ô nhập mã kèm cột số thứ tự dòng (`1, 2, 3...`): dòng bị **Sai mã (`Missing`)** nháy đỏ kèm nhãn `⊗ Sai mã`, dòng bị **Trùng mã (`Duplicate`)** nháy đồng thời tất cả các dòng trùng màu cam/vàng và chỉ chéo số dòng bị trùng (`⚠ Trùng mã (dòng X)`).
- Nhận diện thông minh phần chữ đi kèm mã số ảnh: nếu gõ sai phần chữ đi cùng mã số (ví dụ ảnh đúng là `HIN1234` nhưng khách ghi `HNI1234`), hệ thống báo đỏ `Sai mã` đúng tại dòng đó mà không làm báo sai lây xuống các dòng chỉ ghi số bên dưới; chữ đứng riêng một mình trên 1 dòng không kèm số sẽ không báo sai mã.
- Bấm trực tiếp vào bất kỳ mã lỗi nào ở bảng **"Các file lỗi"** bên cột trái (hoặc nút đếm dòng lỗi trên thanh tiêu đề) để tự động cuộn tới đúng dòng đó, nháy sáng và bôi đen mã để sửa hoặc xoá ngay trong 1 thao tác.

#### Kế thừa hậu tố đuôi file (`.CR2` / `.CR3` / `.JPG` / `.ARW`) & Tự động quét lại khi đổi bộ lọc
- Khi thư mục có 2 file trùng mã nhưng khác đuôi (ví dụ `IMG_1234.CR2` và `IMG_1234.CR3`), chỉ cần gắn đuôi file vào mã đầu tiên (ví dụ `IMG_1234.CR3`) — toàn bộ các mã bên dưới sẽ tự động ăn theo hậu tố đó cho tới khi gặp vị trí gắn hậu tố mới (ví dụ `IMG_1234.CR2`), giúp phân biệt chính xác mà không báo trùng.
- Tự động quét lại thư mục và đối chiếu lại mã ngay lập tức khi tích/bỏ tích 4 tuỳ chọn lọc (**Lọc Raw**, **Lọc JPG**, **Chỉ thư mục chọn**, **Lọc tất cả thư mục con**).

#### Kéo chỉnh độ rộng 3 cột linh hoạt & Đồng bộ thanh công cụ Liquid Glass
- Bổ sung rãnh kéo ngang (hiện con trỏ mũi tên 2 chiều `↔` khi hover) giữa 3 cột **Trái ↔ Giữa ↔ Phải** trong Lọc ảnh Pro, tự động ghi nhớ độ rộng và hỗ trợ nhấp đúp để đặt lại kích thước mặc định.
- Thiết kế lại thanh công cụ đầu trang ô mã lọc theo chuẩn **Liquid Glass** đồng bộ với **Contact the Sheet**, nút **Truy xuất trang tính** dạng fill xanh liền khối và tinh gọn thanh trạng thái dưới cùng.

*(EN Highlights: Synchronized line-level error highlighting & click-to-jump line navigation in Photo Picker Pro, cascading file extension inheritance (`.CR2`/`.CR3`) to resolve same-name multi-extension conflicts, automatic re-scan on filter checkbox toggles, interactive horizontal 3-column resize splitters, and a unified Liquid Glass toolbar.)*

---

## [v3.5.2] - 2026-11-21

**Đồng bộ song ngữ Việt ↔ Anh (`vi` ↔ `en`) toàn diện trên toàn bộ ứng dụng & thiết lập quy tắc phát triển song ngữ**

#### Đồng bộ hoàn toàn song ngữ Việt ↔ Anh trên mọi module (`vi` ↔ `en`)
- Đồng bộ hóa 100% giao diện, hộp thoại, thông báo, lỗi người dùng và định dạng số/thời gian trên mọi module: **Launcher**, **Đăng nhập/Bản quyền/Cập nhật**, **Lọc ảnh Pro**, **Contact the Sheet**, **Chuyển đổi file (`mvd-convert`)**, **Thống kê & Tính lương (`photo-counter`)**, **Kho Tài Nguyên**, **Trung tâm Thông báo**, **Hiệu năng hệ thống** và **Control Hub khay hệ thống (`tray-panel`)**.
- Đồng bộ tức thì menu Native Tray (`Hiện DH Studio Pro` / `Show DH Studio Pro`, `Thoát ứng dụng` / `Quit App`), cửa sổ phụ Tray Popover qua sự kiện `app-language-changed`, và thông điệp trả về từ Rust backend qua `localizeBackendMessage`.
- Hỗ trợ xuất bảng tính Google Sheets/CSV/TSV, báo cáo Zalo và **Trợ lý AI Dự đoán Lương** phản hồi theo đúng ngôn ngữ đang chọn trong Cài đặt.
- Giữ nguyên tuyệt đối các token dữ liệu nghiệp vụ so khớp Google Sheet (`"Chưa lọc"`, `"Đã lọc"`, `"DS Khách"`, v.v.), heuristic phân tích tên thư mục và hợp đồng DHbox Bridge v1.

#### Chuẩn hóa kiểm thử tự động & Quy tắc phát triển song ngữ
- Bổ sung bộ kiểm thử AST tự động `tests/i18n/i18n-sync.test.ts` đảm bảo 100% key từ điển khớp nhau và 0 chuỗi UI tiếng Việt bị bỏ sót trong `src/**/*.tsx`.
- Bổ sung tài liệu nguyên tắc phát triển song ngữ song song trong `AGENTS.md` và `CLAUDE.md`.

*(EN Highlights: Full Vietnamese ↔ English UI, dialog, toast, Native Tray menu, Tray Popover, spreadsheet export, and AI Coach localization across all modules while keeping studio Google Sheet matching tokens & DHbox Bridge v1 intact, backed by automated TSX AST checks and bilingual guidelines in `AGENTS.md` / `CLAUDE.md`.)*

---

## [v3.5.1] - 2026-11-20

**Bản vá chạy ngầm Contact the Sheet (hết treo/timeout) & sửa lỗi không mở lại được cửa sổ sau khi ấn `X` / `Cmd+W`**

#### Liên kết DHbox — Chống treo WebKit khi quét ngầm trên macOS
- Khắc phục triệt để lỗi macOS App Nap & WebKit Occlusion tạm dừng tiến trình WebView nền sau ~5 giây khi khởi chạy bằng `--background`, vốn gây treo ở mốc 68% và báo `Hết thời gian chờ phản hồi từ DH Studio Pro.` khi quét Contact the Sheet từ chuột phải Finder của DHbox.
- Thêm `HiddenWakeGuard` (`src-tauri/src/bridge.rs` + `src-tauri/src/dock_icon.m`) bật `NSProcessInfo` activity và tạm đánh thức cửa sổ ẩn ở chế độ vô hình xuyên chuột đúng trong lúc xử lý yêu cầu cầu nối, giúp quét ngầm hoàn tất nhanh ngang khi mở cửa sổ (chỉ vài giây) mà không bao giờ hiện hay chiếm focus.
- Chuyển `scan_folder_topology` sang chạy bất đồng bộ trên `spawn_blocking` và bỏ qua thư mục con ẩn (vẫn giữ gốc độ sâu 0 cho đường dẫn Google Drive `.shortcut-targets-by-id`).

#### Vòng đời cửa sổ macOS — Sửa lỗi không mở lại được app sau `X` / `Cmd+W`
- Khắc phục lỗi khi tắt tuỳ chọn **"Chạy ngầm trên Menu Bar khi đóng cửa sổ"** (`close_to_tray: false`) và nhấn `X` hoặc `Cmd+W`, cửa sổ `main` bị huỷ trong khi cửa sổ phụ `tray-panel` vẫn giữ tiến trình sống làm icon Menu Bar chạy nhưng không thể mở lại app.
- Khi `close_to_tray` bật: ẩn cửa sổ `main` an toàn không huỷ WebView; bấm Dock (`Reopen`), Menu Bar **"Hiện DH Studio Pro"** hoặc Control Hub **"Mở cửa sổ chính"** luôn khôi phục `ActivationPolicy::Regular` và kích hoạt cửa sổ chính lên trước ngay lập tức.
- Khi `close_to_tray` tắt: ấn `X` / `Cmd+W` dọn socket cầu nối và thoát sạch toàn bộ ứng dụng, loại bỏ hoàn toàn trạng thái icon Menu Bar "ma".

---

## [v3.5.0] - 2026-11-20

**Liên kết hệ sinh thái DH — Cổng cầu nối Contact the Sheet cho DHbox & chế độ chạy ngầm `--background`**

#### Cầu nối hệ sinh thái (DH Ecosystem Bridge v1)
- Bổ sung máy chủ Unix domain socket nội bộ (`src-tauri/src/bridge.rs`, quyền `0600`, xác thực cùng `uid` người dùng) tại `~/Library/Application Support/Devhouse/bridges/dh-studio-pro.sock`.
- Bổ sung lớp điều phối `contactSheetBridge.ts` tái sử dụng toàn bộ cấu hình Sheet, Google OAuth, bản quyền và logic Thực thi Batch của Contact the Sheet để **DHbox** gọi trực tiếp từ menu chuột phải Finder mà không viết lại logic.
- Hỗ trợ tham số `--background` khởi chạy ẩn hoàn toàn không nháy cửa sổ (`visible: false` + `ActivationPolicy::Accessory` trên macOS) và lệnh `bridge.shutdown` để thoát sạch sau khi người dùng xác nhận đóng từ DHbox.
- Bổ sung tài liệu đặc tả `docs/DH_BRIDGE.md`, hướng dẫn `CLAUDE.md` và bộ test hợp đồng cho cả Rust và TypeScript.

---

## [v3.4.2] - 2026-11-20

**Bản vá Lọc ảnh Pro — Mặc định quét thư mục con & Đồng bộ Auto Find tức thì khi chuyển hoặc xoá khách**

#### Lọc ảnh Pro — Đồng bộ Auto Find toàn diện & Thiết lập mặc định thông minh
- Đặt mặc định tuỳ chọn **"Lọc tất cả thư mục con"** ngay khi khởi động ứng dụng để không bỏ sót ảnh nằm trong các thư mục con của khách.
- Đồng bộ hoá toàn diện **Auto Find** theo khách hàng đang chọn: bất kỳ khi nào khách active thay đổi (do người dùng click vào tên khách, tích vào ô checkbox, bấm xoá thủ công một khách khiến danh sách nhảy xuống khách kế tiếp, khôi phục khách từ thùng rác, hoặc sau khi chạy đối soát Check TT), hệ thống đều tự động nạp mã chọn mới từ Google Sheet ngay lập tức.
- Tự động làm sạch mã của khách cũ và chống xung đột dữ liệu khi người dùng click chuyển nhanh qua nhiều khách liên tiếp.

---

## [v3.4.1] - 2026-11-19

**Bản vá tối ưu hiệu năng Lọc ảnh Pro — Xử lý triệt để lỗi treo khi quét và tăng tốc chép file**

#### Lọc ảnh Pro — Sửa lỗi treo "Indexing..." & Khớp mã tức thì khi chỉnh sửa
- Loại bỏ hoàn toàn bước gọi `stat()` / `metadata()` đa luồng lên từng file trong lúc quét thư mục, khắc phục triệt để lỗi đơ ở `0.0% (Found ... image files, indexing...)` trên thư mục Google Drive (`CloudStorage`) và ổ cứng ngoài.
- Chuyển toàn bộ tiến trình quét thư mục và đối chiếu mã ảnh sang luồng thực thi nền độc lập (`spawn_blocking`), không còn làm khựng giao diện chính.
- Lưu bộ nhớ đệm phiên quét thông minh theo thư mục và bộ lọc (`RAW/JPG/Subfolder`): khi sửa mã trực tiếp trong ô nhập, ứng dụng tự động khớp lại ngay trong RAM (< 1ms) hoặc phản hồi tức thì khi bấm **Quét file** mà không phải quét lại thư mục từ đầu.
- Khắc phục lỗi độ trễ debounce làm sót mã vừa sửa khi người dùng sửa mã xong và bấm **Quét file** ngay lập tức.

#### Tăng tốc Lọc & Chép file đa luồng (Fast Copy Engine)
- Nâng cấp bộ chép file sang kiến trúc đa luồng giới hạn tài nguyên (4 luồng song song), kết hợp cơ chế nhân bản file tức thì `clonefile` (Copy-on-Write) trên macOS APFS và gom tạo thư mục đích 1 lần duy nhất, giúp tốc độ lọc nhanh hơn gấp 3–4 lần.
- Khóa ngữ cảnh dòng khách hàng vừa lọc xong trước khi `Auto Find` chuyển sang khách kế tiếp, đảm bảo cập nhật trạng thái `"Đã lọc"` chính xác tuyệt đối trên Google Sheet.
- Tắt tiến trình ngầm quét danh sách ổ đĩa mỗi 1.5 giây khi Tray Popover đang ẩn, loại bỏ hoàn toàn hiện tượng tranh chấp I/O làm tốc độ lọc lúc nhanh lúc chậm.

---

## [v3.4.0] - 2026-11-12

**Tái thiết giao diện Contact the Sheet & Bộ nhận diện Logo Camera Light mới**

#### Contact the Sheet — Quản lý Tab thông minh & Tái thiết giao diện
- Tái thiết toàn bộ giao diện Contact the Sheet theo phong cách tối giản, gọn gàng, loại bỏ các nhãn màu rực và bố cục rườm rà.
- Khung chọn Tab ở Thực thi Batch tự động thu gọn khi có nhiều tab (hiển thị bản tóm tắt gọn gàng và có thể mở rộng kèm ô tìm kiếm nhanh).
- Bổ sung nút "Bỏ chọn tất cả" và "Chọn tất cả" ngay trên thanh Thực thi Batch, cho phép bỏ chọn tự do hoặc gỡ từng tab khỏi danh sách thực thi.
- Hỗ trợ "Hoàn tác" khi lỡ bấm "Áp dụng cho tất cả Tab" và cho phép bật/tắt áp dụng cấu hình riêng lẻ cho từng tab trong Cấu hình Sheet.

#### Bộ nhận diện Logo App mới (Camera Lens Light Theme)
- Thiết kế lại biểu tượng ứng dụng (App Icon & Brand Logo) trên nền sáng tinh tế, khung máy ảnh tối giản bên ngoài bao bọc biểu tượng hình học DH bên trong ống kính.
- Đồng bộ nhất quán biểu tượng giao diện sáng trên thanh Dock, Sidebar, Launcher và toàn bộ hệ thống.

---

## [v3.3.0] - 2026-11-11

**Nâng cấp Chuyển đổi file - Sửa ngày chụp EXIF hàng loạt hiệu năng cao**

#### Sửa ngày chụp EXIF hàng loạt (Batch EXIF Date Correction)
- Tích hợp tính năng "Sửa ngày chụp" trực tiếp vào quy trình Chuyển đổi file hiện tại mà không thay đổi thao tác chọn nguồn đầu vào hay thư mục xuất.
- Quét nhanh header EXIF và phân loại tự động thành 4 nhóm: Hợp lệ, Có dấu hiệu bất thường, Thiếu metadata và Không xác định.
- Nhận diện linh hoạt các trường hợp bất thường: thiếu trường DateTimeOriginal hoặc CreateDate, lệch thời gian giữa DateTimeOriginal và CreateDate, ngày reset thiết bị (1970, 1980, 1999, 2000), ngày chụp trong tương lai, chuỗi ngày giờ lỗi hoặc sai múi giờ; đồng thời bảo toàn tuyệt đối các ảnh chụp cũ có ngày giờ hợp lệ.
- Hỗ trợ 4 nguồn ngày giờ thay thế: Ngày hiện tại (giờ hệ thống), Ngày tạo file (tùy chọn Creation Time hoặc Modification Time), Ngày tùy chỉnh (hỗ trợ giữ nguyên giờ:phút:giây gốc và chỉ đổi ngày) và Ngày từ ảnh tham chiếu.
- Đồng bộ đầy đủ 6 trường EXIF chuẩn (DateTimeOriginal, CreateDate, ModifyDate, OffsetTimeOriginal, OffsetTimeDigitized, OffsetTime) và giữ nguyên toàn bộ thông tin máy ảnh (Make, Model, Lens, ISO, khẩu độ, tốc độ, tiêu cự, GPS, Rating, ICC Color Profile).

#### Kiến trúc Metadata-Only & Tăng tốc đa luồng
- Sửa metadata trực tiếp trên cấu trúc container đầu ra (JPEG APP1, PNG eXIf, WebP EXIF, TIFF IFD) mà không giải mã hay nén lại pixel ảnh, đạt tốc độ xử lý trên 9.000 file JPEG/giây.
- Nâng cấp bộ chuyển đổi file sang thực thi đa luồng giới hạn tài nguyên (bounded concurrency), kèm cơ chế ghi nguyên tử (atomic write), tự động xác thực EXIF sau xử lý và khôi phục an toàn (rollback) nếu phát sinh lỗi.
- Bổ sung bảng thống kê kết quả xử lý trực quan (số file convert thành công, đã sửa EXIF, giữ nguyên, không hỗ trợ metadata, tốc độ xử lý) và nút dừng tác vụ ngay trên giao diện.

---

## [v3.2.0] - 2026-11-11

**Tinh gọn Contact the Sheet - Bỏ chức năng đồng bộ tên thư mục con**

#### Contact the Sheet
- Gỡ bỏ chức năng "Đồng bộ tên thư mục con" cùng toàn bộ quy trình đổi tên thư mục tự động. Ứng dụng không còn đổi tên thư mục của bạn trên đĩa trong quá trình xử lý.
- Thanh điều hướng gọn hơn: các tab còn lại gồm Thực thi Batch, Cấu hình Sheet, Google Drive và Nhật ký.
- Thực thi Batch vẫn nhận thư mục bằng kéo thả hoặc nút chọn thư mục, với tính năng mở rộng thư mục thông minh giữ nguyên như trước.

#### Sửa lỗi hệ thống
- Khắc phục lỗi ứng dụng tự đóng khi chạy ở chế độ phát triển trên macOS do khởi tạo thông báo hệ thống ngoài gói ứng dụng.

---

## [v3.1.0] - 2026-11-02

**Giao diện mới Devhouse Liquid Glass - Gọn gàng, hiện đại và nhất quán**

#### Ngôn ngữ thiết kế Liquid Glass
- Thiết kế lại toàn bộ giao diện theo phong cách Liquid Glass: bề mặt kính mờ trong suốt, viền sáng tinh tế và bóng đổ mềm, nổi trên nền canvas có ánh màu thương hiệu.
- Bảng màu mới theo nhận diện Devhouse (xanh ngọc, cyan, xanh dương trên nền navy). Các tông tím, hồng, cam rời rạc được hợp nhất để toàn bộ ứng dụng đồng nhất một hệ màu.
- Hoàn thiện song song chế độ Sáng và Tối: kính trắng mờ trên nền sáng, kính khói trên nền navy sâu, cửa sổ hộp thoại được làm đặc hơn để luôn dễ đọc.
- Bộ icon đơn sắc nét mảnh thống nhất, loại bỏ emoji và các biểu tượng nhiều màu gây rối mắt.
- Chuẩn hóa nhãn tiêu đề sang kiểu viết hoa đầu câu, bỏ các nhãn chữ in hoa giãn chữ.

#### Thanh bên, thanh trên và tìm kiếm
- Thanh bên dạng tấm kính nổi bo góc, mục đang chọn hiển thị dạng viên kính nổi với icon màu thương hiệu.
- Chân thanh bên tinh gọn: gói bản quyền, ủng hộ tác giả, bộ chuyển giao diện Sáng, Tối, Tự động và thẻ tài khoản có chấm trạng thái trực tuyến.
- Thanh trên có nút quay lại Bảng điều khiển, tiêu đề lớn rõ ràng và nhãn cập nhật phiên bản dễ nhận biết.
- Thanh tìm kiếm thông minh dạng viên kính, danh sách kết quả trên tấm kính mờ.

#### Bảng điều khiển thông minh
- Lời chào theo thời điểm trong ngày kèm ngày tháng và số ứng dụng đang sẵn sàng.
- Thẻ ứng dụng mới với biểu tượng màu thương hiệu, trạng thái bản quyền dạng chấm màu và thao tác mở nhanh.
- Khu vực Hiệu suất hệ thống và Kho Tài Nguyên Creative được làm lại gọn gàng, dễ quét thông tin.

#### Sửa lỗi giao diện
- Sửa lỗi viền mặc định ghi đè các phần tử cần viền trong suốt, khiến một số nút và hàng hiển thị khung thừa.
- Bổ sung tiêu đề cho màn Trung tâm thông báo trên thanh trên.

---

## [v3.0.0] - 2026-10-31

**Phát hành phiên bản lớn 3.0 - Nâng cấp Trung tâm Thông báo, Tinh chỉnh Khay hệ thống và Tối ưu Bản phát hành**

#### Khay hệ thống Menu Bar và Điều khiển Nhanh
- Cấu hình biểu tượng thanh trạng thái hiển thị chuẩn màu trắng sắc nét trên menu bar macOS, khắc phục triệt để lỗi biểu tượng bị ám đen khi chuyển đổi chế độ hệ thống.
- Khôi phục và chuẩn hóa biểu tượng Lọc ảnh Pro (kính lúp kết hợp khung ảnh) đồng bộ trên toàn bộ thanh điều hướng chính và khay điều khiển nhanh.
- Chuẩn hóa tên gọi Contact Sheet và sửa lỗi điều hướng truy cập nhanh từ Menu Bar popover vào giao diện ứng dụng chính.
- Căn chỉnh vị trí cửa sổ Overview bám sát chân Menu Bar macOS, tối ưu trải nghiệm bật mở mượt mà và trực quan.

#### Trung tâm Thông báo và Cảnh báo Tới hạn
- Tích hợp kiến trúc thông báo bản địa trên macOS thông qua UserNotifications.framework, hỗ trợ hiển thị banner và âm thanh theo thời gian thực.
- Nâng cấp kiến trúc lưu trữ Cấu hình thông báo bằng persistent store: Đảm bảo toàn bộ thiết lập studio, tab, điều kiện quét và quyền thông báo được lưu trữ vĩnh viễn và đồng bộ ngay cả khi chuyển tab hoặc khởi động lại ứng dụng.
- Cá nhân hóa nội dung thông báo khẩn cấp theo thông tin tài khoản người dùng đang đăng nhập.
- Tối ưu quy trình quét hạn và đồng bộ dữ liệu thông báo tức thời giữa cửa sổ chính và khay hệ thống.
- Tự động ẩn các nút kiểm tra thông báo trong bản phát hành chính thức, giữ giao diện gọn gàng.

#### Tối ưu hóa Hệ thống và Quy trình Phát hành
- Khắc phục triệt để lỗi biên dịch liên kết thư viện nền tảng trên quy trình phát hành macOS Apple Silicon và Intel.
- Tối ưu hóa hiệu ứng chuyển đổi chủ đề Sáng và Tối, loại bỏ hoàn toàn độ trễ hiển thị.
- Cải thiện độ ổn định và quản lý tài nguyên khi ứng dụng chạy chế độ nền.

---

## [v2.9.6] - 2026-10-31

**Trung tâm Thông báo Hệ điều hành, Tối ưu Menu Bar Popover và Chuyển đổi Theme Siêu Mượt**

#### Trung tâm Thông báo và Cảnh báo Khẩn cấp
- Tích hợp UserNotifications.framework chuẩn native Cocoa trên macOS: Quản lý quyền thông báo hệ thống và đăng ký ứng dụng DH Studio Pro chính thức trong Cài đặt Hệ thống macOS.
- Cá nhân hóa nội dung thông báo khẩn cấp theo họ và tên tài khoản người dùng đang đăng nhập.
- Chuẩn hóa cấu trúc Trung tâm thông báo: Tập trung vào 3 tác vụ chính gồm Lịch sử thông báo, Đọc tất cả và Cấu hình thông báo.
- Tự động ẩn nút kiểm tra thông báo trên các bản phát hành chính thức, chỉ hiển thị trong môi trường phát triển (DEV).
- Tự động đồng bộ hóa lịch sử thông báo theo thời gian thực giữa cửa sổ chính và thanh menu ngầm.

#### Menu Bar Tray Popover và Trải nghiệm Điều khiển Nhanh
- Căn chỉnh vị trí cửa sổ Overview nằm sát chân Menu Bar macOS, khắc phục triệt để khoảng cách trống dư thừa.
- Lược bỏ thẻ trạng thái ổn định khi không có khách cần lọc gấp, chỉ hiển thị cảnh báo nổi bật khi phát hiện khách hàng tới hạn hoặc quá hạn.
- Áp dụng biểu tượng ứng dụng Lọc ảnh Pro chuẩn nhận diện thay cho các ký tự phụ.
- Tích hợp hiệu ứng drop-down trượt nhẹ và bo góc tròn 22px chuẩn thiết kế macOS Control Center hiện đại.
- Cấu hình Tray Icon thành Template Image, tự động đổi màu sắc tương thích hoàn hảo với cả chế độ Menu Bar sáng và tối.

#### Tối ưu hóa Hiệu năng và Đồng bộ Giao diện
- Loại bỏ hoàn toàn hiện tượng giật khung hình khi đổi chế độ Sáng, Tối và Auto nhờ cơ chế đồng pha chuyển tiếp 250ms toàn diện.
- Tách biệt hoạt ảnh co giãn của thanh bên khỏi luồng xử lý màu sắc để loại bỏ độ trễ tính toán bố cục DOM.
- Đồng bộ tức thời trạng thái giao diện giữa cửa sổ ứng dụng chính và cửa sổ thả xuống từ Menu Bar.
- Khôi phục thanh tiêu đề cửa sổ chuẩn macOS và bổ sung vùng kéo di chuyển cửa sổ linh hoạt trên thanh công cụ.
- Gỡ bỏ mục cấu hình thông báo trùng lặp trong Cài đặt hệ thống để tối ưu hóa không gian làm việc.

---

## [v2.9.5] - 2026-10-31

### Trong bản cập nhật này, chúng tôi đã:

#### Giám sát Hiệu suất Hệ thống Thực (Native OS System Performance)
- **100% dữ liệu thực từ hệ điều hành:** Thay thế toàn bộ dữ liệu mô phỏng bằng API gốc từ Rust (`sysinfo` và kernel APIs).
- **Application Performance riêng biệt:** Theo dõi chi tiết mức tiêu thụ CPU (%) và Memory (MB/GB) của riêng tiến trình DH Studio Pro với biểu đồ biến động thời gian thực.
- **System Performance toàn diện:** Giám sát tổng thể CPU và RAM máy tính (Total, Used, Available, Percentage) kèm biểu đồ sparkline mượt mà.
- **Memory Pressure trực quan:** Nhận diện áp lực bộ nhớ thực tế (`memorystatus_vm_pressure` trên macOS, commit/paging trên Windows) với 2 trạng thái NORMAL và WARNING.
- **Storage Rings đo dung lượng ổ đĩa:** Thẻ ổ đĩa dạng vòng tròn (Circular Progress Ring) hiển thị nổi bật dung lượng còn trống (Free Space), tự động chia cột responsive linh hoạt.

#### Tùy biến Avatar & Trải nghiệm Người dùng
- **Đổi ảnh đại diện cá nhân hóa:** Hỗ trợ tải lên ảnh avatar (PNG, JPG, WebP), tự động crop vuông tâm và tối ưu hóa 256×256 px.
- **Mặc định icon User:** Sử dụng biểu tượng User chuẩn mực thay vì chữ cái viết tắt khi chưa cài đặt ảnh.
- **Đồng bộ thời gian thực:** Cập nhật ảnh đại diện tức thì trên toàn bộ thanh bên và modal Tài khoản.
- **Hoàn thiện menu khi thu gọn Sidebar:** Popover menu tài khoản hoạt động hoàn hảo cả ở chế độ mở rộng lẫn thu gọn (collapsed).

#### Bố cục Dashboard Chuyên nghiệp & Hiệu ứng Chuyển ứng dụng
- **Chuẩn hóa thứ tự ưu tiên:** 1. Ứng dụng làm việc -> 2. Kho Tài Nguyên Creative -> 3. Giám sát hiệu suất.
- **Hiển thị đầy đủ mô tả:** Mô tả 4 công cụ làm việc được trình bày trọn vẹn, không bị cắt ngắn ba chấm.
- **Icon Trang chủ thân thiện:** Đổi biểu tượng Bảng điều khiển thành icon Trang chủ (`Home`).
- **Hiệu ứng Scale khi mở ứng dụng:** Tích hợp hiệu ứng chuyển cảnh scale mượt mà chuẩn macOS (`animate-app-enter`), loại bỏ hoàn toàn cảm giác giật/khựng.

#### Hoàn thiện Thanh bên (Sidebar) & Nhận diện thương hiệu
- **Bố cục chân thanh bên thoáng đãng:** Mỗi chức năng một hàng riêng biệt (Bản quyền, Key, Donate, Theme Switcher, Thẻ tài khoản, Trạng thái).
- **Loại bỏ viền và nền:** Khối chân trang hoàn toàn trong suốt, hòa quyện với thanh bên.
- **Đồng bộ đường kẻ ngang TopBar:** Khớp chính xác chiều cao thanh TopBar và Header thanh bên (56px), căn thẳng hàng 100% viền ngang.
- **Chuẩn hóa thương hiệu:** Cập nhật đồng bộ thương hiệu **Devhouse Software** (chữ h viết thường).

---

## [v2.9.4] - 2026-10-30

### Trong bản cập nhật này, chúng tôi đã:

#### Tái thiết lập giao diện Studio Dashboard & Phong cách macOS hiện đại
- **Bảng màu Light Mode & Dark Mode cao cấp:** Tinh chỉnh hệ màu chuẩn theo phong cách macOS, nền canvas mềm mại, thẻ bo tròn mềm mại và bóng mờ tinh tế.
- **Bố cục Hero Card đôi song song:** Hai thẻ tiêu điểm quan trọng nhất (Chỉ số RAM/Bộ nhớ hệ thống & Kho Tài Nguyên Creative) được mở rộng kích thước đặt song song ở hàng trên cùng.
- **Khối ứng dụng Studio dạng mini-card:** 4 ứng dụng cốt lõi (Photo Picker Pro, Contact The Sheet, MVD Convert, Thống kê) được chuyển đổi thành các khối nhỏ xinh, cân đối và hiển thị trọn vẹn thông tin nghiệp vụ.
- **Căn giữa giao diện thông minh:** Tự động căn giữa nội dung theo chiều dọc và chiều ngang, thu gọn khoảng cách (gap) giữa các thẻ, mang lại bố cục hoàn hảo trên màn hình rộng không còn khoảng trống chết.

#### Hệ thống Thanh bên sinh thái (Ecosystem Sidebar) & Hub người dùng
- **Nhận diện thương hiệu nguyên bản:** Đảm bảo chính xác thương hiệu **DH Studio Pro** cùng đơn vị phát triển **Devhouse Software** và biểu tượng logo chính thức.
- **Hub tài khoản & Bản quyền trực quan ở chân thanh bên:** Di chuyển toàn bộ thông tin tài khoản người dùng, gói thời hạn bản quyền, phím nạp Key và nút Donate Cafe xuống đáy thanh bên.
- **Tinh gọn danh mục điều hướng:** Bỏ mục Thùng rác và Lịch sử thao tác dư thừa trên thanh bên để tối ưu hóa không gian cho các phân hệ chính.

#### Tối ưu thanh TopBar & Không gian làm việc
- **Bộ chuyển đổi theme capsule trực quan:** Bổ sung switch 3 chế độ (Tự động, Sáng, Tối) nhanh chóng và hiện đại.
- **Loại bỏ tab thừa:** Bỏ các tab riêng của Photo Picker trên thanh đầu trang, tăng diện tích cho thanh tìm kiếm thông minh Smart Search.
- **Cân đối khoảng cách:** Căn lề đối xứng 16px giữa thanh bên, nội dung và mép phải cửa sổ.
- **Toàn vẹn chức năng:** Bảo toàn 100% tất cả các tính năng, IPC và luồng logic nghiệp vụ của tất cả các app trong hệ sinh thái.

---

## [v2.9.3] - 2026-10-28

### Trong bản cập nhật này, chúng tôi đã:

#### Tự động hóa Trạng thái lọc (Contact The Sheet Status Automation)
- **Cập nhật trạng thái "Đã lọc" tự động khi thực thi Batch:** Hệ thống tự động đánh dấu trạng thái hoàn tất (theo giá trị cấu hình `PHOTO_PICK_STATUS_COMPLETED`, mặc định "Đã lọc") vào cột Trạng Thái Lọc (cột M) trên Google Sheets khi thực thi Batch ghi cùng lúc Tên Edit và Link Edit.
- **Tự động cấp quyền ghi cho cột trạng thái:** Cập nhật mẫu Workspace chuẩn và bộ lưu cấu hình để tự động cấp quyền `READ_WRITE` và chính sách `ALWAYS_REPLACE` cho cột Trạng Thái Lọc nếu người dùng thiết lập trạng thái hoàn tất.
- **Bảo vệ nguyên vẹn ô tính an toàn:** Bảo tồn tuyệt đối các ô chứa công thức bảo vệ và bỏ qua các ô đã có sẵn trạng thái hoàn tất để tránh ghi dư thừa.

#### Khắc phục lỗi phân quyền ghi và đồng bộ Drive trong Batch Runner
- **Loại bỏ lỗi hiển thị sai "Bị chặn bởi quyền hạn":** Khắc phục lỗi khi chuyển tiếp tự động từ màn hình Đồng bộ tên thư mục sang Thực thi Batch làm phát sinh lỗi `FIELD_READ_ONLY` sai ngữ nghĩa khi thiếu liên kết Drive.
- **Nâng cấp thuật toán Strategy A của Drive Resolver:** Tìm kiếm và định vị chính xác thư mục thành phẩm con (`leaf delivery folder`) trên Google Drive ngay cả khi tên thư mục con vừa được đổi đồng bộ khớp với tên thư mục khách hàng.
- **Phân giải phân quyền ghi đa tab (`effectiveProfile`):** Đánh giá quyền ghi và phạm vi dòng (`rowScope`) chuẩn xác theo từng Tab riêng biệt, triệt tiêu lỗi xung đột phân quyền chéo khi thực thi Batch trên nhiều tháng/nhiều tab.
- **Xử lý trạng thái thiếu Drive link thân thiện (`NEEDS_REVIEW`):** Chuyển sang trạng thái Cần duyệt kèm hướng dẫn kiểm tra Google Drive Desktop thay vì đánh dấu lỗi đỏ `ERROR`.

#### Tối ưu hiệu năng & độ trễ chuyển tiếp
- **Gia tăng độ trễ chuyển tiếp an toàn lên 1.5s:** Cho phép Google Drive Desktop và hệ thống tệp cục bộ có đủ thời gian ghi nhận và đồng bộ các thao tác đổi tên thư mục con.
- **Cơ chế xóa bộ nhớ đệm ô gộp (`clearMergesCache`):** Bổ sung hàm dọn cache cho `SheetDiscoveryService`, đảm bảo dữ liệu ô gộp trên trang tính luôn được cập nhật chính xác nhất.

---

## [v2.9.2] - 2026-10-26

### Trong bản cập nhật này, chúng tôi đã:

#### Auto Find — Lọc liên tục nhiều khách hàng thông minh
- **Công tắc Auto Find chuyên dụng:** Bổ sung công tắc bật/tắt Auto Find ngay cạnh các chế độ so khớp (`# Chính xác`, `Q Chứa`, `.* Regex`), cho phép chủ động kích hoạt quy trình tự động hóa cho hàng đợi nhiều khách.
- **Tự động truy xuất và nạp mã khách tiếp theo:** Ngay sau khi chép xong khách hiện tại, hệ thống tự động dò tìm và nạp mã chọn từ Google Sheet cho khách tiếp theo trong hàng đợi mà không cần người dùng phải bấm "Truy xuất trang tính" thủ công.
- **Điểm dừng an toàn (Safe Inspection Stop):** Tự động dừng lại ở bước nạp mã vào ô lọc để người dùng kiểm tra nhanh danh sách mã trước khi bấm "Quét file".
- **Nhận diện tháng thông minh:** Tự động phát hiện thông tin tháng từ tên thư mục khách (ví dụ `20-10...` $\rightarrow$ Tháng 10) để ưu tiên quét đúng tab tháng tương ứng.
- **Bộ nhớ đệm thông minh (Cache TTL 5 phút):** Ngăn chặn việc gọi API dồn dập gây lỗi HTTP 429 (Rate Limit) của Google Sheets, mang lại tốc độ chuyển tiếp tức thì (<1ms).
- **Cập nhật trạng thái chạy ngầm không gián đoạn:** Tác vụ đổi trạng thái Sheet của khách cũ được thực hiện bất đồng bộ ngầm, không gây khựng hay tắc nghẽn luồng xử lý của khách tiếp theo.
- **Nút "Bỏ qua sang khách tiếp":** Bổ sung nút xử lý nhanh trên thông báo khi khách chưa có mã chọn trên Google Sheet.

#### Hiệu ứng Thùng rác tương tác (macOS Trash Toss)
- **Widget Thùng rác thu nhỏ (Mini Trash Bin):** Đặt ngay phía trên các nút tác vụ ở cột bên phải với nắp thùng rác mở ra và đóng vào có hiệu ứng nảy chân thực.
- **Hiệu ứng vo tròn và ném rác 3D:** Khách vừa hoàn tất được vo tròn thành cục giấy 3D ném theo quỹ đạo parabol qua màn hình vào thùng rác.
- **Căn chỉnh vị trí bắt đầu chuẩn xác:** Cục giấy được vo tròn ngay tại vị trí ô khách ở cột hàng đợi bên trái trước khi bay sang cột bên phải.
- **Âm thanh đáp rác macOS chân thực:** Tích hợp âm thanh thả rác nguyên bản của macOS (`trash.wav`) kèm bộ tổng hợp Web Audio API dự phòng.
- **Cửa sổ Khách đã đá ra (Ejected Customers Modal):** Hỗ trợ xem lại danh sách khách đã hoàn tất, khôi phục khách về hàng đợi hoặc dọn sạch thùng rác (hoàn toàn an toàn, chỉ quản lý trong app, không xóa file trên ổ đĩa).

#### Sửa lỗi & Tối ưu luồng truy xuất trang tính
- **Đồng bộ siêu dữ liệu Tab Google Sheet:** Khắc phục triệt để lỗi không tìm thấy dòng do lệch danh sách tab giữa Auto Find và modal Truy xuất trang tính thủ công.
- **Xử lý tự động kết quả khớp tương đồng (`NEEDS_REVIEW`):** Tự động chọn hàng có điểm khớp cao nhất chưa bị đánh dấu "Đã lọc".
- **Timeout bảo vệ 8s:** Ngăn chặn tuyệt đối tình trạng đứng ứng dụng khi kết nối mạng Google Sheets bị gián đoạn.

---

## [v2.9.1] - 2026-10-26

### Trong bản cập nhật này, chúng tôi đã:

#### Làm mới giao diện Đăng nhập (Auth UI)
- **Bố cục Split-screen hiện đại:** Khung trình chiếu ảnh dự án mượt mà bên trái, form đăng nhập trực quan và thoáng đãng bên phải.
- **Tích hợp bộ chọn giao diện tức thì:** Hỗ trợ Sáng (Light), Tối (Dark) và Tự động theo hệ thống (System) ngay trên màn hình đăng nhập.
- **Bo góc mềm mại chuẩn mực:** Áp dụng bo góc `rounded-xl` đồng bộ cho toàn bộ ô nhập liệu và các nút bấm.
- **Căn chỉnh hàng tùy chọn cân đối:** Sắp xếp gọn gàng "Tự động đăng nhập", "Lưu mật khẩu" và "Quên mật khẩu" chống tràn dòng trên màn hình hẹp.

#### Lịch sử phiên bản & Ghi chú phát hành (Release Notes)
- **Cửa sổ xem lịch sử 7 phiên bản gần nhất:** Hiển thị trực quan danh sách 7 bản cập nhật gần nhất với ghi chú phát hành (Release Notes) được phân loại rõ ràng (Giao diện, Tính năng, Tối ưu, Sửa lỗi, Bảo mật).
- **Tích hợp sâu vào hệ thống:** Xem trực tiếp từ Cài đặt chung, Cập nhật ứng dụng, Thông tin phiên bản và Hộp thoại tự động cập nhật.
- **Thông báo phiên bản mới nhất thân thiện:** Thay thế hộp thoại cảnh báo mặc định của trình duyệt bằng giao diện thông báo trực quan, chuyên nghiệp.

#### Sửa lỗi hiển thị đồ họa
- **Khắc phục triệt để lỗi vỡ nền / ô vuông màu:** Chuyển đổi hiệu ứng nền sang dải màu chuyển tiếp Radial Gradients tính toán trực tiếp trên GPU, loại bỏ hoàn toàn lỗi vỡ ô vuông màu của bộ render WebKit macOS khi chuyển đổi màn hình đăng nhập.

---

## [v2.9.0] - 2026-10-25

### Trong bản cập nhật này, chúng tôi đã:

#### Làm mới giao diện toàn bộ ứng dụng
- **Bảng màu mới đạt chuẩn dễ đọc:** Màu chính xanh dương được điều chỉnh để chữ trên nút và liên kết luôn đủ tương phản ở cả giao diện Sáng và Tối.
- **Chữ lớn và rõ hơn:** Cỡ chữ nhỏ nhất tăng từ khoảng 9,75px lên 11px; các chữ mờ được tăng độ đậm để dễ đọc.
- **Bớt icon gây nhiễu:** Mỗi nút, thẻ và nhãn chỉ còn một icon phù hợp nhất; gỡ toàn bộ emoji và các icon trang trí dư thừa (ví dụ các tab "Truy xuất mã chọn" và "Cấu hình Sheet & Cột").
- **Launcher gọn hơn:** Các ứng dụng xếp lưới 2×2 cân đối, thẻ mở được bằng bàn phím, gói dài hạn hiển thị "Vĩnh viễn".
- **Thao tác bằng bàn phím và trình đọc màn hình tốt hơn:** Viền focus rõ ràng, nút chỉ có icon đều có tên mô tả, hộp thoại và biểu mẫu đăng nhập được gắn nhãn đầy đủ; tôn trọng chế độ giảm chuyển động của hệ điều hành.
- **Đồng bộ tên thương hiệu "DH Studio Pro"** ở màn chào, Donate, License và Thông báo.

#### Contact The Sheet — Quét và điền link Drive nhanh, chính xác hơn
- **Tải dữ liệu nhiều tab Google Sheet song song** và tra cứu Drive nhiều job cùng lúc (có giới hạn để tránh vượt hạn mức API).
- **Kiểm tra chủ sở hữu thư mục:** Bỏ qua thư mục cuối thuộc tài khoản khác, chọn đúng thư mục của tài khoản đang kết nối; mỗi lần quét mới đều xoá dữ liệu Drive tạm để không dùng nhầm kết quả cũ.
- **Đọc đúng ô gộp (merged cells):** Ngày hẹn trả ở ô gộp được áp cho cả khối hàng.

#### Photo Picker — Truy xuất mã & kiểm tra trạng thái lọc
- **Truy xuất mã từ nhiều tab Sheet,** mỗi tab có hàng bắt đầu và cột trạng thái riêng; nhiều dòng trùng tên file ưu tiên dòng còn mã và chưa "Đã lọc".
- **Nhận diện trạng thái "Chưa lọc" chính xác hơn** (kể cả chữ Unicode tổ hợp hoặc khoảng trắng lạ) và đọc ngày hẹn dạng dd/mm không có năm, tính theo giờ Việt Nam.

#### Cải thiện & Tối ưu
- **Giảm CPU khi để máy rảnh:** Các hiệu ứng lặp tự tạm dừng khi không có thao tác hoặc cửa sổ bị ẩn; vòng xoay tiến trình vẫn chạy khi đang xử lý.
- **Mở app nhanh hơn:** Từng ứng dụng chỉ được nạp lần đầu khi bạn mở nó.

---

## [v2.8.1] - 2026-10-23

### Trong bản cập nhật này, chúng tôi đã:

#### Giữ kết nối tài khoản Google ổn định (Sheet & Drive)
- **Khắc phục triệt để lỗi bị đăng xuất tài khoản Google sau khi tắt máy hoặc thoát app:** Trước đây, tài khoản chỉ sở hữu một trong hai gói (Contact The Sheet hoặc Photo Picker) bị ngắt kết nối Google mỗi lần mở lại ứng dụng. Nay kết nối Google được giữ nguyên cho cả hai gói.
- **Không còn tự động xoá kết nối Google:** Khi gói hết hạn, tính năng Google chỉ tạm khoá và tự hoạt động lại ngay sau khi gia hạn, không cần đăng nhập Google lại. Kết nối chỉ bị xoá khi bạn chủ động bấm "Ngắt kết nối".
- **Lưu dự phòng an toàn trên máy:** Thông tin kết nối Google được lưu thêm một bản trong thư mục ứng dụng, giúp tự khôi phục kết nối kể cả khi dữ liệu tạm của ứng dụng bị xoá.

#### Contact The Sheet — Điền link Drive chính xác hơn
- **Chỉ chọn thư mục giao ảnh cuối cùng có chứa file:** Khi quét để điền link Drive, hệ thống bỏ qua thư mục còn thư mục con hoặc thư mục rỗng, tự lùi về thư mục giao ảnh gần nhất hợp lệ, tránh điền nhầm link thư mục cha hay thư mục trống.

#### Photo Picker — Kiểm tra trạng thái lọc
- **Kiểm tra nhiều tab cùng lúc:** Chọn được nhiều tab Google Sheet trong một lần kiểm tra; lựa chọn được ghi nhớ cho lần sau.
- **Quét file tới hạn:** Tuỳ chọn chỉ hiển thị các khách có ngày "Hẹn trả ảnh" từ hôm nay (giờ Việt Nam) trở về trước, cấu hình được cột ngày hẹn.

---

## [v2.8.0] - 2026-10-20

### Trong bản cập nhật này, chúng tôi đã:

#### Giữ đăng nhập ổn định
- **Không còn phải đăng nhập lại mỗi lần mở app:** Khắc phục lỗi phiên đăng nhập bị xoá khi tắt và mở lại ứng dụng dù đã chọn "Tự động đăng nhập".
- **Bỏ đăng xuất tự động lúc 0h00:** Tài khoản giữ đăng nhập cho tới khi bạn chủ động đăng xuất, hoặc khi tài khoản được đăng nhập trên thiết bị khác. Mỗi lần mở app, phiên được tự động gia hạn.
- **Tài khoản miễn phí:** Vẫn giữ giới hạn phiên làm việc 10 phút; thời gian còn lại được giữ nguyên khi mở lại app.
- **Không bị đăng xuất khi máy chủ gặp sự cố tạm thời** hoặc khi mạng chập chờn.

#### Bảo mật
- **Mật khẩu "Lưu mật khẩu" được cất trong Keychain của hệ điều hành** (macOS Keychain / Windows Credential Manager) thay vì lưu dạng văn bản thường. Mật khẩu đã lưu từ phiên bản cũ được chuyển sang tự động.
- Gỡ bỏ bản sao phiên đăng nhập không cần thiết lưu trên máy.

#### Contact The Sheet
- **Giữ kết nối tài khoản Google sau khi khởi động lại máy:** Khắc phục lỗi một số máy bị mất kết nối Google (Sheet & Drive) khi tắt hẳn rồi bật lại. Khi vừa bật máy chưa có mạng, ứng dụng tự kết nối lại khi mạng sẵn sàng thay vì bắt đăng nhập Google lại.
- **Sao chép nhanh link Drive:** Trong cửa sổ "Xem thay đổi" khi quét và thực thi batch, có thêm nút **Sao chép** cạnh giá trị mới để copy ngay link Drive cần điền.

#### Sửa lỗi hệ thống
- Giữ nguyên quyền gói trả phí sau khi làm mới phiên, kể cả khi mở app lúc đang offline.

---

## [v2.7.1] - 2026-10-05

### Trong bản cập nhật này, chúng tôi đã:

#### Cải thiện & Tối ưu hóa giao diện (UI & Dock Icon)
- **Chuẩn hóa kích thước Icon App trên macOS Dock theo chuẩn Apple HIG:**
  - Căn chỉnh tỷ lệ khối Squircle về kích thước chuẩn `824x824 px` trên canvas `1024x1024 px` (tương đương với các ứng dụng hệ thống macOS như Safari, Finder, Photos).
  - Tích hợp hiệu ứng đổ bóng tự nhiên nhiều tầng (ambient shadow + direct key shadow) giúp icon đặt trên thanh Dock có độ nổi khối và chiều sâu sang trọng.
  - Tối ưu khoảng thở (padding) cho biểu tượng logo studio bên trong, đảm bảo icon vừa vặn, không bị bè to.
- **Nâng cấp cơ chế hiển thị Dock Icon Native:**
  - Đồng bộ việc nạp icon thời gian thực từ mã nguồn Native Cocoa (`dock_icon.m` và `system_utils.rs`) trên macOS, tự động chuyển đổi giao diện Dock sắc nét theo Dark Mode / Light Mode của hệ thống.
  - Cập nhật định danh tiến trình hiển thị trên macOS thành chính thức **DH Studio Pro**.

---

## [v2.7.0] - 2026-10-05

### Trong bản cập nhật này, chúng tôi đã:

#### Chuyển đổi thương hiệu & Nâng cấp nhận diện (Rebranding)
- **Chính thức đổi tên thành DH Studio Pro:** Ứng dụng chính thức chuyển giao về công ty chủ quản **Devhouse Software**, mang tên gọi mới **DH Studio Pro** (Devhouse Studio Pro) - khẳng định vị thế bộ giải pháp phần mềm chuyên nghiệp, toàn diện cho Studio & Photographer.
- **Biểu tượng Logo & Bộ Icon ứng dụng hoàn toàn mới:**
  - Thiết kế logo mới mô phỏng trọn vẹn chu trình làm việc Studio khép kín: Khách hàng Lọc ảnh AI Quản lý kho ảnh Tối ưu quy trình & Cài đặt.
  - Bộ icon ứng dụng phong cách Squircle sang trọng, hiển thị sắc nét trên thanh Dock macOS và Windows Taskbar.
- **Đồng bộ toàn diện giao diện & Pháp lý:** Cập nhật thương hiệu **DH Studio Pro** và bản quyền chính thức thuộc **Devhouse Software** trên toàn bộ hệ thống: TopBar, Workspace Sidebar, Launcher, Trang đăng nhập, Bảng điều khiển tài khoản và Điều khoản dịch vụ.

#### Cải thiện & Tối ưu
- **Tối ưu hóa tài nguyên đồ họa:** Tách nền trong suốt chuẩn nét, hiển thị tương thích hoàn hảo trên cả chế độ Sáng (Light Mode) và Tối (Dark Mode).
- **Hệ thống phát hành & Auto-updater:** Đảm bảo gói cài đặt installer (macOS DMG & Windows NSIS) mang tên thương hiệu mới và tự động cập nhật mượt mà.

---

## [v2.6.7] - 2026-10-01

### Trong bản cập nhật này, chúng tôi đã:

#### Tính năng mới
- **Tự động mở rộng & nhận diện thư mục khách hàng thông minh (Contact The Sheet):** Khi kéo thả thư mục lớn chứa nhiều thư mục buổi chụp của các khách hàng, hệ thống Rust đa luồng tự động quét và phân tách chính xác từng thư mục khách hàng con, không cần chọn thủ công từng thư mục riêng lẻ.
- **Trạng thái xử lý trực quan (Expanding Loading UX):** Bổ sung biểu tượng loading và thông báo hướng dẫn thời gian thực khi hệ thống đang phân tích cấu trúc thư mục lớn.

#### Cải thiện & Tối ưu
- **Cơ chế Kéo - Thả (Drag & Drop) Native bền bỉ:** Tối ưu hóa bộ bắt sự kiện kéo thả tệp tin trên macOS và Windows (`onDragDropEvent` với fallback sự kiện native), loại bỏ tình trạng mất sự kiện khi kéo nhanh.
- **Hệ thống phát hành tự động chuyên nghiệp (Automated Release Notes):** Nâng cấp pipeline phát hành và Auto-updater để tự động trích xuất và hiển thị nội dung cập nhật chi tiết trên GitHub Releases và hộp thoại cập nhật trong ứng dụng.

#### Sửa lỗi hệ thống
- Khắc phục sự cố nhận diện đường dẫn thư mục lồng nhau khi chứa ký tự đặc biệt hoặc tiếng Việt có dấu.
- Bổ sung bộ kiểm thử tự động (Unit Test Suite) xác thực thuật toán phân tích cây thư mục khách hàng.

---

## [v2.6.6] - 2026-10-01

### Trong bản cập nhật này, chúng tôi đã:

#### Cải thiện & Tối ưu
- **Đồng bộ phiên làm việc theo mốc 0h00 đêm (Giờ VN):** Tự động đồng bộ và gia hạn phiên đăng nhập định kỳ lúc 0h00 hàng ngày trên tất cả các loại tài khoản, đảm bảo tính nhất quán và bảo mật phiên làm việc xuyên suốt hệ sinh thái.
- **Tối ưu kết nối Socket thời gian thực:** Giảm thiểu tối đa việc kiểm tra trạng thái lặp thừa qua HTTP, ưu tiên luồng sự kiện tức thời.

---

## [v2.6.5] - 2026-09-30

### Trong bản cập nhật này, chúng tôi đã:

#### Cải thiện & Tối ưu
- **Trải nghiệm hết hạn gói dịch vụ thân thiện:** Khi gói tài khoản hết hạn, hệ thống không tự động đăng xuất người dùng ra màn hình login mà hiển thị lớp phủ thông báo hết hạn kèm nút gia hạn / nhập key nhanh ngay trong app.
- **Bảo toàn giao diện cài đặt:** Cho phép người dùng vẫn truy cập được vào Cài đặt để quản lý tài khoản và bản quyền kể cả khi gói dịch vụ đã kết thúc.

---

## [v2.6.4] - 2026-09-29

### Trong bản cập nhật này, chúng tôi đã:

#### Sửa lỗi hệ thống
- Khắc phục sự cố tương thích khi build updater json đa nền tảng (macOS Apple Silicon, Intel & Windows NSIS).
- Cải thiện tốc độ tải gói cập nhật tự động.

---

## [v2.6.3] - 2026-09-28

### Trong bản cập nhật này, chúng tôi đã:

#### Tính năng mới
- **Hiệu ứng chúc mừng kích hoạt bản quyền:** Bổ sung âm thanh và hiệu ứng pháo hoa chúc mừng khi người dùng nhập License Key hoặc nâng cấp gói thành công.

#### Cải thiện
- Tinh chỉnh giao diện Light Mode (sáng) trên toàn bộ các modal quản lý bản quyền, lịch sử giao dịch và tài khoản.

---

## [v2.6.0] - 2026-09-22

### Trong bản cập nhật này, chúng tôi đã:

#### Tính năng mới
- **Tái định vị thương hiệu MVD Tech & Design Studio:** Nâng cấp nhận diện thương hiệu thành bộ ứng dụng studio chuyên nghiệp.
- **Dock Icon động trên macOS:** Biểu tượng app trên thanh Dock tự động thay đổi theo trạng thái ứng dụng.
- **Hệ thống phân quyền theo từng Sub-App:** Hỗ trợ linh hoạt các gói lẻ (Photo Picker) và gói trọn bộ (Full Suite).

---

> [!TIP]
> **Quy chuẩn phát hành:** Từ phiên bản này trở đi, mọi bản release mới đều bắt buộc phải ghi rõ nội dung theo cấu trúc:
> - `### Trong bản cập nhật này, chúng tôi đã:`
> - `#### Tính năng mới`
> - `#### Cải thiện & Tối ưu`
> - `#### Sửa lỗi hệ thống`
