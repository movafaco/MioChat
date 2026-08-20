import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { SignalingService } from './signaling.service';
import { UserInfo, uid } from '../models/models';
import { environment } from '../../environments/environment';

export type CallMode = 'audio' | 'video';
export type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'active';

export interface CallerInfo {
  id: string;
  name: string;
  mode: CallMode;
}

@Injectable({ providedIn: 'root' })
export class CallService {
  private readonly signaling = inject(SignalingService);

  private readonly statusSubject = new BehaviorSubject<CallStatus>('idle');
  private readonly incomingSubject = new Subject<CallerInfo>();
  private readonly localSubject = new BehaviorSubject<MediaStream | null>(null);
  private readonly remoteSubject = new BehaviorSubject<MediaStream | null>(null);
  private readonly infoSubject = new BehaviorSubject<CallerInfo | null>(null);
  private readonly errorSubject = new Subject<string>();
  private readonly mutedSubject = new BehaviorSubject<boolean>(false);
  private readonly boostSubject = new BehaviorSubject<boolean>(false);

  readonly status$ = this.statusSubject.asObservable();
  readonly incoming$ = this.incomingSubject.asObservable();
  readonly local$ = this.localSubject.asObservable();
  readonly remote$ = this.remoteSubject.asObservable();
  readonly info$ = this.infoSubject.asObservable();
  readonly error$ = this.errorSubject.asObservable();
  readonly muted$ = this.mutedSubject.asObservable();
  readonly boost$ = this.boostSubject.asObservable();

  private pc?: RTCPeerConnection;
  private localStream?: MediaStream;
  private callId = '';
  private peerId = '';
  private peerName = '';
  private mode: CallMode = 'audio';
  private pendingCandidates: RTCIceCandidateInit[] = [];

