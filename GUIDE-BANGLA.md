# CAT AJIL — Cloudflare Workers + Pages সেটআপ গাইড (বাংলা)

এই গাইড ধাপে ধাপে অনুসরণ করলে কোনো কোড লিখতে হবে না — শুধু কমান্ড চালাতে হবে আর ২-৩টি জায়গায় কপি-পেস্ট করতে হবে। সব গোপন তথ্য (bot token, Firebase key) এখন থাকবে **শুধু Cloudflare Worker-এর environment variables (secrets)** এর ভিতরে — frontend-এ কোনো key নেই, এবং Firestore rules এমনভাবে বন্ধ করা যাবে যে পৃথিবীতে কেউ সরাসরি আপনার ডেটাবেস দেখতে, এডিট করতে, ডিলিট করতে বা বদলাতে পারবে না।

---

## ধাপ ০ — যা যা লাগবে

1. এই zip ফোল্ডারটি কোথাও এক্সট্র্যাক্ট করুন (যেমন `Desktop/catajil-cloudflare`)।
2. **Node.js** (LTS ভার্সন) ইনস্টল থাকতে হবে — https://nodejs.org থেকে ডাউনলোড করে Next-Next দিয়ে ইনস্টল করুন।
3. একটি **Cloudflare account** (ফ্রি) — https://dash.cloudflare.com/sign-up
4. আপনার **Firebase প্রজেক্ট**: `cat-ajil` (আগেই আছে)।
5. আপনার টার্মিনাল/কমান্ড প্রম্পট:
   - Windows: Start মেনুতে `cmd` বা `PowerShell` লিখে খুলুন
   - Mac: `Terminal` অ্যাপ

টার্মিনাল খুলে Node ঠিকমতো ইনস্টল হয়েছে কি না পরীক্ষা করুন:

```bash
node -v
```
ভার্সন নম্বর (যেমন `v22.x.x`) দেখালে ঠিক আছে।

---

## ধাপ ১ — Firebase Console সেটআপ (৫ মিনিট)

### ১.১ Firestore Security Rules সম্পূর্ণ বন্ধ করুন (সবচেয়ে গুরুত্বপূর্ণ ধাপ)

এই রুলস বসালে **কোনো ক্লায়েন্ট** (ব্রাউজার, অ্যাপ, কেউ না) সরাসরি Firestore পড়তে/লিখতে পারবে না। ডেটাবেস শুধু আপনার Cloudflare Worker (service account দিয়ে) টাচ করতে পারবে — সেটি নিয়মের বাইরে, সার্ভার সাইডে কাজ করে।

1. https://console.firebase.google.com → প্রজেক্ট **cat-ajil** খুলুন
2. বাম মেনু থেকে **Firestore Database** → উপরের ট্যাব থেকে **Rules** ক্লিক করুন
3. পুরনো সব লেখা মুছে নিচেরটা হুবহু পেস্ট করুন:

