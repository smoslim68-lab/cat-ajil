/* ================================================================
   CAT AJIL — Cloudflare Worker (API + Admin API + Telegram Bot)
   ================================================================
   - All secrets live in Cloudflare environment variables (secrets):
       BOT_TOKEN, FIREBASE_SERVICE_ACCOUNT, WEBHOOK_SECRET
   - The frontend (Pages) NEVER touches Firebase or the bot token.
     It only calls this Worker, which verifies Telegram initData
     before returning or writing any player data.
   - Firestore Security Rules are locked (allow read, write: if false);
     this Worker accesses Firestore with the service account only.
   ================================================================ */

const FIRESTORE_API = "https://firestore.googleapis.com/v1";
const ENC = new TextEncoder();
const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

/* ---------------- tiny utils ---------------- */
function b64urlEncodeStr(s) {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlEncodeBytes(buf) {
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecodeToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function pemToBytes(pem) {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  return b64urlDecodeToBytes(b64);
}
function safeEqual(a, b) {
  // constant-time-ish compare for equal-length hex strings
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function jsonResp(data, status, origin) {
  const h = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (origin !== undefined && origin !== null) Object.assign(h, corsHeaders(origin));
  return new Response(JSON.stringify(data), { status: status || 200, headers: h });
}
function htmlResp(body) {
  return new Response(body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
}
function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}
function cleanStr(v, max) {
  return String(v === undefined || v === null ? "" : v).slice(0, max);
}

/* ---------------- simple in-memory rate limiter ---------------- */
const hits = new Map();
function rateLimited(key, max, windowMs) {
  max = max || 60; windowMs = windowMs || 60000;
  const now = Date.now();
  if (hits.size > 20000) hits.clear();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > max;
}

/* ---------------- Telegram initData verification ---------------- */
async function verifyInitData(initData, botToken, maxAgeSec) {
  maxAgeSec = maxAgeSec || 86400;
  try {
    const params = new URLSearchParams(initData || "");
    const hash = params.get("hash");
    if (!hash || !botToken) return null;
    params.delete("hash");
    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => k + "=" + v)
      .join("\n");
    // secret_key = HMAC_SHA256(key="WebAppData", message=botToken)
    const sk1 = await crypto.subtle.importKey("raw", ENC.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const secretKey = await crypto.subtle.sign("HMAC", sk1, ENC.encode(botToken));
    // hash = HMAC_SHA256(key=secretKey, message=dataCheckString)
    const sk2 = await crypto.subtle.importKey("raw", secretKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", sk2, ENC.encode(dataCheckString));
    const computed = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
    if (!safeEqual(computed, String(hash).toLowerCase())) return null;
    const authDate = parseInt(params.get("auth_date") || "0", 10);
    if (!authDate || Math.floor(Date.now() / 1000) - authDate > maxAgeSec) return null; // replay protection
    const user = JSON.parse(params.get("user") || "null");
    return user && user.id ? user : null;
  } catch (e) {
    return null;
  }
}

/* ---------------- Firebase service account -> OAuth2 token ---------------- */
let _sa = null;
let _saToken = null; // { token, exp }
async function getAccessToken(env) {
  if (_saToken && Date.now() < _saToken.exp - 60000) return _saToken.token;
  if (!_sa) {
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new Error("FIREBASE_SERVICE_ACCOUNT secret is not set");
    _sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  }
  const sa = _sa;
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncodeStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64urlEncodeStr(JSON.stringify({
    iss: sa.client_email,
    scope: FIRESTORE_SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const key = await crypto.subtle.importKey("pkcs8", pemToBytes(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, ENC.encode(header + "." + claims));
  const jwt = header + "." + claims + "." + b64urlEncodeBytes(sig);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("Service account token failed: " + JSON.stringify(j).slice(0, 300));
  _saToken = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return _saToken.token;
}

/* ---------------- Firestore REST helpers ---------------- */
function docPath(env, path) {
  return "projects/" + env.FIREBASE_PROJECT_ID + "/databases/(default)/documents/" + path;
}
function docUrl(env, path) {
  return FIRESTORE_API + "/projects/" + env.FIREBASE_PROJECT_ID + "/databases/(default)/documents/" + path;
}
function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "number") {
    if (!isFinite(v)) return { doubleValue: 0 };
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === "object") {
    const fields = {};
    for (const [k, x] of Object.entries(v)) fields[k] = toValue(x);
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}
function fromValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("integerValue" in v) return parseInt(v.integerValue, 10);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return Date.parse(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  if ("mapValue" in v) {
    const o = {};
    for (const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = fromValue(x);
    return o;
  }
  return null;
}
function toDocFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) fields[k] = toValue(v);
  return { fields };
}
function fromDoc(doc) {
  if (!doc || !doc.fields) return {};
  const o = {};
  for (const [k, v] of Object.entries(doc.fields)) o[k] = fromValue(v);
  return o;
}
async function fsAuth(env) {
  return { Authorization: "Bearer " + (await getAccessToken(env)), "Content-Type": "application/json" };
}
async function fsGet(env, path) {
  const r = await fetch(docUrl(env, path), { headers: await fsAuth(env) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("fsGet " + path + " -> " + r.status);
  const doc = await r.json();
  return { id: doc.name.split("/").pop(), data: fromDoc(doc) };
}
/* Partial update — only the listed fieldPaths change. mask=false => replace whole doc */
async function fsPatch(env, path, data, mask) {
  const keys = mask || Object.keys(data);
  const q = keys.map(f => "updateMask.fieldPaths=" + encodeURIComponent(f)).join("&");
  const r = await fetch(docUrl(env, path) + (q ? "?" + q : ""), {
    method: "PATCH",
    headers: await fsAuth(env),
    body: JSON.stringify(toDocFields(data))
  });
  if (!r.ok) throw new Error("fsPatch " + path + " -> " + r.status + " " + (await r.text()).slice(0, 300));
  return true;
}
/* Create document only if it does not exist yet (atomic). Returns true if created. */
async function fsCreateIfMissing(env, path, data) {
  const body = {
    writes: [{
      currentDocument: { exists: false },
      update: Object.assign({ name: docPath(env, path) }, toDocFields(data))
    }]
  };
  const r = await fetch(docUrl(env, ":commit"), { method: "POST", headers: await fsAuth(env), body: JSON.stringify(body) });
  if (!r.ok) {
    const t = await r.text();
    if (t.indexOf("ALREADY_EXISTS") !== -1) return false;
    throw new Error("fsCreate " + path + " -> " + r.status + " " + t.slice(0, 300));
  }
  return true;
}
/* Atomic commit: numeric increments on an existing document */
async function fsIncrement(env, path, increments) {
  const body = {
    writes: [{
      transform: {
        document: docPath(env, path),
        fieldTransforms: increments.map(t => ({
          fieldPath: t.fieldPath,
          increment: Number.isInteger(t.increment) ? { integerValue: String(t.increment) } : { doubleValue: t.increment }
        }))
      }
    }]
  };
  const r = await fetch(docUrl(env, ":commit"), { method: "POST", headers: await fsAuth(env), body: JSON.stringify(body) });
  if (!r.ok) throw new Error("fsIncrement " + path + " -> " + r.status + " " + (await r.text()).slice(0, 300));
  return true;
}
/* Multi-write atomic commit: [{type:"update",path,data,mask:[...]},{type:"create",path,data}] */
async function fsCommit(env, writes) {
  const body = { writes: writes.map(w => {
    if (w.type === "create") {
      return { currentDocument: { exists: false }, update: Object.assign({ name: docPath(env, w.path) }, toDocFields(w.data)) };
    }
    const mask = w.mask || Object.keys(w.data);
    return {
      currentDocument: { exists: true },
      update: Object.assign({ name: docPath(env, w.path) }, toDocFields(w.data)),
      updateMask: { fieldPaths: mask }
    };
  }) };
  const r = await fetch(docUrl(env, ":commit"), { method: "POST", headers: await fsAuth(env), body: JSON.stringify(body) });
  if (!r.ok) throw new Error("fsCommit -> " + r.status + " " + (await r.text()).slice(0, 300));
  return true;
}
async function fsDelete(env, path) {
  const r = await fetch(docUrl(env, path), { method: "DELETE", headers: await fsAuth(env) });
  if (!r.ok && r.status !== 404) throw new Error("fsDelete " + path + " -> " + r.status);
  return true;
}
/* List a whole collection (paginated) */
async function fsListAll(env, collectionId, max) {
  max = max || 3000;
  const out = [];
  let pageToken = null;
  for (let i = 0; i < 12; i++) {
    const u = new URL(docUrl(env, collectionId));
    u.searchParams.set("pageSize", "300");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const r = await fetch(u.toString(), { headers: await fsAuth(env) });
    if (r.status === 404) break;
    if (!r.ok) throw new Error("fsList " + collectionId + " -> " + r.status);
    const j = await r.json();
    for (const d of (j.documents || [])) out.push({ id: d.name.split("/").pop(), data: fromDoc(d) });
    pageToken = j.nextPageToken;
    if (!pageToken || out.length >= max) break;
  }
  return out.slice(0, max);
}
/* Structured query (used for ordered withdrawal list) */
async function fsQuery(env, structuredQuery) {
  const r = await fetch(docUrl(env, ":runQuery"), { method: "POST", headers: await fsAuth(env), body: JSON.stringify({ structuredQuery }) });
  if (!r.ok) throw new Error("fsQuery -> " + r.status + " " + (await r.text()).slice(0, 300));
  const arr = await r.json();
  return (Array.isArray(arr) ? arr : []).filter(x => x.document).map(x => ({ id: x.document.name.split("/").pop(), data: fromDoc(x.document) }));
}

/* ---------------- Remote config bundle (game content) ---------------- */
const DEFAULT_CONFIG = {
  maintenance: false,
  maintenanceMessage: "Please come back soon.",
  announcement: "",
  features: { tasks: true, store: true, boost: true, friends: true, rank: true, wallet: true, daily: true },
  withdrawEnabled: true,
  minWithdrawTon: 0.5,
  supportLink: "https://t.me/telegram"
};
const DEFAULT_ECONOMY = {
  dailyRewards: [500, 1000, 2000, 3500, 5000, 7500, 15000],
  referralBonus: 2500,
  referralPercent: 10,
  coinToTonText: "100000 coins = 0.10 TON",
  welcomeBonus: 1250
};
let _remoteCache = null; // { at, data }
function sortEnabled(list) {
  return list
    .filter(x => x && x.enabled !== false)
    .sort((a, b) => (a.order || 99) - (b.order || 99));
}
async function getRemote(env, force) {
  if (!force && _remoteCache && Date.now() - _remoteCache.at < 20000) return _remoteCache.data;
  const [cfgApp, cfgEco, tasks, store, boosts] = await Promise.all([
    fsGet(env, "config/app").catch(() => null),
    fsGet(env, "config/economy").catch(() => null),
    fsListAll(env, "tasks", 500).catch(() => []),
    fsListAll(env, "store", 500).catch(() => []),
    fsListAll(env, "boosts", 500).catch(() => [])
  ]);
  const data = {
    config: Object.assign({}, DEFAULT_CONFIG, cfgApp ? cfgApp.data : {}),
    economy: Object.assign({}, DEFAULT_ECONOMY, cfgEco ? cfgEco.data : {}),
    tasks: sortEnabled(tasks.map(x => x.data)),
    store: sortEnabled(store.map(x => x.data)),
    boosts: sortEnabled(boosts.map(x => x.data))
  };
  if (data.config.features && typeof data.config.features === "object") {
    data.config.features = Object.assign({ tasks: true, store: true, boost: true, friends: true, rank: true, wallet: true, daily: true }, data.config.features);
  }
  _remoteCache = { at: Date.now(), data };
  return data;
}
async function getAppConfig(env) {
  const remote = await getRemote(env);
  return remote.config;
}
async function getEconomy(env) {
  const remote = await getRemote(env);
  return remote.economy;
}
function invalidateRemoteCache() { _remoteCache = null; }

/* ================================================================
   PLAYER ENDPOINTS
   ================================================================ */

/* --- sanitize an incoming player state object (whitelist) --- */
function sanitizeState(raw) {
  if (!raw || typeof raw !== "object") return null;
  const s = {};
  s.coins = clampNum(raw.coins, 0, 1e15, 0);
  s.ton = clampNum(raw.ton, 0, 1e9, 0);
  s.totalEarned = clampNum(raw.totalEarned, 0, 1e15, 0);
  s.totalTaps = clampNum(raw.totalTaps, 0, 1e12, 0);
  s.energy = clampNum(raw.energy, 0, 1e7, 1000);
  s.tapPower = clampNum(raw.tapPower, 0, 1000, 1);
  const boosts = raw.boosts && typeof raw.boosts === "object" ? raw.boosts : {};
  s.boosts = {
    multitap: clampNum(boosts.multitap, 0, 50, 0),
    energy: clampNum(boosts.energy, 0, 50, 0),
    recharge: clampNum(boosts.recharge, 0, 50, 0),
    autobot: clampNum(boosts.autobot, 0, 50, 0)
  };
  s.referrals = clampNum(raw.referrals, 0, 1e7, 0);
  s.refEarnings = clampNum(raw.refEarnings, 0, 1e15, 0);
  // claimedTasks: map of boolean flags
  const ct = {};
  if (raw.claimedTasks && typeof raw.claimedTasks === "object") {
    let n = 0;
    for (const [k, v] of Object.entries(raw.claimedTasks)) {
      if (n++ > 300) break;
      ct[cleanStr(k, 60)] = !!v;
    }
  }
  s.claimedTasks = ct;
  const owned = {};
  if (raw.owned && typeof raw.owned === "object") {
    let n = 0;
    for (const [k, v] of Object.entries(raw.owned)) {
      if (n++ > 100) break;
      owned[cleanStr(k, 60)] = clampNum(v, 0, 2e12, 0);
    }
  }
  s.owned = owned;
  s.skin = cleanStr(raw.skin, 16) || "gold";
  s.streak = clampNum(raw.streak, 0, 100000, 0);
  s.lastDaily = raw.lastDaily ? cleanStr(raw.lastDaily, 10) : null;
  s.lastSeen = clampNum(raw.lastSeen, 0, Date.now() + 60000, Date.now());
  s.boostUntil = clampNum(raw.boostUntil, 0, 4e12, 0);
  s.boostMult = clampNum(raw.boostMult, 1, 100, 1);
  s.turboUntil = clampNum(raw.turboUntil, 0, 4e12, 0);
  s.autoWithdraw = !!raw.autoWithdraw;
  s.autoThreshold = clampNum(raw.autoThreshold, 0.1, 1e6, 5);
  const tx = [];
  if (Array.isArray(raw.tx)) {
    for (const t of raw.tx.slice(0, 40)) {
      if (!t || typeof t !== "object") continue;
      tx.push({
        label: cleanStr(t.label, 80),
        amount: cleanStr(t.amount, 16),
        coin: !!t.coin,
        type: cleanStr(t.type, 10) || "info",
        time: clampNum(t.time, 0, 4e12, Date.now())
      });
    }
  }
  s.tx = tx;
  return s;
}

/* --- POST /api/session : verify Telegram identity, create/restore user, return state + remote config --- */
async function handleSession(request, env, origin) {
  const body = await request.json().catch(() => ({}));
  const tgUser = await verifyInitData(body.initData, env.BOT_TOKEN);
  if (!tgUser) return jsonResp({ error: "unauthorized", detail: "Invalid or expired Telegram signature. Open the app inside Telegram." }, 401, origin);
  const uid = String(tgUser.id);
  if (rateLimited("sess:" + uid, 30)) return jsonResp({ error: "rate_limited" }, 429, origin);

  const eco = await getEconomy(env);
  const now = Date.now();
  let doc = await fsGet(env, "users/" + uid);

  if (!doc) {
    const refParam = cleanStr(body.startParam, 40);
    const welcome = clampNum(eco.welcomeBonus, 0, 1e9, 1250);
    const newDoc = {
      coins: welcome, ton: 0, totalEarned: welcome, totalTaps: 0, energy: 1000, tapPower: 1,
      boosts: { multitap: 0, energy: 0, recharge: 0, autobot: 0 },
      referrals: 0, refEarnings: 0, claimedTasks: {}, owned: {}, skin: "gold",
      streak: 0, lastDaily: null, lastSeen: now, updatedAt: now,
      boostUntil: 0, boostMult: 1, turboUntil: 0, autoWithdraw: false, autoThreshold: 5,
      tx: [], firstName: cleanStr(tgUser.first_name, 64), referralCredited: false
    };
    // Referral: startapp=ref_<telegramId> — credit the referrer once, server-side only
    if (refParam.startsWith("ref_")) {
      const refId = cleanStr(refParam.slice(4), 20);
      if (refId && refId !== uid && /^\d+$/.test(refId)) {
        const refDoc = await fsGet(env, "users/" + refId).catch(() => null);
        if (refDoc) {
          newDoc.referredBy = refId;
          newDoc.referralCredited = true;
          const bonus = clampNum(eco.referralBonus, 0, 1e9, 2500);
          await fsIncrement(env, "users/" + refId, [
            { fieldPath: "coins", increment: bonus },
            { fieldPath: "totalEarned", increment: bonus },
            { fieldPath: "referrals", increment: 1 },
            { fieldPath: "refEarnings", increment: bonus }
          ]).catch(() => {});
          sendTelegram(env, "sendMessage", {
            chat_id: Number(refId),
            text: "🐱 New referral joined CAT AJIL!\n+" + Number(bonus).toLocaleString("en-US") + " coins added to your balance."
          }).catch(() => {});
        }
      }
    }
    const created = await fsCreateIfMissing(env, "users/" + uid, newDoc).catch(() => false);
    if (created) {
      doc = { id: uid, data: newDoc };
    } else {
      doc = await fsGet(env, "users/" + uid);
    }
  }

  const remote = await getRemote(env);
  return jsonResp({ user: doc ? doc.data : null, remote }, 200, origin);
}

/* --- POST /api/sync : save player progress (server clamps absurd jumps) --- */
const SYNC_FIELDS = ["coins","ton","totalEarned","totalTaps","energy","tapPower","boosts","referrals","refEarnings",
  "claimedTasks","owned","skin","streak","lastDaily","lastSeen","boostUntil","boostMult","turboUntil","autoWithdraw","autoThreshold","tx"];
async function handleSync(request, env, origin) {
  const body = await request.json().catch(() => ({}));
  const tgUser = await verifyInitData(body.initData, env.BOT_TOKEN);
  if (!tgUser) return jsonResp({ error: "unauthorized" }, 401, origin);
  const uid = String(tgUser.id);
  if (rateLimited("sync:" + uid, 60)) return jsonResp({ error: "rate_limited" }, 429, origin);

  const incoming = sanitizeState(body.state);
  if (!incoming) return jsonResp({ error: "bad_state" }, 400, origin);

  const existing = await fsGet(env, "users/" + uid);
  if (existing) {
    // Anti-cheat clamp: generous allowance per sync window (covers packs, milestones, turbo).
    const last = existing.data;
    const elapsedSec = Math.max(0, Date.now() - (last.updatedAt || Date.now() - 60000)) / 1000;
    const allowed = 2000000 + elapsedSec * 2000;
    const baseCoins = typeof last.coins === "number" ? last.coins : 0;
    const baseEarned = typeof last.totalEarned === "number" ? last.totalEarned : 0;
    if (incoming.coins - baseCoins > allowed) incoming.coins = Math.floor(baseCoins + allowed);
    if (incoming.totalEarned - baseEarned > allowed) incoming.totalEarned = Math.floor(baseEarned + allowed);
    if (incoming.coins < baseCoins * 0.5 - 100000) incoming.coins = baseCoins; // block absurd drains
  }
  incoming.updatedAt = Date.now();
  const mask = SYNC_FIELDS.concat(["updatedAt"]);
  await fsPatch(env, "users/" + uid, incoming, mask);
  return jsonResp({ ok: true, coins: incoming.coins, ton: incoming.ton }, 200, origin);
}

/* --- POST /api/withdraw : server-validated withdrawal request --- */
const WITHDRAW_FEE = 0.01;
async function handleWithdraw(request, env, origin) {
  const body = await request.json().catch(() => ({}));
  const tgUser = await verifyInitData(body.initData, env.BOT_TOKEN);
  if (!tgUser) return jsonResp({ error: "unauthorized" }, 401, origin);
  const uid = String(tgUser.id);
  if (rateLimited("wd:" + uid, 10)) return jsonResp({ error: "rate_limited" }, 429, origin);

  const cfg = await getAppConfig(env);
  if (cfg.withdrawEnabled === false) return jsonResp({ error: "withdraw_disabled", detail: "Withdrawals are currently disabled by admin" }, 403, origin);

  const amount = Number(body.amountTon);
  if (!isFinite(amount) || amount <= 0) return jsonResp({ error: "bad_amount" }, 400, origin);
  const min = clampNum(cfg.minWithdrawTon, 0, 1e6, 0.5);
  if (amount < min) return jsonResp({ error: "too_small", detail: "Minimum withdrawal is " + min + " TON", min }, 400, origin);
  const addr = cleanStr(body.address, 120).trim();
  if (addr.length < 40 || !/^[A-Za-z0-9_:\-]+$/.test(addr)) return jsonResp({ error: "bad_address", detail: "Enter a valid TON address" }, 400, origin);

  const doc = await fsGet(env, "users/" + uid);
  if (!doc) return jsonResp({ error: "no_account", detail: "Account not found" }, 400, origin);
  const bal = typeof doc.data.ton === "number" ? doc.data.ton : 0;
  if (bal < amount + WITHDRAW_FEE) return jsonResp({ error: "insufficient", detail: "Insufficient TON balance (including fee)", ton: bal }, 400, origin);

  const newBal = bal - (amount + WITHDRAW_FEE);
  const now = Date.now();
  await fsCommit(env, [
    { type: "update", path: "users/" + uid, data: { ton: newBal, updatedAt: now }, mask: ["ton", "updatedAt"] },
    { type: "create", path: "withdrawals/" + uid + "_" + now, data: {
      userId: uid, amountTon: amount, fee: WITHDRAW_FEE, address: addr,
      status: "pending", createdAt: now, updatedAt: now
    } }
  ]);
  return jsonResp({ ok: true, ton: newBal }, 200, origin);
}

/* ================================================================
   ADMIN ENDPOINTS  (Google sign-in ID token -> verified here)
   ================================================================ */

let _jwks = null; // { at, keys }
async function getJwks() {
  if (_jwks && Date.now() - _jwks.at < 3600000) return _jwks.keys;
  const r = await fetch(JWKS_URL);
  if (!r.ok) throw new Error("JWKS fetch failed " + r.status);
  const j = await r.json();
  _jwks = { at: Date.now(), keys: j.keys || [] };
  return _jwks.keys;
}
/* Verify a Firebase Auth ID token (RS256) and return its payload */
async function verifyIdToken(token, projectId) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlDecodeToBytes(parts[0])));
    const keys = await getJwks();
    let jwk = keys.find(k => k.kid === header.kid);
    if (!jwk) { _jwks = null; jwk = (await getJwks()).find(k => k.kid === header.kid); }
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecodeToBytes(parts[2]), ENC.encode(parts[0] + "." + parts[1]));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecodeToBytes(parts[1])));
    if (payload.aud !== projectId) return null;
    if (payload.iss !== "https://securetoken.google.com/" + projectId) return null;
    if ((payload.exp || 0) * 1000 < Date.now()) return null;
    if (!payload.email || payload.email_verified === false) return null;
    return payload;
  } catch (e) {
    return null;
  }
}
async function requireAdmin(request, env, origin) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const payload = await verifyIdToken(token, env.FIREBASE_PROJECT_ID);
  const adminEmail = String(env.ADMIN_EMAIL || "").toLowerCase();
  const email = payload ? String(payload.email).toLowerCase() : "";
  if (!payload || !adminEmail || email !== adminEmail) {
    jsonResp({ error: "forbidden", detail: "Only the admin account (" + adminEmail + ") can use this API." }, 403, origin);
    return null;
  }
  return payload;
}