  /** perfect negotiation flags */
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private isPolite = false;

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
    this.signaling.messages$.subscribe((msg) => this.handleSignal(msg));
  }

  get status() {
    return this.statusSubject.value;
  }

  get currentPeerId() {
    return this.peerId;
  }

  async call(target: UserInfo, mode: CallMode) {
    if (this.status !== 'idle') return;
    this.mode = mode;
    this.peerId = target.id;
    this.peerName = target.name;
    this.callId = uid();
    this.isPolite = false;
    this.statusSubject.next('outgoing');
    this.infoSubject.next({ id: target.id, name: target.name, mode });
    try {
      await this.acquireMedia();
    } catch {
      this.errorSubject.next('دسترسی به میکروفون/دوربین ممکن نیست');
      this.reset();
      return;
    }
    this.send({ kind: 'call-offer', callId: this.callId, mode, callerName: this.peerName });
  }

  async accept() {
    if (this.status !== 'incoming') return;
    this.statusSubject.next('active');
    this.isPolite = true;
    try {
      await this.acquireMedia();
    } catch {
      this.errorSubject.next('دسترسی به میکروفون/دوربین ممکن نیست');
      this.hangup();
      return;
    }
    this.createPeerConnection();
    this.send({ kind: 'call-accept', callId: this.callId });
  }

  reject() {
    if (this.status !== 'incoming') return;
    this.send({ kind: 'call-reject', callId: this.callId });
    this.reset();
  }

  hangup() {
    this.send({ kind: 'call-hangup', callId: this.callId });
    this.reset();
  }

  toggleMute() {
    const next = !this.mutedSubject.value;
    this.mutedSubject.next(next);
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => (t.enabled = !next));
    }
  }

  toggleBoost() {
    const next = !this.boostSubject.value;
    this.boostSubject.next(next);
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => {
        try {
          const settings = t.getSettings();
          (t as any).applyConstraints?.({ autoGainControl: next });
        } catch {
          /* ignore */
        }
      });
    }
  }

  private async acquireMedia() {
    this.stopTracks();
    const constraints: MediaStreamConstraints = {
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      ...(this.mode === 'video' ? { video: true } : {}),
    };
    this.localStream = await navigator.mediaDevices.getUserMedia(constraints);
    this.localSubject.next(this.localStream);
  }

  private createPeerConnection() {
    this.closePc();
    const pc = new RTCPeerConnection(this.iceConfig);
    this.pc = pc;
    this.pendingCandidates = [];
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ kind: 'call-ice', callId: this.callId, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (stream) this.remoteSubject.next(stream);
    };
    pc.onnegotiationneeded = () => {
      this.negotiate();
    };
  }

  private async negotiate() {
    if (!this.pc) return;
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      if (this.pc.localDescription?.type === 'offer') {
        this.send({ kind: 'call-sdp', callId: this.callId, sdp: this.pc.localDescription });
      }
    } catch (err) {
      console.error('negotiation error', err);
    } finally {
      this.makingOffer = false;
    }
  }

  private handleSignal(msg: any) {
    if (msg.type !== 'relay' || !msg.payload || typeof msg.payload.kind !== 'string') return;
    if (!msg.payload.kind.startsWith('call-')) return;
    const p = msg.payload;

    switch (p.kind) {
      case 'call-offer': {
        if (this.status !== 'idle') {
          this.send({ kind: 'call-busy', callId: p.callId });
          return;
        }
        this.callId = p.callId;
        this.peerId = msg.from;
        this.peerName = msg.fromName || 'کاربر';
        this.mode = p.mode === 'video' ? 'video' : 'audio';
        this.statusSubject.next('incoming');
        this.incomingSubject.next({ id: msg.from, name: this.peerName, mode: this.mode });
        break;
      }

      case 'call-accept': {
        if (p.callId !== this.callId) return;
        this.statusSubject.next('active');
        this.createPeerConnection();
        this.negotiate();
        break;
      }

      case 'call-reject': {
        if (p.callId !== this.callId) return;
        this.reset();
        break;
      }

      case 'call-busy': {
        if (p.callId !== this.callId) return;
        this.errorSubject.next('طرف مقابل در تماس دیگری است');
        this.reset();
        break;
      }

      case 'call-hangup': {
        if (p.callId !== this.callId) return;
        this.reset();
        break;
      }

      case 'call-sdp': {
        if (p.callId !== this.callId) return;
        this.handleSdp(p.sdp).catch((err) => console.error('sdp error', err));
        break;
      }

      case 'call-ice': {
        if (p.callId !== this.callId) return;
        if (!p.candidate) return;
        if (this.pc?.remoteDescription) {
          this.pc.addIceCandidate(new RTCIceCandidate(p.candidate)).catch(() => {});
        } else {
          this.pendingCandidates.push(p.candidate);
        }
        break;
      }
    }
  }

  private async handleSdp(sdp: RTCSessionDescriptionInit) {
    if (!this.pc) return;
    const pc = this.pc;
    const offerCollision = sdp.type === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
    this.ignoreOffer = !this.isPolite && offerCollision;
    if (this.ignoreOffer) return;

    this.isSettingRemoteAnswerPending = sdp.type === 'answer';
    await pc.setRemoteDescription(sdp);
    for (const c of this.pendingCandidates) {
      await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
    this.pendingCandidates = [];
    this.isSettingRemoteAnswerPending = false;

    if (sdp.type === 'offer') {
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.send({ kind: 'call-sdp', callId: this.callId, sdp: answer });
    }
  }

  private send(payload: any) {
    this.signaling.send({ type: 'relay', to: this.peerId, payload });
  }

  private stopTracks() {
    if (this.localStream) this.localStream.getTracks().forEach((t) => t.stop());
    this.localStream = undefined;
    this.localSubject.next(null);
    this.mutedSubject.next(false);
    this.boostSubject.next(false);
  }

  private closePc() {
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.close();
      this.pc = undefined;
    }
    this.pendingCandidates = [];
  }

  private reset() {
    this.stopTracks();
    this.closePc();
    this.remoteSubject.next(null);
    this.callId = '';
    this.peerId = '';
    this.peerName = '';
    this.mode = 'audio';
    this.statusSubject.next('idle');
    this.infoSubject.next(null);
  }
}
