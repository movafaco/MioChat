const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.join(__dirname, '..');
const CHROME =
  process.env.CHROME_PATH ||
  [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((p) => fs.existsSync(p));

const WEB_PORT = 4300;
const HOST = process.env.HOST || 'localhost';
const SIGNAL_PORT = 8080;
const SIGNAL_URL = process.env.SIGNAL_URL || `ws://${HOST}:${SIGNAL_PORT}`;
const ROOM = process.env.E2E_ROOM || 'e2e-room';
const TEST_FILE = path.join(os.tmpdir(), 'simplertc-test-file.txt');
const DOWNLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'simplertc-dl-'));

let signalProc;
let webServer;
let browser;

function log(msg) {
  console.log('[e2e]', msg);
}

async function waitFor(fn, timeout = 20000, interval = 300) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error('waitFor timeout (' + timeout + 'ms). ' + (lastErr ? lastErr.message : ''));
}

async function dumpPage(page, label) {
  try {
    const info = await page.evaluate(() => ({
      url: location.href,
      body: document.body.innerText.slice(0, 800),
      hasLayout: !!document.querySelector('.layout'),
      users: [...document.querySelectorAll('.users-panel li')].map((el) => el.textContent),
      rtc: window.rtcDebug ? window.rtcDebug() : null,
    }));
    console.log('[e2e] DUMP ' + label + ':', JSON.stringify(info, null, 2));
  } catch (e) {
    console.log('[e2e] DUMP ' + label + ' failed:', e.message);
  }
}

