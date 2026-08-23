import { Directive, ElementRef, Input, OnChanges, Component, OnInit, OnDestroy, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Subscription, combineLatest } from 'rxjs';
import { SignalingService } from '../core/signaling.service';
import { PeerService } from '../core/peer.service';
import { ChatService } from '../core/chat.service';
import { FileTransferService } from '../core/file-transfer.service';
import { ScreenShareService } from '../core/screen-share.service';
import { CallService, CallerInfo, CallStatus } from '../core/call.service';
import { ThemeService } from '../core/theme.service';
import { WhiteboardService } from '../core/whiteboard.service';
import { MeetingService, HandRaised } from '../core/meeting.service';
import { ChatEntry, Transfer, UserInfo, WbAction, uid } from '../models/models';

@Directive({ selector: 'video[srcObject]', standalone: true })
export class VideoSrcDirective implements OnChanges {
  @Input() srcObject?: MediaStream;
  constructor(private readonly el: ElementRef<HTMLVideoElement>) {}
  ngOnChanges() {
    this.el.nativeElement.srcObject = this.srcObject ?? null;
  }
}

interface RoomUser extends UserInfo {
  state: string;
}

interface RemoteVideo {
  peerId: string;
  name: string;
  stream: MediaStream;
}

const STICKERS = ['😀', '😂', '😍', '😎', '🥳', '😢', '😡', '👍', '👎', '🎉', '❤️', '🔥'];
const ACCENTS = ['#e94560', '#22c55e', '#3b82f6', '#f59e0b', '#a855f7', '#14b8a6'];

