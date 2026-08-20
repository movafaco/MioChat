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
    this.roomName = state.id.name;
    this.members = new Map();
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

        // اتصال قبلیِ همین کاربر (مثلاً بعد از رفرش صفحه) را جایگزین کن
        const existing = this.findMemberWs(userId);
        if (existing && existing !== server) {
          this.members.delete(existing);
          for (const ws of this.members.keys()) {
            if (ws !== server) ws.send(JSON.stringify({ type: 'user-left', user: userId, at: Date.now() }));
          }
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
  }
}