function leanUser(u) {
  return {
    id: u.id,
    coins: u.data.coins || 0,
    ton: u.data.ton || 0,
    totalEarned: u.data.totalEarned || 0,
    totalTaps: u.data.totalTaps || 0,
    referrals: u.data.referrals || 0,
    refEarnings: u.data.refEarnings || 0,
    claimedTasks: u.data.claimedTasks || {},
    streak: u.data.streak || 0,
    skin: u.data.skin || "gold",
    referredBy: u.data.referredBy || "",
    lastSeen: typeof u.data.lastSeen === "number" ? u.data.lastSeen : 0,
    updatedAt: typeof u.data.updatedAt === "number" ? u.data.updatedAt : 0
  };
}

async function handleAdmin(request, env, origin, action) {
  const admin = await requireAdmin(request, env, origin);
  if (!admin) return null; // response already sent
  if (rateLimited("adm:" + admin.user_id, 120)) return jsonResp({ error: "rate_limited" }, 429, origin);
  const body = await request.json().catch(() => ({}));
  const now = Date.now();

  switch (action) {
    case "data": {
      const [users, withdrawals, tasks, store, boosts] = await Promise.all([
        fsListAll(env, "users", 3000),
        fsQuery(env, { from: [{ collectionId: "withdrawals" }], orderBy: [{ field: { fieldPath: "createdAt" }, direction: "DESCENDING" }], limit: { value: 500 } }),
        fsListAll(env, "tasks", 500),
        fsListAll(env, "store", 500),
        fsListAll(env, "boosts", 500)
      ]);
      return jsonResp({
        users: users.map(leanUser),
        withdrawals: withdrawals.map(x => Object.assign({ id: x.id }, x.data)),
        tasks: tasks.map(x => Object.assign({ id: x.id }, x.data)),
        store: store.map(x => Object.assign({ id: x.id }, x.data)),
        boosts: boosts.map(x => Object.assign({ id: x.id }, x.data)),
        config: await getAppConfig(env),
        economy: await getEconomy(env)
      }, 200, origin);
    }
    case "user": {
      const id = cleanStr(body.id, 20);
      if (!id) return jsonResp({ error: "bad_id" }, 400, origin);
      const coins = Math.max(0, Math.floor(Number(body.coins) || 0));
      const ton = Math.max(0, Number(body.ton) || 0);
      await fsPatch(env, "users/" + id, { coins, ton, updatedAt: now }, ["coins", "ton", "updatedAt"]);
      return jsonResp({ ok: true }, 200, origin);
    }
    case "withdrawal": {
      const id = cleanStr(body.id, 80);
      const status = cleanStr(body.status, 12);
      if (!id || ["pending", "approved", "paid", "rejected"].indexOf(status) === -1) return jsonResp({ error: "bad_request" }, 400, origin);
      const data = { status, updatedAt: now };
      const mask = ["status", "updatedAt"];
      if (status === "paid") { data.paidAt = now; mask.push("paidAt"); }
      await fsPatch(env, "withdrawals/" + id, data, mask);
      return jsonResp({ ok: true }, 200, origin);
    }
    case "config": {
      const features = body.features && typeof body.features === "object" ? body.features : {};
      const cfg = {
        maintenance: !!body.maintenance,
        withdrawEnabled: body.withdrawEnabled !== false,
        maintenanceMessage: cleanStr(body.maintenanceMessage, 200),
        announcement: cleanStr(body.announcement, 200),
        minWithdrawTon: Math.max(0, Number(body.minWithdrawTon) || 0),
        supportLink: cleanStr(body.supportLink, 200),
        features: {
          tasks: features.tasks !== false, store: features.store !== false, boost: features.boost !== false,
          friends: features.friends !== false, rank: features.rank !== false, wallet: features.wallet !== false, daily: features.daily !== false
        },
        updatedAt: now
      };
      await fsPatch(env, "config/app", cfg);
      invalidateRemoteCache();
      return jsonResp({ ok: true }, 200, origin);
    }
    case "economy": {
      const daily = Array.isArray(body.dailyRewards) ? body.dailyRewards.map(v => Math.max(0, Math.floor(Number(v) || 0))) : [500, 1000, 2000, 3500, 5000, 7500, 15000];
      while (daily.length < 7) daily.push(0);
      const eco = {
        referralBonus: Math.max(0, Math.floor(Number(body.referralBonus) || 0)),
        referralPercent: Math.min(100, Math.max(0, Number(body.referralPercent) || 0)),
        welcomeBonus: Math.max(0, Math.floor(Number(body.welcomeBonus) || 0)),
        coinToTonText: cleanStr(body.coinToTonText, 100),
        dailyRewards: daily.slice(0, 7),
        updatedAt: now
      };
      await fsPatch(env, "config/economy", eco);
      invalidateRemoteCache();
      return jsonResp({ ok: true }, 200, origin);
    }
    case "task": {
      const op = cleanStr(body.op, 8);
      if (op === "add") {
        const id = "task_" + now;
        await fsCreateIfMissing(env, "tasks/" + id, { title: "New task", desc: "", cat: "ingame", reward: 500, link: "", order: 99, enabled: true });
        return jsonResp({ ok: true, id }, 200, origin);
      }
      const id = cleanStr(body.id, 60);
      if (!id) return jsonResp({ error: "bad_id" }, 400, origin);
      if (op === "delete") { await fsDelete(env, "tasks/" + id); invalidateRemoteCache(); return jsonResp({ ok: true }, 200, origin); }
      if (op === "save") {
        const existing = await fsGet(env, "tasks/" + id);
        const d = Object.assign({}, existing ? existing.data : { desc: "", cat: "ingame", order: 99 }, {
          title: cleanStr(body.data && body.data.title, 120),
          cat: cleanStr(body.data && body.data.cat, 20) || "ingame",
          reward: Math.max(0, Math.floor(Number(body.data && body.data.reward) || 0)),
          link: cleanStr(body.data && body.data.link, 300),
          enabled: !body.data || body.data.enabled !== false
        });
        await fsPatch(env, "tasks/" + id, d);
        invalidateRemoteCache();
        return jsonResp({ ok: true }, 200, origin);
      }
      return jsonResp({ error: "bad_op" }, 400, origin);
    }
    case "store": {
      const op = cleanStr(body.op, 8);
      if (op === "add") {
        const id = "item_" + now;
        await fsCreateIfMissing(env, "store/" + id, { name: "New item", desc: "", cat: "packs", price: 1000, cur: "coin", give: 0, order: 99, enabled: true });
        return jsonResp({ ok: true, id }, 200, origin);
      }
      const id = cleanStr(body.id, 60);
      if (!id) return jsonResp({ error: "bad_id" }, 400, origin);
      if (op === "delete") { await fsDelete(env, "store/" + id); invalidateRemoteCache(); return jsonResp({ ok: true }, 200, origin); }
      if (op === "save") {
        const existing = await fsGet(env, "store/" + id);
        const d = Object.assign({}, existing ? existing.data : { desc: "", cat: "packs", order: 99 }, {
          name: cleanStr(body.data && body.data.name, 120),
          price: Math.max(0, Number(body.data && body.data.price) || 0),
          cur: (body.data && body.data.cur) === "ton" ? "ton" : "coin",
          give: Math.max(0, Math.floor(Number(body.data && body.data.give) || 0)),
          enabled: !body.data || body.data.enabled !== false
        });
        await fsPatch(env, "store/" + id, d);
        invalidateRemoteCache();
        return jsonResp({ ok: true }, 200, origin);
      }
      return jsonResp({ error: "bad_op" }, 400, origin);
    }
    case "boost": {
      const op = cleanStr(body.op, 8);
      const id = cleanStr(body.id, 60);
      if (!id) return jsonResp({ error: "bad_id" }, 400, origin);
      if (op === "delete") { await fsDelete(env, "boosts/" + id); invalidateRemoteCache(); return jsonResp({ ok: true }, 200, origin); }
      const existing = await fsGet(env, "boosts/" + id);
      const d = Object.assign({}, existing ? existing.data : {}, {
        name: cleanStr(body.data && body.data.name, 120),
        desc: cleanStr(body.data && body.data.desc, 200),
        base: Math.max(0, Math.floor(Number(body.data && body.data.base) || 0)),
        enabled: !body.data || body.data.enabled !== false
      });
      await fsPatch(env, "boosts/" + id, d);
      invalidateRemoteCache();
      return jsonResp({ ok: true }, 200, origin);
    }
    default:
      return jsonResp({ error: "unknown_action" }, 404, origin);
  }
}

