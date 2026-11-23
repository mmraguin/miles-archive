# miles-archive — Claude Code Reference

*Last updated: 2026-11-23*

→ Project overview and self-hosting: [README.md](README.md)
→ Feature status and planned work: [ROADMAP.md](ROADMAP.md)

---

## This Workspace

App repo (`mmraguin/miles-archive`) — GitHub Pages source. Redesigned as "Aside" look and feel, app name stays Archive:

```
miles-archive/
├── index.html         chat (home screen; three-dot menu → Entries, Insights, Settings)
├── entries.html       calendar strip, timeline, entry detail (#YYYY-MM-DD)
├── insights.html      radar charts, trend lines, health lines, themes/people/summary
├── dashboard.html     previous dashboard, no longer linked from the menu
├── manifest.webmanifest  web-app manifest (Add to Home Screen)
├── images/            source art (favicon, app icon, logo) plus sized copies used by the pages
├── miles-archive.css  one stylesheet for all pages
├── miles-archive.js   app logic + chat UI; init() only runs when #app exists (index.html)
├── archive-data.js    shared data layer for Entries and Insights (parse, SHA-keyed cache, model labels)
├── entries.js
└── insights.js
```

The pre-redesign app is archived outside this repo at `miles-data/v0/` and in git history before the redesign commit.

Read the app files you will change before changing them. Do not remove the `#app` guard around `init()`. Entries and Insights pages must not use `id="app"`.

**Redesign notes**
- Save/update bars are still DOM elements with the same IDs and handlers. When shown they move into `#chat` as AI-style bubbles (`initBarBubbles`). Reset the chat with `resetChat()`, never `chat.innerHTML = ...`.
- Entries/Insights read journal files through `getFileInfo` and cache parsed records in localStorage (`ar_v2_records_1`, keyed by file SHA). Titles and tags come from a Haiku call, cached, never written to the journal.
- Delete in Entries moves the file to `journal/deleted/YYYY/` (`FILES.deletedDaily`) then removes the original. Edit rewrites only the `## Narrative` section with the SHA the page loaded.
- "Exclude from insights" is device-local (`ar_v2_excluded`).
- All Time covers 2026 onward and charts monthly averages. Ratings run 0–5 (pain and anxiety 0 exist).

---

## Credentials

No hardcoded keys. Stored in `localStorage`:
`ar_ant` (Anthropic), `ar_gh` (GitHub PAT, repo scope), `ar_repo`, `ar_drafts`, `ar_evo_offered` (date an evolution entry was last offered)

Redesign caches (all safe to clear): `ar_v2_records_1` (parsed entries keyed by SHA), `ar_v2_excluded` (device-local exclusions), `ar_v2_weekly`, `ar_v2_enrich_block`, `ar_v2_weekly_block`. Legacy dashboard cache: `ar_dash_cache`. sessionStorage: `ar_fetch` (Entries → chat handoff), `ar_ins_state`.

---

## Critical Implementation Details

**API headers — all three required:**
```javascript
'x-api-key': CREDS.anthropicKey,
'anthropic-version': '2023-06-01',
'anthropic-dangerous-direct-browser-access': 'true',  // missing = CORS fail
```

**Max tokens:** `2500` default in `callClaude()` (optional 4th param). Main `sendMsg` passes `8192`. Post-entry review uses `3500`.

**System prompt memoization:** `getSysPrompt()` wraps `buildSysPrompt()` — builds once per session, stored in `S._cachedSysPrompt`. Invalidated when state.md, patterns.md, goals-summary.md, chat-insights.md, lessons.md, or threads.md are saved mid-session. Cleared on session reset.

**Timezone:** All date logic uses `Asia/Manila` via `Intl.DateTimeFormat`. Never use `Date()` offsets.

**Base64:** Use `TextEncoder`/`TextDecoder`, not `escape()`/`unescape()`.

**Session metadata** (`sessionDate`, `sessionDow`, `sessionDay`) computed once at start via `_initSessionMeta()`. Resolves to previous day if Manila hour < 3am. Do not recompute mid-session.