```
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

4. **Publish** বাটনে ক্লিক করুন।

> এখানে একটি বিষয় পরিষ্কার করা দরকার: `allow read, write: if false` মানে ফ্রন্টএন্ড থেকে কারও জন্য কিছুই অনুমোদিত নয় — দেখা, লেখা, এডিট, ডিলিট সব বন্ধ। আপনার Worker `service account` দিয়ে যেভাবে Firebase Admin হিসেবে ঢোকে, সেই পথে এই রুলস প্রযোজ্য হয় না (Google-এর নিয়মেই admin access security rules bypass করে)। তাই অ্যাডমিন প্যানেল ঠিকমতো কাজ করবে, আর বাইরের কেউ কিছুই করতে পারবে না।

(এই একই rules `firebase/firestore.rules` ফাইলেও দেওয়া আছে। Realtime Database ব্যবহার না করলে `database.rules.json` দরকার হয় না — তবে দিয়ে দেওয়া আছে, যদি কখনো লাগে।)

### ১.২ Web config থেকে apiKey + appId কপি করুন (অ্যাডমিন লগইনের জন্য)

অ্যাডমিন প্যানেলের "Continue with Google" লগইনের জন্য Firebase-এর পাবলিক web config লাগবে — এটি কোনো গোপন তথ্য নয়, এটি দিয়ে ডেটাবেসে ঢোকা যায় না (কারণ ধাপ ১.১-এ সব বন্ধ করা হয়েছে)।

1. Firebase Console → ⚙️ **Project settings** → **General** ট্যাব
2. নিচে স্ক্রল করে **Your apps** সেকশনে যান → Web app (`</>` আইকন) — আপনার আগের অ্যাপটি থাকতে হবে; না থাকলে **Add app → Web** দিয়ে নাম দিয়ে বানিয়ে নিন (Hosting লাগবে না)
3. **Config** ভিউতে এমন কোড দেখবেন:

```js
const firebaseConfig = {
  apiKey: "AIzaSy....",
  authDomain: "cat-ajil.firebaseapp.com",
  projectId: "cat-ajil",
  storageBucket: "cat-ajil.appspot.com",
  messagingSenderId: "104760807702439299425",
  appId: "1:104760807702439299425:web:xxxxxxxxxxxx"
};
```

4. এই দুটি value কপি করুন: `apiKey` এবং `appId`
5. এক্সট্র্যাক্ট করা ফোল্ডারে যান → `pages/firebase-config.js` খুলুন (Notepad/VS Code দিয়ে) → নিচের দুটি লাইনে পেস্ট করুন:

```
apiKey: "PASTE_FIREBASE_WEB_API_KEY_HERE",   ← এখানে AIza... পেস্ট
appId: "PASTE_FIREBASE_WEB_APP_ID_HERE"      ← এখানে 1:1047608...:web:... পেস্ট
```

ফাইল সেভ করুন। বাকি লাইনগুলো (authDomain, projectId ইত্যাদি) আগেই ঠিক করা আছে — ধুইবেন না।

### ১.৩ Authorized domain যোগ করুন (Google লগইন চলার জন্য)

1. Firebase Console → **Authentication** → উপরের ট্যাব **Settings** → **Authorized domains**
2. **Add domain** → লিখুন: `cat-ajil.pages.dev` → Add

> যদি আপনার Pages ঠিকানা অন্য হয় (ধাপ ৪ দেখুন) — সেই ঠিকানাটিও এখানে যোগ করতে হবে।

### ১.৪ Sign-in method চেক করুন

- **Authentication → Sign-in method**: `Google` — Enabled (আপনি আগেই অন করেছেন) ✔
- `Anonymous` — নতুন সিস্টেমে দরকার **নেই**; অন থাকলেও কোনো সমস্যা নেই, রেখে দিতে পারেন।

### ১.৫ পুরনো Cloud Function বন্ধ করুন (যদি থাকে)

আগের `index.js` (telegramAuth Cloud Function) আর লাগবে না — নতুন Worker নিজেই initData যাচাই করে। যদি Firebase-এ Functions ডিপ্লয় করা থাকে, Firebase Console → Functions → পুরনো function টি Delete করে দিন (না করলেও ক্ষতি নেই, শুধু অপ্রয়োজনীয় খরচ হতে পারে)।

---

## ধাপ ২ — Cloudflare লগইন

টার্মিনাল খুলে (Windows-এ zip যেখানে এক্সট্র্যাক্ট করেছেন সেখানে address bar-এ `cmd` লিখে Enter দিলে সেই ফোল্ডারে টার্মিনাল খুলবে), তারপর:

```bash
npx wrangler login
```

- ব্রাউজার খুলবে → Cloudflare এ **Allow / Login** ক্লিক করুন
- টার্মিনালে `Successfully logged in` দেখলে হয়ে গেছে

---

## ধাপ ৩ — Worker ডিপ্লয় (ব্যাকএন্ড + বট)

টার্মিনালে একে একে চালান:

```bash
cd worker
npx wrangler deploy
```

শেষে এমন আউটপুট আসবে:

```
Deployed catajil-api triggers (x.xx sec)
  https://catajil-api.আপনার-নাম.workers.dev
