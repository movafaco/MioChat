const fs = require('fs');
const path = require('path');
const https = require('https');

const PORT = process.env.PORT || 4200;
const dist = path.join(__dirname, '..', 'client', 'dist', 'client', 'browser');
const certDir = path.join(__dirname, 'certs');

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('Client build not found. Run `npm run build` first (inside client/).');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

const server = https.createServer(
  {
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
  },
  (req, res) => {
    let pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (pathname === '/') pathname = '/index.html';

    const file = path.normalize(path.join(dist, pathname));
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      res.end();
      return;
    }

    fs.readFile(file, (err, data) => {
      if (err) {
        // SPA fallback
        fs.readFile(path.join(dist, 'index.html'), (e2, index) => {
          if (e2) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(index);
        });
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  }
);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTPS static server: https://0.0.0.0:${PORT}`);
  console.log('To use screen sharing over LAN, clients must accept the self-signed cert warning once.');
});
