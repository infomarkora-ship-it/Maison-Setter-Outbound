/* Live chat test (Sender test page): the dashboard's test bench, but a whole conversation instead of one message.
   The operator picks a sender account, types the username of an account THEY OWN, and gives the goal in plain words.
   The AI writes the first message with the normal setter logic + that instruction, and the sender account really DMs
   it through the extension immediately (a type='test' task, exactly like the manual test bench: no sending window,
   no caps, no warm-up gating). When the other person replies on Instagram, the normal inbox pipeline does what it
   always does (processInbox -> draftReply -> reply task -> extension sends it), with two test-only differences:
     - the inbox for this one conversation is checked far more often (the extension polls every ~1 min while the
       test is on, instead of the usual 8-14 minutes);
     - AI replies go out after 1-3 minutes instead of the usual 5-30, and even while the account is paused or
       outside the sending hours - it is a test, the same rules as the rest of the test bench.
   Safety rails: one test chat at a time (across the whole dashboard), hard cap of 10 AI messages, a Stop button
   that cancels everything instantly, an ownership checkbox required to start, and the whole conversation lands in
   the dashboard inbox like any real one (it is a real lead row, marked source_type 'live_chat_test' so the stats
   and the pipeline stay clean). */
const { now, MIN, j, lc, str, num, rand, HttpError } = require("./util");
const { OPENER_RULES } = require("./playbook");

const CAP_AI_MESSAGES = 10;            // the test stops after this many AI-sent messages (opener + replies)
const REPLY_DELAY_MIN = 1, REPLY_DELAY_MAX = 3;   // minutes before an AI reply goes out (server-side)
const SILENCE_CLOSE_MS = 6 * 60 * MIN;            // nobody replied for 6 hours: close the test by itself
const MARKER = "live_chat_test";
const HARD_STOP = ["quarantined", "cooldown", "restricted", "killed"];

