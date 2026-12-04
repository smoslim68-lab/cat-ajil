/* ================================================================
   CAT AJIL — Cloud client (pages/api.js)
   ================================================================
   Talks ONLY to your Cloudflare Worker (URL from config.js).
   No Firebase, no bot token, no database key lives here.
   The Worker verifies Telegram initData on every request, so no
   player data can be read or written without the real Telegram app.
   ================================================================ */
(function () {
  const CFG = window.CAT_AJIL_CONFIG || {};
  const API = String(CFG.apiUrl || "").replace(/\/+$/, "");
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;

  let remote = null;              // last remote bundle {config, economy, tasks, store, boosts}
  let pendingState = null;        // live reference to the player state object
  let syncTimer = null;
  let lastSync = 0;
  let syncing = false;

  function initData() { return tg && tg.initData ? tg.initData : ""; }
  function headers() { return { "Content-Type": "application/json" }; }

  async function call(path, body, opts) {
    const r = await fetch(API + path, Object.assign({
      method: "POST", headers: headers(), body: JSON.stringify(body || {})
    }, opts || {}));
    if (!r.ok) {
      let e = {};
      try { e = await r.json(); } catch (_) {}
      const err = new Error(e.detail || e.error || ("HTTP " + r.status));
      err.code = e.error || ("http_" + r.status);
      err.detail = e;
      throw err;
    }
    return r.json();
  }

  function applyRemote() {
    if (!remote) return;
    window.CAT_AJIL_REMOTE = remote;
    try { window.dispatchEvent(new CustomEvent("catajil:remote-data", { detail: remote })); } catch (e) {}
  }
  function getRemote() { return remote; }

  /* ---- boot: open a verified session, return the server user doc (or null) ---- */
  async function init(myId, S, startParam) {
    if (!API) { console.warn("CatAjil: apiUrl is not set in config.js — cloud sync disabled."); return null; }
    if (!initData()) { console.info("CatAjil: opened outside Telegram — demo mode, progress stays on this device only."); return null; }
    try {
      const resp = await call("/api/session", { initData: initData(), startParam: startParam || "" });
      remote = resp.remote || null;
      applyRemote();
      return resp.user || null;
    } catch (e) {
      console.warn("CatAjil: session failed", e.code, e.message);
      return null;
    }
  }

  /* ---- state -> JSON-safe copy for the wire ---- */
  function sanitizeForWire(S) {
    try {
      return JSON.parse(JSON.stringify({
        coins: S.coins, ton: S.ton, totalEarned: S.totalEarned, totalTaps: S.totalTaps,
        energy: S.energy, tapPower: S.tapPower, boosts: S.boosts,
        referrals: S.referrals, refEarnings: S.refEarnings,
        claimedTasks: S.claimedTasks, owned: S.owned, skin: S.skin,
        streak: S.streak, lastDaily: S.lastDaily, lastSeen: S.lastSeen,
        boostUntil: S.boostUntil, boostMult: S.boostMult, turboUntil: S.turboUntil,
        autoWithdraw: S.autoWithdraw, autoThreshold: S.autoThreshold,
        tx: (S.tx || []).slice(0, 40)
      }));
    } catch (e) { return null; }
  }

  /* ---- debounced progress sync (max once per 20s, flush on hide) ---- */
  function syncUser(S) {
    if (!API) return;
    pendingState = S;
    const now = Date.now();
    const since = now - lastSync;
    if (!syncing && since >= 20000) doSync();
    else if (!syncTimer) syncTimer = setTimeout(doSync, Math.max(1000, 20000 - since));
  }
  async function doSync() {
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
    if (!pendingState || !API || !initData()) return;
    const S = pendingState;
    syncing = true; lastSync = Date.now();
    try {
      const r = await call("/api/sync", { initData: initData(), state: sanitizeForWire(S) });
      // adopt server-side clamped balances so client and server stay identical
      if (r && typeof r.coins === "number") S.coins = r.coins;
      if (r && typeof r.ton === "number") S.ton = r.ton;
      try { window.dispatchEvent(new CustomEvent("catajil:server-state", { detail: r })); } catch (e) {}
    } catch (e) {
      console.warn("CatAjil: sync failed", e.code);
    } finally {
      syncing = false;
      if (pendingState) syncUser(pendingState);
    }
  }
  async function flushSync() {
    if (!pendingState || !API || !initData()) return;
    const payload = sanitizeForWire(pendingState);
    if (!payload) return;
    try {
      await fetch(API + "/api/sync", {
        method: "POST", headers: headers(),
        body: JSON.stringify({ initData: initData(), state: payload }),
        keepalive: true
      });
      pendingState = null;
    } catch (e) {}
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flushSync(); });
  window.addEventListener("pagehide", flushSync);

  /* ---- withdrawal request (server checks balance + config, deducts server-side) ---- */
  async function createWithdrawalRequest(myId, amountTon, address) {
    return call("/api/withdraw", { initData: initData(), amountTon: amountTon, address: address });
  }

  /* ---- read the current server user doc ---- */
  async function loadUser(myId) {
    const r = await call("/api/session", { initData: initData(), startParam: "" });
    remote = r.remote || remote;
    applyRemote();
    return r.user;
  }

  window.CatAjilCloud = {
    init: init,
    syncUser: syncUser,
    getRemote: getRemote,
    loadUser: loadUser,
    createWithdrawalRequest: createWithdrawalRequest,
    flushSync: flushSync
  };
})();