```

👉 **এই URL টি কপি করে খাতায় নোট করুন** — এটাই আপনার API ঠিকানা। (পরে `pages/config.js`-এ এটা বসাতে হবে।)

### ৩.১ Secrets বসান (এক কমান্ড — কিছু টাইপ করতে হবে না)

`worker/secrets.json` ফাইলে আপনার তিনটি secret আগেই বসানো আছে (bot token, Firebase service account, webhook secret)। এখন শুধু:

```bash
npx wrangler secret bulk secrets.json
```

`🌀 Uploading 3 secrets... Success` জাতীয় মেসেজ দেখবেন। এরপর নিরাপত্তার জন্য `secrets.json` ফাইলটি ডিলিট করে দিন (কমান্ড):

```bash
del secrets.json      (Windows)
rm secrets.json       (Mac/Linux)
```

### ৩.২ Worker চলছে কি না পরীক্ষা

ব্রাউজারে খুলুন: `https://catajil-api.আপনার-নাম.workers.dev`

`{"ok":true,"service":"catajil-api",...}` দেখলে ব্যাকএন্ড লাইভ ✔

### ৩.৩ বট চালু করুন (webhook সেটআপ — একবারই খুলতে হয়)

ব্রাউজারে খুলুন (নিজের Worker URL দিয়ে):

```
https://catajil-api.আপনার-নাম.workers.dev/api/telegram-setup?key=Catajil-Wh2026-Xk92mQ4vR7
```

সবুজ ✅ **"Webhook setup successful!"** পেজ দেখলে:
- আপনার বট (@CatAjilBot) এখন Cloudflare Worker-এ ২৪/৭ চলছে — আলাদা Node সার্ভার আর লাগবে না
- বটের Menu Button, /start, /balance, /play কমান্ড সব সেট হয়ে গেছে

---

## ধাপ ৪ — Worker URL বসান (এক লাইন)

`pages/config.js` ফাইল খুলুন (Notepad/VS Code দিয়ে)। শুধু **একটি লাইন** বদলান:

```js
apiUrl: "PASTE_YOUR_WORKER_URL_HERE",
```

এখানে আপনার Worker URL পেস্ট করুন, যেমন:

```js
apiUrl: "https://catajil-api.আপনার-নাম.workers.dev",
```

ফাইল সেভ করুন। (এটাই এই পুরো সেটআপে frontend ফাইলে হাত দেওয়ার একমাত্র জায়গা — এখানে কোনো secret বসানো হয় না।)

---

## ধাপ ৫ — Pages ডিপ্লয় (frontend: মিনি অ্যাপ + অ্যাডমিন প্যানেল)

```bash
cd pages
npx wrangler pages deploy . --project-name cat-ajil
```

- প্রথমবার চাইলে কিছু বললে `Create a new project` নির্বাচন করুন (Enter)
- Production branch জিজ্ঞেস করলে: `main` লিখে Enter
- শেষে এমন আউটপুট আসবে:

```
✨ Deployment complete! Take a peek over at https://xxxxxxxx.cat-ajil.pages.dev
```

আপনার স্থায়ী ঠিকানা: **https://cat-ajil.pages.dev** (মিনি অ্যাপ) এবং **https://cat-ajil.pages.dev/admin.html** (অ্যাডমিন প্যানেল)

> ⚠️ যদি `A project with this name already exists and is connected to Git` জাতীয় error আসে, তাহলে পুরনো cat-ajil প্রজেক্টটি Git-connected। তখন নতুন নাম দিন: `npx wrangler pages deploy . --project-name cat-ajil-app` — তারপর: (১) নতুন URL টি Firebase Authorized domains-এ যোগ করুন, (২) `worker/wrangler.toml`-এ `APP_URL` বদলে আবার `npx wrangler deploy`, (৩) বট setup পেজটি আবার খুলুন।

---

## ধাপ ৬ — BotFather চেক (একবার)

আপনার মিনি অ্যাপের লিংক আগে থেকেই `t.me/CatAjilBot/app` হয়ে আছে। নিশ্চিত করতে:

1. Telegram-এ @BotFather খুলুন → `/myapps` → **CatAjilBot** নির্বাচন
2. **Bot Settings → Menu Button** — এটি Worker নিজেই সেট করে দিয়েছে (ধাপ ৩.৩); যাচাই করতে দেখুন URL টি `https://cat-ajil.pages.dev`
3. **Bot Settings → Web App / Mini App** এ short name `app` এবং URL `https://cat-ajil.pages.dev` থাকতে হবে (আগে থেকেই থাকলে কিছু করতে হবে না)

> পুরনো polling bot কোথাও চলছে হলে (যেমন অন্য কোনো সার্ভারে `node bot.js`) ওটা **বন্ধ করুন**, নাহলে webhook আর polling দুটো একসাথে কাজ করবে না।

