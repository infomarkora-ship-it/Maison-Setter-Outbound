# Maison Setter server 3.11.2 — what changed

**3.11.2: capture patterns — an endpoint rename is now a dashboard fix, not a republish.** Built
from the field report: "the page was open but the capture saw 0 DM responses", every sweep. Paired
with extension 6.14.1.

- **New Settings field `capturePatterns`** (GET/PUT `/api/settings`, forwarded to every sender in
  `/ext/config`): extra URL patterns the extension's capture hook should also watch. When Instagram
  renames or moves a DM endpoint again, adding the new route here re-opens the capture within one
  sweep — no extension republish, no downtime.
- **Nothing else changed on the wire.** The blindness itself is fixed in the extension (6.14.1):
  the hook watches all app-API responses instead of a fixed endpoint list, the sweep pulls the
  inbox itself over the REST API when the hook sees nothing, and the sweep's log line now says
  which door failed — hook missing (tab reloaded automatically, once per 2 hours), endpoints moved
  (named by URL), or the browser logged out.

---

# Maison Setter server 3.11.1 — what changed

**3.11.1: do not auto-add leads from empty conversation shells.** Field log: "3 conversations
parsed, 0 messages." With the parser blind to message bodies, inbox sync delivered conversation
shells (id + name, no messages) and the auto-add path turned every shell into an organic lead
marked "replied". With extension 6.14.0 parsing the message bodies again, this guard makes it
explicit: a thread with a matching name and **no messages at all** is skipped — it cannot prove a
conversation happened. One line, no schema changes. (The extension side also gained the real fix:
message bodies are now found by shape rather than by wrapper label, and open-a-chat fallback
forces the detail responses when a read comes back shell-only.)

---

# Maison Setter server 3.11.0 — what changed

**3.11.0: the last blind spot closed, and nothing fails silently anymore.** Built from a field
report: "it still camps in DMs, went from messages to requests, and the reply was RIGHT there."
Paired with extension 6.13.0.

- **The residual blindness was a message-wrapping change, not the hook.** Instagram now wraps every
  recent DM as its own wrapper item carrying the message plus a nested thread block: the parent
  thread has an id but no message list, each wrapper has messages but no id. The 6.12 parser only
  accepted id + messages in the same object, so on the new shape it parsed NOTHING — inbox open,
  reply on screen, bot blind. Fixed in the extension (6.13.0); nothing changed on the wire here.
- **Un-named conversations are now linked by conversation id.** `processInbox` matched threads by
  username only and silently `continue`d on anything else (the literal line `if (!username ...) 
  continue`). Since 3.10 the sender side saves `thread_ig` on every send, so a thread that arrives
  without a usable username is now matched against the lead's saved conversation id first. Only a
  fresh conversation that matches NOTHING gets a visible warning note in the account feed — bounded
  to messages newer than 15 minutes, so it says it once, not every sweep.
- No schema changes, no new endpoints, no pairing changes.

---

# Maison Setter server 3.10.0 — what changed

**3.10.0: the setter can finally SEE the inbox — and answers in 60–120 seconds.** Built from a
field report: "it camps in DMs, shows 2 new messages, but never opens them, never replies, never
follows up — even the live chat test doesn't reply." Paired with extension 6.12.0.

## 1. The blindness barrier (with extension 6.12.0)
- Root cause found in the EXTENSION, not the server: its inbox reader never scraped the page — it
  sniffed Instagram's own network responses, but the parser understood ONLY the legacy `direct_v2`
  JSON shape. Instagram now serves DMs over GraphQL, so every inbox read "worked" and parsed
  nothing: 0 conversations reached the server while Instagram's badge showed unread messages.
- With the extension's new tolerant capture (it walks any response that mentions threads and
  understands legacy, GraphQL and requests-folder shapes), threads finally arrive at
  `/ext/inbox/sync` again. Nothing changed on this endpoint — it was always waiting for data.
- The extension also reports an `unread` hint (badge/bold/blue-dot on the page) with every inbox
  read, so "0 conversations" while Instagram shows unread is now reported loudly in the Activity
  feed instead of being silent blindness.

