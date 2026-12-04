/* ================================================================
   CAT AJIL — public UI settings (pages/config.js)
   ================================================================
   ⚠️ শুধু একটি লাইন বদলাতে হবে: apiUrl — আপনার Worker URL বসান।
   এই ফাইলে কোনো গোপন (secret) তথ্য নেই; bot token / database key
   সব Cloudflare Worker-এর secrets-এ আছে।
   ================================================================ */
window.CAT_AJIL_CONFIG = {
  // 👇 এখানে আপনার Worker URL পেস্ট করুন (npx wrangler deploy শেষে যে URL দেখায়)
  apiUrl: "https://catajil-api.smoslim68.workers.dev",          // যেমন: https://catajil-api.yourname.workers.dev

  botUsername: "CatAjilBot",                     // your bot username, without @
  appShortName: "app",                           // mini app short name in BotFather
  tonManifestUrl: "https://cat-ajil.pages.dev/tonconnect-manifest.json",
  merchantWallet: "UQCMumvNhW5aJ755wFMBr8e30d7ZJs-dz_DK2e2uOH2yeWoq", // wallet that receives TON store payments
  coinToTon: 100000 / 0.10,                      // 100,000 coins = 0.10 TON
  minWithdrawTon: 0.50,
  withdrawFeeTon: 0.01
};