**Canonical file routing:** `FILES` at the top of `miles-archive.js` is the only machine-routing registry. Save destinations come from session mode, never from generated prose. Daily `<<<ENTRY_START>>>` output always routes to `journal/daily/YYYY/YYYY-MM-DD.md`; other entry types require a dedicated session mode before they can be enabled.

**Optimistic concurrency:** session context reads retain each file's GitHub SHA in `S._fileVersions`. Every replacement save must use that original SHA through `saveTrackedFile()` so an edit made elsewhere during the session produces a conflict instead of being overwritten. Append/merge saves may refetch immediately before merging, but must pass that fetched SHA explicitly.

**Journal schema:** new daily entries use `schema_version: 3` and `kind: daily` while retaining the July structure: `## Health`, `## Narrative`, `## Graymatter`, and `## Reflection`. The app—not the model—appends readable `## Verbatim` paragraphs from qualifying exact textarea submissions stored in `S.verbatimInputs`. Detected Bevel payloads and questionnaire residue are excluded; short original thoughts may still qualify. Same-day saves preserve the existing verbatim body and append only inputs after `S._verbatimCommittedCount`. Parsers remain tolerant of legacy entries, v1 structured entries, v2 narrative entries, and earlier v3 summary entries.

**Entry markers:** Claude wraps completed entries in `<<<ENTRY_START>>>` / `<<<ENTRY_END>>>`. `extractEntry()` depends on these exact strings.

**No native `confirm()`** — uses `inlineConfirm()` with stored callback.

**iOS:** `touch-action: manipulation` on `*`, `visualViewport` listener that overrides `#app` height and position only while the keyboard is open (otherwise CSS `100dvh` sizes the app), `env(safe-area-inset-bottom)` on input, click on `#input-inner` delegates to textarea.

---

## System Prompt Architecture

`getSysPrompt()` memoizes `buildSysPrompt()` in `S._cachedSysPrompt`. Sections joined with `\n\n`, filtered for truthiness:

```
context → stateDoc → goalsContext → patternsContext → chatInsightsContext → lessonsContext → threadsContext → peopleNotesContext → peopleContext → recentContext → graymatterTrend → reflectionTrend → trendAwareness → sessionOpeners → reviewOverdue → briefMode → protocol → output → stateUpdate → goalsSummaryUpdate → chatInsightsUpdate → lessonsUpdate → threadsUpdate → peopleNotesUpdate → peopleUpdate → evolutionUpdate → reflectionsUpdate
```

Non-obvious notes:
- `stateDoc` fetched from `notes/state-of-miles.md` at session start — update that file, not the code, to change health context
- `goalsContext` suppressed on hard days / health flares
- `fetchDeep` fires once per session (`deepFetched` guard); result stored in `S._deepContext`, appended to next outgoing message then cleared
- `briefMode` section only present when `S.brief === true`
- `evolutionUpdate` only injected when 90+ days since last entry (or none exists) and 7+ days since last offered
- `lessonsUpdate` suppressed when `S.brief === true` OR `S.reviewMode === true` — lessons do not emit in review sessions
- `threadsUpdate` outputs `<<<THREADS_START>>>` / `<<<THREADS_END>>>` markers; threads.md is auto-saved silently after insights bar confirms — no separate save bar
- The latest 24 messages remain verbatim in model context. Once 6+ turns fall out of that window they are batched into a bounded (~4,500 char) temporary session ledger that is persisted only with the local draft and cleared on a new session.

