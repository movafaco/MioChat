import { Injectable, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { PeerService } from './peer.service';
import { Transfer, uid } from '../models/models';

interface IncomingFile {
  meta: { fileId: string; fileName: string; size: number; mime: string };
  chunks: string[];
  totalChunks: number;
  receivedChunks: number;
  transferId: string;
}

const CHUNK_SIZE = 32 * 1024;

@Injectable({ providedIn: 'root' })
export class FileTransferService {
  private readonly peer = inject(PeerService);
  private readonly transfersSubject = new BehaviorSubject<Transfer[]>([]);
  readonly transfers$ = this.transfersSubject.asObservable();

  private readonly incoming = new Map<string, IncomingFile>();

  constructor() {
    this.peer.messages$.subscribe(({ from, fromName, msg }) => {
      switch (msg.kind) {
        case 'file-meta':
          this.onMeta(from, fromName, msg);
          break;
        case 'file-chunk':
          this.onChunk(msg.fileId, msg.seq, msg.data);
          break;
        case 'file-end':
          this.onEnd(msg.fileId);
          break;
      }
    });
  }

  async sendFile(file: File, targetId?: string) {
    if (!this.peer.channelOpen(targetId)) {
      this.pushTransfer({
        id: uid(),
        fileName: file.name,
        size: file.size,
        direction: 'up',
        progress: 0,
        status: 'error',
        peerName: targetId ? undefined : 'همه',
      });
      return;
    }

    const fileId = uid();
    const transferId = uid();
    this.pushTransfer({
      id: transferId,
      fileName: file.name,
      size: file.size,
      direction: 'up',
      progress: 0,
      status: 'active',
      peerName: targetId ? undefined : 'همه',
    });

    this.peer.sendTo(
      { kind: 'file-meta', fileId, fileName: file.name, size: file.size, mime: file.type },
      targetId
    );

    let sent = 0;

    for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
      const slice = file.slice(offset, offset + CHUNK_SIZE);
      const buf = await slice.arrayBuffer();
      this.peer.sendTo(
        { kind: 'file-chunk', fileId, seq: sent, data: this.bufToBase64(buf) },
        targetId
      );
      sent++;
      this.updateTransfer(transferId, Math.round((Math.min(offset + CHUNK_SIZE, file.size) / file.size) * 100));
    }

    this.peer.sendTo({ kind: 'file-end', fileId }, targetId);
    this.updateTransfer(transferId, 100);
    this.setTransferStatus(transferId, 'done');
  }

  private onMeta(from: string, fromName: string, meta: { fileId: string; fileName: string; size: number; mime: string }) {
    const totalChunks = Math.max(1, Math.ceil(meta.size / CHUNK_SIZE));
    const transferId = uid();
    this.incoming.set(meta.fileId, { meta, chunks: [], totalChunks, receivedChunks: 0, transferId });
    this.pushTransfer({
      id: transferId,
      fileName: meta.fileName,
      size: meta.size,
      direction: 'down',
      progress: 0,
      status: 'active',
      peerName: fromName,
    });
  }

  private onChunk(fileId: string, seq: number, data: string) {
    const file = this.incoming.get(fileId);
    if (!file) return;
    file.chunks[seq] = data;
    file.receivedChunks++;
    const progress = Math.round((file.receivedChunks / file.totalChunks) * 100);
    this.updateTransfer(file.transferId, progress);
  }

  private async onEnd(fileId: string) {
    const file = this.incoming.get(fileId);
    if (!file) return;
    const binary = this.base64ChunksToBlob(file.chunks, file.meta.mime);
    this.triggerDownload(binary, file.meta.fileName);
    this.incoming.delete(fileId);
    this.updateTransfer(file.transferId, 100);
    this.setTransferStatus(file.transferId, 'done');
  }

  private bufToBase64(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  private base64ChunksToBlob(chunks: string[], mime: string): Blob {
    const parts: Uint8Array[] = [];
    for (const c of chunks) {
      const bin = atob(c);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      parts.push(bytes);
    }
    return new Blob(parts, { type: mime });
  }

  private triggerDownload(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  private pushTransfer(t: Transfer) {
    this.transfersSubject.next([...this.transfersSubject.value, t]);
  }

  private updateTransfer(id: string, progress: number) {
    this.transfersSubject.next(
      this.transfersSubject.value.map((t) => (t.id === id ? { ...t, progress } : t))
    );
  }

  private setTransferStatus(id: string, status: Transfer['status']) {
    this.transfersSubject.next(
      this.transfersSubject.value.map((t) => (t.id === id ? { ...t, status } : t))
    );
  }

  clear() {
    this.transfersSubject.next([]);
    this.incoming.clear();
  }
}
