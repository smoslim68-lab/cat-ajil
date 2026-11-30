// Cat Ajil - FULL Firebase Controller (v2)
// ============================================================
// EVERYTHING in the app is controlled from the Firebase Console.
// No redeploy needed for any of these changes.
//
// Firestore structure:
//   config/app        -> maintenance, announcement, feature on/off switches,
//                        multipliers, withdraw settings, support link
//   config/economy    -> daily rewards, referral bonus, coin->TON rate, tap/energy basics
//   tasks/<id>        -> every task: title, desc, reward, cat, link, enabled, order
//                        (edit reward, disable a task, or add a NEW task doc and it appears in the app)
//   store/<id>        -> every store item: name, desc, price, cur (coin/ton), give, enabled
//   boosts/<id>       -> every boost: name, desc, base cost, enabled
//   users/<telegramId>-> each player's full state (synced from the app)
//   withdrawals/<id>  -> withdrawal requests. Change `status` in the Console to
//                        "approved" / "rejected" / "paid" to process them.
//   leaderboard       -> built live from users, ordered by totalEarned
//
// Load order in index.html (already wired):
//   <script src="firebase-config.js"></script>
//   <script type="module" src="firebase-controller.js"></script>
//   ... main game script listens for "catajil:remote-data" events.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, addDoc, onSnapshot,
  collection, query, orderBy, limit, getDocs, serverTimestamp, increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const cfg = window.CAT_AJIL_FIREBASE_CONFIG;
let db = null;
const remote = { config: null, economy: null, tasks: null, store: null, boosts: null };
window.CAT_AJIL_REMOTE = remote;

function emit() {
  window.dispatchEvent(new CustomEvent("catajil:remote-data", { detail: remote }));
}

function applyConfig(c) {
  if (!c) return;
  // Maintenance mode - controlled from Console: config/app > maintenance
  if (c.maintenance) {
    document.body.innerHTML =
      '<div style="min-height:100vh;display:grid;place-items:center;color:#fff;font-family:system-ui;text-align:center;padding:24px;background:#070812"><div>' +
      "<h2>Cat Ajil is under maintenance</h2>" +
      '<p style="color:#9aa0c3">' + (c.maintenanceMessage || "Please come back soon.") + "</p></div></div>";
    return;
  }
  // Announcement banner - Console: config/app > announcement
  let bar = document.getElementById("fb-announcement");
  if (c.announcement) {
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "fb-announcement";
      bar.style.cssText = "background:linear-gradient(135deg,#7c5cff,#2dd4ff);color:#fff;font-size:13px;font-weight:700;padding:10px 14px;border-radius:14px;margin-bottom:12px;text-align:center";
      const wrap = document.querySelector(".wrap");
      if (wrap) wrap.prepend(bar);
    }
    bar.textContent = c.announcement;
  } else if (bar) bar.remove();
  // Feature switches - Console: config/app > features {tasks,store,boost,friends,rank,wallet,daily}
  if (c.features) {
    const pageFor = { tasks: "tasks", store: "store", boost: "boost", friends: "friends", rank: "rank", wallet: "wallet" };
    Object.entries(pageFor).forEach(([key, page]) => {
      const btn = document.querySelector('.nav button[data-nav="' + page + '"]');
      if (btn) btn.style.display = c.features[key] === false ? "none" : "";
    });
  }
}

async function signInWithTelegram(app) {
  // Verified sign-in: Telegram initData -> Cloud Function checks the signature
  // with the secret bot token -> Firebase Custom Token (uid = Telegram id).
  if (!cfg.authEndpoint) { console.warn("Cat Ajil: authEndpoint not set - running unauthenticated (testing rules only)."); return; }
  try {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (!tg || !tg.initData) return;
    const res = await fetch(cfg.authEndpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: tg.initData })
    });
    if (!res.ok) throw new Error("auth endpoint " + res.status);
    const { token } = await res.json();
    await signInWithCustomToken(getAuth(app), token);
    console.log("Cat Ajil: verified Telegram sign-in complete.");
  } catch (e) { console.warn("Cat Ajil: verified sign-in failed, data sync paused.", e); }
}

export async function initCatAjilFirebase() {
  if (!cfg || !cfg.apiKey || cfg.apiKey.startsWith("PASTE")) {
    console.warn("Cat Ajil: Firebase config not set - local-only mode. Paste your config into firebase-config.js");
    return null;
  }
  const app = initializeApp(cfg);
  await signInWithTelegram(app);
  db = getFirestore(app);

  onSnapshot(doc(db, "config", "app"), s => { remote.config = s.exists() ? s.data() : {}; applyConfig(remote.config); emit(); });
  onSnapshot(doc(db, "config", "economy"), s => { remote.economy = s.exists() ? s.data() : {}; emit(); });
  onSnapshot(collection(db, "tasks"), s => {
    remote.tasks = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(t => t.enabled !== false)
      .sort((a, b) => (a.order || 99) - (b.order || 99)); emit();
  });
  onSnapshot(collection(db, "store"), s => {
    remote.store = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(t => t.enabled !== false)
      .sort((a, b) => (a.order || 99) - (b.order || 99)); emit();
  });
  onSnapshot(collection(db, "boosts"), s => {
    remote.boosts = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(t => t.enabled !== false)
      .sort((a, b) => (a.order || 99) - (b.order || 99)); emit();
  });
  console.log("Cat Ajil: Firebase controller connected.");
  return db;
}