## 2. thread_ig fast-path: follow-ups never wait for an inbox read again
- Follow-ups and replies were hard-gated on the lead having `thread_ig` — which only the inbox
  sync wrote. If the capture was blind (see above), the whole follow-up pipeline stalled at step 0.
- The extension now reports the thread id it just sent in (`threadIg`, parsed straight from the
  `/direct/t/` URL) with every task result, and `result()` saves it on the lead immediately. The
  follow-up sequence books on the very next scheduling pass after a first message goes out.
- The test bench does the same for test DMs (`testResult` saves `thread_ig` for the lead), so the
  **live chat test's AI replies start flowing the moment the test DM lands** — that was the
  "doesn't even reply in the test zone" bug: the reply existed but waited forever for a thread the
  broken capture never provided.

No schema changes, no new endpoints, no pairing changes. Deploy the server, replace the extension,
done. Extension 6.12.0 also adds the three permanent helper tabs (inbox duty / warm-up / camp),
requests-folder checking on every sweep, and 60–120 second reply timing — see its README.

---

# Maison Setter server 3.9.1 — what changed

**3.9.1: the test bench can no longer jam, and the 24/7 reply promise is finally true.** Built
from a field report: "test DMs only work the first time I try, replies never go out, and it checks
the inbox nowhere near often enough." Three fixes, one per complaint, paired with extension 6.11.0.

## 1. A zombie test can never wedge the bench again
- The bench refuses to queue a second test while one is still `pending` - by design. But a test the
  browser never reported back (Chrome killed the background worker mid-run, laptop asleep, browser
  closed) stayed `pending` FOREVER: the scheduler cleaned stale DM and touch tasks, never test
  tasks. One zombie and every later click answered "already has a test waiting" until someone found
  the tiny Cancel button. That was the "test DMs only work the first time" bug.
- `maintain()` now expires any pending test older than 20 minutes (`failed` / `expired`, with a
  plain-English note in the diary), so the bench heals itself within one minute of the zombie
  appearing.
- `POST /api/test/run` and the live chat test start heal even faster: if the pending test belongs
  to a browser that has not checked in for over two minutes, it is expired on the spot and the new
  click just works. A browser that IS checking in still gets its few seconds to run the queued test.

## 2. Replies really go out at any hour
- v3.8 promised "replies bypass the sending window", and the scheduler did serve replies at any
  hour - but the extension only ever asked for TEST tasks outside the sending hours, so real
  replies sat in the queue until morning. The server side is now there too: the test-only door
  accepts `&replies=1` and hands out due conversation replies (approved lead, known thread, a
  written answer, not do-not-contact) even while the campaign is asleep. The extension (6.11.0)
  asks for them, so an answer written at 11pm goes out at 11pm.
- **Paused still means paused**: a dashboard-paused account gets tests only, never replies. Only
  the sending window is bypassed - the campaign being off still stops everything but tests.
- Replies keep the usual human hold on the browser side (1-5 minutes), so out-of-hours replies do
  not look machine-gun-fast.

## 3. Pairing note
- No schema changes, no new endpoints, no pairing changes. Deploy the server, replace the
  extension, done. The extension asks for `?test=1&replies=1` on an OLD server too - an old server
  ignores the `replies` parameter, so nothing breaks during a staggered upgrade.

---

# Maison Setter server 3.8 — what changed

**3.8.0: the inbox is a mirror, and the setter answers everything.** Built from a field report:
"the inbox shows nothing, the AI never replies, and DM tests give up the moment one button is missing."
Three fixes, one per complaint:

## 1. The Inbox shows EVERY DM, in and out, from everyone
- `processInbox` used to drop any thread whose username was not already an approved lead in that
  campaign — strangers who wrote first were thrown away at the door. Now every thread the browser
  reads is mirrored: a conversation with an unknown handle is **auto-added as an organic contact**
  (`review approved`, `source_type 'organic_inbound'`, stage replied/contacted based on who spoke
  last), and its messages are recorded going forward.