/* ================================================================
   TELEGRAM BOT (webhook mode — replaces the old polling bot.js)
   ================================================================ */

async function sendTelegram(env, method, body) {
  const r = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const j = await r.json();
  if (!j.ok) console.error("Telegram API error", method, j.description);
  return j.result;
}

/* Register the player, credit referrer, send welcome message (same behavior as the old bot.js) */
async function botHandleStart(env, msg, param) {
  const user = msg.from;
  const uid = String(user.id);
  const eco = await getEconomy(env);
  const welcome = clampNum(eco.welcomeBonus, 0, 1e9, 1250);
  const refBonus = clampNum(eco.referralBonus, 0, 1e9, 2500);
  const existing = await fsGet(env, "users/" + uid).catch(() => null);

  if (!existing) {
    const now = Date.now();
    const fields = {
      coins: welcome, ton: 0, totalEarned: welcome, totalTaps: 0, energy: 1000, tapPower: 1,
      boosts: { multitap: 0, energy: 0, recharge: 0, autobot: 0 },
      referrals: 0, refEarnings: 0, claimedTasks: {}, owned: {}, skin: "gold",
      streak: 0, lastDaily: null, lastSeen: now, updatedAt: now,
      boostUntil: 0, boostMult: 1, turboUntil: 0, autoWithdraw: false, autoThreshold: 5,
      tx: [], firstName: cleanStr(user.first_name, 64), referralCredited: false
    };
    if (param && String(param).startsWith("ref_")) {
      const refId = cleanStr(String(param).slice(4), 20);
      if (refId && refId !== uid && /^\d+$/.test(refId)) {
        const ref = await fsGet(env, "users/" + refId).catch(() => null);
        if (ref) {
          fields.referredBy = refId;
          fields.referralCredited = true;
          await fsIncrement(env, "users/" + refId, [
            { fieldPath: "coins", increment: refBonus },
            { fieldPath: "totalEarned", increment: refBonus },
            { fieldPath: "referrals", increment: 1 },
            { fieldPath: "refEarnings", increment: refBonus }
          ]).catch(() => {});
          sendTelegram(env, "sendMessage", {
            chat_id: Number(refId),
            text: "🐱 New referral joined CAT AJIL!\n+" + Number(refBonus).toLocaleString("en-US") + " coins added to your balance."
          }).catch(() => {});
        }
      }
    }
    const created = await fsCreateIfMissing(env, "users/" + uid, fields).catch(() => false);
    if (!created && param) { /* user appeared in the app first — referral already handled there */ }
  }

  await sendTelegram(env, "sendMessage", {
    chat_id: msg.chat.id,
    text: "Welcome to CAT AJIL, " + (user.first_name || "Player") + ".\n\nTap the coin, complete tasks, invite friends and earn TON.\nYour welcome bonus: " + Number(welcome).toLocaleString("en-US") + " coins.",
    reply_markup: { inline_keyboard: [[{ text: "🐱 Play CAT AJIL — Start Earning", web_app: { url: env.APP_URL } }]] }
  });
}

