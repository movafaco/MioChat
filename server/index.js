const { WebSocketServer, WebSocket } = require('ws');
const { randomUUID } = require('crypto');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const HTTPS_MODE = process.env.HTTPS === '1';
const DEBUG = process.env.DEBUG === '1';
const rooms = new Map(); // roomId -> Map<userId, { ws, name }>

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

function roomOf(userId) {
  for (const [roomId, members] of rooms) {
    if (members.has(userId)) return roomId;
  }
  return null;
}

function broadcastToRoom(roomId, msg, exceptId) {
  const members = rooms.get(roomId);
  if (!members) return;
  for (const [id, member] of members) {
    if (id !== exceptId) send(member.ws, msg);
  }
}

function memberList(roomId) {
  const members = rooms.get(roomId);
  if (!members) return [];
  return [...members.entries()].map(([id, m]) => ({ id, name: m.name }));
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

        if (!rooms.has(roomId)) rooms.set(roomId, new Map());
        const members = rooms.get(roomId);

        // اتصال قبلیِ همین کاربر (مثلاً بعد از رفرش صفحه) را جایگزین کن
        let existingWs = null;
        for (const [id, member] of members) {
          if (id === ws.userId) existingWs = member.ws;
        }
        if (existingWs && existingWs !== ws) {
          members.delete(ws.userId);
          existingWs.room = null;
          broadcastToRoom(roomId, { type: 'user-left', user: ws.userId, at: Date.now() }, ws.userId);
        }

        const joined = { id: ws.userId, name: ws.name };
        broadcastToRoom(roomId, { type: 'user-joined', user: joined }, ws.userId);

        members.set(ws.userId, { ws, name: ws.name });
        send(ws, { type: 'joined', user: joined, users: memberList(roomId), room: roomId });
        break;
      }

      case 'leave': {
        const roomId = ws.room;
        if (roomId) {
          rooms.get(roomId)?.delete(ws.userId);
          broadcastToRoom(roomId, { type: 'user-left', user: ws.userId });
        }
        ws.room = null;
        break;
      }

      case 'offer':
      case 'answer':
      case 'ice': {
        const members = ws.room ? rooms.get(ws.room) : null;
        const target = members?.get(msg.to);
        if (target) {
          send(target.ws, { type: msg.type, from: ws.userId, fromName: ws.name, ...msg.payload });
        }
        break;
      }

      case 'relay': {
        // generic relay for any extra signaling payload
        const members = ws.room ? rooms.get(ws.room) : null;
        const target = members?.get(msg.to);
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
      rooms.get(roomId)?.delete(ws.userId);
      if (rooms.get(roomId)?.size === 0) rooms.delete(roomId);
      else broadcastToRoom(roomId, { type: 'user-left', user: ws.userId });
    }
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Signaling server running on ${HTTPS_MODE ? 'wss' : 'ws'}://0.0.0.0:${PORT}`);
});