- The dashboard Inbox no longer hides `stage = new` rows: approved leads that were never messaged
  yet show as "Not messaged yet" instead of being invisible. Every DM the account has sent or
  received appears in the Inbox within one sync cycle.
- Message **requests** (the folder for DMs from people you do not follow) are checked every other
  inbox run instead of every fourth.

## 2. The AI answers DMs automatically
- `auto_reply` (the campaign's "Send AI reply drafts without approval") now **defaults to ON**, and
  the upgrade flips every existing campaign on once. It was default OFF, which is why replies sat as
  drafts nobody saw ("there was no AI draft").
- Booking-intent replies are auto-sent too when auto-reply is on (the AI writes the confirmation;
  the appointment flow still handles the calendar).
- **Replies bypass the sending window.** A DM at 11pm used to wait until 9:40am; replies are now
  served at any hour (cold outreach keeps the window). Paused still means paused.
- The extension's reply hold dropped from a 12-minute median to a ~2.5-minute median (1–5 min
  typical), and the inbox is checked every **3–5 minutes** instead of 8–14, so an answer usually
  lands within about 5–10 minutes of their message.
- The inbox is mirrored **while paused and outside the sending hours** too (read-only: reading is
  safe, only sending is gated), so the Inbox stays current around the clock.

## 3. DM sending stops giving up on the first missing button
- The Message-button finder now also reads `title` and icon-only button labels (`aria-label` on the
  svg), waits 12s instead of 8s, dismisses a covering popup and looks **once more** before giving up.
- The message-box finder falls back to any visible contenteditable/textarea in the dialog or main
  area, not just the one configured selector.
- **Every failed profile-route DM now retries through the direct composer** (`/direct/new`) — that
  fallback used to be reserved for private profiles only, so a public profile with one missed button
  was a dead end.
