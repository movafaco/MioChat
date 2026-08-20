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
import { ChatEntry, Transfer, UserInfo } from '../models/models';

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

  callStatus: CallStatus = 'idle';
  caller: CallerInfo | null = null;
  localCallStream: MediaStream | null = null;
  remoteCallStream: MediaStream | null = null;
  callError = '';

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
          .map((u) => ({ id: u.id, name: u.name, state: states.get(u.id) ?? 'new' }));
      })
    );
    this.subs.push(
      this.chat.messages$.subscribe(() => {
        this.messages = this.chat.messages;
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
      this.users.push({ id, name, state: 'connected' });
    }
  }

  send() {
    this.chat.send(this.text);
    this.text = '';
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

  async toggleScreen() {
    this.error = '';
    if (this.screenShare.sharing) {
      this.screenShare.stop();
    } else {
      try {
        this.localScreenStream = await this.screenShare.start();
      } catch {
        this.error = 'برای اشتراک صفحه به HTTPS یا localhost نیاز است (سرور را با --ssl اجرا کنید).';
      }
    }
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

  callBusy() {
    return this.callStatus !== 'idle';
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
