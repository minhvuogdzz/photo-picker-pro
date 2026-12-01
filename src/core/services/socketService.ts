import { io, Socket } from 'socket.io-client';
import { AuthSession } from '@/core/types/auth';
import { logout } from './authApi';
import { useAuthStore } from '@/core/stores/useAuthStore';
import { PRIMARY_API_URL } from './apiClient';

class SocketService {
  private socket: Socket | null = null;
  private isConnecting: boolean = false;
  private isUnavailable: boolean = false;
  private lastConnectedUserId: string | null = null;

  private invalidateLocalSession(reason: 'device' | 'suspended' | 'subscription') {
    const store = useAuthStore.getState();
    if (reason === 'device') {
      store.setSessionExpiredByOtherDevice(true);
      void logout().catch(() => undefined);
      this.disconnect();
    } else if (reason === 'suspended') {
      store.setAccountSuspended(true);
      void logout().catch(() => undefined);
      this.disconnect();
    } else if (reason === 'subscription') {
      store.setSubscriptionExpired(true);
      const currentSession = store.session;
      if (currentSession) {
        store.setSession({
          ...currentSession,
          subscription: {
            ...currentSession.subscription,
            status: 'EXPIRED',
            daysRemaining: 0,
          },
        });
      }
    }
  }

  public isConnected(): boolean {
    return this.socket?.connected === true;
  }

  public connect(session: AuthSession) {
    if (this.lastConnectedUserId !== session.userId) {
      this.isUnavailable = false;
      this.lastConnectedUserId = session.userId;
    }

    if (this.socket?.connected || this.isConnecting || this.isUnavailable) return;
    this.isConnecting = true;

    // Realtime sync stays on the primary server only (the backup server is for signing in
    // and working during an outage). Socket.io keeps retrying, so it reconnects once
    // primary is back.
    const url = new URL(PRIMARY_API_URL);
    const baseUrl = `${url.protocol}//${url.host}`;
    
    this.socket = io(baseUrl, {
      transports: ['websocket'],
      auth: {
        token: session.accessToken,
      },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 60000,
      timeout: 5000,
    });

    this.socket.on('connect', () => {
      this.isConnecting = false;
      this.isUnavailable = false;
      this.socket?.emit('register', {
        userId: session.userId,
        token: session.accessToken,
      });
    });

    this.socket.on('disconnect', () => {
      this.isConnecting = false;
    });

    this.socket.on('connect_error', () => {
      this.isConnecting = false;
      this.isUnavailable = true;
    });

    // Listen to real-time sync events
    this.socket.on('forceLogout', (data: { deviceId: string }) => {
      // If we are the device being kicked or it's 'all'
      if (data.deviceId === session.deviceId || data.deviceId === 'all') {
        this.invalidateLocalSession('device');
      }
    });

    this.socket.on('accountSuspended', () => {
      this.invalidateLocalSession('suspended');
    });

    this.socket.on('subscriptionExpired', () => {
      this.invalidateLocalSession('subscription');
    });

    this.socket.on('copyrightWarning', (data: { message: string }) => {
      useAuthStore.getState().setCopyrightWarningMessage(data.message);
    });

    this.socket.on('trialExpiringSoon', (data: { daysRemaining: number; message: string }) => {
      useAuthStore.getState().setExpiringSoonMessage(data.message);
    });

    this.socket.on('activeExpiringSoon', (data: { daysRemaining: number; message: string }) => {
      useAuthStore.getState().setExpiringSoonMessage(data.message);
    });

    this.socket.on('subscriptionUpdated', (data: any) => {
      const currentSession = useAuthStore.getState().session;
      if (currentSession) {
        useAuthStore.getState().setSession({
          ...currentSession,
          subscription: {
            ...currentSession.subscription,
            status: data.status ?? currentSession.subscription.status,
            plan: data.plan ?? currentSession.subscription.plan,
            expiresAt: data.expiresAt ?? currentSession.subscription.expiresAt,
          },
        });
      }
    });

    this.socket.on('sessionConfigUpdated', (data: { sessionDurationMinutes: number }) => {
      if (data?.sessionDurationMinutes) {
        try {
          localStorage.setItem("session_duration_minutes", String(data.sessionDurationMinutes));
        } catch {}
        const currentSession = useAuthStore.getState().session;
        if (currentSession) {
          useAuthStore.getState().setSession({
            ...currentSession,
            sessionDurationMinutes: data.sessionDurationMinutes,
          });
        }
      }
    });
  }


  public on(event: string, callback: (...args: any[]) => void) {
    this.socket?.on(event, callback);
  }

  public off(event: string, callback: (...args: any[]) => void) {
    this.socket?.off(event, callback);
  }

  public disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.isConnecting = false;
  }
}


export const socketService = new SocketService();