- When a button hunt does fail, the result carries what the page actually showed ("page showed:
  Follow, Following, …"), so a test verdict explains itself instead of just "no Message button".

Extension side ships as v6.8.0 (same pairing, no new permissions).

---

# Maison Setter server 3.6 — what changed

**3.6.1: the Sender test now understands private accounts.** Testing revealed two wrong answers:
a Follow on a private profile was reported as a failure even though the follow request went out
(the button flips to "Requested", not "Following"), and a DM to a private profile gave up with
"cannot message" even though a person would just use the direct composer. Both are fixed in the
extension (v6.6.2) and the dashboard words them correctly:
- **Follow on a private profile** → "follow request sent — it counts the moment they accept".
- **DM to a private profile** → the browser opens the direct composer instead and the message
  lands in their message requests: "sent — lands in their message requests (private account)".
- **Late confirmations**: if the Follow click does not confirm on the page, the browser reopens
  the profile and reads the real button state before deciding — no more false failures.
The same intelligence runs for real campaign DMs, so private leads get messaged through the
composer too instead of being dropped.

One thing: a **"New in this build" tour on the Overview page** — because the fastest way to see every
new feature is to be handed a button that opens it. The Overview now opens with a card listing each
new capability (Sender test, Day diary, "Everything right now", the lead brief, auto-book, the more
human warm-up, the extension popup) with an **Open** button that jumps straight to that page. It is
dismissed with one click and remembered per browser, so it never becomes noise.

Also: **you can now tell at a glance which build you are actually running** —
- The login screen and the sidebar keep showing the live server build ("Server build: v3.6.1"), read
  from the running server, so a stale deployment can never disguise itself.
- The extension popup header now shows the extension's own version next to the brand.
- This README's deploy checklist says exactly what each screen must show after a deploy.

Nothing else changed in this release. If you are coming from 3.3.1, the 3.5 section below covers the
big pieces (the Sender test page, narrated diaries, the lead brief, auto-book, more human warm-up).

---

# Maison Setter server 3.5 — what changed

One thing: a **test bench for your sender accounts**. Before this, the only way to know an account
could actually act on Instagram was to wait for the scheduler to hand it real work — hours later, at
a human pace, inside the sending window. Now there is a **Sender test** page in the dashboard that
makes one account prove itself on demand: follow a profile, like a post, or send a real message —
immediately, whatever the clock, the caps or the warm-up plan say.

## 1. The Sender test page (Operations menu)
- Pick a sender account, then choose one of three tests:
  - **Follow a profile** — type a username; the account opens that profile and presses Follow like a
    person would, then verifies the button flipped to "Following".
  - **Like a post** — paste a post or reel link (it is cleaned to `instagram.com/p/…` /
    `/reel/…`) or type a username and the account likes that profile's latest post. The Like is
    verified on the page (the button must really flip to "Unlike"), and "already liked" counts as a
    pass.
  - **Send a message** — type a username and the exact text; the account opens the conversation and
    really sends it, right away — no warm-touch, no pacing, no caps, and it sends even if a thread
    already exists (the point is to watch it land). The dashboard asks you to confirm first.
- **Immediately** means immediately. Queuing a test wakes the account's browser through the live
  long-poll (within a second); the test skips the sending window, the daily/hourly caps, the warm-up
  gating and the human-gap hold (`type = 'test'` tasks are served first by the scheduler and the
  extension runs them the moment it fetches them). One test at a time per account.
- **It still refuses to be stupid.** Quarantined, restricted, cooled-down or switched-off accounts
  decline every test with the reason on the page. A **paused** account still tests — pausing stops
  the campaign, not your hand. Tests run even outside sending hours and while a local safety pause
  is on.
- **Identity is checked first.** If the browser hasn't verified who is logged in within the last 10
  minutes, the test does it before acting, so a test can never act as the wrong Instagram account.
- **Results are pass/fail, once.** The extension reports what happened on the page (`followed`,
  `liked`, `already following`, `no_follow_button`, `like_unconfirmed`, `login_required`,
  `invalid_profile`, …); the server translates it into a plain-English verdict in the Day diary
  ("Test on Acme sender 1: tried to follow @joes_roofing — followed them, confirmed on the page.").
  Nothing is retried, no lead state changes, and a failed test does not count toward the
  three-failure automation lock. A rate-limit warning **during** a test still quarantines the
  account — that is the kill switch proving it works.
- **Recent tests** table keeps the last 25 per account (newest first) with the verdict; a waiting
  test can be cancelled with one click before the browser picks it up.
- Endpoints: `POST /api/test/run`, `GET /api/test/tasks`, `POST /api/test/cancel/:id`. The
  extension accepts the tests through `GET /ext/tasks/next?test=1`, so the same door also works for
  paused and out-of-hours check-ins.

---

# Maison Setter server 3.4 — what changed

Four things: the extension is narrated step by step, you can describe the leads you want in your own
words, sender accounts behave more like real accounts (they follow people and like more), and booking
became fully automatic — the AI reads the DMs, puts the appointment on the calendar and moves the
pipeline when a time is actually agreed on. The extension (6.4) and the server are built for each
other; both stay compatible with your existing database and pairing codes.

## 1. You can literally watch what every sender is doing
- The extension (6.4) narrates every micro-step in plain English: "opened @joes_roofing's profile",
  "watching their story", "typing the message... 66%", "pressing send", "message is out and visible
  in the thread". Narrated lines go to `/ext/status` in small batches and are stored twice: in memory
  for the live pages and in the activity table so they survive a restart (`kind = narration`).
- **Senders live** cards were rebuilt: the headline is now "First message — @handle (step 2/4): typing
  the message", plus two new lines: **why it is waiting** ("Hourly cap reached (3 this hour)", "Local
  daily cap reached (12/12)", "Resting between messages: the next one goes out about 6 min from now",
  "Holding it like a person would...") and **what comes next**. The step log on each card grew from 4
  to 8 lines server-side.
- New **"Everything right now"** toggle on Senders live: one plain-English line per sender, all
  senders on one screen.
- New **Day diary** page (Operations menu): a scrollable, plain-English diary per sender — today's
  narrated micro-steps on top, the durable activity history underneath (14 days), with a sender
  filter. Updates itself.
- The extension popup gained a "Doing right now" card with the same narration and the last six steps.