---

## ধাপ ৭ — সব টেস্ট করুন ✅

| # | টেস্ট | কীভাবে |
| --- | --- | --- |
| 1 | মিনি অ্যাপ খোলা | Telegram-এ `t.me/CatAjilBot/app` খুলুন — গেম full screen-এ খুলবে |
| 2 | ট্যাপ সেভ | কয়েকবার ট্যাপ করে অ্যাপ বন্ধ করে আবার খুলুন — ব্যালেন্স থাকবে |
| 3 | ডিভাইস রিস্টোর | অন্য ফোন/PC-তে একই Telegram অ্যাকাউন্ট দিয়ে খুলুন — সার্ভার থেকে প্রোগ্রেস ফিরে আসবে |
| 4 | বট | বটকে `/start` ও `/balance` পাঠান — ব্যালেন্স দেখাবে |
| 5 | রেফারেন্স | Friends ট্যাবের লিংক শেয়ার করে নতুন অ্যাকাউন্টে খুলুন — referrer-এর ব্যালেন্স +২,৫০০ |
| 6 | অ্যাডমিন লগইন | `cat-ajil.pages.dev/admin.html` → "Sign in with Google instead" → **smoslim68@gmail.com** দিয়ে লগইন |
| 7 | অ্যাডমিন ডেটা | Dashboard-এ players/coins দেখা যাচ্ছে কি না; Players ট্যাবে একজনের coins এডিট করে Save |
| 8 | অ্যাপ কন্ট্রোল | Maintenance mode ON → মিনি অ্যাপে সাথে সাথে maintenance মেসেজ (১০ সেকেন্ডের ভিতরে) |
| 9 | Withdrawal | ওয়ালেটে টেস্ট TON দিয়ে withdraw request → অ্যাডমিন প্যানেলের Withdrawals ট্যাবে দেখাবে → Mark paid |

অ্যাডমিন প্যানেলে প্রথমবার Google দিয়ে লগইনের পর **App Controls** ট্যাবে "Set your admin password" বক্স আসবে — সেখানে পাসওয়ার্ড সেট করে রাখলে পরে শুধু Gmail + পাসওয়ার্ড দিয়েও ঢুকতে পারবেন।

---

## ধাপ ৮ — নিরাপত্তা চেকলিস্ট (কেন ডেটা লিক হতে পারে না)

1. **Frontend-এ কোনো secret নেই**: `index.html`, `admin.html`, `config.js`, `api.js` — কোথাও bot token বা Firebase key নেই। কেউ পেজ source দেখে কিছু পাবে না।
2. **Firestore rules = সম্পূর্ণ বন্ধ**: যে-ই যত ক্ষমতাই থাকুক, ব্রাউজার থেকে Firestore-এ read/write/modify/delete সব blocked।
3. **Service account শুধু Worker-এ**: FIREBASE_SERVICE_ACCOUNT Cloudflare secret হিসেবে সার্ভারে আছে — Cloudflare dashboard ছাড়া কেউ দেখতেই পারবে না।
4. **প্রতি রিকোয়েস্টে Telegram যাচাই**: Worker প্রতিটি প্লেয়ার API call-এ Telegram-এর ক্রিপ্টোগ্রাফিক initData signature যাচাই করে — ফেক ব্রাউজার/স্ক্রিপ্ট দিয়ে কারও ব্যালেন্স টাচ করা যাবে না।
5. **অ্যাডমিন যাচাই সার্ভারে**: অ্যাডমিন API-তে Google ID token সিগনেচার + ইমেইল (smoslim68@gmail.com) Worker-এই মিলিয়ে দেখে — ক্লায়েন্ট কোড বদলে কিছু লাভ নেই।
6. **Withdrawal সার্ভারে ভ্যালিডেট হয়**: TON ব্যালেন্স কাটা, minimum check, withdraw on/off — সব Worker নিজে করে; ক্লায়েন্ট চালাকি করতে পারে না।
7. **Anti-cheat clamp**: সার্ভার প্রতি sync-এ অস্বাভাবিক বিশাল coin jump কেটে দেয় (legit গেমপ্লের উপরে কোনো প্রভাব নেই)।
8. **Webhook secret**: বট এন্ডপয়েন্টে Telegram ছাড়া অন্য কেউ request পাঠাতে পারে না।

