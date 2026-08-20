# مسترپلن پیاده‌سازی اپلیکیشن چت WebRTC برای شبکه داخلی

> نسخه: 1.0 | تکنولوژی: Angular + Node.js | هدف: چت متنی، اشتراک صفحه، انتقال فایل روی LAN

---

## ۱) خلاصه پروژه

اپلیکیشن تحت وب که روی شبکه داخلی (LAN) اجرا می‌شود و کاربران می‌توانند:

| قابلیت | توضیح |
|---|---|
| چت متنی | گفتگوی یک‌به‌یک و گروهی (Mesh) |
| اشتراک صفحه | به اشتراک گذاشتن صفحه نمایش یا یک تب مرورگر |
| انتقال فایل | ارسال فایل به کاربر متصل با نمایش درصد پیشرفت |

**نکته کلیدی WebRTC:** انتقال صوت/تصویر/صفحه/فایل به صورت **Peer-to-Peer** مستقیم بین مرورگرها انجام می‌شود و سرور فقط برای **سیگنالینگ** (معرفی دو طرف به هم) لازم است. بنابراین در شبکه داخلی ترافیک حجیم از سرور عبور نمی‌کند.

---

## ۲) معماری کلی

```
┌──────────────┐          ┌──────────────┐
│  مرورگر کاربر  │          │  مرورگر کاربر  │
│  (Angular)    │          │  (Angular)    │
└──────┬───────┘          └──────┬───────┘
       │   WebSocket (سیگنالینگ)   │
       └──────────┬───────────────┘
                  │
        ┌─────────┴─────────┐
        │  Signaling Server  │
        │   Node.js + ws     │
        └───────────────────┘
        و همچنین:
       WebRTC / DataChannel (P2P مستقیم بین دو مرورگر)
```

- **سرور سیگنالینگ:** Node.js + `ws` — فقط پیام‌های `offer / answer / ICE` را بین کاربران رله می‌کند.
- **چت، فایل و صفحه:** روی اتصال `RTCPeerConnection` مستقیم بین دو کاربر رد و بدل می‌شود.

**معماری شبکه:** **Mesh** — برای LAN با تعداد کاربر محدود (۳ تا ۱۰ نفر) ساده‌ترین و کافی است. هر کاربر به همه متصل می‌شود. (در صورت نیاز آینده، می‌توان به SFU مثل mediasoup مهاجرت کرد ولی فعلاً لازم نیست.)

---

## ۳) تکنولوژی‌های پیشنهادی

| لایه | انتخاب | چرا |
|---|---|---|
| فرانت‌اند | **Angular 18+** (Standalone Components) | ساده و مدرن، خروجی سریع |
| سرور سیگنالینگ | **Node.js + Express + ws** | کم‌وابستگی، کافی برای LAN |
| انتقال فایل | **RTCDataChannel** (reliable + ordered) | انتقال قابل اعتماد روی TCP/SCTP |
| اشتراک صفحه | **getDisplayMedia** + VideoTrack به PeerConnection | API بومی مرورگر |
| STUN | اختیاری (مثلاً Google STUN) | روی LAN معمولاً لازم نیست اما برای زیرشبکه/وی‌پی‌ان کمک می‌کند |

---

## ۴) پیام‌های سیگنالینگ (قرارداد JSON)

تمام پیام‌ها JSON با فیلد `type` هستند. سرور فقط رله می‌کند:

```json
// کلاینت -> سرور
{ "type": "join",     "room": "meeting-1", "name": "علی" }
{ "type": "offer",    "room": "meeting-1", "to": "کاربر-هدف", "sdp": "..." }
{ "type": "answer",   "room": "meeting-1", "to": "کاربر-هدف", "sdp": "..." }
{ "type": "ice",      "room": "meeting-1", "to": "کاربر-هدف", "candidate": "..." }
{ "type": "leave",    "room": "meeting-1" }

// سرور -> کلاینت
{ "type": "room-users",   "users": ["کاربر-a", "کاربر-b"] }
{ "type": "offer/answer/ice", "from": "کاربر-فرستنده", ... }
{ "type": "user-joined",  "user": "کاربر-b" }
{ "type": "user-left",    "user": "کاربر-b" }
```

### جریان اتصال دو کاربر (Peer A به Peer B)

1. هر دو به اتاق (room) ملحق می‌شوند و لیست کاربران را دریافت می‌کنند.
2. **Peer A** یک `RTCPeerConnection` می‌سازد، `createOffer()` را اجرا و از طریق سرور به B می‌فرستد.
3. **Peer B** بعد از دریافت offer، `setRemoteDescription()` و سپس `createAnswer()` و ارسال answer به A.
4. هر دو رویداد `onicecandidate` را می‌گیرند و candidateها را رد و بدل می‌کنند.
5. با باز شدن `DataChannel` و فعال شدن Media، اتصال برقرار است.