## 2. The lead brief: describe the leads you want, the AI obeys
- Every campaign has a **Lead brief** field (campaign editor, its own section): write in plain words
  who a perfect lead is and who must never be messaged — niches, locations, sizes, must-have signals,
  dealbreakers. It rides into the AI bouncer's message on EVERY lead, marked as deciding ("when the
  brief and the target line disagree, the brief wins"). The static system prompt is untouched, so
  prompt caching keeps working.
- **"Sync rules with AI"** button next to the brief: the AI reads your brief and proposes concrete
  pre-filter settings (follower bounds, activity window, contact requirement, creator switch, exclude
  words) with a sentence of why for each. It fills the form fields as a recommendation; nothing saves
  until "Save changes" (`POST /api/ai/brief-rules`).

## 3. Sender accounts act like real accounts: they follow and like
- **Follows finally work for extension-driven accounts** (before, only runner/VPS accounts followed).
  Warm-up sessions now end with up to three real profile visits and Follows. Targets come from the
  campaign's follow pool **plus a discovered pool**: while browsing the feed and explore, the
  extension harvests profile handles it sees, sends them to the server, which filters them (valid
  username, not a lead, not a sender account, not already followed, not a system path) and stores up
  to 300 per campaign (`clients.follow_discovered`). Discovered accounts are tried first, so the
  following list keeps growing with fresh accounts.
- Caps unchanged: default 3 follows/day (`follow_cap` setting), max 2-3 per session, 1-2/day while
  the warm-up program is still running, hard 10/day. Never the same account twice, never itself.
- **Follow the lead before the first message** (campaign switch, off by default): the pre-DM
  warm-touch also follows the lead, then watches the story / likes posts as before.
- **Likes at real-person levels**: per warm session 1-2 (careful), 2-4 (gentle), 3-8 (steady),
  5-12 (settled) — was 0-6 max — on the feed and now also on explore (posts are opened and liked in
  their dialog). The warm-touch likes up to two of the lead's recent posts instead of at most one.
  Every like, pause and follow is narrated (see 1).

## 4. Booking is fully automatic
- The reply drafter's output now includes an optional `appointment` object: when a specific time is
  actually agreed on in the DMs (the lead named a slot and it was confirmed, or the booking link did
  its job), the AI returns their exact words plus an ISO best guess in the campaign's time zone. The
  prompt forbids inventing times.
- With the campaign's **"Book appointments automatically"** switch on (default on, `auto_book`):
  the appointment is created as **Booked** with the parsed date and time — or an existing
  booking-pending appointment is upgraded — the lead's pipeline moves to Booked with it
  (`createAppointment` already did the pipeline/notification work), and the Inbox notification fires.
  No human click. With the switch off, booking intent keeps creating a booking-pending appointment
  like before.
- Time parsing is conservative: ISO wall times in the campaign tz (DST-safe), plain dates (assumed
  mid-morning), "today/tomorrow 3pm" phrases; anything unparsable stays booking-pending for a human.
- New **subscribable calendar feed**: the Appointments page has an "Add to calendar" link
  (`/api/calendar.ics?token=...`, token-gated, no login needed — calendar apps cannot log in). Add it
  to Google Calendar / Apple Calendar / Outlook and every booked appointment with a date shows up in
  your real calendar.

## Untouched
- The quarantine kill-switch, warning detection, human pacing math, hard caps (40 DMs / 10 follows a
  day), the supervisor, scoring, CRM stages, the runner API. Existing databases upgrade in place
  (four new columns on `clients`); existing pairing codes and the runner keep working.

---

# Maison Setter server 3.3 — what changed

The AI part in every section. Each section of the operation now has a "describe what you want" AI
path next to its form, the whole thing runs on one company brain built by an 8-question interview,
the setter is trained on a real appointment-setting playbook, and the supervisor was rethought from
"how dangerous is this" to "is sending this a good idea". The extension is unchanged: it only ever
executes what the server decides.

