import { Injectable, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { PeerService } from './peer.service';
import { ChatEntry } from '../models/models';

@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly peer = inject(PeerService);
  private readonly messagesSubject = new Subject<ChatEntry>();
  readonly messages$ = this.messagesSubject.asObservable();
  messages: ChatEntry[] = [];

  constructor() {
    this.peer.messages$.subscribe(({ from, fromName, msg }) => {
      if (msg.kind === 'chat') {
        const entry: ChatEntry = { from, fromName, text: msg.text, time: new Date() };
        this.messages.push(entry);
        this.messagesSubject.next(entry);
      }
    });
  }

  send(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.peer.broadcast({ kind: 'chat', text: trimmed });
    const entry: ChatEntry = {
      from: this.peer.myId,
      fromName: this.peer.myName || 'من',
      text: trimmed,
      time: new Date(),
      self: true,
    };
    this.messages.push(entry);
    this.messagesSubject.next(entry);
  }

  reset() {
    this.messages = [];
  }
}