@Component({
  selector: 'app-room',
  standalone: true,
  imports: [CommonModule, FormsModule, VideoSrcDirective],
  templateUrl: './room.component.html',
  styleUrl: './room.component.css',
})
export class RoomComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly signaling = inject(SignalingService);
  private readonly peer = inject(PeerService);
  private readonly chat = inject(ChatService);
  private readonly fileTransfer = inject(FileTransferService);
  readonly screenShare = inject(ScreenShareService);
  readonly call = inject(CallService);
  readonly theme = inject(ThemeService);
  readonly meeting = inject(MeetingService);
  private readonly whiteboard = inject(WhiteboardService);

  name = '';
  room = '';
  server = '';
  connected = false;
  connecting = true;
  error = '';

  users: RoomUser[] = [];
  messages: ChatEntry[] = [];
  text = '';
  transfers: Transfer[] = [];
  remoteVideos: RemoteVideo[] = [];
  localScreenStream: MediaStream | null = null;
  fileTo = 'all';
  selectedFile: File | null = null;
  chatTarget = 'all';
  showStickers = false;
  stickerList = STICKERS;
  accentList = ACCENTS;
  lastTyping: Record<string, number> = {};

  callStatus: CallStatus = 'idle';
  caller: CallerInfo | null = null;
  localCallStream: MediaStream | null = null;
  remoteCallStream: MediaStream | null = null;
  callError = '';
  micMuted = false;
  audioBoost = false;

  remoteSharing = false;
  enlargedVideo: RemoteVideo | null = null;

  roomLocked = false;
  isHost = false;
  handRaised = false;
  hands: HandRaised[] = [];

  wbOpen = false;
  wbColor = '#e94560';
  wbWidth = 4;

  private subs: Subscription[] = [];

  async ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.name = q.get('name') ?? '';
    this.room = q.get('room') ?? '';
    this.server = q.get('server') ?? '';

    if (!this.name || !this.room) {
      this.router.navigate(['/']);
      return;
    }

    this.subs.push(
      this.signaling.state$.subscribe((s) => {
        this.connected = s.connected;
        if (s.error) this.error = s.error;
      })
    );
    this.subs.push(
      combineLatest([this.peer.users$, this.peer.peerStates$]).subscribe(([users, states]) => {
        this.users = users
          .filter((u) => u.id !== this.peer.myId)
          .map((u) => ({ id: u.id, name: u.name, state: states.get(u.id) ?? 'new', online: u.online, lastSeen: u.lastSeen }));
      })
    );
    this.subs.push(
      this.chat.messages$.subscribe(() => {
        this.messages = this.filteredMessages();
        setTimeout(() => {
          const el = document.getElementById('messages');
          if (el) el.scrollTop = el.scrollHeight;
        });
      })
    );
    this.subs.push(this.fileTransfer.transfers$.subscribe((t) => (this.transfers = t)));
    this.subs.push(
      this.peer.streams$.subscribe(({ peerId, stream }) => {
        this.upsertRemoteVideo(peerId, stream);
      })
    );
    this.subs.push(
      this.peer.messages$.subscribe(({ from, fromName, msg }) => {
        if (msg.kind === 'screen-state' && !msg.sharing) {
          this.remoteVideos = this.remoteVideos.filter((v) => v.peerId !== from);
        }
        if (msg.kind === 'screen-state' && msg.sharing) {
          this.ensureUser(from, fromName);
        }
      })
    );
    this.subs.push(
      this.screenShare.sharing$.subscribe((s) => {
        if (!s) this.localScreenStream = null;
      })
    );
    this.subs.push(
      this.screenShare.remoteSharing$.subscribe((r) => {
        this.remoteSharing = r;
      })
    );
    this.subs.push(
      this.call.status$.subscribe((s) => {
        this.callStatus = s;
      })
    );
    this.subs.push(
      this.call.info$.subscribe((c) => {
        this.caller = c;
      })
    );
    this.subs.push(this.call.local$.subscribe((s) => (this.localCallStream = s)));
    this.subs.push(this.call.remote$.subscribe((s) => (this.remoteCallStream = s)));
    this.subs.push(
      this.call.error$.subscribe((e) => {
        this.error = e;
      })
    );
    this.subs.push(this.call.muted$.subscribe((m) => (this.micMuted = m)));
    this.subs.push(this.call.boost$.subscribe((b) => (this.audioBoost = b)));
    this.subs.push(this.theme.theme$.subscribe());
    this.subs.push(this.theme.accent$.subscribe());
    this.subs.push(this.whiteboard.actions$.subscribe((a) => this.applyWbAction(a)));
    this.subs.push(
      this.meeting.locked$.subscribe((l) => {
        this.roomLocked = l;
      })
    );
    this.subs.push(
      this.meeting.isHost$.subscribe((h) => {
        this.isHost = h;
      })
    );
    this.subs.push(
      this.meeting.hands$.subscribe((hands) => {
        this.hands = [...hands.values()];
      })
    );
    this.subs.push(
      this.meeting.ended$.subscribe(() => {
        this.error = 'میزبان جلسه را پایان داد.';
        setTimeout(() => {
          this.screenShare.stop();
          this.call.hangup();
          this.peer.leave();
          this.signaling.disconnect();
          this.router.navigate(['/']);
        }, 1500);
      })
    );
    this.subs.push(
      this.meeting.denied$.subscribe(() => {
        this.error = 'اتاق قفل است و ورود شما رد شد.';
        setTimeout(() => {
          this.signaling.disconnect();
          this.router.navigate(['/']);
        }, 1500);
      })
    );
    this.subs.push(
      this.meeting.muteAllRequest$.subscribe(() => {
        if (this.call.status === 'active' && !this.micMuted) {
          this.call.toggleMute();
        }
      })
    );

    await this.connect();
  }

  private async connect() {
    this.connecting = true;
    try {
      await this.signaling.connect(this.server, this.name, this.room);
    } catch (e) {
      this.error = (e as Error).message || 'خطا در اتصال';
    } finally {
      this.connecting = false;
    }
  }

  private upsertRemoteVideo(peerId: string, stream: MediaStream) {
    const found = this.remoteVideos.find((v) => v.peerId === peerId);
    if (found) {
      found.stream = stream;
    } else {
      const u = this.users.find((u) => u.id === peerId);
      this.remoteVideos.push({ peerId, name: u?.name ?? 'کاربر', stream });
    }
  }

  private ensureUser(id: string, name: string) {
    if (!this.users.find((u) => u.id === id)) {
      this.users.push({ id, name, state: 'connected', online: true });
    }
  }

  private filteredMessages(): ChatEntry[] {
    return this.chat.messages.filter((m) => {
      if (this.chatTarget === 'all') return !m.to || m.to === 'all' || m.from === this.peer.myId || m.self;
      return (
        (m.to === this.chatTarget && m.from === this.peer.myId) ||
        (m.to === this.peer.myId && m.from === this.chatTarget)
      );
    });
  }

  onChatTargetChange() {
    this.messages = this.filteredMessages();
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    this.selectedFile = input.files?.[0] ?? null;
  }

  sendFile() {
    if (!this.selectedFile) return;
    this.fileTransfer.sendFile(this.selectedFile, this.fileTo === 'all' ? undefined : this.fileTo);
    this.selectedFile = null;
    const input = document.getElementById('file-input') as HTMLInputElement | null;
    if (input) input.value = '';
  }

  send() {
    const target = this.chatTarget === 'all' ? undefined : this.chatTarget;
    this.chat.send(this.text, target);
    this.text = '';
  }

  sendSticker(emoji: string) {
    const target = this.chatTarget === 'all' ? undefined : this.chatTarget;
    this.chat.sendSticker(emoji, target);
    this.showStickers = false;
  }

  react(msgId: string, emoji: string) {
    this.chat.react(msgId, emoji);
  }

  reactionKeys(m: ChatEntry): string[] {
    return Object.keys(m.reactions ?? {});
  }

  isTargetOnline(): boolean {
    const u = this.users.find((x) => x.id === this.chatTarget);
    return u?.online ?? false;
  }

  lastSeenLabel(u: RoomUser): string {
    if (u.online) return 'آنلاین';
    if (u.lastSeen) {
      const d = new Date(u.lastSeen);
      return `آخرین بازدید ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    return 'آفلاین';
  }

  async toggleScreen() {
    this.error = '';
    if (this.screenShare.sharing) {
      this.screenShare.stop();
      return;
    }
    if (this.remoteSharing) {
      this.error = 'کاربر دیگری در حال اشتراک صفحه است؛ تا پایان اشتراک او صبر کنید.';
      return;
    }
    try {
      this.localScreenStream = await this.screenShare.start();
    } catch (e) {
      this.error = (e as Error).message || 'برای اشتراک صفحه به HTTPS یا localhost نیاز است (سرور را با --ssl اجرا کنید).';
    }
  }

  async shareTab() {
    this.error = '';
    if (this.screenShare.sharing) {
      this.screenShare.stop();
      return;
    }
    if (this.remoteSharing) {
      this.error = 'کاربر دیگری در حال اشتراک صفحه است؛ تا پایان اشتراک او صبر کنید.';
      return;
    }
    try {
      const stream = await (navigator.mediaDevices as any).getDisplayMedia({
        video: true,
        audio: { echoCancellation: true, noiseSuppression: true },
        preferCurrentTab: true,
      });
      this.localScreenStream = stream;
      this.screenShare.setStream(stream);
    } catch {
      this.error = 'انتخاب تب لغو شد یا پشتیبانی نمی‌شود.';
    }
  }

  enlargeVideo(v: RemoteVideo) {
    this.enlargedVideo = v;
  }

  closeEnlarged() {
    this.enlargedVideo = null;
  }

  startCall(target: RoomUser, mode: 'audio' | 'video') {
    this.error = '';
    this.callError = '';
    if (!target || target.id === this.peer.myId) return;
    this.call.call({ id: target.id, name: target.name }, mode).catch(() => {
      this.error = 'خطا در شروع تماس';
    });
  }

  acceptCall() {
    this.callError = '';
    this.call.accept();
  }

  rejectCall() {
    this.callError = '';
    this.call.reject();
  }

  hangupCall() {
    this.callError = '';
    this.call.hangup();
  }

  toggleMute() {
    this.call.toggleMute();
  }

  toggleBoost() {
    this.call.toggleBoost();
  }

  callBusy() {
    return this.callStatus !== 'idle';
  }

  toggleLock() {
    this.meeting.lock(!this.roomLocked);
  }

  muteAll() {
    this.meeting.muteAll();
    if (this.call.status === 'active' && !this.micMuted) {
      this.call.toggleMute();
    }
  }

  toggleHand() {
    this.handRaised = !this.handRaised;
    this.meeting.raiseHand(this.handRaised, this.name);
  }

  endMeeting() {
    this.meeting.endMeeting();
  }

  copyInviteLink() {
    const url = new URL(location.origin);
    url.searchParams.set('room', this.room);
    url.searchParams.set('server', this.server);
    navigator.clipboard?.writeText(url.toString()).then(
      () => {
        this.error = '';
        this.error = '';
        const hint = document.getElementById('invite-hint');
        if (hint) hint.textContent = 'لینک دعوت کپی شد ✅';
      },
      () => {}
    );
  }

  openWb() {
    this.wbOpen = true;
    setTimeout(() => this.initWb(), 50);
  }

  closeWb() {
    this.wbOpen = false;
  }

  /* وایت‌برد */
  private wbCanvas?: HTMLCanvasElement;
  private wbCtx?: CanvasRenderingContext2D;
  private wbDrawing = false;
  private wbLast?: { x: number; y: number };

  private initWb() {
    const c = document.getElementById('wb-canvas') as HTMLCanvasElement | null;
    if (!c) return;
    this.wbCanvas = c;
    this.wbCtx = c.getContext('2d')!;
    this.resizeWb();
  }

  private resizeWb() {
    if (!this.wbCanvas) return;
    const rect = this.wbCanvas.getBoundingClientRect();
    const img = new Image();
    img.onload = () => {
      this.wbCtx?.drawImage(img, 0, 0, rect.width, rect.height);
    };
    const snap = this.wbCanvas.dataset['snapshot'];
    if (snap) img.src = snap;
    this.wbCanvas.width = rect.width;
    this.wbCanvas.height = rect.height;
    this.wbCtx!.fillStyle = '#fff';
    this.wbCtx!.fillRect(0, 0, rect.width, rect.height);
  }

  wbPointerDown(e: PointerEvent) {
    if (!this.wbCanvas) return;
    this.wbCanvas.setPointerCapture(e.pointerId);
    this.wbDrawing = true;
    const p = this.wbPoint(e);
    this.wbLast = p;
  }

  wbPointerMove(e: PointerEvent) {
    if (!this.wbDrawing || !this.wbCtx || !this.wbLast) return;
    const p = this.wbPoint(e);
    this.wbCtx.strokeStyle = this.wbColor;
    this.wbCtx.lineWidth = this.wbWidth;
    this.wbCtx.lineCap = 'round';
    this.wbCtx.lineJoin = 'round';
    this.wbCtx.beginPath();
    this.wbCtx.moveTo(this.wbLast.x, this.wbLast.y);
    this.wbCtx.lineTo(p.x, p.y);
    this.wbCtx.stroke();
    const action: WbAction = {
      type: 'draw',
      color: this.wbColor,
      width: this.wbWidth,
      points: [this.wbLast, p],
    };
    this.whiteboard.send(action);
    this.wbLast = p;
  }

  wbPointerUp(e: PointerEvent) {
    this.wbDrawing = false;
    this.wbLast = undefined;
  }

  private wbPoint(e: PointerEvent) {
    const rect = this.wbCanvas!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  wbClear() {
    const c = this.wbCanvas;
    if (c && this.wbCtx) {
      this.wbCtx.clearRect(0, 0, c.width, c.height);
      this.wbCtx.fillStyle = '#fff';
      this.wbCtx.fillRect(0, 0, c.width, c.height);
      this.whiteboard.send({ type: 'clear', color: '#fff', width: 1, points: [] });
    }
  }

  private applyWbAction(action: WbAction) {
    const c = this.wbCanvas;
    const ctx = this.wbCtx;
    if (!c || !ctx) return;
    if (action.type === 'clear') {
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      return;
    }
    if (action.points.length < 2) return;
    ctx.strokeStyle = action.color;
    ctx.lineWidth = action.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(action.points[0].x, action.points[0].y);
    for (let i = 1; i < action.points.length; i++) {
      ctx.lineTo(action.points[i].x, action.points[i].y);
    }
    ctx.stroke();
  }

  /* صدا به متن */
  recognition: any;

  startVoice() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      this.error = 'مرورگر شما از تبدیل صدا به متن پشتیبانی نمی‌کند.';
      return;
    }
    this.recognition = new SR();
    this.recognition.lang = 'fa-IR';
    this.recognition.interimResults = true;
    this.recognition.onresult = (e: any) => {
      let interim = '';
      let final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += t;
        else interim += t;
      }
      this.text = final || interim || this.text;
    };
    this.recognition.onend = () => (this.recognition = undefined);
    this.recognition.start();
  }

  stopVoice() {
    this.recognition?.stop?.();
    this.recognition = undefined;
  }

  leave() {
    this.screenShare.stop();
    this.call.hangup();
    this.peer.leave();
    this.signaling.disconnect();
    this.chat.reset();
    this.fileTransfer.clear();
    this.router.navigate(['/']);
  }

  ngOnDestroy() {
    this.subs.forEach((s) => s.unsubscribe());
    this.screenShare.stop();
    this.call.hangup();
    this.peer.leave();
    this.signaling.disconnect();
  }
}