## v3.3.1 — the agency filter is now a plain switch
- Each campaign card carries a real switch, "Filter out marketing agencies", with a badge
  ("Filtering agencies" / "Agencies kept") in the card head. Flip it and it saves instantly:
  off means agencies pass the checks and get the separate agency script; on means they are
  rejected before the AI ever runs (the old default).
- The same switch now also sits in the campaign editor under Lead rules, so the filter can be
  changed from both places. Nothing else moved; the underlying rule (`allow_agencies`) is the same
  one the pre-filter and the AI bouncer have always respected.

## 1. The AI builder: describe it, the AI fills the real fields
- New module `src/builder.js` + endpoints: `POST /api/ai/build` (fills form fields),
  `POST /api/ai/chat` (the chat panel), `POST /api/ai/interview` (onboarding), `POST /api/ai/brain` (approval).
- **Campaign editor**: a "Build with AI" card describes the basics (offer, target, tone), the opener
  scripts or the whole follow-up sequence from a plain-words paragraph. It fills the real form fields
  with a written explanation of why; nothing saves until "Save changes", so the AI recommends and you pick.
- **Warm-up plans**: the plan drawer has "Build a plan with AI". Describe the niche, the account age and
  how aggressive you want it, and the AI writes the full day-by-day plan (phases, sessions, DMs/day,
  follows/day). AI plans must pass the existing guardrails (`validatePlan`), with one automatic repair
  retry that feeds the validation error back to the model. Aggressive plans still require the explicit override.
- **AI builder page** (new, Workspace menu): a chat with the strategist brain. It reads the campaign,
  the company brain and the knowledge layers, proposes a concrete patch (basics, scripts, follow-ups,
  warm-up plan, onboarding sections), shows it as JSON, and one "Apply to campaign" button runs it
  through the same validated endpoints the forms use. Nothing is applied without your click.
- Every AI-built string goes through `noEmDash()`: em and en dashes are killed at the source, and
  `cleanText` strips any that slip through on every outgoing message. The rule is absolute.

## 2. The personalization layer: the 8-question interview and the company brain
- Onboarding gained an AI interview slide (still the first stop; the manual slides stay for people who
  would rather type). A fixed set of 8 questions, one at a time, phrased with the context of the answers
  so far: company, offer and price, differentiators, proof, ideal customer (paste yours or let the AI
  draft one), tone and never-say words, pricing policy, booking process.
- After the 8th answer the AI synthesizes the **company brain** (structured profile: company, market,
  offer, pricing approach, differentiators, proof, tone, do-not-say, booking process), a **draft ICP**
  (all ten fields the manual slide has) and a setter-style briefing. You edit the ICP on the approve
  screen and click "Approve and use": the brain + ICP are saved, and the campaign row's offer, target
  and tone sync from them.
- The brain rides in every prompt from then on: openers, replies, the supervisor's review, the builders
  and the chat panel. Onboarding state is stored in the existing `onboarding` row (`interview`, `brain`
  and `icp` sections), and Business profile shows the brain as its own section.

## 3. Outreach personalization: AI-drafted openers are now the default path
- Previously the opener was a base template with one hook dropped in. Now every passed lead also gets an
  AI opener queued automatically (`makeOpener`), written per lead from the company brain, the knowledge
  layers and the profile (bio, category, recent captions), with the new `OPENER_RULES`: one specific true
  thing, varied message skeletons, no invented facts. The template stays as the instant fallback and
  your edits are never overwritten (`opener_edited` still wins).

## 4. The appointment setter is trained (the built-in playbook)
- New `src/playbook.js`: a full setter playbook injected verbatim into every reply prompt. It covers
  acting human (a casual, confident "no" when asked if this is a bot, then straight back to the
  conversation), pro-setter message discipline (one question per message, mirroring, no corporate
  lines), the close (two-option time close, booking link fallback, confirm the slot), the objection
  ladders (too expensive, need to think about it, send me info, not right now, talk to my partner,
  already have someone, no time, legitimacy, ghosting re-engagement), when to walk away, and the facts
  rule (never invent prices, promises or results; pivot to the call).