---

## ۵) پیام‌های DataChannel (بعد از اتصال P2P)

برای چت و فایل از همان DataChannel استفاده می‌کنیم:

```json
{ "kind": "chat",  "text": "سلام", "sender": "علی" }
{ "kind": "file-meta", "fileId": "u1", "fileName": "report.pdf", "size": 2048, "sender": "علی" }
{ "kind": "file-chunk", "fileId": "u1", "seq": 12, "data": "base64..." }
{ "kind": "file-end",  "fileId": "u1" }
{ "kind": "file-ack",  "fileId": "u1", "seq": 12 }   // برای قطعات مطمئن (اختیاری)
```

**روش انتقال فایل (ساده):**
- فایل با `file.slice(start, end)` به قطعات ۱۶KB تا ۶۴KB تقسیم می‌شود.
- هر قطعه به صورت base64 روی DataChannel (reliable) فرستاده می‌شود.
- دریافت‌کننده قطعات را جمع می‌کند و با `Blob` فایل را بازسازی و دانلود می‌کند.
- پیشرفت = `(قطعات ارسالی / کل قطعات) × ۱۰۰`

> نکته: برای فایل‌های بزرگ (بالای ۵۰MB) قطعه‌بندی با `file-chunk` + تأیید `file-ack` توصیه می‌شود تا روی شبکه LAN پایدار بماند.

---

## ۶) اشتراک صفحه

1. دکمه «اشتراک صفحه» → `await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })`
2. گرفتن ویدیوترک صفحه: `screenTrack = stream.getVideoTracks()[0]`
3. افزودن به PeerConnection موجود: `peer.addTrack(screenTrack, screenStream)`
4. طرف مقابل با `ontrack` ویدیو را دریافت و در `<video autoplay playsinline>` نمایش می‌دهد.
5. برای قطع: `screenTrack.stop()` و `sender.replaceTrack(null)` یا `peer.removeTrack(sender)`.

---

## ۷) ساختار پروژه

```
simpleRTC/
├── server/                    # سرور سیگنالینگ
│   ├── package.json
│   └── index.js               # Express + ws + مدیریت room
└── client/                    # اپلیکیشن Angular
    └── src/
        └── app/
            ├── app.config.ts
            ├── app.routes.ts
            ├── home/          # صفحه ورود (نام + ساخت/ورود به اتاق)
            ├── room/          # صفحه اصلی اتاق
            │   ├── room.component.ts
            │   └── room.component.html
            ├── core/
            │   ├── signaling.service.ts      # اتصال WebSocket به سرور
            │   ├── peer.service.ts           # RTCPeerConnection + DataChannel
            │   ├── chat.service.ts           # ارسال/دریافت پیام چت
            │   ├── file-transfer.service.ts  # قطعه‌بندی/بازسازی فایل
            │   └── screen-share.service.ts   # getDisplayMedia + track
            └── models/
                ├── signaling-message.ts
                ├── chat-message.ts
                └── file-transfer.ts
```

**سرور سیگنالینگ (خلاصه پیاده‌سازی `index.js`):**

```js
const { WebSocketServer } = require('ws');
const wss = new WebSocketServer({ port: 8080 });
const rooms = new Map(); // roomId -> Map<userId, ws>

wss.on('connection', (ws) => {
  ws.userId = crypto.randomUUID();
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'join') {
      ws.room = msg.room;
      rooms.get(msg.room)?.forEach(client => client.send(JSON.stringify({ type: 'user-joined', user: ws.userId })));
      const room = rooms.get(msg.room) || new Map();
      room.set(ws.userId, ws);
      rooms.set(msg.room, room);
      ws.send(JSON.stringify({ type: 'room-users', users: [...room.keys()] }));
    } else if (['offer', 'answer', 'ice'].includes(msg.type)) {
      rooms.get(ws.room)?.get(msg.to)?.send(JSON.stringify({ ...msg, from: ws.userId }));
    } else if (msg.type === 'leave') {
      rooms.get(ws.room)?.delete(ws.userId);
    }
  });
  ws.on('close', () => {
    rooms.get(ws.room)?.delete(ws.userId);
    rooms.get(ws.room)?.forEach(client => client.send(JSON.stringify({ type: 'user-left', user: ws.userId })));
  });
});
```

---

## ۸) راهنمای تنظیم ICE (شبکه داخلی)

```ts
const config: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' } // اختیاری؛ روی LAN صرفاً پشتیبان
  ]
};
```

