const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.CERT_PORT || 8090;
const cerPath = path.join(__dirname, 'certs', 'cert.cer');

const server = http.createServer((req, res) => {
  if (!fs.existsSync(cerPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Run `npm run cert` first.');
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'application/x-x509-ca-cert',
    'Content-Disposition': 'attachment; filename="cert.cer"',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(cerPath).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Cert download server: http://0.0.0.0:${PORT}/cert.cer`);
});
