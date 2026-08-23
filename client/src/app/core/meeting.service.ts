import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { SignalingService } from './signaling.service';

export interface HandRaised {
  userId: string;
  name: string;
}

@Injectable({ providedIn: 'root' })
export class MeetingService {
  private readonly signaling = inject(SignalingService);

  private myId = '';

  private readonly lockedSubject = new BehaviorSubject<boolean>(false);
  private readonly isHostSubject = new BehaviorSubject<boolean>(false);
  private readonly handsSubject = new BehaviorSubject<Map<string, HandRaised>>(new Map());
  private readonly endedSubject = new Subject<void>();
  private readonly deniedSubject = new Subject<string>();
  private readonly muteAllRequestSubject = new Subject<void>();

  readonly locked$ = this.lockedSubject.asObservable();
  readonly isHost$ = this.isHostSubject.asObservable();
  readonly hands$ = this.handsSubject.asObservable();
  readonly ended$ = this.endedSubject.asObservable();
  readonly denied$ = this.deniedSubject.asObservable();
  readonly muteAllRequest$ = this.muteAllRequestSubject.asObservable();

  constructor() {
    this.signaling.messages$.subscribe((msg) => this.handle(msg));
  }

  get isHost() {
    return this.isHostSubject.value;
  }

  get locked() {
    return this.lockedSubject.value;
  }

  private handle(msg: any) {
    switch (msg.type) {
      case 'joined': {
        this.myId = msg.user.id;
        this.isHostSubject.next(!!msg.host && msg.host === msg.user.id);
        this.lockedSubject.next(!!msg.locked);
        break;
      }
      case 'room-locked': {
        this.lockedSubject.next(!!msg.locked);
        break;
      }
      case 'host-changed': {
        const myId = this.myId;
        this.isHostSubject.next(msg.host === myId);
        break;
      }
      case 'join-denied': {
        this.deniedSubject.next(msg.reason ?? 'locked');
        break;
      }
      case 'broadcast': {
        const p = msg.payload;
        if (!p || typeof p.kind !== 'string') return;
        switch (p.kind) {
          case 'mute-all': {
            this.muteAllRequestSubject.next();
            break;
          }
          case 'raise-hand': {
            this.updateHand(msg);
            break;
          }
          case 'end-meeting': {
            this.endedSubject.next();
            break;
          }
        }
      }
    }
  }

  private updateHand(msg: any) {
    const hands = new Map(this.handsSubject.value);
    if (msg.payload.on) {
      hands.set(msg.from, { userId: msg.from, name: msg.fromName ?? 'کاربر' });
    } else {
      hands.delete(msg.from);
    }
    this.handsSubject.next(hands);
  }

  /* ---- اقدامات ---- */

  lock(locked: boolean) {
    this.signaling.send({ type: 'lock', locked });
  }

  /** سکوت همه کاربران (فقط میزبان) */
  muteAll() {
    this.signaling.send({ type: 'broadcast', payload: { kind: 'mute-all' } });
  }

  /** دست بلند / پایین (همه) */
  raiseHand(on: boolean, name: string) {
    this.signaling.send({ type: 'broadcast', payload: { kind: 'raise-hand', on, name } });
  }

  /** پایان جلسه برای همه (فقط میزبان) */
  endMeeting() {
    this.signaling.send({ type: 'broadcast', payload: { kind: 'end-meeting' } });
  }

  reset() {
    this.lockedSubject.next(false);
    this.isHostSubject.next(false);
    this.handsSubject.next(new Map());
  }
}
