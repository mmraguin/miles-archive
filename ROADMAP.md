# miles-archive — Roadmap

*Last updated: 2026-11-23*

→ Project overview and self-hosting: [README.md](README.md)
→ Implementation context for development: [CLAUDE.md](CLAUDE.md)

This file tracks feature status and planned work. Update it when features ship, stall, or get scoped.

---

## Planned

- [ ] **Real-device QA of the Aside redesign** — swipe timestamps, tap-to-copy, header collapse, dictation, Add to Home Screen, and live GitHub writes (edit summary, delete) have only been exercised in headless Chrome with a stubbed GitHub.
- [ ] **Face ID app lock** — WebAuthn platform passkey gate in front of the UI. A screen lock only; keys in localStorage are not encrypted by it.
- [ ] **Desktop send key** — Enter to send and Shift+Enter for a new line on hover-and-keyboard devices. Phones keep Shift+Enter to send.
- [ ] **Durable "exclude from insights"** — currently device-local (`ar_v2_excluded`); a frontmatter field would sync across devices but changes the journal schema.
- [ ] **Dynamic section monitoring** — console-log character/token estimates for `patterns.md`, `chat-insights.md`, `people-notes.md`, `people-profile.md` inside `getSysPrompt()`. Surface a warning when any section exceeds ~3000 tokens. Revisit when sessions feel heavy or costs tick up.
- [ ] **Review mode system prompt persistence** — store `buildReviewPrompt` result in `S._reviewSysPrompt`; use it for all turns in review mode via `callClaude`, not just the opening exchange. Currently the daily-session prompt (with Bevel data, graymatter, protocol) is active for all follow-up turns.
- [ ] **`_midSessionSummary` to system prompt** — inject as a third cached system block instead of prepending to the user message each turn. Saves ~800 tokens × N uncached input per call on long sessions. Requires moving injection out of `sendMsg` and into the `system` array in `callClaude`.

---

## Backlog

- [ ] **Explicit non-daily session modes** — add dedicated weekly/monthly flows only if needed; each mode must have its own prompt, schema, and canonical route instead of inferring a destination from generated text.
- [ ] **Clinical summaries** — paths for `summaries/psychiatrist/` and `summaries/rheumatologist/` exist but unused. Could be activated with a dedicated session type or explicit trigger phrase.
- [ ] **Insights: people-notes integration** — surface relationship narratives next to the people-mentioned counts. (Replaces the dashboard Inner Circle item.)
- [ ] **Insights: review-log integration** — show last review date and key next steps.
- [ ] **Retire `dashboard.html`** — unlinked since the redesign; remove it and its dashboard code in `miles-archive.js` once Insights is trusted.
- [ ] **Insights beyond 2026** — All Time covers 2026 onward (ratings begin Mar 2026); older years would need a lighter loader.
- [ ] **Titles in the journal** — entry titles and tags are generated and cached per device; writing them into frontmatter would make them durable but changes the schema.

---

## Completed

