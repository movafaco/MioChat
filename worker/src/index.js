export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isWebSocket = (request.headers.get('Upgrade') || '').toLowerCase() === 'websocket';

    if (!isWebSocket) {
      return new Response(JSON.stringify({ status: 'ok', service: 'simplertc-signaling' }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    const room = url.searchParams.get('room') || 'default';
    const id = env.ROOM_OBJECT.idFromName(room);
    const stub = env.ROOM_OBJECT.get(id);
    return stub.fetch(request);
  },
};

export class RoomObject {
  constructor(state, env) {
    this.state = state;
    this.roomName = state.id.name;
    this.members = new Map();
    this.hostId = null;
    this.locked = false;
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.attach(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  attach(server) {
    server.userId = crypto.randomUUID();
    server.name = 'anonymous';
    server.addEventListener('message', (event) => this.onMessage(server, event));
    server.addEventListener('close', () => this.remove(server));
    server.addEventListener('error', () => this.remove(server));
  }

  broadcastAll(msg, exceptWs) {
    for (const ws of this.members.keys()) {
      if (ws !== exceptWs) ws.send(JSON.stringify(msg));
    }
  }

  onMessage(server, event) {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'join': {
        server.name = String(msg.name || 'anonymous').slice(0, 40);
        const userId = String(msg.userId || server.userId);

        // hostId و میزبان پایدار را از حافظه پایدار بازیابی کن
        if (this.hostId === null) {
          this.hostId = this.state.storage?.getSync?.('hostId') ?? null;
        }
        const persistentHost = this.state.storage?.getSync?.('persistentHost') ?? null;

        // اتصال قبلیِ همین کاربر (مثلاً بعد از رفرش صفحه) را جایگزین کن
        const existing = this.findMemberWs(userId);
        if (existing && existing !== server) {
          existing.replaced = true;
          this.members.delete(existing);
          for (const ws of this.members.keys()) {
            if (ws !== server) ws.send(JSON.stringify({ type: 'user-left', user: userId, at: Date.now() }));
          }
        }

        // اگر اتاق خالی بود یا این کاربر میزبان پایدار است، میزبان بماند
        if (this.members.size === 0) {
          this.hostId = userId;
          this.state.storage?.put?.('hostId', userId);
          if (persistentHost === null) {
            this.state.storage?.put?.('persistentHost', userId);
          }
        } else if (userId === persistentHost) {
          if (this.hostId !== userId) {
            this.hostId = userId;
            this.state.storage?.put?.('hostId', userId);
            this.broadcastAll({ type: 'host-changed', host: this.hostId });
          }
        } else if (this.hostId === null) {
          this.hostId = userId;
          this.state.storage?.put?.('hostId', userId);
          if (persistentHost === null) {
            this.state.storage?.put?.('persistentHost', userId);
          }
        }

        // اگر قفل است و میزبان نیست، اجازه ورود نده
        if (this.locked && this.hostId !== userId) {
          server.send(JSON.stringify({ type: 'join-denied', reason: 'locked' }));
          server.close();
          return;
        }

        server.userId = userId;
        const joined = { id: userId, name: server.name, online: true, lastSeen: Date.now() };
        for (const ws of this.members.keys()) {
          if (ws !== server) ws.send(JSON.stringify({ type: 'user-joined', user: joined }));
        }
        this.members.set(server, joined);
        server.send(JSON.stringify({
          type: 'joined',
          user: joined,
          users: [...this.members.values()],
          room: msg.room || this.roomName,
          host: this.hostId,
          locked: this.locked,
        }));
        break;
      }

      case 'leave': {
        this.remove(server);
        break;
      }

      case 'ping': {
        server.send(JSON.stringify({ type: 'pong' }));
        break;
      }

      case 'presence': {
        const member = this.members.get(server);
        if (member) {
          member.online = Boolean(msg.online);
          member.lastSeen = Date.now();
          for (const ws of this.members.keys()) {
            if (ws !== server) {
              ws.send(JSON.stringify({ type: 'presence', user: member.id, online: member.online, at: member.lastSeen }));
            }
          }
        }
        break;
      }

      case 'lock': {
        if (server.userId !== this.hostId) break;
        this.locked = Boolean(msg.locked);
        this.broadcastAll({ type: 'room-locked', locked: this.locked });
        break;
      }

      case 'host': {
        if (server.userId !== this.hostId) break;
        const target = this.findMember(msg.to);
        if (target) {
          this.hostId = msg.to;
          this.state.storage?.put?.('hostId', this.hostId);
          this.broadcastAll({ type: 'host-changed', host: this.hostId });
        }
        break;
      }

      case 'broadcast': {
        this.broadcastAll(
          { type: 'broadcast', from: server.userId, fromName: server.name, payload: msg.payload },
          server
        );
        break;
      }

      case 'offer':
      case 'answer':
      case 'ice': {
        const target = this.findMember(msg.to);
        if (target) {
          target.send(JSON.stringify({ type: msg.type, from: server.userId, fromName: server.name, ...msg.payload }));
        }
        break;
      }

      case 'relay': {
        const target = this.findMember(msg.to);
        if (target) {
          target.send(JSON.stringify({ type: 'relay', from: server.userId, fromName: server.name, payload: msg.payload }));
        }
        break;
      }
    }
  }

  findMember(id) {
    for (const [ws, member] of this.members) {
      if (member.id === id) return ws;
    }
    return null;
  }

  findMemberWs(id) {
    return this.findMember(id);
  }

  remove(server) {
    const member = this.members.get(server);
    if (!member) return;
    this.members.delete(server);
    const at = Date.now();
    for (const ws of this.members.keys()) {
      ws.send(JSON.stringify({ type: 'user-left', user: member.id, at }));
    }
    // اگر میزبان خارج شد (و جایگزین نشده)، اولین عضو باقی‌مانده میزبان می‌شود
    if (!server.replaced && this.hostId === member.id && this.members.size > 0) {
      const nextHost = [...this.members.values()][0];
      this.hostId = nextHost.id;
      this.state.storage?.put?.('hostId', this.hostId);
      this.broadcastAll({ type: 'host-changed', host: this.hostId });
    }
    if (this.members.size === 0) {
      this.hostId = null;
      this.locked = false;
      this.state.storage?.delete?.('hostId');
    }
  }
}