/* ---------- Presence heartbeat (powers "Active now" in the admin panel) ---------- */
let presenceId = null, presenceTimer = null;
function startPresence(telegramId) {
  if (presenceId === String(telegramId)) return;
  presenceId = String(telegramId);
  const beat = async () => {
    if (!db || document.hidden) return;
    try { await updateDoc(doc(db, "users", presenceId), { lastSeen: serverTimestamp(), online: true }); } catch (e) {}
  };
  beat();
  clearInterval(presenceTimer);
  presenceTimer = setInterval(beat, 25000);
  const goOffline = () => { if (db) updateDoc(doc(db, "users", presenceId), { online: false, lastSeen: serverTimestamp() }).catch(() => {}); };
  window.addEventListener("pagehide", goOffline);
  document.addEventListener("visibilitychange", () => { if (document.hidden) goOffline(); else beat(); });
}

/* ---------- User cloud sync (full state) ---------- */
let syncTimer = null;
let lastWriteAt = 0;
let pendingSync = null;
export function syncUser(telegramId, state) {
  if (!db || !telegramId) return;
  startPresence(telegramId);
  pendingSync = [telegramId, state];
  // Throttle, never starve: the game calls save() every second, so a pure
  // debounce would postpone the write forever. Write at once when the last
  // write is 3s+ old; otherwise schedule exactly one trailing write.
  const since = Date.now() - lastWriteAt;
  if (since >= 3000) { flushSync(); return; }
  if (!syncTimer) syncTimer = setTimeout(flushSync, 3000 - since);
}

async function flushSync() {
  syncTimer = null;
  if (!pendingSync) return;
  const [telegramId, state] = pendingSync;
  pendingSync = null;
  lastWriteAt = Date.now();
  try {
    await setDoc(doc(db, "users", String(telegramId)), {
      coins: Math.floor(state.coins || 0), ton: state.ton || 0,
      totalEarned: Math.floor(state.totalEarned || 0), totalTaps: state.totalTaps || 0,
      energy: Math.floor(state.energy || 0), boosts: state.boosts || {},
      referrals: state.referrals || 0, refEarnings: state.refEarnings || 0,
      referredBy: state.referredBy || null, referralCredited: !!state.referralCredited,
      streak: state.streak || 0, lastDaily: state.lastDaily || null,
      claimedTasks: state.claimedTasks || {}, skin: state.skin || "gold",
      lastSeen: serverTimestamp(), online: true,
      updatedAt: serverTimestamp()
    }, { merge: true });
  } catch (e) { console.warn("Cat Ajil sync failed", e); }
}

// Land the latest state when the player closes or hides the game.
window.addEventListener("pagehide", () => { if (pendingSync) flushSync(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && pendingSync) flushSync(); });

export async function loadUser(telegramId) {
  if (!db || !telegramId) return null;
  const snap = await getDoc(doc(db, "users", String(telegramId)));
  return snap.exists() ? snap.data() : null;
}

export async function creditReferral(referrerTelegramId, bonusCoins) {
  if (!db || !referrerTelegramId) return;
  const ref = doc(db, "users", String(referrerTelegramId));
  const snap = await getDoc(ref);
  const payload = {
    coins: increment(bonusCoins), totalEarned: increment(bonusCoins),
    referrals: increment(1), refEarnings: increment(bonusCoins), updatedAt: serverTimestamp()
  };
  if (!snap.exists()) payload.ton = 0; // security rules require a ton field when creating a user doc
  await setDoc(ref, payload, { merge: true });
}

/* ---------- Withdrawals: app creates, admin approves in Console ---------- */
export async function createWithdrawalRequest(telegramId, amountTon, address) {
  if (!db) return null;
  const ref = await addDoc(collection(db, "withdrawals"), {
    userId: String(telegramId), amountTon, address,
    status: "pending", createdAt: serverTimestamp()
  });
  return ref.id;
}

/* ---------- Real leaderboard from users ---------- */
export async function fetchLeaderboard(max = 100) {
  if (!db) return [];
  const q = query(collection(db, "users"), orderBy("totalEarned", "desc"), limit(max));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/* ---------- One-time seed: fills Firestore with the app's defaults ----------
   Run ONCE from the browser console on your live site after pasting config:
     CatAjilFirebase.seedDatabase()
   After that, edit everything live in the Firebase Console. */
export async function seedDatabase() {
  if (!db) { console.warn("Firebase not connected yet."); return false; }
  const D = window.CAT_AJIL_DEFAULTS;
  if (!D) { console.warn("App defaults not found - open the app page first."); return false; }
  await setDoc(doc(db, "config", "app"), D.config, { merge: true });
  await setDoc(doc(db, "config", "economy"), D.economy, { merge: true });
  for (const t of D.tasks) { const { check, prog, ...data } = t; await setDoc(doc(db, "tasks", t.id), { ...data, enabled: true }, { merge: true }); }
  for (const s of D.store) await setDoc(doc(db, "store", s.id), { ...s, enabled: true }, { merge: true });
  for (const b of D.boosts) await setDoc(doc(db, "boosts", b.key), { ...b, enabled: true }, { merge: true });
  console.log("Cat Ajil: database seeded. Control everything from the Firebase Console now.");
  return true;
}

window.CatAjilFirebase = { initCatAjilFirebase, syncUser, loadUser, creditReferral, createWithdrawalRequest, fetchLeaderboard, seedDatabase, getRemote: () => remote };
initCatAjilFirebase();