- [x] **Responsive layout** — phone single column; iPad wider column; 900px and up gets a framed chat column, two-pane Entries (list and entry) and two-column Insights; hover reveals timestamps and the copy icon on mouse devices *(Nov 23, 2026)*
- [x] **App icons and web-app install** — favicon, circular display photo in the chat header, apple-touch icon, `manifest.webmanifest`, standalone display *(Nov 23, 2026)*
- [x] **Obsidian properties + cost pass** — daily notes carry flat properties only (scores 0–100 from 1–5 answers, health metrics, reflection links to block IDs); one bullet per date per section in reflections.md; finalize step writes the entry and note patches in one call; note files merged in code (fixes people-profile truncation); frozen session prompt with cached history replaces the session ledger and post-entry patterns call; Sonnet 5.5 / Haiku 5.5; first-person, no-em-dash writing rules; backlog sessions for past days *(Nov 29, 2026)*
- [x] **Insights screen** — Physical and Mental radars (0–100 since Nov 29), Physical/Mental trend lines with metric pills, Sleep and SpO₂ lines with separate unit axes, themes, people mentioned, second-person weekly summary; All Time shows monthly averages; gaps are never filled *(Nov 23, 2026)*
- [x] **Entries screen** — week strip, timeline, search and filters, editorial entry detail with original messages, edit summary (Narrative only), delete (moves to `journal/deleted/`), exclude from insights, continue in chat *(Nov 23, 2026)*
- [x] **Aside redesign of Chat** — graphite theme, rounded bubbles, three-dot menu (Entries, Insights, Settings), save bars as chat bubbles with a pending-count badge, swipe-for-timestamps, tap/long-press copy, collapsing header, new composer with dictation; app name stays Archive *(Nov 23, 2026)*
- [x] **Verbatim journal source preservation** — schema-v3 entries put a compact AI summary first and append exact textarea submissions in an app-owned `## Verbatim` section; same-day continuations preserve prior source text and append only new submissions *(Oct 12, 2026)*
- [x] **File routing and write-safety pass** — canonical `FILES` registry; explicit daily routing; original-SHA conflict protection; typed GitHub fetch failures; SHA-based dashboard cache invalidation; versioned daily output; dynamic quarter markers; current review-heading parsing *(Oct 12, 2026)*
- [x] **Daily journal entry capture** — Claude conversation → `<<<ENTRY_START>>>` markers → save to `journal/daily/YYYY/YYYY-MM-DD.md`
- [x] **Health score tracking** — 10 graymatter metrics + 3 booleans in YAML frontmatter
- [x] **Same-day continuation** — Claude produces merged file; save overwrites existing entry wholesale
- [x] **State of Miles injection** — health context fetched fresh from `notes/state-of-miles.md` at session start
- [x] **Patterns doc** — Claude-maintained `notes/patterns.md` via `<<<PATTERNS_START>>>` markers; user confirms before save
- [x] **Brief mode** — auto-triggered by keywords + manual nav button toggle
- [x] **Draft recovery** — last 3 sessions in localStorage, 18-hour validity
- [x] **Multi-language support** — English, Tagalog, French; Claude follows without comment
- [x] **Deep context fetch** — `<<<FETCH_DEEP>>>` triggers background load of entries 4–10 days ago; injected compressed into next API call
- [x] **Config overlay** — ⚙ button for Anthropic key, GitHub PAT, repo config
- [x] **Fetch overlay** — pull arbitrary repo files into chat context
- [x] **Dashboard** — 14-day graymatter trends, pentagon radars, sparklines, emotional almanac, behavioral correlations, Haiku AI insights *(Mar 1, 2026)*
- [x] **People profile** — `notes/people-profile.md` YAML ledger; Claude-maintained; dashboard Inner Circle section *(Mar 1, 2026)*
- [x] **Evolution entries** — `notes/evolution.md` quarterly life phase summaries; 90-day trigger; dashboard Evolution section *(Mar 1, 2026)*
- [x] **Chat insights** — `notes/chat-insights.md` named observations + open threads; explicit trigger on save phrases *(Mar 26, 2026)*
- [x] **Past-midnight session date** — `_initSessionMeta()` resolves to previous day if Manila hour < 3am *(Apr 5, 2026)*
- [x] **Dashboard tone** — Co-Star voice rules applied to Haiku prompt *(Apr 5, 2026)*
- [x] **People Notes** — `notes/people-notes.md` with markers, save bar (rose accent), context injection *(Apr 5, 2026)*
- [x] **Goals summary maintenance** — `notes/goals-summary.md` write path via markers; conservative daily trigger; always fires in review mode *(Apr 5, 2026)*
- [x] **Review Mode** — separate system prompt; `<<<REVIEW_START>>>` / `<<<REVIEW_END>>>` markers; incomplete entry detection and merge; cascade `review → goals-summary → people-notes → people` *(Apr 5, 2026)*
- [x] **Evolution optimization** — draws from patterns + people-notes + state-of-miles; post-review suggestion when 90+ days since last entry *(Apr 5, 2026)*
- [x] **Auto-update patterns.md** — `triggerPostEntryReview()` fires after every entry/review save; merge-mode output; silent fail; user confirms *(Apr 5, 2026)*
- [x] **System prompt + data file audit** — anchor integrity, section naming fixes, trajectory markers, contradiction trigger, data files repaired *(Apr 5, 2026)*
- [x] **patterns.md restructure + Obsidian wikilinks** — flat `##` sections with bold group labels; merge-unit per section; `[[YYYY-MM-DD]]` date format throughout *(Apr 6, 2026)*
- [x] **Daily reflection tracking** — gratitude/wins/memory per session; Claude infers + confirms; `notes/reflections.md` running log with wikilinks and tags; `buildReflectionTrend()` injects last 3 days into system prompt *(Apr 6, 2026)*
- [x] **Reverse-chronological notes ordering** — all notes files prepend newest entries first; `mergeReflectionsUpdate()` and chat-insights prompts updated to match *(Apr 6, 2026)*
- [x] **Prompt caching + memoization** — `getSysPrompt()` wraps `buildSysPrompt()`; `S._cachedSysPrompt` built once per session; invalidated on state/patterns/goals/insights saves; `sendMsg` max_tokens raised to 4096 (now 8192); `S._deepContext` for ephemeral deep-fetch injection *(Apr 7, 2026)*
- [x] **fetchDeep window narrowed** — 4–14 → 4–10 days *(Apr 7, 2026)*
- [x] **Session memory compression** — drop zone / pinned message architecture; `_midSessionSummary` built incrementally and injected into every subsequent API call; `_compressing` guard prevents concurrent jobs *(Apr 2026)*
- [x] **Save bar UX refactor** — Later/Discard split (Later retains pending state, Discard clears); pending badge on nav shows count of retained note updates; notes-bar removed *(Apr 2026)*
- [x] **Lessons file** — `notes/lessons.md` write path via markers (`<<<LESSONS_START>>>` / `<<<LESSONS_END>>>`); `lessonsContext` injection + `lessonsUpdate` output (suppressed in brief and review mode); save bar after insights in daily cascade; strict qualification criteria + anti-duplication preflight; manual editing also supported *(Apr 17, 2026)*
- [x] **Bug fixes: context hygiene + token efficiency** — push `disp` (stripped) not raw `reply` to `S.messages` so markers don't enter compression; `_clearAndStart` now resets `_midSessionSummary`, `_summaryCoversThrough`, `_compressing`; session openers dropped from system prompt cache after first exchange; `_reviewFired` reset on each new entry bar so same-day continuation entries each get a patterns review; extract functions unified via `extractBetween` helper (dynamic offsets, no hardcoded lengths); legacy `detectType` narrowed before its later removal in the routing safety pass *(May 7, 2026)*
