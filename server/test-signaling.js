const { WebSocket } = require('ws');
const { spawn } = require('child_process');
const path = require('path');

const serverProc = spawn('node', ['index.js'], {
  cwd: path.join(__dirname),
  stdio: 'ignore',
  env: { ...process.env, PORT: '8081' },
});

const URL = 'ws://localhost:8081';
const results = [];
let A, B;

function log(msg) {
  results.push(msg);
  console.log(msg);
}

function waitFor(ws, type, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeout);
    const handler = (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === type) {
          clearTimeout(timer);
          ws.off('message', handler);
          resolve(msg);
        }
      } catch {}
    };
    ws.on('message', handler);
  });
}

(async () => {
  await new Promise((r) => setTimeout(r, 800));
  A = new WebSocket(URL);
  B = new WebSocket(URL);
  await Promise.all([new Promise((r) => A.on('open', r)), new Promise((r) => B.on('open', r))]);

  const aJoinedP = waitFor(A, 'joined');
  A.send(JSON.stringify({ type: 'join', room: 't', name: 'ali' }));
  const aJoined = await aJoinedP;
  log('A joined: ' + JSON.stringify(aJoined.user.name));

  const bJoinedP = waitFor(B, 'joined');
  const aGetsUserJoined = waitFor(A, 'user-joined');
  B.send(JSON.stringify({ type: 'join', room: 't', name: 'sara' }));
  const bJoined = await bJoinedP;
  log('B joined, users seen by B: ' + bJoined.users.map((u) => u.name).join(','));
  await aGetsUserJoined;
  log('A got user-joined');

  const aOfferP = waitFor(A, 'offer');
  B.send(JSON.stringify({ type: 'offer', room: 't', to: aJoined.user.id, payload: { sdp: { type: 'offer', sdp: 'fake-sdp-a' } } }));
  const offer = await aOfferP;
  log('A received offer from: ' + offer.fromName);

  const bAnswerP = waitFor(B, 'answer');
  A.send(JSON.stringify({ type: 'answer', room: 't', to: offer.from, payload: { sdp: { type: 'answer', sdp: 'fake-sdp-b' } } }));
  const answer = await bAnswerP;
  log('B received answer from: ' + answer.fromName);

  const aIceP = waitFor(A, 'ice');
  B.send(JSON.stringify({ type: 'ice', room: 't', to: aJoined.user.id, payload: { candidate: { candidate: 'candidate:1', sdpMid: '0' } } }));
  const ice = await aIceP;
  log('A received ICE candidate: ' + JSON.stringify(ice.candidate));

  A.close();
  B.close();
  serverProc.kill();
  log('ALL SIGNALING TESTS PASSED');
  process.exit(0);
})().catch((e) => {
  console.error('TEST FAILED:', e.message);
  try {
    serverProc.kill();
  } catch {}
  process.exit(1);
});
