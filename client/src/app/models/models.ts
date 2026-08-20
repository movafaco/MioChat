export interface UserInfo {
  id: string;
  name: string;
  lastSeen?: number;
  online?: boolean;
}

export interface ChatEntry {
  id: string;
  from: string;
  fromName: string;
  text: string;
  emoji?: string;
  time: Date;
  self?: boolean;
  to?: string;
  reactions?: Record<string, string[]>;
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

export interface WbAction {
  type: 'draw' | 'clear' | 'fill';
  color: string;
  width: number;
  points: { x: number; y: number }[];
}

export type DcMessage =
  | { kind: 'chat'; text: string; to?: string }
  | { kind: 'sticker'; emoji: string; to?: string }
  | { kind: 'reaction'; msgId: string; emoji: string }
  | { kind: 'file-meta'; fileId: string; fileName: string; size: number; mime: string }
  | { kind: 'file-chunk'; fileId: string; seq: number; data: string }
  | { kind: 'file-end'; fileId: string }
  | { kind: 'screen-state'; sharing: boolean }
  | { kind: 'wb'; action: WbAction };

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