async function botHandleBalance(env, msg) {
  const u = await fsGet(env, "users/" + String(msg.from.id)).catch(() => null);
  const text = u
    ? "Your CAT AJIL balance:\nCoins: " + Math.floor(u.data.coins || 0).toLocaleString("en-US") +
      "\nTON: " + (u.data.ton || 0) +
      "\nTotal earned: " + Math.floor(u.data.totalEarned || 0).toLocaleString("en-US") +
      "\nFriends invited: " + (u.data.referrals || 0)
    : "You have not started yet. Send /start to join CAT AJIL.";
  await sendTelegram(env, "sendMessage", { chat_id: msg.chat.id, text });
}

async function botWebhook(request, env, origin) {
  if (!env.BOT_TOKEN) return jsonResp({ error: "BOT_TOKEN not set" }, 500, origin);
  if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
    return jsonResp({ error: "forbidden" }, 401, origin);
  }
  const update = await request.json().catch(() => ({}));
  const msg = update.message;
  if (msg && msg.text && msg.from) {
    const [cmd, param] = msg.text.trim().split(/\s+/, 2);
    try {
      if (cmd && cmd.startsWith("/start")) await botHandleStart(env, msg, param || "");
      else if (cmd && cmd.startsWith("/balance")) await botHandleBalance(env, msg);
      else if (cmd && cmd.startsWith("/play")) {
        await sendTelegram(env, "sendMessage", {
          chat_id: msg.chat.id, text: "Open CAT AJIL:",
          reply_markup: { inline_keyboard: [[{ text: "🐱 Play CAT AJIL", web_app: { url: env.APP_URL } }]] }
        });
      }
    } catch (e) {
      console.error("bot handler error", e && e.message);
    }
  }
  return jsonResp({ ok: true }, 200, origin);
}

