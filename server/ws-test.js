const { WebSocket } = require('ws');
const ws = new WebSocket('ws://localhost:8080');
ws.on('open', () => {
  ws.send(JSON.stringify({ type: 'join', room: 't', name: 'ali' }));
});
ws.on('message', (m) => {
  console.log('RECV', m.toString());
});
ws.on('error', (e) => {
  console.error('ERR', e.message);
  process.exit(1);
});
setTimeout(() => process.exit(0), 1000);
