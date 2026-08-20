const fs = require('fs');
const os = require('os');
const path = require('path');
const selfsigned = require('selfsigned');

const certDir = path.join(__dirname, 'certs');
fs.mkdirSync(certDir, { recursive: true });

const keyPath = path.join(certDir, 'key.pem');
const certPath = path.join(certDir, 'cert.pem');
const cerPath = path.join(certDir, 'cert.cer');

function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

// اگر گواهی قدیمی (بدون cert.cer / بدون SAN جدید) باشد، دوباره تولید کن
if (fs.existsSync(keyPath) && fs.existsSync(certPath) && fs.existsSync(cerPath) && process.argv.includes('--force') === false) {
  console.log('Certificate already exists with SANs:', certPath);
  process.exit(0);
}

const lanIp = getLanIp();
const hostname = os.hostname();
const commonName = hostname || 'simplertc.local';

const altNames = [
  { type: 2, value: 'localhost' },
  { type: 2, value: hostname },
  { type: 7, ip: '127.0.0.1' },
  { type: 7, ip: lanIp },
];
const altNamesDesc = altNames.map((a) => (a.ip ? `IP:${a.ip}` : `DNS:${a.value}`)).join(', ');

selfsigned
  .generate([{ name: 'commonName', value: commonName }], {
    days: 365,
    algorithm: 'sha256',
    keySize: 2048,
    extensions: [
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, keyCertSign: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true, clientAuth: true },
      { name: 'subjectAltName', altNames },
    ],
  })
  .then((pems) => {
    fs.writeFileSync(keyPath, pems.private);
    fs.writeFileSync(certPath, pems.cert);
    const body = pems.cert
      .replace(/-----BEGIN CERTIFICATE-----/, '')
      .replace(/-----END CERTIFICATE-----/, '')
      .replace(/\s+/g, '');
    fs.writeFileSync(cerPath, Buffer.from(body, 'base64'));
    console.log('Certificate generated in', certDir);
    console.log('SANs:', altNamesDesc);
    console.log('For screen sharing over LAN, install cert.cer on each client (install-cert.ps1).');
  })
  .catch((err) => {
    console.error('Failed to generate certificate:', err);
    process.exit(1);
  });
