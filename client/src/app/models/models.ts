export interface UserInfo {
  id: string;
  name: string;
}

export interface ChatEntry {
  from: string;
  fromName: string;
  text: string;
  time: Date;
  self?: boolean;
}

export interface Transfer {
  id: string;
  fileName: string;
  size: number;
  direction: 'up' | 'down';
  progress: number;
  status: 'active' | 'done' | 'error';
  peerName?: string;
}

export type DcMessage =
  | { kind: 'chat'; text: string }
  | { kind: 'file-meta'; fileId: string; fileName: string; size: number; mime: string }
  | { kind: 'file-chunk'; fileId: string; seq: number; data: string }
  | { kind: 'file-end'; fileId: string }
  | { kind: 'screen-state'; sharing: boolean };

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
