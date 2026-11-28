# Cat Ajil

Play-to-earn / tap-to-earn Telegram Mini App.

Tap the coin, earn coins, complete tasks, invite friends, climb the leaderboard, buy boosts and store items, and withdraw TON.

## Features
- Tap to earn with energy, levels, streaks and offline earnings
- Tasks, referrals, leaderboard, boosts, store
- TON Connect wallet, deposit, coin-to-TON conversion, withdraw and auto-withdraw
- No emojis in the UI - all icons are inline SVG
- State saved in localStorage, optional Firebase controller for cloud sync and admin control

## Deploy
- **GitHub:** this repository
- **Cloudflare Pages:** framework preset = None, build command = (empty), output directory = `/` (root). Every push to `main` auto-deploys.
- **Telegram:** set the deployed `https://cat-ajil.pages.dev` URL as the Mini App URL in BotFather for `@CatAjilBot` (change the bot username in `index.html` CONFIG if yours is different).

## Before real money
Edit the `CONFIG` block at the top of the script in `index.html`:
- `botUsername`
- `tonManifestUrl` - your live `tonconnect-manifest.json` URL
- `merchantWallet` - wallet that receives TON store payments

Withdrawals, referral crediting and deposit verification must be verified by a backend before paying real TON. See `firebase-controller.js` and `FIREBASE_SETUP.md`.