ভবিষ্যতে bot token rotate করলে: নতুন token দিয়ে আবার `npx wrangler secret bulk secrets.json` (নতুন secrets.json বানিয়ে) চালান এবং setup URL একবার খুলুন।

---

## সমস্যা হলে (Troubleshooting)

| সমস্যা | সমাধান |
| --- | --- |
| অ্যাপে "session failed" / ব্যালেন্স সেভ হয় না | `pages/config.js`-এ `apiUrl` ঠিক আছে কি না দেখুন (শেষে `/` থাকবে না); Worker লাইভ কি না পরীক্ষা করুন (ধাপ ৩.২) |
| ব্রাউজারে (Telegram-এর বাইরে) খুললে প্রোগ্রেস সেভ হয় না | স্বাভাবিক — Telegram ছাড়া initData যাচাই হয় না; মিনি অ্যাপ সবসময় Telegram-এর ভিতরে খুলুন |
| Google লগইনে "unauthorized domain" | ধাপ ১.৩ — `cat-ajil.pages.dev` Authorized domains-এ যোগ করুন |
| অ্যাডমিন প্যানেলে "Data load failed: forbidden" | `worker/wrangler.toml`-এ `ADMIN_EMAIL` ঠিক আছে কি না; আপনি ঠিক ইমেইল (smoslim68@gmail.com) দিয়ে লগইন করেছেন কি না; `npx wrangler deploy` আবার চালান |
| অ্যাডমিন প্যানেলে apiKey error | ধাপ ১.২ — `pages/firebase-config.js`-এ apiKey/appId পেস্ট করে Pages আবার deploy করুন |
| বট রেসপন্স দেয় না | ধাপ ৩.৩ setup URL আবার খুলুন; পুরনো polling bot বন্ধ আছে কি না দেখুন |
| `del secrets.json` পরেও secrets বদলাতে চান | Cloudflare Dashboard → Workers & Pages → catajil-api → Settings → Variables and Secrets |
| Pages deploy-এ "project connected to Git" error | ধাপ ৫-এর নোট দেখুন (নতুন project name ব্যবহার করুন) |
| Maintenance মেসেজ দেখাচ্ছে কিন্তু গেম চাই | অ্যাডমিন প্যানেল → App Controls → Maintenance OFF → Save |

---

## প্রশ্নোত্তর

**প্র: ডেটা এখন কোথায় থাকে?**
উ: Firebase Firestore-এ (আগের মতোই)। শুধু পড়া/লেখার পথ এখন একটাই — Cloudflare Worker। রুলস বন্ধ থাকায় ফ্রন্টএন্ড থেকে কেউ কিছু দেখতে বা বদলাতে পারে না।

**প্র: পুরনো প্লেয়ারদের ডেটা হারাবে?**
উ: না। একই Firestore ডেটাবেস ব্যবহার হচ্ছে (`users` কালেকশন)। প্লেয়ার পরেরবার খুললে সার্ভার থেকে প্রোগ্রেস এসে যোগ দিবে।

**প্র: Firebase Anonymous auth লাগবে?**
উ: নতুন সিস্টেমে লাগে না (Worker নিজের session যাচাই করে)। অন থাকলে সমস্যা নেই।

**প্র: অ্যাডমিন প্যানেলের সব ফিচার আগের মতো আছে?**
উ: হ্যাঁ — Dashboard, Players এডিট, Withdrawals (Paid/Approve/Reject), Maintenance + announcement, feature switches, Economy, Tasks/Store/Boosts এডিটর সব আছে। আপডেট এখন ১০ সেকেন্ড অন্তর অটো-রিফ্রেশ হয়।

**প্র: মিনি অ্যাপে নতুন কী যোগ হয়েছে?**
উ: Full screen (Telegram-এর রিকোয়েস্ট করা নতুন version-এ), native Back Button (ভিতরের পেজে = পিছনে, Home-এ = অ্যাপ exit), আর header-এ exit (X) বাটন।

**প্র: খরচ কত?**
উ: Cloudflare Workers free plan দিনে ১,০০,০০০ request পর্যন্ত ফ্রি; Pages ও ফ্রি। Firebase আগের মতোই।
