import { Injectable, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { PeerService } from './peer.service';

@Injectable({ providedIn: 'root' })
export class ScreenShareService {
  private readonly peer = inject(PeerService);
  private readonly senders = new Map<string, RTCRtpSender>();
  private readonly stateSubject = new BehaviorSubject<boolean>(false);
  readonly sharing$ = this.stateSubject.asObservable();

  private localStream?: MediaStream;

  get sharing() {
    return this.stateSubject.value;
  }

  async start(): Promise<MediaStream> {
    if (this.sharing) return this.localStream!;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('مرورگر شما از اشتراک صفحه پشتیبانی نمی‌کند');
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    this.setStream(stream);
    return stream;
  }

  /** برای shareTab که خودش getDisplayMedia را با تنظیمات دلخواه صدا می‌زند */
  setStream(stream: MediaStream) {
    this.localStream = stream;
    this.stateSubject.next(true);

    const videoTrack = stream.getVideoTracks()[0];
    videoTrack?.addEventListener('ended', () => this.stop());

    this.peer.forEachPeer((pc, id) => {
      this.senders.set(id, pc.addTrack(videoTrack, stream));
    });
    this.peer.broadcast({ kind: 'screen-state', sharing: true });
  }

  stop() {
    if (!this.sharing) return;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = undefined;
    this.peer.forEachPeer((pc, id) => {
      const sender = this.senders.get(id);
      if (sender) {
        try {
          pc.removeTrack(sender);
        } catch {
          /* ignore */
        }
      }
      this.senders.delete(id);
    });
    this.stateSubject.next(false);
    this.peer.broadcast({ kind: 'screen-state', sharing: false });
  }
}