- روی LAN، فقط **host candidate** کافی است (اینترنت لازم نیست).
- اگر کاربران در زیرشبکه‌های متفاوت یا روی VPN باشند، STUN کمک می‌کند.
- اگر دسترسی اینترنت نیست، همین `[]` خالی هم روی LAN کار می‌کند.

---

## ۹) نقشه راه پیاده‌سازی (Roadmap)

### فاز ۰ — زیرساخت (نیم روز)
- [ ] ساخت `server/` و پیاده‌سازی سرور سیگنالینگ (فصل ۴ و ۷)
- [ ] تست سرور با ابزار ساده WebSocket

### فاز ۱ — اتصال P2P (۱ روز)
- [ ] ساخت پروژه Angular: `ng new client`
- [ ] صفحه خانه: نام کاربر + ساخت/ورود به اتاق
- [ ] سرویس `signaling.service` و `peer.service`
- [ ] اتصال دو تب/دو سیستم و برقراری DataChannel
- [ ] نمایش لیست کاربران آنلاین اتاق

### فاز ۲ — چت متنی (نیم روز)
- [ ] سرویس `chat.service` روی DataChannel
- [ ] UI چت: لیست پیام‌ها + ورودی پیام + نمایش وضعیت اتصال

### فاز ۳ — اشتراک صفحه (نیم روز)
- [ ] `getDisplayMedia` و افزودن track
- [ ] ویدیوی گیرنده در `room.component.html`
- [ ] دکمه استاپ/قطع اشتراک

### فاز ۴ — انتقال فایل (۱ روز)
- [ ] سرویس `file-transfer.service` (قطعه‌بندی/بازسازی/پیشرفت)
- [ ] UI انتخاب فایل + نوار پیشرفت ارسال/دریافت + دکمه دانلود
- [ ] تست فایل‌های کوچک و بزرگ (۱MB، ۱۰MB، ۵۰MB)

### فاز ۵ — تکمیل و پایداری (نیم روز)
- [ ] مدیریت خروج کاربران، قطع اتصال، reconnect سیگنالینگ
- [ ] خطاها و اعلان‌ها (Toast)
- [ ] تست روی حداقل ۳ سیستم واقعی در LAN
- [ ] بیلد پروداکشن و راه‌اندازی

---

## ۱۰) نحوه اجرا

```bash
# سرور سیگنالینگ
cd server
npm install
npm start        # روی پورت 8080

# کلاینت Angular
cd client
npm install
ng serve --host 0.0.0.0 --port 4200
# دسترسی: http://<IP-سیستم>:4200  از بقیه سیستم‌های شبکه
```

**نکات راه‌اندازی:**
- فایروال ویندوز: پورت 4200 (HTTP) و 8080 (WS) را باز کنید.
- برای HTTPS/محدودیت‌های مرورگر (getDisplayMedia و WebRTC به صورت پیش‌فرض روی localhost/HTTPS کار می‌کنند): در LAN با IP مستقیم، `getUserMedia/getDisplayMedia` به context امن نیاز دارد؛ اگر خطا داد، از `ng serve --host 0.0.0.0 --ssl` یا پروکسی معکوس با گواهی محلی استفاده کنید.

---

## ۱۱) ملاحظات فنی و محدودیت‌ها

| مورد | توضیح |
|---|---|
| تعداد کاربران | Mesh برای ۳–۱۰ کاربر مناسب است؛ بالاتر به SFU نیاز است |
| اتصال ۵۰۵/ssl | در مرورگرهای جدید Screen Capture فقط در context امن (localhost/HTTPS) در دسترس است |
| اتصال ۵۰۶/فایل‌های بزرگ | در شبکه‌های ضعیف از chunk کوچک‌تر + `file-ack` استفاده کنید |
| امنیت | در LAN واقعی می‌توان DTLS (پیش‌فرض WebRTC) را به عنوان رمزنگاری اعتماد کرد؛ سیگنالینگ ساده است و برای محیط داخلی کافی است |
| نگهداری | بدون پایگاه‌داده؛ همه چیز لحظه‌ای است (بدون ذخیره‌سازی پیام/فایل) — مطابق نیاز «ساده و کاربردی» |

---

## ۱۲) معیار موفقیت (Definition of Done)

1. دو کاربر روی دو سیستم LAN به اتاق ملحق شوند و لیست هم را ببینند.
2. چت متنی دوطرفه با تأخیر کمتر از ۲۰۰ms برقرار شود.
3. اشتراک صفحه با کیفیت قابل قبول و قطع/ادامه بدون خطا کار کند.
4. فایل حداقل ۱۰MB با نمایش درصد و بازسازی سالم منتقل شود.
5. خروج/کرش یک کاربر باعث از کار افتادن بقیه نشود.