/* One-time setup page: registers the webhook + bot commands + menu button.
   Open:  https://<worker-url>/api/telegram-setup?key=<WEBHOOK_SECRET>       */
async function telegramSetup(request, env, url) {
  if (!env.BOT_TOKEN) return htmlResp("<h2 style='font-family:sans-serif'>❌ BOT_TOKEN secret is not set. Run: npx wrangler secret bulk secrets.json</h2>");
  if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
    return htmlResp("<h2 style='font-family:sans-serif;color:#c00'>❌ Wrong key. URL হবে: /api/telegram-setup?key=<WEBHOOK_SECRET></h2>");
  }
  const origin = url.origin;
  const me = await sendTelegram(env, "getMe", {});
  if (!me) return htmlResp("<h2 style='font-family:sans-serif'>❌ BOT_TOKEN ভুল — Telegram API চিনতে পারছে না। নতুন token দিয়ে আবার secret বসান।</h2>");
  await sendTelegram(env, "setWebhook", {
    url: origin + "/api/telegram",
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ["message"],
    drop_pending_updates: true
  });
  await sendTelegram(env, "setMyDescription", { description: "CAT AJIL - tap to earn. Complete tasks, invite friends, climb the leaderboard and withdraw TON." });
  await sendTelegram(env, "setMyShortDescription", { short_description: "Tap, earn, invite friends and withdraw TON." });
  await sendTelegram(env, "setMyCommands", { commands: [
    { command: "start", description: "Open CAT AJIL and get your welcome bonus" },
    { command: "balance", description: "Show my CAT AJIL balance" },
    { command: "play", description: "Open the CAT AJIL app" }
  ]});
  await sendTelegram(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "Play CAT AJIL", web_app: { url: env.APP_URL } } });
  const wh = await sendTelegram(env, "getWebhookInfo", {});
  return htmlResp(
    "<div style='font-family:sans-serif;max-width:640px;margin:40px auto;padding:24px;border-radius:16px;background:#f6f7fb'>" +
    "<h2 style='color:#0a7a3d'>✅ Webhook setup successful!</h2>" +
    "<p>Bot: <b>@" + me.username + "</b> is now live (webhook mode).</p>" +
    "<p>Webhook URL: <code>" + origin + "/api/telegram</code></p>" +
    "<p>App URL: <code>" + env.APP_URL + "</code></p>" +
    "<p>Status: <code>" + (wh && wh.result ? (wh.result.last_error_message || "OK — pending_update_count=" + (wh.result.pending_update_count || 0)) : "?") + "</code></p>" +
    "<p style='color:#555'>এখন Telegram-এ @CatAjilBot খুলে /start দিয়ে টেস্ট করুন। এই পেজটি আর খুলতে হবে না (bot token rotate করলে আবার খুলবেন)।</p></div>"
  );
}