- The setter now receives the whole knowledge stack on every decision: playbook + company brain +
  global knowledge + campaign knowledge (including the new script field on the knowledge slide).
  Before this change the knowledge collected in onboarding never reached the reply drafter at all.
- New intent `disengage`: time-wasters and one-word loops get walked away from politely
  (stage cold, no follow-ups, nothing wasted) instead of sitting in a human's queue.
- Handoffs shrink to the genuine cases: anger or legal, explicit "get me a human", phone number
  requests, stop requests, and factual questions the knowledge base cannot answer. Price questions,
  bot questions and negotiation are answered from the knowledge base, not escalated.

## 5. The supervisor was rethought: "is sending this a good idea?"
- The system prompt is rewritten from "conservative gatekeeper, everything money/bot/phone gets held"
  to a context judge: does this fit the conversation, does it read like a person, does it invent
  anything? Bot-question answers and price talk backed by the knowledge are explicitly correct now.
- Holds only for unverifiable facts and the genuine handoffs; blocks only for stop signals, anger,
  legal, deception and abuse. The knowledge layers ride along in the review prompt, so the reviewer
  checks claims against what the business actually wrote.
- Autonomy thresholds loosened: supervised holds at risk 75+ (was 60), autopilot at risk 90+ (was 85).
  Watch mode is unchanged. The AI Lab drill labels and the campaign editor mode text match.
- The bouncer / Apify pre-filter is untouched: marginal profiles are still auto-rejected before any
  meaningful cost, and leads only wait for a person when the pre-filter or the bouncer genuinely
  cannot decide.

## 6. Knowledge & script page (new, Workspace menu)
- The global company knowledge: overview, FAQs, pricing guidance, objection notes, policies, proof,
  script, extra notes (`GET/PUT /api/kb`, stored in settings). The page explains the three layers:
  built-in playbook (always on) → global knowledge (this page) → per-campaign knowledge and script
  (onboarding). Overlaps resolve in favor of the campaign layer.

## 7. Version you can see (added after release)
- The login screen and the sidebar now show the actual server build ("Server build: v3.3.0"), read live from the server's `/api/session` - so you always know which version is really deployed, before signing in.
- Static script tags carry a `?v=3.3.0` cache-buster on top of the existing `no-cache` header, so no proxy between you and Railway can ever serve an old dashboard.
- The Campaigns page carries a one-line tip pointing at the "Build with AI" card inside the campaign form.

## Files
- New: `src/playbook.js`, `src/brain.js`, `src/builder.js`, `public/views4.js`.
- Changed: `src/leads.js` (prompts, disengage, opener queue, noEmDash), `src/supervisor.js` (prompt,
  thresholds, knowledge in review), `src/api.js` (6 new endpoints, warmup clientId), `src/server.js`
  (brain + builder wiring), `src/growth.js` (interview/brain onboarding sections), `src/util.js`
  (noEmDash), `public/app.js`, `public/views2.js`, `public/views3.js`, `public/index.html`,
  `public/style.css`, `package.json`.
- Untouched: everything the extension talks to (`/ext/*`), the runner, warm-up presets, scoring, CRM.

---

# Maison Setter server 3.2 — what changed