async function joinRoom(page, name, label) {
  page.setDefaultTimeout(10000);
  await page.goto(`http://${HOST}:${WEB_PORT}/`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  log(label + ' loaded home page');
  await page.waitForSelector('button', { timeout: 10000 });
  log(label + ' button found');
  await page.type('input[placeholder="مثلاً: علی"]', name);
  log(label + ' typed name');
  await page.type('input[placeholder="مثلاً: meeting-1"]', ROOM);
  log(label + ' typed room');
  // فیلد سرور از environment از قبل با آدرس پروداکشن پر شده؛ اول خالی می‌کنیم
  await page.evaluate(() => {
    const inp = document.querySelector('input[placeholder="wss://your-service.onrender.com"]');
    if (inp) inp.value = '';
  });
  await page.type('input[placeholder="wss://your-service.onrender.com"]', SIGNAL_URL);
  log(label + ' typed server url: ' + SIGNAL_URL);
  await waitFor(
    () =>
      page.evaluate(() => {
        const btn = document.querySelector('.home .card button');
        return !!btn && !btn.disabled;
      }),
    10000
  );
  await page.evaluate(() => {
    const btn = document.querySelector('.home .card button');
    if (btn) btn.click();
  });
  log(label + ' clicked join, waiting for room...');
  try {
    await waitFor(() => page.evaluate(() => document.querySelector('.layout') !== null));
  } catch (e) {
    await dumpPage(page, label);
    throw e;
  }
  log(label + ' room UI loaded');
}

async function waitForP2p(page, peerName, label) {
  try {
    await waitFor(() =>
      page.evaluate((name) => {
        const dbg = window.rtcDebug ? window.rtcDebug() : null;
        const li = [...document.querySelectorAll('.users-panel li')].find((el) => el.textContent.includes(name));
        const connected = !!dbg && dbg.peers.some((p) => p.name === name && p.connectionState === 'connected');
        return !!li && connected;
      }, peerName)
    );
  } catch (e) {
    await dumpPage(page, label);
    throw e;
  }
  log(label + ' is P2P-connected to ' + peerName);
}

async function startAll() {
  if (!process.env.SIGNAL_URL) {
    signalProc = spawn('node', ['index.js'], {
      cwd: path.join(ROOT, 'server'),
      stdio: 'inherit',
      env: { ...process.env, DEBUG: '1' },
    });
  }
  webServer = await require('./static-server')(WEB_PORT);

  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    timeout: 30000,
    downloadBehavior: { policy: 'allow', downloadPath: DOWNLOAD_DIR },
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--enable-usermedia-screen-capturing',
      '--auto-select-desktop-capture-source=Entire screen',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
}

function stopAll() {
  try {
    browser?.process()?.kill();
  } catch {}
  try {
    webServer?.close();
  } catch {}
  try {
    signalProc?.kill();
  } catch {}
}

process.on('exit', stopAll);

function finish(code, msg) {
  console.log('[e2e]', msg);
  stopAll();
  process.exit(code);
}

(async () => {
  if (!CHROME) {
    console.error('[e2e] Chrome not found. Set CHROME_PATH.');
    process.exit(1);
  }

  const content = 'SimpleRTC file transfer test ' + Date.now() + '\n' + 'X'.repeat(500 * 1024);
  fs.writeFileSync(TEST_FILE, content);
  // پاکسازی دانلودهای قبلی
  for (const f of fs.readdirSync(DOWNLOAD_DIR)) {
    fs.rmSync(path.join(DOWNLOAD_DIR, f), { force: true });
  }
  log('Test file ready (' + (content.length / 1024).toFixed(0) + ' KB)');

  await startAll();
  log('Servers started (web:' + WEB_PORT + ', signaling:8080)');

  const ctx1 = await browser.createBrowserContext({
    downloadBehavior: { policy: 'allow', downloadPath: DOWNLOAD_DIR },
  });
  const ctx2 = await browser.createBrowserContext({
    downloadBehavior: { policy: 'allow', downloadPath: DOWNLOAD_DIR },
  });
  const page1 = await ctx1.newPage();
  const page2 = await ctx2.newPage();
  page1.on('console', (m) => console.log('[page1:console]', m.type(), m.text()));
  page2.on('console', (m) => console.log('[page2:console]', m.type(), m.text()));
  page1.on('pageerror', (e) => console.log('[page1:err]', e.message));
  page2.on('pageerror', (e) => console.log('[page2:err]', e.message));

  await joinRoom(page1, 'علی', 'علی');
  await joinRoom(page2, 'سارا', 'سارا');

  await waitForP2p(page1, 'سارا', 'علی');
  await waitForP2p(page2, 'علی', 'سارا');
  log('P2P DataChannel established in both directions');

  // انتقال فایل (بلافاصله بعد از P2P اولیه، قبل از رفرش تا datachannel پایدار باشد)
  await (async () => {
    const fileInput = await page1.$('#file-input');
    await fileInput.uploadFile(TEST_FILE);
    const btnInfo = await page1.$eval('.tool-card .file-row:last-of-type button', (b) => ({ disabled: b.disabled, text: b.textContent }));
    log('file button state: ' + JSON.stringify(btnInfo));
    await page1.evaluate(() => {
      const cards = [...document.querySelectorAll('.tool-card')];
      const fileCard = cards.find((c) => c.textContent.includes('انتقال فایل'));
      const btn = fileCard.querySelector('.file-row button');
      if (btn) btn.click();
    });
    log('File send triggered');

    try {
      await waitFor(() =>
        page2.evaluate(() => document.querySelectorAll('.transfers .transfer').length > 0)
      );
      log('page2 has transfer entries');
      await waitFor(
        () => page2.evaluate(() => [...document.querySelectorAll('.transfers .transfer-head')].some((el) => el.textContent.includes('انجام شد'))),
        15000
      );
      log('page2 transfer completed');
    } catch (e) {
      const s1 = await page1.evaluate(() => {
        const dbg = window.rtcDebug ? window.rtcDebug() : null;
        return {
          transfers: [...document.querySelectorAll('.transfers .transfer-head')].map((el) => el.textContent),
          states: dbg?.states,
        };
      });
      console.log('[e2e] page1 transfer state:', JSON.stringify(s1));
      await dumpPage(page2, 'page2-after-file');
      throw e;
    }

    let receivedPath = null;
    try {
      await waitFor(() => {
        const files = fs.readdirSync(DOWNLOAD_DIR).filter((f) => !f.endsWith('.crdownload'));
        return files.length ? files[0] : null;
      }, 15000);
      const file = fs.readdirSync(DOWNLOAD_DIR).find((f) => !f.endsWith('.crdownload'));
      receivedPath = path.join(DOWNLOAD_DIR, file);
      log('Download file found: ' + file);
    } catch (e) {
      console.error('[e2e] No file appeared in DOWNLOAD_DIR:', DOWNLOAD_DIR);
      await dumpPage(page2, 'page2-after-file');
      throw e;
    }

    const received = fs.readFileSync(receivedPath, 'utf8');
    if (received !== content) {
      console.error('Mismatch!', { expectedLen: content.length, gotLen: received.length });
      finish(1, 'FILE TEST FAILED');
    }
    log('FILE TEST PASSED — content matches exactly');
  })();

  // تست رفرش: علی صفحه را رفرش می‌کند و نباید رکورد تکراری ساخته شود
  await page1.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  log('علی reloaded page');
  await waitFor(() => page1.evaluate(() => document.querySelector('.layout') !== null));
  log('علی room UI loaded after reload');
  // سارا هنوز علی را می‌بیند؛ مطمئن شویم رکورد علی در لیست سارا تکراری نیست
  await waitFor(() =>
    page2.evaluate(() => {
      const items = [...document.querySelectorAll('.users-panel li')];
      return items.filter((el) => el.textContent.includes('علی')).length === 1;
    })
  );
  log('REFRESH TEST PASSED — no duplicate record for علی');
  await waitForP2p(page2, 'علی', 'سارا-after-reload');
  log('P2P re-established after reload');
  const p1host = await page1.evaluate(() => {
    const b = [...document.querySelectorAll('.badge')].find((el) => el.textContent.includes('میزبان'));
    return b ? b.textContent : 'none';
  });
  log('page1 host badge after reload: ' + p1host);

  const chatText = 'سلام سارا! این تست است';
  await page1.click('.chat-input input');
  await page1.type('.chat-input input', chatText);
  await page1.keyboard.press('Enter');
  await waitFor(() =>
    page2.evaluate((t) => [...document.querySelectorAll('.msg-text')].some((el) => el.textContent === t), chatText)
  );
  log('CHAT TEST PASSED — message received on page2');

  // DM (چت خصوصی)
  const dmTargetValue = await page1.$eval('.chat-filter select', (s) => (s.options[1] ? s.options[1].value : ''));
  await page1.select('.chat-filter select', dmTargetValue);
  log('DM target selected on page1: ' + dmTargetValue);
  const dmText = 'این پیام خصوصی است';
  await page1.click('.chat-input input');
  await page1.type('.chat-input input', dmText);
  await page1.keyboard.press('Enter');
  // صفحه۲ باید به ترد DM با کاربر خودش (option[1]) برود تا پیام دیده شود
  const dmTargetValue2 = await page2.$eval('.chat-filter select', (s) => (s.options[1] ? s.options[1].value : ''));
  await page2.select('.chat-filter select', dmTargetValue2);
  await waitFor(() =>
    page2.evaluate((t) => [...document.querySelectorAll('.msg-text')].some((el) => el.textContent === t), dmText)
  );
  log('DM TEST PASSED — private message received on page2');

  // تست قفل اشتراک صفحه: نفر اول شروع می‌کند و دکمه نفر دوم غیرفعال می‌شود
  try {
    // در headless، getDisplayMedia واقعی در دسترس نیست؛ با یک stream جعلی جایگزین می‌کنیم
    await page1.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'red';
      ctx.fillRect(0, 0, 320, 180);
      const fakeStream = canvas.captureStream(10);
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
        value: () => Promise.resolve(fakeStream),
        configurable: true,
      });
    });
    const shareButtons = await page1.$$('.tools-panel button');
    let clickedText = '';
    for (const b of shareButtons) {
      const txt = await b.evaluate((el) => el.textContent);
      if (txt.includes('اشتراک کل صفحه')) {
        clickedText = txt;
        await b.click();
        break;
      }
    }
    log('علی clicked share button: ' + clickedText);
    await waitFor(() =>
      page1.evaluate(() => {
        const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('قطع اشتراک صفحه'));
        return btn !== undefined;
      })
    ).catch(async (e) => {
      const err = await page1.evaluate(async () => {
        const banner = document.querySelector('.banner.error');
        let direct = 'not-run';
        try {
          const s = await navigator.mediaDevices.getDisplayMedia({ video: true });
          direct = 'ok tracks=' + s.getVideoTracks().length;
        } catch (ex) {
          direct = 'ERR: ' + ex.message;
        }
        return { banner: banner?.textContent, direct };
      });
      console.log('[e2e] page1 state:', JSON.stringify(err));
      await dumpPage(page1, 'page1-after-share');
      throw e;
    });
    log('علی screen share active on page1');
    await waitFor(() =>
      page2.evaluate(() => {
        const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('کاربر دیگری در حال اشتراک است'));
        return btn && btn.disabled;
      })
    );
    log('SCREEN SHARE LOCK TEST PASSED — page2 share button disabled while page1 is sharing');

    // بزرگنمایی صفحه اشتراک‌گذاری‌شده
    await waitFor(() =>
      page2.evaluate(() => document.querySelectorAll('.remote-video video').length > 0)
    );
    await page2.click('.enlarge-btn');
    await waitFor(() => page2.evaluate(() => document.querySelector('.enlarge-window') !== null));
    log('ENLARGE TEST PASSED — remote screen enlarged on page2');
    await page2.click('.enlarge-header .leave');
    await waitFor(() => page2.evaluate(() => document.querySelector('.enlarge-window') === null));
    log('ENLARGE CLOSE TEST PASSED');

    // پایان اشتراک نفر اول؛ دکمه نفر دوم دوباره فعال می‌شود
    await page1.evaluate(() => {
      const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('قطع اشتراک صفحه'));
      if (btn) btn.click();
    });
    await waitFor(() =>
      page2.evaluate(() => {
        const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('اشتراک کل صفحه'));
        return btn && !btn.disabled;
      })
    );
    log('SCREEN SHARE UNLOCK TEST PASSED — page2 share button re-enabled after page1 stops');
  } catch (e) {
    await dumpPage(page2, 'page2-after-screen-share');
    throw e;
  }

  // تست کنترل جلسه: قفل اتاق، دست بلند، پایان جلسه
  try {
    // علی (میزبان) اتاق را قفل می‌کند
    await page1.evaluate(() => {
      const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('قفل اتاق'));
      if (btn) btn.click();
    });
    const lockState = await page1.evaluate(() => {
      const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('قفل اتاق') || el.textContent.includes('باز کردن اتاق'));
      const hostBadge = [...document.querySelectorAll('.badge')].find((el) => el.textContent.includes('میزبان'));
      return btn ? btn.textContent + '|disabled=' + btn.disabled + '|hostBadge=' + (hostBadge ? hostBadge.textContent : 'none') : 'not-found';
    });
    log('page1 lock button now: ' + lockState);
    await waitFor(() =>
      page2.evaluate(() => {
        const b = [...document.querySelectorAll('.badge')].find((el) => el.textContent.includes('قفل'));
        return !!b;
      })
    );
    log('ROOM LOCK TEST PASSED — page2 sees lock badge');

    // دست بلند توسط سارا؛ علی ببیند
    await page2.evaluate(() => {
      const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('دست بلند'));
      if (btn) btn.click();
    });
    await waitFor(() =>
      page1.evaluate(() => {
        const b = [...document.querySelectorAll('.hands-list .badge')].some((el) => el.textContent.includes('سارا'));
        return b;
      })
    );
    log('RAISE HAND TEST PASSED — page1 sees سارا hand raised');

    // سارا اتاق را باز کند؟ نباید — چون میزبان نیست (دکمه غیرفعال است)
    const sarahLockDisabled = await page2.evaluate(() => {
      const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('قفل اتاق') || el.textContent.includes('باز کردن اتاق'));
      return btn ? btn.disabled : true;
    });
    if (!sarahLockDisabled) throw new Error('سارا (غیرمیزبان) نباید بتواند قفل را تغییر دهد');
    log('HOST ONLY TEST PASSED — non-host cannot change lock');

    // پایان جلسه توسط علی
    await page1.evaluate(() => {
      const btn = [...document.querySelectorAll('.tools-panel button')].find((el) => el.textContent.includes('پایان جلسه'));
      if (btn) btn.click();
    });
    await waitFor(() =>
      page2.evaluate(() => location.pathname === '/' || location.pathname.includes('home'))
    );
    log('END MEETING TEST PASSED — page2 redirected to home');
  } catch (e) {
    await dumpPage(page2, 'page2-after-meeting-controls');
    throw e;
  }

  finish(0, 'ALL E2E TESTS PASSED');
})().catch((e) => {
  console.error('[e2e] FAILED:', e && e.stack ? e.stack : e);
  finish(1, 'TEST ERROR');
});
