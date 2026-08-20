import { Injectable, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { PeerService } from './peer.service';
import { ChatEntry, uid } from '../models/models';

@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly peer = inject(PeerService);
  private readonly messagesSubject = new Subject<ChatEntry>();
  readonly messages$ = this.messagesSubject.asObservable();
  messages: ChatEntry[] = [];

  constructor() {
    this.peer.messages$.subscribe(({ from, fromName, msg }) => {
      if (msg.kind === 'chat') {
        if (msg.to && msg.to !== this.peer.myId && msg.to !== 'all') return;
        const entry: ChatEntry = {
          id: uid(),
          from,
          fromName,
          text: msg.text,
          time: new Date(),
          to: msg.to,
        };
        this.messages.push(entry);
        this.messagesSubject.next(entry);
      } else if (msg.kind === 'sticker') {
        if (msg.to && msg.to !== this.peer.myId && msg.to !== 'all') return;
        const entry: ChatEntry = {
          id: uid(),
          from,
          fromName,
          text: '',
          emoji: msg.emoji,
          time: new Date(),
          to: msg.to,
        };
        this.messages.push(entry);
        this.messagesSubject.next(entry);
      } else if (msg.kind === 'reaction') {
        this.addReaction(msg.msgId, msg.emoji, from);
      }
    });
  }

  send(text: string, to?: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.peer.sendTo({ kind: 'chat', text: trimmed, to: to ?? 'all' }, to);
    const entry: ChatEntry = {
      id: uid(),
      from: this.peer.myId,
      fromName: this.peer.myName || 'من',
      text: trimmed,
      time: new Date(),
      self: true,
      to: to ?? 'all',
    };
    this.messages.push(entry);
    this.messagesSubject.next(entry);
  }

  sendSticker(emoji: string, to?: string) {
    if (!emoji) return;
    this.peer.sendTo({ kind: 'sticker', emoji, to: to ?? 'all' }, to);
    const entry: ChatEntry = {
      id: uid(),
      from: this.peer.myId,
      fromName: this.peer.myName || 'من',
      text: '',
      emoji,
      time: new Date(),
      self: true,
      to: to ?? 'all',
    };
    this.messages.push(entry);
    this.messagesSubject.next(entry);
  }

  react(msgId: string, emoji: string) {
    this.peer.broadcast({ kind: 'reaction', msgId, emoji });
    this.addReaction(msgId, emoji, this.peer.myId);
  }

  private addReaction(msgId: string, emoji: string, userId: string) {
    const entry = this.messages.find((m) => m.id === msgId);
    if (!entry) return;
    entry.reactions = entry.reactions ?? {};
    const users = entry.reactions[emoji] ?? [];
    if (!users.includes(userId)) users.push(userId);
    entry.reactions[emoji] = users;
    this.messagesSubject.next(entry);
  }

  reset() {
    this.messages = [];
  }
}
