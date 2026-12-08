/* The real injected.js and content.js talking to each other across a fake page window, the way the
   browser runs them: the hook in the page world, the reader in the isolated world, "magnet"
   postMessages between them. Proves the v6.14.1 capture can no longer go blind:
     - an endpoint the old hard-coded list never knew still reaches the reader;
     - a body with the "for (;;);" prefix still parses; an XHR with responseType "json" is read;
     - a WebSocket text frame lands in the capture;
     - a HTML body and a non-DM JSON response do NOT inflate the counters;
     - with the hook fully dead, the reader pulls the inbox itself over the REST API;
     - when even that comes back 401, the sweep says "logged out" and names the page's routes;
     - the dashboard can add a capture pattern without republishing.
   Run: node test/capture.js   (no Playwright needed) */
const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
const EXT = process.env.EXT_DIR || path.resolve(__dirname, "../../maison-setter-extension/");
if (!fs.existsSync(EXT + "injected.js")) { console.log("Skipped: set EXT_DIR to the unzipped extension folder (trailing slash allowed)."); process.exit(0); }

let bad = 0, total = 0;
const eq = (n, g, w) => { total++; const ok = JSON.stringify(g) === JSON.stringify(w); if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", n, ok ? "" : `\n   got  ${JSON.stringify(g)}\n   want ${JSON.stringify(w)}`); };
const nowUs = () => String(Math.floor(Date.now() / 1000) * 1e6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* a shared fake page window: both scripts attach to it, postMessage dispatches synchronously */
function makeWindow() {
  const listeners = {};
  const win = {
    __listeners: listeners,
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { listeners[t] = (listeners[t] || []).filter((f) => f !== fn); },
    postMessage: (msg) => { for (const fn of [...(listeners.message || [])]) fn({ source: win, data: msg }); }
  };
  return win;
}
function makeDocument() {
  return {
    querySelector: () => null, querySelectorAll: () => [],
    body: { innerText: "" }, documentElement: {},
    addEventListener() {}
  };
}
function fakeChrome() {
  const onMessage = [];
  return { runtime: { onMessage: { addListener: (fn) => onMessage.push(fn) }, sendMessage: async () => {} }, _onMessage: onMessage };
}
const runIn = (ctx, file, patch) => vm.runInContext(patch ? fs.readFileSync(file, "utf8").replace(patch.from, patch.to) : fs.readFileSync(file, "utf8"), ctx, { filename: path.basename(file) });
const jsonRes = (body, status = 200) => ({ ok: status < 400, status, clone: () => ({ text: async () => body }), json: async () => JSON.parse(body), text: async () => body });

/* injected.js environment: page world over the SAME window, with its own fetch/XHR/WS fakes */
function makeHookEnv({ win, pageFetch, wsClass }) {
  const xhrs = [], wsSockets = [];
  class FakeXHR {
    constructor() { this.responseType = ""; this._l = {}; xhrs.push(this); }
    open(m, url) { this._url = url; }
    addEventListener(t, fn) { (this._l[t] ||= []).push(fn); }
    get responseText() { if (this.responseType && this.responseType !== "text") throw new Error("responseText unavailable for " + this.responseType); return this._body || ""; }
    fire() { for (const fn of this._l.load || []) fn(); }
  }
  class FakeWS {
    constructor(u) { this.url = u; this._l = {}; wsSockets.push(this); }
    addEventListener(t, fn) { (this._l[t] ||= []).push(fn); }
    fire(ev) { for (const fn of this._l.message || []) fn(ev); }
  }
  const WS = wsClass || FakeWS;
  const ctx = {
    window: win, XMLHttpRequest: FakeXHR, WebSocket: WS,
    TextDecoder, Blob, ArrayBuffer, Uint8Array, JSON, Promise, Date, Math, Object, Array, String, Number, RegExp, Error, parseInt,
    setTimeout, clearTimeout, console
  };
  win.fetch = pageFetch; ctx.fetch = pageFetch;
  win.WebSocket = WS; win.XMLHttpRequest = FakeXHR;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  runIn(ctx, EXT + "injected.js");
  return { xhrs, wsSockets, XHRClass: FakeXHR, WSClass: FakeWS };
}

/* content.js environment: isolated world with a DOM quiet enough for the inbox read */
function makeContentEnv({ win, fetchImpl, performanceEntries = [] }) {
  const chrome = fakeChrome();
  const ctx = {
    window: win, chrome, document: makeDocument(), location: { pathname: "/direct/inbox/", search: "", href: "https://www.instagram.com/direct/inbox/" },
    history: { length: 1, back() {} }, innerHeight: 800,
    getComputedStyle: () => ({ backgroundColor: "", fontWeight: "" }),
    MutationObserver: class { observe() {} disconnect() {} },
    performance: { getEntriesByType: () => performanceEntries },
    fetch: fetchImpl,
    URL, URLSearchParams, TextDecoder, Blob, ArrayBuffer, Uint8Array, JSON, Promise, Date, Math, Object, Array, String, Number, Boolean, RegExp, Error, Map, Set, Symbol, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, console
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  runIn(ctx, EXT + "content.js", { from: "const sleep = (ms) => new Promise((r) => setTimeout(r, ms));", to: "const sleep = () => Promise.resolve();" });
  const readInbox = (config = { expectedUsername: "acme_one" }) => new Promise((res) => {
    const went = chrome._onMessage[0]({ type: "READ_INBOX", config }, {}, res);
    if (!went) res(undefined);
  });
  return { chrome, readInbox };
}

const graphqlBody = (threadKey, username, text, uid) => JSON.stringify({ data: { xdt_api__v1__direct__inbox: { threads: [{ thread_key: threadKey, thread_items: [{ item: { item_type: "text", text, user_id: uid, timestamp: nowUs() }, thread: { thread_id: threadKey, users: [{ pk: uid, username }] } }] }] } } });
const legacyBody = (tid, username, text, uid) => JSON.stringify({ viewer: { pk: "111" }, inbox: { threads: [{ thread_id: tid, users: [{ pk: uid, username }], items: [{ item_type: "text", text, user_id: uid, timestamp: nowUs() }] }] } });

(async () => {
  /* 1. hook + reader: a NEW endpoint the old hard-coded list never knew, GraphQL shape */
  {
    const win = makeWindow();
    makeHookEnv({ win, pageFetch: async () => jsonRes(graphqlBody("VK1", "lead_dude", "yo are you around?", "222")) });
    const content = makeContentEnv({ win });
    await win.fetch("https://www.instagram.com/api/v1/ds_inbox/v2/");
    await sleep(20);
    const r = await content.readInbox();
    const t = r.threads[0] || {};
    eq("a renamed endpoint still reaches the reader", [t.username, (t.messages || [])[0]?.text, (t.messages || [])[0]?.from], ["lead_dude", "yo are you around?", "them"]);
    eq("the response counted once and the hook proved alive", [r.stats.dmResponses, r.stats.hookAlive, r.stats.threads], [1, true, 1]);
    eq("state still reads ok", r.state, "ok");
  }

  /* 2. the hook is fully dead (no injected.js in the tab): the REST reader saves the sweep */
  {
    const win = makeWindow();
    const served = [];
    const content = makeContentEnv({
      win,
      fetchImpl: async (p) => { served.push(String(p)); if (String(p).includes("/direct_v2/inbox/")) return jsonRes(legacyBody("T9", "lead_lady", "hey! got your msg", "333")); return jsonRes(JSON.stringify({ inbox: { threads: [] } })); }
    });
    const r = await content.readInbox();
    eq("with the hook dead, the reader pulled the inbox itself", [r.stats.dmResponses, r.stats.hookAlive, r.stats.fallbackResponses >= 1], [0, false, true]);
    eq("the REST thread parsed like any other", [r.threads[0]?.username, r.threads[0]?.messages[0]?.text, r.threads[0]?.messages[0]?.from], ["lead_lady", "hey! got your msg", "them"]);
    eq("both REST doors were tried (inbox + requests folder)", served.filter((p) => p.includes("direct_v2")).length >= 2, true);
  }

  /* 3. hook dead AND REST says 401: honest "logged out", plus the page's real routes named */
  {
    const win = makeWindow();
    const content = makeContentEnv({
      win,
      fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
      performanceEntries: [
        { name: "https://www.instagram.com/api/graphql?doc_id=778899" },
        { name: "https://www.instagram.com/static/fb.js" },
        { name: "https://www.instagram.com/api/v1/ds_dm/list/?x=1" },
        { name: "https://www.instagram.com/api/v1/direct_v2/inbox/?persistentBadging=true" }   // our own fallback call: excluded
      ]
    });
    const r = await content.readInbox();
    eq("REST 401 is reported as logged out, not as silence", [r.stats.fallbackResponses, r.stats.fallbackLogin], [0, true]);
    eq("the sweep names the routes the page loaded (its own calls excluded)", r.stats.pageDmUrls, ["/api/graphql?doc_id=778899", "/api/v1/ds_dm/list/?x=1"]);
    eq("and still reports the page state honestly", r.state, "ok");
  }

  /* 4. three transports at once: fetch with a "for (;;);" prefix, XHR responseType json, WebSocket frame */
  {
    const win = makeWindow();
    const hook = makeHookEnv({ win, pageFetch: async () => jsonRes("for (;;);" + graphqlBody("VK2", "prefixed_pal", "hi through the prefix", "444")) });
    const content = makeContentEnv({ win });
    await win.fetch("https://www.instagram.com/api/graphql");
    const x = new hook.XHRClass();
    x.open("GET", "/api/v1/direct_v2/inbox/");
    x.responseType = "json";
    x.response = JSON.parse(legacyBody("T5", "xhr_only", "hi over xhr json", "555"));
    x.fire();
    const ws = new win.WebSocket("wss://edge.instagram.com/ws");   // the patched constructor, like the page's own code would hit
    ws.fire({ data: JSON.stringify({ data: { messaging: { thread: { thread_key: "WS1", items: [{ item_type: "text", text: "hi over a socket", user_id: "666", timestamp: nowUs() }], users: [{ pk: "666", username: "socket_pal" }] } } } }) });
    await sleep(20);
    const r = await content.readInbox();
    eq("prefix body, XHR-json and WebSocket frame all landed", r.threads.map((t) => t.username).sort(), ["prefixed_pal", "socket_pal", "xhr_only"]);
    eq("three DM responses counted", r.stats.dmResponses >= 3, true);
  }

  /* 5. noise stays out: a HTML body and a non-DM JSON response never inflate the counters */
  {
    const win = makeWindow();
    makeHookEnv({ win, pageFetch: async (u) => String(u).includes("badge") ? jsonRes(JSON.stringify({ badge_count: 3, notifications: [] })) : jsonRes("<!doctype html><html>nope</html>") });
    const content = makeContentEnv({ win });
    await win.fetch("https://www.instagram.com/api/graphql");
    await win.fetch("https://www.instagram.com/api/v1/notifications/badge/");
    await sleep(20);
    const r = await content.readInbox();
    eq("HTML and non-DM JSON are not counted as DM responses", [r.stats.dmResponses, r.threads.length], [0, 0]);
  }

  /* 6. the dashboard can add a pattern without republishing (magnet-config) */
  {
    const win = makeWindow();
    makeHookEnv({ win, pageFetch: async () => jsonRes(graphqlBody("VK9", "pattern_pal", "hi again", "777")) });
    const content = makeContentEnv({ win });
    win.postMessage({ source: "magnet-config", patterns: ["custom_new_endpoint"] });
    await win.fetch("https://www.instagram.com/custom_new_endpoint/feed");
    await win.fetch("https://www.instagram.com/zzz_no_match/");
    await sleep(20);
    const r = await content.readInbox({ expectedUsername: "acme_one", capturePatterns: ["custom_new_endpoint"] });
    eq("a pattern-only route reaches the reader", r.threads.map((t) => t.username), ["pattern_pal"]);
    eq("URLs matching nothing are still dropped", r.stats.dmResponses, 1);
  }

  console.log(`\n${total - bad} of ${total} passed${bad ? `, ${bad} FAILED` : ""}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