## 1. PostgreSQL (the database move)
- Set `DATABASE_URL` (a `postgres://` address) and the server uses PostgreSQL. No variable, no change — it keeps using the SQLite file like before, so local dev and the test suite still work with zero setup.
- The whole schema was rebuilt for PostgreSQL: 64-bit columns for all timestamps (SQLite integers were 64-bit, PostgreSQL's 32-bit integers would overflow on epoch milliseconds), the same tables, columns and indexes as before.
- The app's queries keep their SQLite dialect; a small translator on the way to PostgreSQL rewrites the few dialect differences (`?` placeholders, `IFNULL`, `INSERT OR IGNORE`, `IS ?`). A worker thread owns the connections so the app keeps its simple synchronous style.
- **One-time data migration** so your leads, accounts, tasks and history survive the switch:
      node scripts/migrate-sqlite-to-postgres.js data/magnetengine.db "$DATABASE_URL"
  Run it once while the server is stopped, then point Railway at the Postgres database and redeploy.
- The full test suite (214 checks) passes on both PostgreSQL and SQLite.

## 2. AI Lab — test the bot without touching anything real
- New "AI Lab" page in the dashboard. Two testers:
  - **Draft tester** — the exact prompts production uses for openers and replies, pointed at a made-up or pasted profile and conversation. Shows the draft, the intent, whether it handed off to a human, and how long it took.
  - **Supervisor drill** — the same hard rules, the same model prompt and the same watch/supervised/autopilot thresholds as a real send. Shows verdict (allow/edit/hold/block), risk, reason and the final text.
- Nothing is ever sent, saved as a task or written to a lead. Every drill is recorded in the AI supervisor log with a `lab` kind so you can audit what you tested.
- Endpoints: `POST /api/lab/draft`, `POST /api/lab/verdict`, `GET /api/lab/history`.

## 3. Senders Live — see what every browser is doing right now
- New "Senders live" page: one card per sender with a traffic light (moving / connected but quiet / offline), the current action in plain words ("Step 3/5 — typing — writing to @joes_roofing (thread)"), today's sent/limit, warm-up day, the last error, and the last few log lines from that browser.
- The extension (6.3+) posts a small status blob whenever something changes and at least every ~20s (`POST /ext/status`); the server keeps the latest per account in memory and pushes it to open dashboards over the existing event stream. Nothing new is stored in the database; a restart just resets the cards.
- Runner-driven accounts keep their own reporting: their cards show the runner's heartbeat data (last action, last check-in) — the runner itself is unchanged.

## 4. Warm-up: fully customizable, presets kept
- The three presets (Strict 21 / Standard 14 / Fast 7) are unchanged and remain the default per account age. An account can also be pinned to any preset explicitly.
- "Plan…" button on every account card opens a plan drawer: assign a preset, edit an existing custom plan or build a new one — phases table (each phase runs until the day you set, with sessions / DMs / follows per day), counting rules (require the browser to have run, warning holds the day), and the post-program sending ramp.
- A live preview colors the first 30 days of the plan. Guardrails refuse configs the presets would never do (DMs in the first 3 days, phase caps above 10 DMs or 4 follows, programs shorter than 7 days); the explicit "allow an aggressive plan" switch lifts them — the hard cap of 40 DMs/day can never be lifted.
- Storage: custom plans live in server settings (`warmup_plans`), each account stores its assignment in the new `accounts.warm_plan` column. Delete a plan and its accounts fall back to the preset for their age.

## 5. Two AI providers: Claude Haiku AND Gemini Flash Lite
- Settings → "AI model": pick Automatic (Haiku if its key exists, else Gemini), Claude Haiku, or Gemini Flash Lite. Both stay available; the choice applies to the bouncer, the supervisor, drafts, openers and vision.
- Gemini: set `GEMINI_API_KEY` on the server **or** paste the key in Settings (stored in the database, never echoed back). `GEMINI_MODEL` overrides the model id (default `gemini-3.5-flash-lite`).
- "Test Haiku" / "Test Gemini" buttons ping each provider and report latency or the exact error.
- Safety unchanged: the AI can only make things safer, and if the active model fails, messages hold for a human instead of going out unchecked.

## Env vars added
| Variable | Meaning | Default |
| --- | --- | --- |
| `DATABASE_URL` | postgres:// address — wins over DB_PATH | (none = SQLite) |
| `GEMINI_API_KEY` | Google API key (or set it in Settings) | (none) |
| `GEMINI_MODEL` | Gemini model id | `gemini-3.5-flash-lite` |
| `AI_PROVIDER` | force `haiku` or `gemini` | automatic |

## Tests
- `npm run test:server` — 146 checks (pass on SQLite and on PostgreSQL via `TEST_DB_PATH=postgres://...`)
- `npm run test:ui` — 68 browser checks (both backends)
- The pre-existing `e2e-runner` failures exist in the untouched original code as well (the runner was only ever tested against simulators) and are unrelated to these changes.