**File distinctions:**
- `patterns.md` = what the *data* shows — behavioral/health correlations confirmed across journal entries and Garmin data. Answers: *what does the record show?* Sections: HEALTH, BEHAVIORAL, EMOTIONAL only. No GOALS section — goal status tracking belongs in `goals-summary.md`.
- `lessons.md` = crystallized personal convictions I now hold and operate by. Source: introspection, people, experience, conversation. Entry test: would this be referred to before a decision, or used to call something out? Entry structure: bold conviction statement, 1–2 lines of context only if needed, `[[YYYY-MM-DD]]`. Thematic sections emerge as entries are added; cross-thematic entries filed under primary theme with secondary themes in italics. Newest entries first within each section. Distinct from `chat-insights.md` (interface-surfaced) and `patterns.md` (data-observed).
- `chat-insights.md` = what *conversations* added — mechanisms explained, reframes that shifted something, distinctions named in a way that landed differently. Answers: *what did the chat surface that the journal alone didn't?* Entry test: if you remove the interface's contribution and the entry still reads like a journal summary, it does not belong here. Entry structure: `**[[YYYY-MM-DD]]** / **What got clearer:** [one plain sentence] / Context: [2–5 lines] / Next move: [only if real handoff needed]`. Newest entries first within each thematic section.
- `threads.md` = operational pointer index, not a knowledge note. No interpretation — source link carries the context. Three sections: Open (has `next_step` + `owner`), Watch (has `next_check`, no action confirmed), Closed (has `resolution`). Entries newest-first within Open. Tagged `[pattern]` or `[insight]`; auto-saved silently after insights bar confirms.

**Operating rule:** Capture once. Summarize once. Reference elsewhere. Do not re-explain the same detail across multiple files. The biggest source of system clutter is over-promotion: one meaningful moment turning into a reflection, an insight, a pattern, a people note, and a thread simultaneously.

**Promotion criteria — write to a file only if the detail qualifies:**
- → `reflections`: one of the day's most worth-remembering moments
- → `chat-insights`: the interface added understanding not already explicit in the journal; entry test must pass
- → `lessons`: a conviction has crystallized to the point where it would be acted on or referred to; not still emerging
- → `patterns`: repeated enough, or high enough impact, to warrant ongoing attention
- → `state-of-miles`: medically current and data-backed; narrative-only mentions do not qualify
- → `people-profile`: person is recurring enough to deserve a stable entry
- → `goals-summary`: reflects active goal state
- → `evolution`: phase-level shift only; do not generate unless 90+ days since last entry
- → `threads`: unresolved cross-note item; source note holds the meaning, not the thread entry
- → `people-notes`: major relationship with evolving arc; most people should be profile-only

---

## Save Bar Chain

**Daily:** `entry → patterns → goals-summary → insights → lessons → people → people-notes → evolution → reflections`
**Review:** `review → goals-summary → people-notes → people-profile`

Each bar queued via `S._queued*`. After entry/review saves, `triggerPostEntryReview()` fires in background — if it produces a patterns update not already in the queue, pat-bar appends after cascade completes.

**threads.md auto-save:** No save bar. When `S._pendingThreads` is set and the insights bar confirms (or is dismissed), `saveThreads()` fires silently. Cache is invalidated after save.

---

## Working Rules

- Read every app file you will change, plus any file that shares its functions (`miles-archive.js` is loaded by all pages; `archive-data.js` by Entries and Insights)
- Match existing code style exactly
- Bump the `?v=` query on a script or stylesheet in every HTML page that loads it when you change that file
- Tests: `node test-file-routing.js` runs in CI. `test-lessons-prompt.js` calls the live Anthropic API (`ANTHROPIC_API_KEY=... node test-lessons-prompt.js`), so it stays manual
- Wrap all localStorage in try/catch
- Layout is responsive at 700px (iPad) and 900px (two-pane Entries, two-column Insights) in `miles-archive.css`; check phone, iPad and desktop widths after changing layout
- Icon sizes: favicon 32/64, apple-touch 180, manifest 192/512. Regenerate sized copies from `images/favicon.png` and `images/app icon.png` with `sips` if the art changes
- Add new data paths to `FILES`; do not add path literals to feature code
- Never infer a save path from AI-generated content
- Never let model output populate or replace `## Verbatim`; source text must come from `S.verbatimInputs`
- Never call `githubPut()` without the SHA of the content version used to build the update (`null` is allowed only for a confirmed missing file)
- Use `friendlyError()` for all user-facing errors
- Use `addSys()` for system messages
- Do less when in doubt — this is a daily health tool, stability over features
- Debugging: ask for exact error text. GitHub 401 ≠ Anthropic 401.
