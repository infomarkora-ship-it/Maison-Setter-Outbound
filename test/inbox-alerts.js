/* The real background.js syncInbox() against a fake Chrome and a fake server, one scenario per
   honest log line the v6.14.1 sweep can now emit. Proves the sweep says exactly which door failed
   instead of one dead-end "hook is broken" line:
     - hook never answered in the tab          -> names it, reloads the tab (once per 2 hours)
     - hook alive, 0 responses, REST saved it  -> says the data still went out, warns about drift
     - hook alive, REST empty, routes present  -> names the routes Instagram moved to
     - hook alive, REST 401                    -> says the browser is logged out
     - hook alive, 0 DM-shaped requests at all -> stuck tab, reload it
     - responses seen, threads parsed          -> the old quiet line, unchanged
   Run: EXT_DIR=/path/to/extension node test/inbox-alerts.js */
const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
const EXT = process.env.EXT_DIR || path.resolve(__dirname, "../../maison-setter-extension/");
if (!fs.existsSync(EXT + "background.js")) { console.log("Skipped: set EXT_DIR to the unzipped extension folder."); process.exit(0); }

let bad = 0, total = 0;
const eq = (n, g, w) => { total++; const ok = JSON.stringify(g) === JSON.stringify(w); if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", n, ok ? "" : `\n   got  ${JSON.stringify(g)}\n   want ${JSON.stringify(w)}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (log, re) => log.some((l) => re.test(l));

const stats = (o = {}) => ({ dmResponses: 0, threadsFound: 0, msgSeen: 0, msgKept: 0, threads: 0, hookAlive: true, fallbackResponses: 0, fallbackThreads: 0, fallbackLogin: false, pageDmUrls: [], lastAt: Date.now(), ...o });

function makeEnv({ inboxReply }) {
  const store = {
    server: "http://127.0.0.1:1", token: "t", prefs: { permanentTabs: true, startHour: 0, endHour: 24 },
    perm: { inbound: 777, warm: 0, camp: 0 }, inboxRuns: 4, hookReloadAt: 0, lastIdentityAt: Date.now(),
    log: [], status: { state: "active" }, sentLocal: { day: "", count: 0 }, deferUntil: {}, sendTimes: [],
    busyAt: 0, busyBeat: 0, lastUnreadSweep: 0, permTryAt: 0, myWindows: [], conn: null
  };
  let currentTab = 777;
  const reloads = [], sent = {};
  const fakeFetch = async (url) => {
    const u = String(url);
    if (u.includes("/ext/inbox/sync")) return { ok: true, status: 200, json: async () => ({ newInbound: 0 }) };
    if (u.includes("/ext/config")) return { ok: true, status: 200, json: async () => ({ state: "active", expectedUsername: "acme_one", sentToday: 0, capToday: 0 }) };
    return { ok: true, status: 200, json: async () => ({ rev: 1 }) };   // /ext/log, /ext/status, /ext/heartbeat
  };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const chrome = {
    storage: { local: {
      get: async (d) => { const keys = typeof d === "string" ? [d] : Array.isArray(d) ? d : Object.keys(d); const out = Array.isArray(d) || typeof d === "string" ? {} : { ...d }; for (const k of keys) if (k in store) out[k] = clone(store[k]); return out; },
      set: async (o) => Object.assign(store, clone(o))
    }, onChanged: { addListener() {} } },
    alarms: { get: async () => ({}), create() {}, onAlarm: { addListener() {} } },
    runtime: { getManifest: () => ({ version: "6.14.1" }), onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener() {} } },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    windows: { create: async () => ({ id: 1, tabs: [{ id: 1, url: "x" }] }), remove: async () => {} },
    tabs: {
      query: async () => [],
      get: async (id) => ({ id, url: "https://www.instagram.com/direct/inbox/?job=" + (id === 777 ? "inbound" : id === 778 ? "warm" : "camp") }),
      update: async (id) => { currentTab = id; },
      reload: async (id) => reloads.push(id),
      sendMessage: async (id, msg) => { sent[msg.type] = (sent[msg.type] || 0) + 1; if (msg.type === "PING") return { ok: true }; if (msg.type === "READ_INBOX") return clone(inboxReply()); return { ok: true }; },
      onUpdated: { addListener(fn) { setTimeout(() => fn(currentTab, { status: "complete" }), 0); }, removeListener() {} },
      onRemoved: { addListener() {} }
    }
  };
  const ctx = { chrome, fetch: fakeFetch, console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    Date, Math, JSON, Promise, URL, URLSearchParams, atob, btoa, AbortController, Error, Object, Number, String, Array, Boolean, parseInt, encodeURIComponent,
    importScripts: (...f) => { for (const x of f) vm.runInContext(fs.readFileSync(EXT + x, "utf8"), ctx, { filename: x }); } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(EXT + "background.js", "utf8").replace("const sleep = (ms) => new Promise((r) => setTimeout(r, ms));", "const sleep = () => Promise.resolve();"), ctx, { filename: "background.js" });
  const sync = () => vm.runInContext("syncInbox({ state: 'active', expectedUsername: 'acme_one' })", ctx);
  return { store, reloads, sync };
}