function createLiveChat(ctx) {
  const { db, accounts, leads, haiku, brain, bus } = ctx;

  const active = () => db.get("SELECT * FROM livechat_tests WHERE status = 'active' ORDER BY id DESC LIMIT 1");
  const latest = () => db.get("SELECT * FROM livechat_tests ORDER BY id DESC LIMIT 1");
  const byLead = (leadId) => db.get("SELECT * FROM livechat_tests WHERE lead_id = ? ORDER BY id DESC LIMIT 1", num(leadId));
  const outCount = (leadId) => db.get("SELECT COUNT(*) AS n FROM messages WHERE lead_id = ? AND direction = 'out'", num(leadId)).n;
  const inCount = (leadId) => db.get("SELECT COUNT(*) AS n FROM messages WHERE lead_id = ? AND direction = 'in'", num(leadId)).n;
  const activeFor = (accountId) => { const t = active(); return !!t && t.account_id === num(accountId); };
  const mark = (t, fields) => db.run("UPDATE livechat_tests SET " + Object.keys(fields).map((k) => `${k} = ?`).join(", ") + ", updated_at = ? WHERE id = ?", ...Object.values(fields), now(), t.id);

  /* The reply drafter asks this before spending an AI call on the test lead: blocked once the test
     is over, or once the cap is reached (which also ends the test). */
  function blockDraft(leadId) {
    const t = byLead(leadId);
    if (!t) return false;
    if (t.status !== "active") return true;
    if (outCount(leadId) >= CAP_AI_MESSAGES) { finish(t, `Limit reached: ${CAP_AI_MESSAGES} AI messages were sent in this test chat.`); return true; }
    return false;
  }

  function cancelTestTasks(t, why) {
    db.run("UPDATE tasks SET status = 'skipped', result_code = ?, done_at = ? WHERE lead_id = ? AND type IN ('reply','test') AND status IN ('pending','draft')", why, now(), t.lead_id);
  }

  function close(t, status, reason, { note = true } = {}) {
    if (t.status === status && t.stop_reason === reason) return;
    cancelTestTasks(t, status === "stopped" ? "cancelled" : "test_over");
    db.run("UPDATE leads SET no_followup = 1, needs_human = 0 WHERE id = ?", t.lead_id);
    mark(t, { status, stop_reason: reason });
    const a = accounts.byId(t.account_id);
    if (a && note) accounts.note(a, status === "stopped" ? "info" : status === "failed" ? "warn" : "good", `Live chat test with @${t.username}: ${reason}`, "livechat");
    if (a) { bus.bump(a.id); bus.publish({ t: "task", accountId: a.id }); }
    bus.publish({ t: "livechat", id: t.id, status });
  }

  function finish(t, reason, opts = {}) { close(t, "finished", reason, opts); }

  /* ---------- start: validate, write the opener with the setter brain + the operator's instruction, queue it ---------- */
  const normUser = (u) => lc(String(u || "").replace(/^@/, "").replace(/\/+$/, "").trim());
  async function start({ accountId, username, instruction, owned } = {}) {
    if (!owned) throw new HttpError(400, "Tick the box first: only an account you own may be used for a live chat test.");
    const a = accounts.byId(num(accountId));
    if (!a || a.kind !== "sender") throw new HttpError(404, "Pick a sender account to run the live chat test on.");
    const st = accounts.effectiveState(a);
    if (HARD_STOP.includes(st.state)) throw new HttpError(409, `${a.label} is ${st.state} right now, so testing is off. Fix that first: ${st.reason || accounts.summary(a).reason}`);
    const client = accounts.clientFor(a);
    if (!client) throw new HttpError(400, `${a.label} is not assigned to a campaign. The AI needs a campaign's offer, tone and brain to talk like a real setter - assign the sender to one first (Sender accounts page).`);
    const u = normUser(username);
    if (!/^[a-z0-9._]{1,30}$/.test(u)) throw new HttpError(400, "Enter the Instagram username of the account you own.");
    if (u === lc(a.ig_username)) throw new HttpError(400, "That is this sender's own handle. Pick a different account you own - Instagram cannot message itself.");
    const text = str(instruction, 800).trim();
    if (text.length < 5) throw new HttpError(400, "Write the instruction: what should the AI say and do in this test chat?");
    if (db.get("SELECT id FROM livechat_tests WHERE status = 'active'")) throw new HttpError(409, "A live chat test is already running. One at a time - stop it first (Stop button on the Sender test page).");
    /* v3.9.1: a zombie test task (browser killed mid-run, never reported back) must not block a new
       live chat test. If the browser has not checked in for over two minutes, expire it and move on. */
    const zombie = db.get("SELECT * FROM tasks WHERE account_id = ? AND type = 'test' AND status = 'pending'", a.id);
    if (zombie && (!a.last_seen_at || now() - a.last_seen_at > 120_000)) {
      db.run("UPDATE tasks SET status = 'failed', result_code = 'expired', done_at = ? WHERE id = ?", now(), zombie.id);
      accounts.note(a, "warn", "A queued test never ran (the browser did not pick it up) - it expired so the live chat test can start.", "test");
      bus.publish({ t: "task", accountId: a.id });
    } else if (zombie) throw new HttpError(409, `${a.label} already has a test-bench action waiting. It runs within a few seconds - wait for it or cancel it first.`);
    if (db.get("SELECT id FROM leads WHERE client_id = ? AND username = ?", client.id, u)) throw new HttpError(409, `@${u} is already a lead in ${client.name}. Pick an account that is not in the campaign, so the test never mixes with real outreach.`);
    if (db.get("SELECT 1 AS x FROM accounts WHERE ig_username = ?", u)) throw new HttpError(400, `@${u} is one of your sender accounts. Pick a plain account you own instead.`);
    if (!haiku.enabled()) throw new HttpError(400, "The AI writer is switched off (no API key set). Add the key on Settings first.");

    /* The opener: the same rules production openers get, plus the operator's instruction riding on top.
       The instruction is trusted dashboard input; the (empty) profile stays untrusted like always. */
    const bl = brain ? brain.contextBlocks(client) : { brainBlock: "", kbBlock: "(none)" };
    let r;
    try {
      r = await haiku.askJson({
        maxTokens: 300,
        system: `${OPENER_RULES}\n\nThis is a LIVE CHAT TEST started by the campaign operator from the dashboard. There is no profile to read: instead of "mention one specific thing from their profile", open from the operator's instruction and the business context below. The message goes to an account the operator owns, as a realistic rehearsal of a real campaign's first message. Reply with only JSON: {"opener":"..."}`,
        user: `<team>\n${bl.brainBlock || `What we offer: ${str(client.offer, 1200)}\nTone: ${str(client.tone, 300)}`}\nTone instruction: ${str(client.tone, 300)}\n</team>\n<knowledge>\n${bl.kbBlock}\n</knowledge>\n<operator_instruction>\n${str(text, 800)}\n</operator_instruction>\n<person>\nName: @${u} (the operator's own test account; no profile text available)\n</person>`
      });
    } catch (e) { throw new HttpError(502, `The AI could not write the first message (${str(e.message, 60)}). Nothing was sent - try again.`); }
    const opener = leads.cleanText(r?.opener, client, true);
    if (!opener || opener.length < 5) throw new HttpError(502, "The AI returned an empty first message. Nothing was sent - try again.");

    /* A real lead row, clearly marked, so the ENTIRE real pipeline carries the conversation:
       inbox sync matches it, the setter answers it, the dashboard inbox shows it. Stats and
       reports skip this marker (see stats.js), and it never gets follow-ups. */
    const t0 = now();
    const leadId = db.run(`INSERT INTO leads(client_id, sender_account_id, username, name, source_type, review, review_reason, reviewed_at, stage, opener, notes, found_at, created_at, updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, client.id, a.id, u, "@" + u, MARKER, "approved", "live chat test", t0, "new", opener,
      `LIVE CHAT TEST (Sender test page) - not a real lead. Instruction: "${str(text, 400)}". Delete this lead when the test is over.`, t0, t0, t0).id;
    const id = db.run("INSERT INTO livechat_tests(account_id, client_id, lead_id, username, instruction, opener, status, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
      a.id, client.id, leadId, u, text, opener, "active", t0, t0).id;
    const taskId = db.run("INSERT INTO tasks(account_id, client_id, lead_id, type, text, payload, status, not_before, created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      a.id, client.id, leadId, "test", opener, JSON.stringify({ kind: "dm", username: u, liveChat: true }), "pending", t0, t0).id;
    db.run("UPDATE livechat_tests SET opener_task_id = ? WHERE id = ?", taskId, id);
    accounts.note(a, "info", `Live chat test started on ${a.label}: the AI opens a real DM conversation with @${u} (${str(text, 80)}). It sends the moment the browser checks in, and answers replies with 1-3 min gaps until stopped or ${CAP_AI_MESSAGES} AI messages are sent.`, "livechat");
    bus.bump(a.id); bus.publish({ t: "task", accountId: a.id }); bus.publish({ t: "account", id: a.id }); bus.publish({ t: "livechat", id, status: "active" });
    return status();
  }

  function stop(id) {
    const t = num(id) ? db.get("SELECT * FROM livechat_tests WHERE id = ?", num(id)) : active();
    if (!t || t.status !== "active") throw new HttpError(404, "No live chat test is running right now.");
    close(t, "stopped", "Stopped from the dashboard.");
    return status();
  }

  /* ---------- the watchdog, every ~15 seconds ----------
     1. the opener task reported back: record the message on the lead (test sends have no lead side-effects
        by design, so the test records its own) and move the lead to "contacted" so it shows in the Inbox.
     2. the opener failed: end the test with the plain-English verdict.
     3. new AI drafts on the test lead (the normal setter wrote them): approve them automatically with a
        1-3 minute delay - a live chat test never waits for a human click, whatever the campaign settings say.
     4. the cap: once CAP_AI_MESSAGES AI messages are out, the test finishes itself.
     5. silence: nobody said anything for hours, close the test politely. */
  function tick() {
    try {
      const t = active();
      if (!t) return;
      const lead = leads.get(t.lead_id);
      if (!lead) { close(t, "failed", "The test lead disappeared (deleted by hand)."); return; }
      const openerTask = t.opener_task_id ? db.get("SELECT * FROM tasks WHERE id = ?", t.opener_task_id) : null;
      if (openerTask && !t.opener_sent) {
        if (openerTask.status === "done") {
          const ts = Math.floor((openerTask.done_at || now()) / 1000);
          if (!db.get("SELECT 1 AS x FROM messages WHERE lead_id = ? AND direction = 'out' AND text = ?", t.lead_id, openerTask.text)) {
            try { leads.addMessage(t.lead_id, "out", openerTask.text, ts); } catch { /* already there */ }
          }
          mark(t, { opener_sent: 1 });
          const l2 = leads.get(t.lead_id);
          if (l2 && l2.stage === "new") leads.touch(t.lead_id, { stage: "contacted", last_activity_at: now() });
          bus.publish({ t: "lead", id: t.lead_id }); bus.publish({ t: "livechat", id: t.id, status: "active" });
        } else if (["failed", "skipped"].includes(openerTask.status)) {
          close(t, "failed", `The first message never went out (${openerTask.result_code || "error"}). Nothing else was sent.`);
          return;
        }
      }
      if (outCount(t.lead_id) >= CAP_AI_MESSAGES) { finish(t, `Limit reached: ${CAP_AI_MESSAGES} AI messages were sent in this test chat.`); return; }
      /* approve drafts for the test lead automatically */
      for (const d of db.all("SELECT * FROM tasks WHERE lead_id = ? AND type = 'reply' AND status = 'draft'", t.lead_id)) {
        const leadNow = leads.get(t.lead_id);
        if (!leadNow || !leadNow.thread_ig) continue;            // wait until the inbox sync has seen the conversation
        db.run("UPDATE tasks SET status = 'pending', not_before = ? WHERE id = ?", now() + rand(REPLY_DELAY_MIN, REPLY_DELAY_MAX + 1) * MIN, d.id);
        accounts.note(accounts.byId(t.account_id), "info", `Live chat test: an AI reply to @${t.username} goes out in ${REPLY_DELAY_MIN}-${REPLY_DELAY_MAX} minutes (test timing).`, "livechat");
        bus.publish({ t: "task", accountId: t.account_id }); bus.publish({ t: "livechat", id: t.id, status: "active" });
      }
      /* silence timeout */
      const lastTs = Math.max(db.get("SELECT COALESCE(MAX(ts), 0) AS m FROM messages WHERE lead_id = ?", t.lead_id).m * 1000, t.created_at);
      const pendingWork = db.get("SELECT COUNT(*) AS n FROM tasks WHERE lead_id = ? AND status IN ('pending','draft')", t.lead_id).n;
      if (t.opener_sent && !pendingWork && now() - Math.max(lastTs, t.updated_at) > SILENCE_CLOSE_MS) {
        finish(t, "Closed automatically: no new messages for 6 hours.");
      }
    } catch (e) { ctx.cfg?.logger?.error?.(`livechat tick: ${e.message}`) || console.error("livechat tick:", e.message); }
  }

  /* ---------- what the Sender test page shows ---------- */
  function status() {
    const t = latest();
    if (!t) return { test: null, cap: CAP_AI_MESSAGES };
    const a = accounts.byId(t.account_id), lead = leads.get(t.lead_id);
    const messages = db.all("SELECT direction, text, ts FROM messages WHERE lead_id = ? ORDER BY ts, id", t.lead_id).map((m) => ({ direction: m.direction, text: m.text, ts: m.ts }));
    return {
      test: { id: t.id, status: t.status, stopReason: t.stop_reason || "", username: t.username, instruction: t.instruction, opener: t.opener, openerSent: !!t.opener_sent,
        accountId: t.account_id, accountLabel: a ? a.label : "", accountState: a ? accounts.effectiveState(a).state : "", accountOnline: !!(a && a.last_seen_at && now() - a.last_seen_at < 90_000),
        leadId: t.lead_id, threadReady: !!(lead && lead.thread_ig), aiUsed: outCount(t.lead_id), theirMessages: inCount(t.lead_id), createdAt: t.created_at, updatedAt: t.updated_at },
      cap: CAP_AI_MESSAGES, messages
    };
  }

  const timer = setInterval(tick, 15_000);
  timer.unref?.();
  return { start, stop, tick, status, blockDraft, activeFor, active, dispose: () => clearInterval(timer), CAP_AI_MESSAGES, MARKER };
}
module.exports = { createLiveChat, MARKER };
