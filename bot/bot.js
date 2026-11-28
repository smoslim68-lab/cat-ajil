// Cat Ajil - Telegram Bot Backend (no dependencies, Node 18+)
// ============================================================
// Links the bot to the Cat Ajil Mini App:
//  - Sets the chat Menu Button to open https://cat-ajil.pages.dev
//  - /start handles referral links (?start=ref_<telegramId>):
//    registers the new player in Firestore and credits the referrer
//    (+2,500 coins and +1 referral, read live from config/economy)
//  - Every /start reply has a big "Play Cat Ajil" Web App button
//  - /balance shows the player's Firestore balance
//
// Run:
//   BOT_TOKEN=123456:ABC... node bot/bot.js
// Get BOT_TOKEN from BotFather. NEVER commit it, never paste it in chat.
// For 24/7 hosting deploy this same file to any Node host, or ask Roman
// to port it to a Cloudflare Worker + webhook.

const TOKEN = process.env.BOT_TOKEN;
if (!TOKEN) { console.error("BOT_TOKEN env var is required"); process.exit(1); }
const API = "https://api.telegram.org/bot" + TOKEN;
const APP_URL = process.env.APP_URL || "https://cat-ajil.pages.dev";
const PROJECT = process.env.FIREBASE_PROJECT || "cat-ajil";
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

async function tg(method, body) {
  const r = await fetch(`${API}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const j = await r.json();
  if (!j.ok) console.error("Telegram API error", method, j.description);
  return j.result;
}

/* ---------- Firestore helpers (REST) ---------- */
function toFs(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "number") out[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    else if (typeof v === "boolean") out[k] = { booleanValue: v };
    else out[k] = { stringValue: String(v) };
  }
  return out;
}
function fromFs(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = v.integerValue !== undefined ? parseInt(v.integerValue, 10)
      : v.doubleValue !== undefined ? v.doubleValue
      : v.booleanValue !== undefined ? v.booleanValue
      : v.stringValue;
  }
  return out;
}
async function fsGet(path) {
  const r = await fetch(`${FS}/${path}`);
  if (r.status === 404) return null;
  return fromFs(await r.json());
}
async function fsPatch(path, fields, mask) {
  const q = mask ? "?" + mask.map(f => "updateMask.fieldPaths=" + encodeURIComponent(f)).join("&") : "";
  const r = await fetch(`${FS}/${path}${q}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: toFs(fields) })
  });
  if (!r.ok) console.error("Firestore write failed", path, r.status, (await r.text()).slice(0, 200));
  return r.ok;
}

/* ---------- Referral + registration ---------- */
async function handleStart(msg, param) {
  const user = msg.from;
  const uid = String(user.id);
  const existing = await fsGet("users/" + uid);
  let welcomeBonus = 1250, refBonus = 2500;
  const eco = await fsGet("config/economy");
  if (eco) { welcomeBonus = eco.welcomeBonus || welcomeBonus; refBonus = eco.referralBonus || refBonus; }

  if (!existing) {
    const fields = { coins: welcomeBonus, ton: 0, totalEarned: welcomeBonus, totalTaps: 0, referrals: 0, refEarnings: 0, streak: 0 };
    // Referral: ?start=ref_<id> and not self-referral
    if (param && param.startsWith("ref_")) {
      const refId = param.slice(4);
      if (refId && refId !== uid) {
        fields.referredBy = refId;
        const ref = await fsGet("users/" + refId);
        if (ref) {
          await fsPatch("users/" + refId, {
            coins: (ref.coins || 0) + refBonus,
            totalEarned: (ref.totalEarned || 0) + refBonus,
            referrals: (ref.referrals || 0) + 1,
            refEarnings: (ref.refEarnings || 0) + refBonus
          });
          tg("sendMessage", { chat_id: Number(refId), text: "New referral joined Cat Ajil. +" + refBonus.toLocaleString() + " coins added to your balance." }).catch(() => {});
        }
      }
    }
    await fsPatch("users/" + uid, fields);
  }

  await tg("sendMessage", {
    chat_id: msg.chat.id,
    text: "Welcome to Cat Ajil, " + (user.first_name || "Player") + ".\n\nTap the coin, complete tasks, invite friends and earn TON.\nYour welcome bonus: " + welcomeBonus.toLocaleString() + " coins.",
    reply_markup: {
      inline_keyboard: [[
        { text: "Play Cat Ajil - Start Earning", web_app: { url: APP_URL } }
      ]]
    }
  });
}

async function handleBalance(msg) {
  const u = await fsGet("users/" + msg.from.id);
  const text = u
    ? "Your Cat Ajil balance:\nCoins: " + Math.floor(u.coins || 0).toLocaleString() + "\nTON: " + (u.ton || 0) + "\nTotal earned: " + Math.floor(u.totalEarned || 0).toLocaleString() + "\nFriends invited: " + (u.referrals || 0)
    : "You have not started yet. Send /start to join Cat Ajil.";
  await tg("sendMessage", { chat_id: msg.chat.id, text });
}

/* ---------- Boot: link the Mini App to the bot ---------- */
async function boot() {
  const me = await tg("getMe");
  console.log("Bot online: @" + me.username);
  await tg("setMyDescription", { description: "Cat Ajil - tap to earn. Complete tasks, invite friends, climb the leaderboard and withdraw TON." });
  await tg("setMyShortDescription", { short_description: "Tap, earn, invite friends and withdraw TON." });
  await tg("setMyCommands", { commands: [
    { command: "start", description: "Open Cat Ajil and get your welcome bonus" },
    { command: "balance", description: "Show my Cat Ajil balance" },
    { command: "play", description: "Open the Cat Ajil app" }
  ]});
  // The permanent Menu Button next to the message box opens the Mini App
  await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "Play Cat Ajil", web_app: { url: APP_URL } } });
  console.log("Menu button linked to " + APP_URL);
}

let offset = 0;
async function poll() {
  await boot();
  for (;;) {
    try {
      const updates = await tg("getUpdates", { offset, timeout: 30 });
      for (const u of updates || []) {
        offset = u.update_id + 1;
        const msg = u.message;
        if (!msg || !msg.text) continue;
        const [cmd, param] = msg.text.split(/\s+/, 2);
        if (cmd.startsWith("/start")) await handleStart(msg, param || (msg.text.split(" ")[1] || ""));
        else if (cmd.startsWith("/balance")) await handleBalance(msg);
        else if (cmd.startsWith("/play")) {
          await tg("sendMessage", { chat_id: msg.chat.id, text: "Open Cat Ajil:", reply_markup: { inline_keyboard: [[{ text: "Play Cat Ajil", web_app: { url: APP_URL } }]] } });
        }
      }
    } catch (e) { console.error("poll error", e.message); await new Promise(r => setTimeout(r, 3000)); }
  }
}
poll();
