import { Injectable, inject, NgZone } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { SignalingService } from './signaling.service';
import { UserInfo, DcMessage } from '../models/models';
import { environment } from '../../environments/environment';

export interface IncomingMessage {
  from: string;
  fromName: string;
  msg: DcMessage;
}

interface PeerMeta {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  isPolite: boolean;
}

@Injectable({ providedIn: 'root' })
export class PeerService {
  private readonly signaling = inject(SignalingService);
  private readonly zone = inject(NgZone);

  private peers = new Map<string, PeerMeta>();
  private channels = new Map<string, RTCDataChannel>();
  private users = new Map<string, UserInfo>();

  myId = '';
  myName = '';
  room = '';

  private readonly messagesSubject = new Subject<IncomingMessage>();
  private readonly statesSubject = new BehaviorSubject<Map<string, string>>(new Map());
  private readonly streamsSubject = new Subject<{ peerId: string; stream: MediaStream }>();
  private readonly usersSubject = new BehaviorSubject<UserInfo[]>([]);

  readonly messages$ = this.messagesSubject.asObservable();
  readonly peerStates$ = this.statesSubject.asObservable();
  readonly streams$ = this.streamsSubject.asObservable();
  readonly users$ = this.usersSubject.asObservable();

  private readonly iceConfig: RTCConfiguration = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      ...(environment.turn?.urls
        ? [
            {
              urls: environment.turn.urls,
              username: environment.turn.username,
              credential: environment.turn.credential,
            } as RTCIceServer,
          ]
        : []),
    ],
  };

  constructor() {
    this.signaling.messages$.subscribe((msg) => this.handleSignaling(msg));
    if (typeof window !== 'undefined') {
      (window as any).rtcDebug = () => this.debugState();
    }
  }

  /** وضعیت اتصال برای عیب‌یابی (در تست E2E استفاده می‌شود) */
  private debugState() {
    return {
      states: [...this.statesSubject.value.entries()],
      peers: [...this.peers.entries()].map(([id, meta]) => ({
        id,
        name: this.users.get(id)?.name,
        connectionState: meta.pc.connectionState,
        iceConnectionState: meta.pc.iceConnectionState,
        iceGatheringState: meta.pc.iceGatheringState,
        signalingState: meta.pc.signalingState,
      })),
    };
  }

  private handleSignaling(msg: any) {
    switch (msg.type) {
      case 'joined': {
        this.myId = msg.user.id;
        this.myName = msg.user.name;
        this.room = msg.room;
        for (const u of msg.users) {
          this.users.set(u.id, { ...u, online: true });
          if (u.id !== this.myId) this.ensurePeer(u.id, u.name);
        }
        this.emitUsers();
        break;
      }
      case 'user-joined': {
        this.users.set(msg.user.id, { ...msg.user, online: true, lastSeen: Date.now() });
        this.ensurePeer(msg.user.id, msg.user.name);
        this.emitUsers();
        break;
      }
      case 'user-left': {
        this.removePeer(msg.user);
        const u = this.users.get(msg.user);
        if (u) {
          u.online = false;
          u.lastSeen = msg.at ?? Date.now();
        }
        this.emitUsers();
        break;
      }
      case 'presence': {
        const u = this.users.get(msg.user);
        if (u) {
          u.online = Boolean(msg.online);
          u.lastSeen = msg.at ?? Date.now();
          this.emitUsers();
        }
        break;
      }
      case 'offer': {
        this.ensurePeer(msg.from, msg.fromName);
        const meta = this.peers.get(msg.from)!;
        const offerCollision = meta.makingOffer || meta.pc.signalingState !== 'stable';
        meta.ignoreOffer = !meta.isPolite && offerCollision;
        if (meta.ignoreOffer) return;
        meta.isSettingRemoteAnswerPending = true;
        meta.pc
          .setRemoteDescription(msg.sdp as RTCSessionDescriptionInit)
          .then(() => meta.pc.createAnswer())
          .then((answer) => meta.pc.setLocalDescription(answer))
          .then(() => this.sendSignal('answer', msg.from, { sdp: meta.pc.localDescription }))
          .catch((err) => console.error('offer error', err))
          .finally(() => {
            meta.isSettingRemoteAnswerPending = false;
          });
        break;
      }
      case 'answer': {
        const meta = this.peers.get(msg.from);
        if (!meta) return;
        meta.isSettingRemoteAnswerPending = false;
        if (meta.pc.signalingState === 'stable') return;
        meta.pc.setRemoteDescription(msg.sdp as RTCSessionDescriptionInit).catch((err) => console.error(err));
        break;
      }
      case 'ice': {
        const meta = this.peers.get(msg.from);
        if (!meta || !msg.candidate) return;
        meta.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch((err) => console.error(err));
        break;
      }
    }
  }

  /** یک peer با perfect negotiation بساز؛ طرف با id کوچک‌تر دیتاچنل را می‌سازد */
  private ensurePeer(id: string, name: string) {
    if (this.peers.has(id)) return;
    const pc = new RTCPeerConnection(this.iceConfig);
    const meta: PeerMeta = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      isPolite: this.myId > id,
    };
    this.peers.set(id, meta);
    this.users.set(id, { id, name, online: true, lastSeen: Date.now() });

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendSignal('ice', id, { candidate: e.candidate.toJSON() });
      }
    };
    pc.ontrack = (e) => {
      this.zone.run(() => {
        const stream = e.streams[0];
        if (stream) this.streamsSubject.next({ peerId: id, stream });
      });
    };
    pc.onconnectionstatechange = () => {
      this.zone.run(() => this.updateState(id));
    };
    pc.ondatachannel = (e) => this.zone.run(() => this.setupChannel(id, e.channel));
    pc.onnegotiationneeded = () => this.zone.run(() => this.negotiate(id));

    // فقط طرف با id کوچک‌تر دیتاچنل را می‌سازد؛ offer اولیه توسط negotiationneeded ارسال می‌شود
    if (this.myId < id) {
      const ch = pc.createDataChannel('rtc-chat', { ordered: true });
      this.setupChannel(id, ch);
    }
  }

  /** perfect negotiation: offer فقط وقتی stable است و درگیر offer دیگری نیستیم */
  private async negotiate(id: string) {
    const meta = this.peers.get(id);
    if (!meta) return;
    if (meta.pc.signalingState !== 'stable' || meta.makingOffer) return;
    try {
      meta.makingOffer = true;
      await meta.pc.setLocalDescription();
      if (meta.pc.localDescription?.type === 'offer') {
        this.sendSignal('offer', id, { sdp: meta.pc.localDescription });
      }
    } catch (err) {
      console.error('negotiation error', err);
    } finally {
      meta.makingOffer = false;
    }
  }

  private setupChannel(id: string, ch: RTCDataChannel) {
    this.channels.set(id, ch);
    ch.onmessage = (e) => {
      this.zone.run(() => {
        try {
          const msg = JSON.parse(e.data) as DcMessage;
          const name = this.users.get(id)?.name ?? 'کاربر';
          this.messagesSubject.next({ from: id, fromName: name, msg });
        } catch {
          /* ignore malformed */
        }
      });
    };
    ch.onopen = () => this.zone.run(() => this.updateState(id));
    ch.onclose = () =>
      this.zone.run(() => {
        this.channels.delete(id);
        this.updateState(id);
      });
  }

  private updateState(id: string) {
    const meta = this.peers.get(id);
    if (!meta) return;
    const states = new Map(this.statesSubject.value);
    states.set(id, meta.pc.connectionState);
    this.statesSubject.next(states);
  }

  private emitUsers() {
    this.usersSubject.next([...this.users.values()]);
  }

  private removePeer(id: string) {
    this.channels.delete(id);
    const meta = this.peers.get(id);
    if (meta) {
      meta.pc.close();
      this.peers.delete(id);
    }
    const states = new Map(this.statesSubject.value);
    states.delete(id);
    this.statesSubject.next(states);
  }

  private sendSignal(type: string, to: string, payload: any) {
    this.signaling.send({ type, to, room: this.room, payload });
  }

  /** ارسال پیام به همه اتصال‌های باز */
  broadcast(payload: DcMessage) {
    for (const [, ch] of this.channels) {
      if (ch.readyState === 'open') ch.send(JSON.stringify(payload));
    }
  }

  /** ارسال پیام به یک کاربر خاص (targetId) یا همه */
  sendTo(payload: DcMessage, targetId?: string) {
    if (targetId) {
      const ch = this.channels.get(targetId);
      if (ch && ch.readyState === 'open') ch.send(JSON.stringify(payload));
    } else {
      this.broadcast(payload);
    }
  }

  channelOpen(targetId?: string): boolean {
    if (targetId) {
      return this.channels.get(targetId)?.readyState === 'open';
    }
    return this.channels.size > 0 && [...this.channels.values()].every((c) => c.readyState === 'open');
  }

  forEachPeer(cb: (pc: RTCPeerConnection, id: string) => void) {
    for (const [id, meta] of this.peers) {
      cb(meta.pc, id);
    }
  }

  leave() {
    this.signaling.send({ type: 'leave' });
    for (const meta of this.peers.values()) meta.pc.close();
    this.peers.clear();
    this.channels.clear();
    this.users.clear();
    this.statesSubject.next(new Map());
    this.usersSubject.next([]);
    this.myId = '';
    this.room = '';
  }
}
