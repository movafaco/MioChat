const { WebSocketServer, WebSocket } = require('ws');
const { randomUUID } = require('crypto');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const HTTPS_MODE = process.env.HTTPS === '1';
const DEBUG = process.env.DEBUG === '1';
// roomId -> { members: Map<userId, { ws, name }>, hostId, locked, persistentHost }
const rooms = new Map();

let httpServer;
if (HTTPS_MODE) {
  const certDir = path.join(__dirname, 'certs');
  httpServer = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
  });
} else {
  httpServer = http.createServer();
}

const wss = new WebSocketServer({ server: httpServer });

// پاسخ به درخواست‌های HTTP معمولی (غیر WebSocket) برای health check
httpServer.on('request', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ status: 'ok', service: 'simplertc-signaling' }));
});

function send(ws, msg) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcastToRoom(roomId, msg, exceptId) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const [id, member] of room.members) {
    if (id !== exceptId) send(member.ws, msg);
  }
}

function memberList(roomId) {
  const room = rooms.get(roomId);
  if (!room) return [];
  return [...room.members.entries()].map(([id, m]) => ({ id, name: m.name, online: true, lastSeen: Date.now() }));
}

wss.on('connection', (ws) => {
  ws.userId = randomUUID();
  ws.name = 'anonymous';

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (DEBUG) console.log('[sig]', ws.userId.slice(0, 8), ws.name, msg.type, 'room=' + (msg.room ?? ws.room));

    switch (msg.type) {
      case 'join': {
        const roomId = msg.room || 'default';
        ws.room = roomId;
        ws.name = String(msg.name || 'anonymous').slice(0, 40);
        ws.userId = String(msg.userId || ws.userId);

        if (!rooms.has(roomId)) {
          rooms.set(roomId, { members: new Map(), hostId: null, locked: false, persistentHost: null });
        }
        const room = rooms.get(roomId);

        // اتصال قبلیِ همین کاربر (مثلاً بعد از رفرش صفحه) را جایگزین کن
        const existing = room.members.get(ws.userId);
        if (existing && existing.ws !== ws) {
          existing.ws.replaced = true;
          room.members.delete(ws.userId);
          existing.ws.room = null;
          broadcastToRoom(roomId, { type: 'user-left', user: ws.userId, at: Date.now() }, ws.userId);
        }

        // اگر اتاق خالی بود یا این کاربر میزبان پایدار است، میزبان بماند
        if (room.members.size === 0) {
          room.hostId = ws.userId;
          if (room.persistentHost === null) room.persistentHost = ws.userId;
        } else if (ws.userId === room.persistentHost) {
          if (room.hostId !== ws.userId) {
            room.hostId = ws.userId;
            broadcastToRoom(roomId, { type: 'host-changed', host: room.hostId });
          }
        } else if (room.hostId === null) {
          room.hostId = ws.userId;
          if (room.persistentHost === null) room.persistentHost = ws.userId;
        }

        // اگر قفل است و میزبان نیست، اجازه ورود نده
        if (room.locked && room.hostId !== ws.userId) {
          send(ws, { type: 'join-denied', reason: 'locked' });
          ws.close();
          return;
        }

        const joined = { id: ws.userId, name: ws.name };
        broadcastToRoom(roomId, { type: 'user-joined', user: joined }, ws.userId);

        room.members.set(ws.userId, { ws, name: ws.name });
        send(ws, {
          type: 'joined',
          user: joined,
          users: memberList(roomId),
          room: roomId,
          host: room.hostId,
          locked: room.locked,
        });
        break;
      }

      case 'leave': {
        const roomId = ws.room;
        if (roomId) {
          const room = rooms.get(roomId);
          room?.members.delete(ws.userId);
          broadcastToRoom(roomId, { type: 'user-left', user: ws.userId });
          if (room?.members.size === 0) rooms.delete(roomId);
          else if (!ws.replaced && room?.hostId === ws.userId) {
            const nextHost = [...room.members.values()][0];
            room.hostId = nextHost.ws.userId;
            broadcastToRoom(roomId, { type: 'host-changed', host: room.hostId });
          }
        }
        ws.room = null;
        break;
      }

      case 'ping': {
        send(ws, { type: 'pong' });
        break;
      }

      case 'presence': {
        const room = ws.room ? rooms.get(ws.room) : null;
        const member = room?.members.get(ws.userId);
        if (member) {
          member.online = Boolean(msg.online);
          member.lastSeen = Date.now();
          broadcastToRoom(ws.room, { type: 'presence', user: ws.userId, online: member.online, at: member.lastSeen }, ws.userId);
        }
        break;
      }

      case 'lock': {
        const room = ws.room ? rooms.get(ws.room) : null;
        if (room && room.hostId === ws.userId) {
          room.locked = Boolean(msg.locked);
          broadcastToRoom(ws.room, { type: 'room-locked', locked: room.locked });
        }
        break;
      }

      case 'host': {
        const room = ws.room ? rooms.get(ws.room) : null;
        if (room && room.hostId === ws.userId && room.members.has(msg.to)) {
          room.hostId = msg.to;
          broadcastToRoom(ws.room, { type: 'host-changed', host: room.hostId });
        }
        break;
      }

      case 'broadcast': {
        broadcastToRoom(
          ws.room,
          { type: 'broadcast', from: ws.userId, fromName: ws.name, payload: msg.payload },
          ws.userId
        );
        break;
      }

      case 'offer':
      case 'answer':
      case 'ice': {
        const room = ws.room ? rooms.get(ws.room) : null;
        const target = room?.members.get(msg.to);
        if (target) {
          send(target.ws, { type: msg.type, from: ws.userId, fromName: ws.name, ...msg.payload });
        }
        break;
      }

      case 'relay': {
        const room = ws.room ? rooms.get(ws.room) : null;
        const target = room?.members.get(msg.to);
        if (target) {
          send(target.ws, { type: 'relay', from: ws.userId, fromName: ws.name, payload: msg.payload });
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    const roomId = ws.room;
    if (roomId) {
      const room = rooms.get(roomId);
      room?.members.delete(ws.userId);
      if (room?.members.size === 0) rooms.delete(roomId);
      else {
        broadcastToRoom(roomId, { type: 'user-left', user: ws.userId });
        if (!ws.replaced && room?.hostId === ws.userId) {
          const nextHost = [...room.members.values()][0];
          room.hostId = nextHost.ws.userId;
          broadcastToRoom(roomId, { type: 'host-changed', host: room.hostId });
        }
      }
    }
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Signaling server running on ${HTTPS_MODE ? 'wss' : 'ws'}://0.0.0.0:${PORT}`);
});
