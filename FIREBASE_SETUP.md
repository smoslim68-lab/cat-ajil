# Cat Ajil - Full Firebase Control Setup

The WHOLE app is controlled from the Firebase Console. After this one-time
setup you never need to redeploy to change tasks, rewards, prices or rules.

## What you control from Firebase Console (Firestore Database)

| Where | What it controls |
|---|---|
| `config/app` | Maintenance on/off + message, announcement banner, feature switches (tasks/store/boost/friends/rank/wallet/daily), withdraw on/off, minimum withdraw |
| `config/economy` | Daily reward amounts, referral bonus, referral %, welcome bonus, coin-to-TON rate text |
| `tasks/<id>` | Every task: title, description, reward, category, link, enabled. Add a NEW document = a new task appears in the app live |
| `store/<id>` | Every store item: name, price, currency (coin/ton), coins given, enabled |
| `boosts/<id>` | Every boost: name, description, base cost, enabled |
| `users/<telegramId>` | Every player's balance, taps, referrals, boosts - synced live from the app. Edit a balance here to adjust a player |
| `withdrawals/<id>` | Withdrawal requests from players. Set `status` to `approved`, `paid` or `rejected` to process |

Changes appear in players' apps within seconds (live listeners, no restart).

## One-time setup (about 5 minutes)

### 1. Create the project
https://console.firebase.google.com > Add project > name: **cat-ajil**

### 2. Create Firestore
Build > Firestore Database > Create database > Production mode.
Then Firestore Database > Rules > paste `firestore.rules` from this repo > Publish.

### 3. Register the web app and paste the config
Project settings > General > Your apps > Web (`</>`) > nickname: Cat Ajil Web.
Copy the `firebaseConfig` values into `firebase-config.js` in this repo and push -
GitHub > Cloudflare Pages will redeploy automatically.

### 4. Fill the database with one click (seed)
Open your live app URL in a desktop browser, open DevTools Console, run:
```
CatAjilFirebase.seedDatabase()
```
This creates `config/app`, `config/economy` and all default `tasks`, `store`
and `boosts` documents. From that moment, everything is editable in the Console.

## Going live checklist
- [ ] Firebase project `cat-ajil` created
- [ ] Firestore created + rules published
- [ ] `firebase-config.js` filled with your real config and pushed
- [ ] `CatAjilFirebase.seedDatabase()` run once
- [ ] In Console, open `config/app` and try changing `announcement` - check it appears in the app

## Safety note
The rules in `firestore.rules` are fine for launching and testing. Before
paying out real TON at scale, verify Telegram `initData` server-side
(Cloud Functions) and lock each `users/<id>` document to its owner.
