# miles-archive — Claude Code Reference

*Last updated: 2026-11-29*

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
- All Time covers 2026 onward and charts monthly averages. Ratings are stored 0–100 (asked 1–5 in chat, × 20; pain and anxiety 0 exist). The SpO₂ line is the nightly minimum (`SPO2_minimimum`).

---

## Credentials

No hardcoded keys. Stored in `localStorage`:
`ar_ant` (Anthropic), `ar_gh` (GitHub PAT, repo scope), `ar_repo`, `ar_drafts` (one draft per session date, up to 3), `ar_evo_offered` (date an evolution entry was last offered)

Redesign caches (all safe to clear): `ar_v2_records_2` (parsed entries keyed by SHA), `ar_v2_excluded` (device-local exclusions), `ar_v2_weekly`, `ar_v2_enrich_block`, `ar_v2_weekly_block`. Legacy dashboard cache: `ar_dash_cache`. sessionStorage: `ar_backlog` (Entries → "Continue in Chat" on a past day opens a backlog session for it), `ar_ins_state`.

---

## Critical Implementation Details

**API headers — all three required:**
```javascript
'x-api-key': CREDS.anthropicKey,
'anthropic-version': '2023-06-01',
'anthropic-dangerous-direct-browser-access': 'true',  // missing = CORS fail
```

