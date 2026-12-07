/* Maison Setter command center — views part 5: the sender test bench.
   Make one sender account do one real thing right now — follow someone, like a post, send a message —
   to prove the account (and the pipeline behind it) works. Nothing is scheduled, paced or capped for
   a test: it jumps the queue and runs the moment the browser checks in. */
(() => {
"use strict";
const { h, ico, api, toast, badge, empty, field, ago, clock, stamp, S, VIEWS, guard, stateBadge, debounced } = window.MS;
const $ = (s, r = document) => r.querySelector(s);

const VERDICT = {
  followed: "followed", sent: "done", liked: "liked", already_liked: "was already liked", already_following: "was already following",
  requested: "follow request sent (private account)", already_requested: "a follow request was already pending",
  sent_requests: "sent, into their message requests (private account)",
  invalid_profile: "page does not exist", private_cant_message: "private, cannot message", cant_message: "cannot be messaged",
  no_message_button: "no Message button", no_textbox: "message box never opened", unconfirmed: "sent, but not seen in thread",
  no_follow_button: "no Follow button", follow_unconfirmed: "Follow did not confirm", no_post_to_like: "no post to like",
  no_like_button: "no Like button", like_unconfirmed: "Like did not confirm", aborted: "stopped before it ran",
  login_required: "logged out", blocked: "Instagram warning", checkpoint: "security check", cancelled: "cancelled", error: "error"
};
const what = (t) => t.kind === "follow" ? `Follow @${t.username}`
  : t.kind === "like" ? (t.postUrl ? `Like ${t.postUrl.replace(/^https?:\/\/(www\.)?instagram\.com\//, "")}` : `Like @${t.username}'s latest post`)
  : `Message @${t.username}`;
const statusOf = (t) => t.status === "pending" ? badge("Waiting for the browser", "warn", true)
  : t.status === "done" ? badge("Done", "good", true)
  : t.status === "failed" ? badge("Failed", "bad", true)
  : badge("Cancelled", "", true);

async function viewTest(rootEl) {
  const box = h("div", { class: "stack" }); rootEl.append(box);
  let accs = [], tests = [], chosen = "";

  /* ---------- pick the account (its select, status line and banner redraw; the form never does) ---------- */
  const sel = h("select", { id: "tAcc", "aria-label": "Sender account to test" });
  const stat = h("span", { id: "tStat", class: "muted small", "aria-live": "polite" });
  const note = h("div", { class: "banner", role: "status", hidden: true });
  const cur = () => accs.find((a) => String(a.id) === chosen);
  const who = () => (cur() ? cur().label : "this account");
  function drawSide() {
    sel.replaceChildren(h("option", { value: "", text: "Pick a sender account…" }), ...accs.map((acc) =>
      h("option", { value: String(acc.id), text: `${acc.label} (@${acc.igUsername})${acc.clientName ? " · " + acc.clientName : ""}`, selected: String(acc.id) === chosen ? true : null })));
    const a = cur();
    if (!a) { stat.textContent = ""; note.hidden = true; return; }
    stat.textContent = a.online ? "Connected live — a test runs within seconds." : a.lastSeenAt ? `Last seen ${ago(a.lastSeenAt)} — open that browser so the test can run.` : "Never connected — pair the extension first (Sender accounts).";
    const paused = a.state === "paused", hard = ["quarantined", "cooldown", "restricted", "killed"].includes(a.state);
    note.className = "banner " + (hard ? "bad" : paused ? "warn" : "info");
    note.replaceChildren(...(hard
      ? [ico("alert"), h("span", { text: `${a.label} is ${a.state} right now, so it refuses every test. ${a.reason || ""} Release it first (Sender accounts page).` })]
      : paused ? [h("span", { text: `${a.label} is paused, so its normal campaign stands still — but a test you run here goes ahead anyway. That is the point: you are driving it by hand.` })]
      : [h("span", { text: `A test jumps the whole queue: it runs immediately, whatever the sending hours, caps or warm-up plan say. Everything else about ${a.label} keeps behaving exactly as configured.` })]));
    note.hidden = false;
  }

  /* ---------- the three test cards (built once; typed text is never wiped) ---------- */
  const mkInput = (id, ph) => h("input", { id, maxlength: 60, placeholder: ph, autocapitalize: "none", spellcheck: "false" });
  const followU = mkInput("tFollow", "username to follow, e.g. joes.roofing");
  const likeU = mkInput("tLikeU", "username (their latest post gets the like)");
  const likeP = mkInput("tLikeP", "…or paste a post link: instagram.com/p/…");
  const dmU = mkInput("tDmU", "username to message");
  const dmT = h("textarea", { id: "tDmT", rows: 3, maxlength: 1000, placeholder: "The exact test message. It is really sent from this account, right away." });
  const msg = h("p", { class: "msg", role: "alert" });
  const runBtn = (label, icon, kind, gather, confirmText, validate) => {
    const b = h("button", { class: "btn primary", type: "button" }, ico(icon), label);
    b.onclick = guard(b, async () => {
      msg.textContent = ""; msg.className = "msg";
      if (!chosen) { msg.className = "msg err"; msg.textContent = "Pick a sender account first."; return; }
      const body = { accountId: Number(chosen), kind, ...gather() };
      if (validate) { const v = validate(body); if (v) { msg.className = "msg err"; msg.textContent = v; return; } }
      if (confirmText && !confirm(confirmText())) return;
      try {
        const r = await api("POST", "/api/test/run", body);
        toast(`Test queued on ${r.account.label}: it runs the moment the browser checks in.`, "good");
        await refreshTests();
      } catch (e) { msg.className = "msg err"; msg.textContent = e.message; }
    });
    return b;
  };
  const cards = h("div", { class: "grid two" },
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Follow a profile" })),
      h("p", { class: "small muted", text: "Opens the profile, presses Follow like a person would, and checks the button really flipped to Following." }),
      field("tFollow", "Instagram username", followU, "It really follows them. Pick a harmless account you do not mind this sender following."),
      h("div", { class: "row" }, runBtn("Follow now", "user", "follow", () => ({ username: followU.value })))),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Like a post" })),
      h("p", { class: "small muted", text: "Give a post or reel link to like that exact one, or a username and the sender likes their latest post. The Like is verified on the page." }),
      h("div", { class: "field-row" }, field("tLikeU", "Instagram username", likeU), field("tLikeP", "Or a post link", likeP)),
      h("div", { class: "row" }, runBtn("Like now", "spark", "like", () => ({ postUrl: likeP.value.trim(), username: likeU.value })))),
    h("section", { class: "card", style: "grid-column:1/-1" }, h("div", { class: "card-head" }, h("h2", { text: "Send a message" })),
      h("p", { class: "small muted", text: "This sends a REAL direct message from the sender account, immediately — no warm-touch, no pacing, no caps. It sends even when you already have a thread with them. Use your own handle or a colleague's to see it land without touching a lead." }),
      h("div", { class: "field-row" }, field("tDmU", "Instagram username", dmU), field("tDmT", "Test message", dmT)),
      h("div", { class: "row" }, runBtn("Send it now", "chat", "dm", () => ({ username: dmU.value, text: dmT.value }),
        () => `${who()} will really message @${(dmU.value || "").replace(/^@/, "")} right now: "${dmT.value.slice(0, 120)}". Send it?`,
        (body) => { const u = String(body.username || "").toLowerCase().replace(/^@/, "");
          if (!/^[a-z0-9._]{1,30}$/.test(u)) return "Enter the Instagram username to message.";
          return String(body.text || "").trim() ? null : "Write the test message to send."; }))),
  );

  /* ---------- live chat test: a whole real conversation, driven like a campaign ----------
     The AI writes the first message from your instruction + the normal setter brain, the sender really
     DMs it through the extension right away, and it keeps talking on Instagram like a real campaign:
     the inbox for this one conversation is checked every ~1 minute and replies go out after 1-3 minutes.
     Everything shows up here live, and the whole conversation lands in the dashboard Inbox too. */
  const lcU = mkInput("tLcU", "an Instagram username you own (the test person)");
  const lcI = h("textarea", { id: "tLcI", rows: 3, maxlength: 800, placeholder: "What should the AI do in plain words? e.g. Tell them about our appointment setting service and try to book a call." });
  const lcOwned = h("input", { type: "checkbox", id: "tLcOwned" });
  const lcMsg = h("p", { class: "msg", role: "alert" });
  const lcChat = h("div"), lcFoot = h("div");
  let lc = null, lcTimer = null;
  const lcBadge = (t) => t.status === "active" ? badge("Running", "good", true)
    : t.status === "stopped" ? badge("Stopped", "warn", true)
    : t.status === "failed" ? badge("Failed", "bad", true)
    : badge("Finished", "info", true);
  const AI = () => h("b", { title: "Written and sent by the AI", text: "AI: " });
  function drawLc() {
    const t = lc && lc.test;
    if (!t) {
      lcChat.replaceChildren(h("p", { class: "muted small", text: "No live chat test yet. Pick the sender above, enter an account you own, describe the goal, and press Start." }));
      lcFoot.replaceChildren(); return;
    }
    const step = t.status === "active" && !t.openerSent && !lc.messages.length
      ? (t.accountOnline ? "The opener is on its way: the browser picks it up within seconds." : `Waiting for ${t.accountLabel || "the sender's"} browser to connect - open it so the opener can go out.`)
      : "";
    lcChat.replaceChildren(
      h("div", { class: "banner info", role: "status" }, ico("bot"), h("span", null, h("b", { text: "Your instruction: " }), h("span", { text: t.instruction }))),
      h("div", { class: "chat", style: "margin-top:.75rem" },
        lc.messages.length ? lc.messages.map((m) => h("div", { class: "bubble " + (m.direction === "out" ? "out" : "in"), title: stamp(m.ts * 1000) + (m.direction === "out" ? " · sent by the AI" : " · they typed this on Instagram") },
          m.direction === "out" ? [AI(), " ", m.text] : m.text))
        : h("p", { class: "muted small", text: step || "The opener has not landed yet." })));
    const notes = [`AI messages: ${t.aiUsed}/${lc.cap}`, t.theirMessages ? `${t.theirMessages} from them` : "",
      t.status === "active" ? "inbox checked about every minute" : "", t.status === "active" && !t.threadReady && t.aiUsed ? "waiting for the inbox sync to capture the thread" : ""].filter(Boolean).join(" · ");
    lcFoot.replaceChildren(h("div", { class: "row", style: "align-items:center" }, lcBadge(t),
      h("span", { class: "muted small", text: t.stopReason || notes }),
      h("span", { class: "spacer" }),
      t.status === "active" ? (() => { const b = h("button", { class: "btn danger", type: "button" }, ico("x"), "Stop");
        b.onclick = guard(b, async () => { try { lc = await api("POST", "/api/livechat/stop", {}); toast("Live chat test stopped. Nothing more will be sent."); await refreshTests(); } catch (e) { toast(e.message, "err"); } drawLc(); }); return b; })() : null));
  }
  const refreshLc = async () => { lc = await api("GET", "/api/livechat/status").catch(() => null); drawLc(); };
  const startLc = h("button", { class: "btn primary", type: "button" }, ico("chat"), "Start the test chat");
  startLc.onclick = guard(startLc, async () => {
    lcMsg.textContent = ""; lcMsg.className = "msg";
    if (!chosen) { lcMsg.className = "msg err"; lcMsg.textContent = "Pick a sender account first."; return; }
    if (!lcOwned.checked) { lcMsg.className = "msg err"; lcMsg.textContent = "Tick the box first: this test really DMs a real Instagram account, so it must be one you own."; return; }
    const u = lcU.value.toLowerCase().replace(/^@/, "").trim();
    if (!/^[a-z0-9._]{1,30}$/.test(u)) { lcMsg.className = "msg err"; lcMsg.textContent = "Enter the Instagram username you want the AI to talk to."; return; }
    if (!lcI.value.trim() || lcI.value.trim().length < 5) { lcMsg.className = "msg err"; lcMsg.textContent = "Write the instruction: what should the AI say and try to do?"; return; }
    try {
      lc = await api("POST", "/api/livechat/start", { accountId: Number(chosen), username: u, instruction: lcI.value.trim(), owned: true });
      toast("Live chat test started: the opener goes out the moment the browser checks in.", "good");
      lcU.value = ""; lcI.value = ""; lcOwned.checked = false;
      drawLc(); await refreshTests();
    } catch (e) { lcMsg.className = "msg err"; lcMsg.textContent = e.message; }
  });
  const lcCard = h("section", { class: "card", style: "grid-column:1/-1" },
    h("div", { class: "card-head" }, h("h2", { text: "Live chat test" }),
      h("span", { class: "muted small", text: "one test chat at a time · up to 10 AI messages" })),
    h("p", { class: "small muted", text: "A full rehearsal on real Instagram: the AI writes the first message from your instruction plus the campaign's usual setter logic, the sender really DMs it immediately (no sending window), and when the other person replies the AI keeps the conversation going like a real campaign. For this one chat the inbox is checked about every minute and AI replies go out after 1-3 minutes instead of the usual 5-30. The whole conversation appears here live and lands in the Inbox like any other conversation." }),
    h("div", { class: "field-row" }, field("tLcU", "Instagram username you own", lcU), field("tLcI", "Instruction for the AI", lcI)),
    h("label", { class: "check", for: "tLcOwned" }, lcOwned, h("span", { text: "This is an account I own" })),
    h("div", { class: "row" }, startLc),
    lcMsg, h("div", { id: "tLcChat" }, lcChat), h("div", { id: "tLcFoot" }, lcFoot));

  /* ---------- recent tests (this card's body is the only thing that redraws on the timer) ---------- */
  const tableBox = h("div");
  function drawTests() {
    tableBox.replaceChildren(tests.length ? h("div", { class: "table-wrap" }, h("table", null,
      h("thead", null, h("tr", null, ["When", "Account", "Test", "Result", ""].map((t) => h("th", { text: t })))),
      h("tbody", null, tests.map((t) => h("tr", null,
        h("td", { class: "nowrap muted", text: t.doneAt ? clock(t.doneAt) : clock(t.createdAt) }),
        h("td", { text: t.account }),
        h("td", null, h("b", { text: what(t) }), t.kind === "dm" && t.text ? h("div", { class: "muted small", text: t.text.slice(0, 80) }) : null),
        h("td", null, statusOf(t), t.code ? h("span", { class: "muted small", text: " " + (VERDICT[t.code] || t.code.replace(/_/g, " ")) }) : null),
        h("td", null, t.status === "pending" ? (() => { const b = h("button", { class: "btn sm ghost", type: "button", text: "Cancel" }); b.onclick = guard(b, async () => { try { await api("POST", `/api/test/cancel/${t.id}`, {}); toast("Test cancelled."); } catch (e) { toast(e.message, "err"); } await refreshTests(); }); return b; })() : null))))))
      : empty("No tests yet", "Pick a sender above and run the first one. Every test lands here with its result."));
  }
  const refreshTests = async () => { tests = (await api("GET", "/api/test/tasks" + (chosen ? `?accountId=${chosen}` : ""))).tasks; drawTests(); };

  const load = async () => {
    accs = (await api("GET", "/api/accounts")).accounts;
    if (!chosen || !accs.some((a) => String(a.id) === chosen)) {
      const on = accs.find((a) => a.online) || accs[0];
      chosen = on ? String(on.id) : "";
    }
    drawSide();
    await refreshTests();
  };
  sel.onchange = () => { chosen = sel.value; drawSide(); refreshTests().catch(() => {}); };

  box.replaceChildren(
    h("div", { class: "page-head" }, h("div", null, h("h2", { text: "Sender test" }),
      h("p", { text: "Make one sender account do one real thing right now: follow a profile, like a post, or send a message. Use it to prove the account works — after pairing, after a quarantine release, or whenever something seems off. A test skips the queue entirely: no sending window, no caps, no warm-up gates, no waiting. It runs the moment that browser checks in. The Live chat test below goes further: a whole real conversation, driven like a campaign." })),
      h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => load().catch(() => {}), text: "Refresh" }))),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Which account should act" })),
      h("div", { class: "field-row" }, field("tAcc", "Sender account", sel), field("tStat", "Browser", stat)),
      note),
    lcCard, cards, msg,
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Recent tests" }),
      h("span", { class: "muted small", text: "The last 25 for this account, newest first" })), tableBox),
  );

  await load();
  refreshLc().catch(() => {});
  lcTimer = setInterval(() => { refreshLc().catch(() => {}); }, 4000);
  const timer = setInterval(async () => { try { drawSide(); await refreshTests(); } catch { /* signed out */ } }, 5000);
  const reload = debounced(() => { if (!rootEl.contains(document.activeElement) || !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) load().catch(() => {}); }, 600);
  return { onEvent(e) { if (["task", "account"].includes(e.t)) reload(); if (e.t === "livechat") refreshLc().catch(() => {}); }, refresh: load, unmount() { clearInterval(timer); clearInterval(lcTimer); } };
}
VIEWS.test = viewTest;
})();
