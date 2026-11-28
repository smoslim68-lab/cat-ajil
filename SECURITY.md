# Cat Ajil - Security (Full Setup)

Goal: nobody can hack balances, other players' data, tasks, prices or withdrawals.
Security is layered - no single trick, every layer below is already built into this repo.

## Layer 1 - Identity nobody can fake (Telegram initData + Cloud Function)
- Telegram signs every Mini App launch (`initData`). Faking it requires your bot token.
- `functions/index.js` (`telegramAuth`) verifies that signature server-side with
  HMAC-SHA256, constant-time comparison, a 24h expiry (replay protection) and rate limits.
- It then mints a Firebase Custom Token with `uid = Telegram user id`, and the app
  signs in with it (`firebase-controller.js`). 
- Your **bot token lives only as a Firebase Secret** - never in the app, never in GitHub.

## Layer 2 - Database locked down (Firestore Rules)
`firestore.rules` (strict, production):
- `config`, `tasks`, `store`, `boosts`: read-only for everyone. Only YOU, in the
  Firebase Console (or Admin SDK), can change them. A hacked client cannot change prices or rewards.
- `users/<id>`: only the verified owner (`request.auth.uid == telegramId`) can read/write
  **their own** document. Nobody can open another player's balance.
- Balance validation in rules: no negative coins/TON, no NaN, fixed field whitelist,
  and `totalEarned`/`totalTaps` can only grow by a sane amount per write - injected
  mega-balances are rejected by the database itself.
- `withdrawals`: a player can only CREATE a `pending` request for themselves, with a
  validated amount. They cannot approve, edit or delete it. Only you process it in the Console.
- Everything else is denied by default.

## Layer 3 - Anti-cheat in the app
- Tap rate limited to 15/sec; auto-clickers with machine-perfect timing are detected and ignored.
- Daily rewards are date-locked, task rewards can be claimed once, energy caps earnings speed.
- Treat the client as a *display*: for large real-money payouts, re-check the player's
  `users` doc growth in the Console / a scheduled function before paying TON.

## Layer 4 - Website / Cloudflare
- `_headers` ships strict security headers on Cloudflare Pages: Content-Security-Policy
  (only Telegram, TON and Firebase domains may load/connect), nosniff, HSTS,
  no camera/mic/geo/payment permissions, and framing allowed ONLY from Telegram.
- HTTPS is automatic on `cat-ajil.pages.dev`.

## Layer 5 - Your accounts (do these once, 10 minutes)
- [ ] Turn ON 2-Step Verification on the Google account (Firebase + Cloudflare) and GitHub (Passkey/Authenticator)
- [ ] BotFather: never share the bot token; if it ever leaks, revoke it in BotFather and reset the Firebase Secret
- [ ] Firebase Console > App Check: enroll your web app (protects Firestore from script abuse)
- [ ] Firebase Console > Authentication: enable only the sign-in providers you use
- [ ] Keep the merchant TON wallet's seed phrase OFFLINE - the app never needs it; payouts are manual/approved

## Activation order (important)
1. Create Firebase project + Firestore (FIREBASE_SETUP.md), paste config into `firebase-config.js`
2. `firebase functions:secrets:set BOT_TOKEN` then `firebase deploy --only functions`
3. Paste the `telegramAuth` URL into `firebase-config.js` as `authEndpoint`, push to GitHub (Cloudflare auto-deploys)
4. Publish `firestore.rules` (strict) in Firestore > Rules
   - Until step 2-3 are done, use `firestore.rules.open-testing` for testing only
5. Run `CatAjilFirebase.seedDatabase()` once in the browser console

## Honest limit
No system on earth is "100% unhackable" - anyone promising that is lying.
What this setup does guarantee: a fake client, a copied app, or another player
**cannot** forge an identity, read or change someone else's balance, change
rewards/prices, or approve their own withdrawal. Those actions are rejected
by Telegram's signature check and by the database rules themselves, not by trust.