**Models:** `MODELS.main` = `claude-sonnet-5-5` (chat at effort `low`, entry writing and reviews at `medium`); `MODELS.light` = `claude-haiku-5-5` (em-dash repair, dashboard, Entries titles). `callClaude(messages, { system, model, effort, maxTokens, cache })` reads only `text` blocks and throws `claude_refusal` on a refusal. Main-model calls send `fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta.

**Prompt caching:** system = `STATIC_PROMPT` + `getSysPrompt()` (session context), both 1-hour cache blocks. `getSysPrompt()` is built once per session and never invalidated mid-session — anything that changes mid-session (relevant note sections, brief-mode toggles, deep context) rides on the user message as `ctx` (`buildTurnContext`) and stays in history. `buildCallMessages()` sends the whole session (trimmed in steps of 50 past 200 messages) with a 5-minute breakpoint on the latest assistant turn. Changing the system prompt or editing earlier messages mid-session discards the cache.

**Session context:** `buildSysPrompt()` holds the date line, State of Miles, goals, recent entries, 1–5 trend tables, trend awareness, and the conversation protocol only. Openers live in the opening user message (`buildOpening`). Note sections (patterns, insights, lessons, threads, people) are attached to user turns by relevance (`buildReferenceNotes`, once per section per session, 24k-char session cap).

**Timezone:** All date logic uses `Asia/Manila` via `Intl.DateTimeFormat`. Never use `Date()` offsets.

**Base64:** Use `TextEncoder`/`TextDecoder`, not `escape()`/`unescape()`.

**Session metadata** (`sessionDate`, `sessionDow`, `sessionDay`, `backlog`, `enteredDate`) computed once at start via `_initSessionMeta(backlogDate)`. Resolves to previous day if Manila hour < 3am. Do not recompute mid-session.

**Backlog sessions:** menu → "Backlog a day" (or Entries → Continue in Chat on a past day) starts a session for a past date. The entry saves to that date; verbatim blocks are marked `VERBATIM_SESSION_START <date> entered <today>`; `Last updated` stamps in notes use the real edit date; evolution, goals summary, and lessons are not offered.

**Canonical file routing:** `FILES` at the top of `miles-archive.js` is the only machine-routing registry. Save destinations come from session mode, never from generated prose. Daily `<<<ENTRY_START>>>` output always routes to `journal/daily/YYYY/YYYY-MM-DD.md`; other entry types require a dedicated session mode before they can be enabled.

**Optimistic concurrency:** session context reads retain each file's GitHub SHA in `S._fileVersions`. Every replacement save must use that original SHA through `saveTrackedFile()` so an edit made elsewhere during the session produces a conflict instead of being overwritten. Append/merge saves may refetch immediately before merging, but must pass that fetched SHA explicitly.

**Journal schema:** daily notes carry flat Obsidian properties only, written by the app (`formatDailyFrontmatter`) in a fixed order: `type`, `date`, `year`, `schema_version`, the ten scores (0–100), `medications`/`alcohol`/`wind_down`, the nine health metrics (`strain`, `sleep_score`, `sleep_duration`/`deep_sleep`/`REM` in minutes, `SPO2_minimimum`, `RHR`, `HRV`, `steps`), `gratitude`/`win`/`memory` as `[[notes/reflections#^block-id|text]]`, `flags`, `people`. Blanks stay blank, recorded zeros stay 0, unknown keys are kept. No nested `health:`/`graymatter:`/`reflection:` blocks and no `kind:` — `readDaily()` still reads them from older notes. Body: `## Health` (all Bevel values, including ones without a property), `## Narrative` (first person), optional `## Notes`, then the app-owned `## Verbatim` from `S.verbatimInputs` (Bevel payloads and questionnaire residue excluded; same-day saves append only inputs after `S._verbatimCommittedCount`).

**Finalize step:** the conversation model never writes the entry. It ends with `<<<READY_TO_FINALIZE>>>` (or Miles types "write it up"), then `runFinalize()` sends the cached conversation plus `buildFinalizePrompt()` as one extra user turn. The model returns 1–5 scores and raw Bevel values in a small YAML block (`readModelDaily` converts), the body, and one-sentence reflections; `repairDashes()` rewrites em dashes Miles didn't type, via the light model.

**Reflections:** one bullet per date per section in `notes/reflections.md`, `- [[journal/daily/YYYY/DATE|DATE]] · text #tag ^daily-DATE-kind-1`. `mergeReflections()` replaces the date's bullet (keeping its block ID) or inserts it in date order; it never adds a second bullet for a date. Saved right after the entry.

**Markers:** finalize output uses `<<<NAME_START>>>` / `<<<NAME_END>>>` for ENTRY, REFLECTIONS, STATE, GOALS_SUMMARY, PATTERNS, CHAT_INSIGHTS, LESSONS, THREADS, PEOPLE, PEOPLE_HISTORY, PEOPLE_NOTES, EVOLUTION (review mode adds REVIEW). `extractBlocks()` depends on these exact strings.

**Note updates are patches, merged in code:** the model sends only what changed — state sections to replace, pattern bullets to append, new insight/lesson entries, changed threads, new/corrected people, new people-note paragraphs, a new evolution entry. `mergeStatePatch`, `mergePatternsPatch`, `prependEntries`, `mergeThreadsPatch`, `mergePeopleProfile`, `appendPeopleNotes`, `prependEvolution` apply them to the file as loaded. Never ask the model to reproduce a whole notes file: it only sees relevant sections, and a full rewrite drops the rest (this emptied people-profile.md on 2026-11-23).

**No native `confirm()`** — uses `inlineConfirm()` with stored callback.

**iOS:** `touch-action: manipulation` on `*`, `visualViewport` listener that overrides `#app` height and position only while the keyboard is open (otherwise CSS `100dvh` sizes the app), `env(safe-area-inset-bottom)` on input, click on `#input-inner` delegates to textarea.

---

## System Prompt Architecture

`STATIC_PROMPT` (persona, voice, reflection and graymatter rules, deep fetch) → `getSysPrompt()` (session context, frozen) → messages with attached reference notes. `WRITE_STYLE` (first person, her words, no em dashes) governs everything saved and is included in the finalize prompt and the review prompt.

Non-obvious notes:
- `stateDoc` fetched from `notes/state-of-miles.md` at session start — update that file, not the code, to change health context
- `fetchDeep` fires once per session (`deepFetched` guard); entries 4–10 days back are attached to the next user message
- `briefMode` is in the session context only if the session starts in brief mode; toggles mid-session go through `S._pendingNote`
- Finalize offers evolution only when 90+ days since the last entry (and 7+ days since last offered), not in brief or backlog sessions
- Lessons are not offered in brief, backlog, or review sessions; goals summary not in brief or backlog sessions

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

**Daily:** `entry → patterns → goals-summary → insights → lessons → people-notes → evolution`
**Review:** `review → goals-summary → people-notes`

Each bar queued via `S._queued*`. Patterns come from the finalize call (no separate post-entry review call).

**People and pets:** `knowledge/people/` and `knowledge/pets/` hold one note per recurring person or pet: `## Who they are to me`, `## Where things stand`, optional `## Open`, `## See also`, then the app-maintained `## History`. `buildPeopleIndex()` maps names to notes from the folder listings and the profile (an explicit `note:` field, else exact file name, else a unique first-words match like Chichi → Chichi De Luna). `personLink()` writes the daily `people:` property and reflection links; `readDaily()` keeps the links it read (`peopleRaw`) so continuations never rewrite them. Note patches get `linkPeopleMentions()` (first plain mention per file; headings, code, and existing links untouched). `people-profile.md` and `people-notes.md` stay as the recent index; the person note is the full record. A PEOPLE_NOTES section may carry a `stand:` line, which replaces that person's "Where things stand" when the people-notes bar saves; the finalize prompt gets the current version only for people-notes people named in the session (GitHub reads, capped at ~1,500 chars).

**Silent saves:** after the entry saves, `afterEntrySaved()` writes reflections (refetch + merge; on failure the reflections bar appears for retry), the people profile (counts from the entry's `people` list plus any PEOPLE patch), then one History line per tagged person or pet (`savePeopleHistory`: refetch + `mergePersonHistory`, one line per date, newest first, inside the `reviewed-person-history` markers; a name with neither a note nor a profile entry is skipped, a profile name without a note gets a stub), and threads (unless they wait on an insights save). The review save writes the people profile the same way. Dismissing the entry drops its reflections and people counts.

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
