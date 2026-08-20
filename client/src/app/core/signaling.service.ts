import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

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

  private readonly messagesSubject = new Subject<any>();
  private readonly stateSubject = new Subject<SignalingState>();

  readonly messages$ = this.messagesSubject.asObservable();
  readonly state$ = this.stateSubject.asObservable();

  connect(url: string, name: string, room: string): Promise<MyInfo> {
    return new Promise<MyInfo>((resolve, reject) => {
      this.disconnect();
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

      ws.onopen = () => {
        this.connected = true;
        this.stateSubject.next({ connected: true });
        this.send({ type: 'join', room, name });
      };

      ws.onmessage = (e) => {
        let msg: any;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (msg.type === 'joined') {
          resolve({ id: msg.user.id, name: msg.user.name, room: msg.room });
        }
        this.messagesSubject.next(msg);
      };

      ws.onerror = () => {
        this.connected = false;
        this.stateSubject.next({ connected: false, error: 'اتصال به سرور سیگنالینگ برقرار نشد' });
      };

      ws.onclose = () => {
        this.connected = false;
        this.stateSubject.next({ connected: false });
      };
    });
  }

  send(msg: any) {
    if (this.ws && this.connected && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = undefined;
    }
    this.connected = false;
  }
}