const reply = (o = {}) => ({ state: "ok", threads: [], unread: o.unread ?? 3, stats: stats(o) });

(async () => {
  /* 1. the hook never answers in the tab: named, and the tab is reloaded - but rate-limited */
  {
    const env = makeEnv({ inboxReply: () => reply({ hookAlive: false }) });
    await env.sync(); await wait(50);
    eq("a silent hook says it never answered at all", has(env.store.log, /capture hook never answered in this tab at all/), true);
    eq("and the tab was reloaded to bring it back", env.reloads, [777]);
    eq("the reload is rate-limited in storage", env.store.hookReloadAt > 0, true);
    await env.sync(); await wait(50);
    eq("a second blind sweep within 2h does not reload again", env.reloads, [777]);
    eq("it still logs the hook line", env.store.log.filter((l) => /never answered/.test(l)).length >= 2, true);
  }

  /* 2. the hook is alive but blind; the REST reader saved the sweep: the data went out, the drift is named */
  {
    const env = makeEnv({ inboxReply: () => reply({ hookAlive: true, fallbackResponses: 2, fallbackThreads: 2 }) });
    await env.sync(); await wait(50);
    eq("the saved sweep says the conversations were delivered", has(env.store.log, /network hook saw 0 DM responses.*REST API: 2 conversations/), true);
    eq("it warns that this points at an endpoint move", has(env.store.log, /Instagram moved the DM endpoints/), true);
    eq("no tab reload in this case", env.reloads, []);
  }

  /* 3. the transport really moved: REST empty, but the page's routes are named */
  {
    const env = makeEnv({ inboxReply: () => reply({ hookAlive: true, pageDmUrls: ["/api/v1/ds_dm/list/?x=1", "/api/graphql?doc_id=42"] }) });
    await env.sync(); await wait(50);
    eq("the line names how many unknown routes the page loaded", has(env.store.log, /the page DID load 2 API routes the hook does not know yet/), true);
    eq("and the last route, so the fix starts from the URL", has(env.store.log, /last: \/api\/graphql\?doc_id=42/), true);
    eq("no reload when the hook itself is alive", env.reloads, []);
  }

  /* 4. the REST reader came back 401: the browser is logged out */
  {
    const env = makeEnv({ inboxReply: () => reply({ hookAlive: true, fallbackLogin: true }) });
    await env.sync(); await wait(50);
    eq("a 401 from the REST door says the browser is logged out", has(env.store.log, /REST reader says this browser is logged out/), true);
  }

  /* 5. the hook is alive, the REST door is empty, no routes: a stuck tab */
  {
    const env = makeEnv({ inboxReply: () => reply({ hookAlive: true }) });
    await env.sync(); await wait(50);
    eq("the stuck-tab line still tells you to reload", has(env.store.log, /no DM-shaped request the sweep recognizes/), true);
    eq("and does not burn a reload on a live hook", env.reloads, []);
  }

  /* 6. the healthy quiet inbox: the old line, unchanged (it breathes: logged every 5th sweep) */
  {
    const env = makeEnv({ inboxReply: () => reply({ dmResponses: 3, threadsFound: 2, threads: 2, unread: 0 }) });
    await env.sync(); await wait(50); await env.sync(); await wait(50);
    eq("a quiet but healthy sweep logs the old info line", has(env.store.log, /2 conversations in view, nothing new \(badge 0\)/), true);
  }

  /* 7. with unread on screen and everything blind, the unread count stays in every line */
  {
    const env = makeEnv({ inboxReply: () => reply({ hookAlive: true, fallbackResponses: 1, fallbackThreads: 1, unread: 5 }) });
    await env.sync(); await wait(50);
    eq("the unread badge is quoted while the hook is blind (both reads add up: 5 + 5)", has(env.store.log, /while about 10 unread sat on screen/), true);
  }

  console.log(`\n${total - bad} of ${total} passed${bad ? `, ${bad} FAILED` : ""}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
