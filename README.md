# CAT AJIL — Cloudflare Workers + Pages (সম্পূর্ণ সিকিউর সেটআপ)

**বিস্তারিত ধাপে ধাপে গাইড দেখুন → [GUIDE-BANGLA.md](GUIDE-BANGLA.md)**

```
catajil-cloudflare/
├── GUIDE-BANGLA.md          ← 🇧🇩 পুরো সেটআপ গাইড (এটা পড়ুন)
├── ENV-VARS.txt             ← সব environment variable কপি-পেস্ট লিস্ট
├── firebase/
│   ├── firestore.rules      ← Firestore rules (সম্পূর্ণ লক — কেউ ডেটা দেখতে পারবে না)
│   └── database.rules.json  ← Realtime Database rules (লক)
├── worker/                  ← Cloudflare Worker (API + Admin API + Telegram Bot)
│   ├── wrangler.toml        ← প্রজেক্ট কনফিগ + non-secret vars
│   ├── secrets.json         ← 🔐 BOT_TOKEN + FIREBASE_SERVICE_ACCOUNT + WEBHOOK_SECRET (আগেই বসানো)
│   └── src/worker.js        ← ব্যাকএন্ড কোড (সব সিকিউরিটি এখানে)
└── pages/                   ← Cloudflare Pages (static frontend — কোনো secret নেই)
    ├── index.html           ← মিনি অ্যাপ (full screen + native back/exit button)
    ├── admin.html           ← অ্যাডমিন কন্ট্রোল প্যানেল
    ├── config.js            ← 👈 শুধু apiUrl বসাতে হবে (Worker URL)
    ├── firebase-config.js   ← 👈 শুধু apiKey + appId বসাতে হবে (লগইনের জন্য)
    ├── api.js               ← ব্যাকএন্ড ক্লায়েন্ট (কোনো secret নেই)
    ├── tonconnect-manifest.json
    └── icon.png
```

## কী বদলেছে (সংক্ষেপে)

| আগে | এখন |
| --- | --- |
| Firebase + bot token frontend-এ | frontend-এ কোনো secret নেই — সব Cloudflare Worker secrets-এ |
| ব্রাউজার সরাসরি Firestore পড়ত/লিখত | Firestore rules সম্পূর্ণ বন্ধ; শুধু Worker (service account) ডেটা টাচ করে |
| Bot polling (Node হোস্ট লাগত) | Bot এখন Worker-এর webhook মোডে (২৪/৭, কোনো আলাদা সার্ভার নেই) |
| Cloud Functions auth | Worker প্রতি রিকোয়েস্টে Telegram initData যাচাই করে |
| অ্যাডমিন প্যানেল সরাসরি DB-তে | অ্যাডমিন Google লগইন → Worker সব কাজ করে (email যাচাই সার্ভারে) |

## দ্রুত শুরু (৩টি কমান্ড + ২টি পেস্ট)

```bash
npx wrangler login
cd worker && npx wrangler deploy && npx wrangler secret bulk secrets.json
# Worker URL কপি করে pages/config.js এর apiUrl এ পেস্ট করুন
cd ../pages && npx wrangler pages deploy . --project-name cat-ajil
```

তারপর ব্রাউজারে খুলুন: `https://<আপনার-worker-url>/api/telegram-setup?key=Catajil-Wh2026-Xk92mQ4vR7`
→ বট লাইভ। বিস্তারিত: GUIDE-BANGLA.md
