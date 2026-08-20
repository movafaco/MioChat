import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { uid } from '../models/models';

export interface MyInfo {
  id: string;
  name: string;
  room: string;
}

export interface SignalingState {
  connected: boolean;
  error?: string;
}

@Injectable({ providedIn: 'root' })
export class SignalingService {
  private ws?: WebSocket;
  private connected = false;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private reconnectAttempts = 0;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private readonly heartbeatInterval = 15000;
  private readonly maxReconnectAttempts = 8;

  private readonly messagesSubject = new Subject<any>();
  private readonly stateSubject = new Subject<SignalingState>();

  readonly messages$ = this.messagesSubject.asObservable();
  readonly state$ = this.stateSubject.asObservable();

  connect(url: string, name: string, room: string): Promise<MyInfo> {
    return new Promise<MyInfo>((resolve, reject) => {
      this.disconnect();
      this.reconnectAttempts = 0;
      this.open(url, name, room, resolve, reject);
    });
  }

  private open(
    url: string,
    name: string,
    room: string,
    resolve: (info: MyInfo) => void,
    reject: (err: Error) => void
  ) {
    let ws: WebSocket;
    try {
      const wsUrl = new URL(url, location.origin);
      wsUrl.searchParams.set('room', room);
      ws = new WebSocket(wsUrl.toString());
    } catch (e) {
      reject(e as Error);
      return;
    }
    this.ws = ws;
    let joined = false;

    ws.onopen = () => {
      this.connected = true;
      this.reconnectAttempts = 0;
      this.stateSubject.next({ connected: true });
      this.send({ type: 'join', room, name, userId: this.clientId() });
      this.startHeartbeat();
    };

    ws.onmessage = (e) => {
      let msg: any;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'pong') {
        return;
      }
      if (msg.type === 'joined') {
        joined = true;
        resolve({ id: msg.user.id, name: msg.user.name, room: msg.room });
      }
      this.messagesSubject.next(msg);
    };

    ws.onerror = () => {
      if (!joined) {
        this.connected = false;
        this.stateSubject.next({ connected: false, error: 'اتصال به سرور سیگنالینگ برقرار نشد' });
        reject(new Error('اتصال به سرور سیگنالینگ برقرار نشد'));
      }
    };

    ws.onclose = () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.stopHeartbeat();
      this.stateSubject.next({ connected: false });
      if (wasConnected) {
        this.scheduleReconnect(url, name, room);
      }
    };
  }

  private scheduleReconnect(url: string, name: string, room: string) {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) return;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 15000);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.open(url, name, room, () => {}, () => {});
    }, delay);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, this.heartbeatInterval);
  }

  /** شناسه پایدار کلاینت؛ با رفرش صفحه همان id حفظ می‌شود تا رکورد تکراری ساخته نشود */
  private clientId(): string {
    const key = 'rtc-client-id';
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = uid();
      sessionStorage.setItem(key, id);
    }
    return id;
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
  }

  send(msg: any) {
    if (this.ws && this.connected && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  disconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.stopHeartbeat();
    if (this.ws) {
      this.ws.close();
      this.ws = undefined;
    }
    this.connected = false;
  }
}