/* ================================================================
   ROUTER
   ================================================================ */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || url.origin;
    const path = url.pathname;

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });

    try {
      /* public game content (tasks/store/boosts/config — same data the app shows every player) */
      if (path === "/api/config" && request.method === "GET") {
        return jsonResp(await getRemote(env), 200, origin);
      }
      /* player endpoints — Telegram initData verified on every call */
      if (path === "/api/session" && request.method === "POST") return await handleSession(request, env, origin);
      if (path === "/api/sync" && request.method === "POST") return await handleSync(request, env, origin);
      if (path === "/api/withdraw" && request.method === "POST") return await handleWithdraw(request, env, origin);

      /* admin endpoints — Firebase Google-login ID token verified here */
      if (path.startsWith("/api/admin/") && request.method === "POST") {
        const action = path.slice("/api/admin/".length).replace(/[^a-z]/g, "");
        const resp = await handleAdmin(request, env, origin, action);
        return resp || jsonResp({ error: "forbidden" }, 403, origin);
      }

      /* telegram bot */
      if (path === "/api/telegram" && request.method === "POST") return await botWebhook(request, env, origin);
      if (path === "/api/telegram-setup") return await telegramSetup(request, env, url);

      /* health check */
      if (path === "/") return jsonResp({ ok: true, service: "catajil-api", time: new Date().toISOString() }, 200, origin);

      return jsonResp({ error: "not_found" }, 404, origin);
    } catch (e) {
      console.error("worker error", path, e && (e.stack || e.message));
      return jsonResp({ error: "server_error", detail: String(e && e.message || e).slice(0, 300) }, 500, origin);
    }
  }
};
