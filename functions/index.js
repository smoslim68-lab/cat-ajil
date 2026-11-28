// Cat Ajil - Secure Auth Backend (Cloud Functions for Firebase)
// ============================================================
// Why this exists: a Telegram Mini App frontend can be copied and faked.
// The ONLY trustworthy identity proof is Telegram's signed initData.
// This function verifies that signature with your BOT TOKEN (kept as a
// Firebase Secret - never in the app, never in GitHub), then mints a
// Firebase Custom Token whose uid IS the Telegram user id.
// With that sign-in, firestore.rules can guarantee: nobody can read or
// write another player's balance. Ever.
//
// Deploy:
//   firebase functions:secrets:set BOT_TOKEN     (paste bot token, stays secret)
//   firebase deploy --only functions
// Then put the telegramAuth URL into firebase-config.js as authEndpoint.

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const crypto = require("crypto");

admin.initializeApp();
const BOT_TOKEN = defineSecret("BOT_TOKEN");

function verifyTelegramInitData(initData, botToken, maxAgeSec = 86400) {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const computed = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  // Constant-time compare - no timing attacks
  const a = Buffer.from(computed), b = Buffer.from(hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = parseInt(params.get("auth_date") || "0", 10);
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > maxAgeSec) return null; // replay protection
  try { return JSON.parse(params.get("user") || "null"); } catch { return null; }
}

// Simple per-user rate limit (in-memory per instance; pair with App Check for scale)
const hits = new Map();
function rateLimited(key, max = 30, windowMs = 60000) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  return arr.length > max;
}

exports.telegramAuth = onRequest(
  { secrets: [BOT_TOKEN], cors: true, maxInstances: 5 },
  async (req, res) => {
    try {
      if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
      const initData = (req.body && req.body.initData) || "";
      if (!initData || initData.length > 8192) return res.status(400).json({ error: "Missing initData" });
      if (rateLimited(req.ip || "unknown")) return res.status(429).json({ error: "Too many requests" });

      const user = verifyTelegramInitData(initData, BOT_TOKEN.value());
      if (!user || !user.id) return res.status(401).json({ error: "Invalid or expired Telegram signature" });
      if (rateLimited("u" + user.id, 20)) return res.status(429).json({ error: "Too many requests" });

      const uid = String(user.id);
      const token = await admin.auth().createCustomToken(uid, {
        telegramId: uid,
        firstName: user.first_name || ""
      });
      return res.json({ token, uid });
    } catch (e) {
      console.error("telegramAuth failed", e);
      return res.status(500).json({ error: "Auth failed" });
    }
  }
);
