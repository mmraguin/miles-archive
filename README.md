# miles-archive

Personal journal and intelligence system. One daily conversation with Claude that captures the day, tracks health data, and saves structured markdown to a private GitHub repo.

Chat: `https://mmraguin.github.io/miles-archive/`
Entries: `https://mmraguin.github.io/miles-archive/entries.html`
Insights: `https://mmraguin.github.io/miles-archive/insights.html`

The three screens are reached from the three-dot menu in chat. The previous `dashboard.html` is still in the repo but is no longer linked.

---

## What It Is

Multi-page web app on GitHub Pages (Chat, Entries, Insights), laid out for phone, iPad and desktop. Vanilla HTML/CSS/JS, no build step. Uses the Anthropic API directly from the browser and the GitHub API for storage.

**Two-repo architecture:** App code lives in this public repo (`mmraguin/miles-archive`). All journal data, notes, and goals live in a separate private repo, configured via `ar_repo` in localStorage.

---

## Stack

| Layer | Detail |
|---|---|
| Hosting | GitHub Pages — public repo, app code only |
| Data | Private repo (configured via `ar_repo` in localStorage) |
| Frontend | Vanilla HTML/CSS/JS — no frameworks, no build step |
| AI | Anthropic API, `claude-sonnet-5-5` and `claude-haiku-5-5` |
| Storage | GitHub API (entries + notes), localStorage (credentials + drafts) |
| Fonts | Inter (interface and chat) + Newsreader (serif titles); the legacy dashboard still uses Instrument Serif and Space Mono |
| Look | Graphite on near-black `#0D1112`; teal `#5DB5A6` only on the send button and chart emphasis |
| Models | `claude-sonnet-5-5` for chat, entry writing, reviews, and the weekly summary; `claude-haiku-5-5` for entry titles, tags, and em-dash repair |

---

## Self-Hosting

1. Fork this repo and enable GitHub Pages (root, main branch)
2. Create a second private repo for data
3. Open the app, tap the three-dot menu → Settings → Keys and repository, and set:
   - **Anthropic key** (`ar_ant`) — from console.anthropic.com
   - **GitHub PAT** (`ar_gh`) — classic token, `repo` scope
   - **Data repo** (`ar_repo`) — `owner/repo-name`

All credentials stay in `localStorage` on your device — nothing is sent to any server other than Anthropic and GitHub directly.

## Install on iPhone or iPad

Open the site in Safari, tap Share, then Add to Home Screen. It opens full screen with the Archive icon. Icons live in `images/` and the web-app manifest is `manifest.webmanifest`. Face ID lock is not built yet (see ROADMAP).

> Anthropic auto-revokes API keys found in chat or public repos — never paste your key into the chat UI.

## Data Safety

- All app-managed paths are declared in one canonical `FILES` registry.
- Daily output is routed explicitly to `journal/daily/YYYY/YYYY-MM-DD.md`; generated prose cannot select another destination.
- GitHub file SHAs are retained from the original read and used for replacement saves. If a file changes elsewhere during a session, the save is rejected instead of overwriting the newer version.
- New journal entries use schema version 3 while retaining the established Health, Narrative, Graymatter, and Reflection sections. The app appends a readable Verbatim section containing exact journal-like submissions, excluding detected Bevel payloads and questionnaire residue. Long messages are retained, as are short original thoughts whose wording carries tone. The model cannot write or replace that source section. Legacy Markdown remains readable and does not need to be rewritten.
- Entries can be edited (Narrative section only, saved with the SHA the page loaded) and deleted. Delete moves the file to `journal/deleted/YYYY/` and removes the original, so nothing is erased from the repo. The Verbatim section is never edited.
- Entries and Insights read journal files and cache parsed values by file SHA in localStorage. Titles and tags come from a Haiku call and the weekly summary from a Sonnet call. Both are cached on the device, retried at most once an hour after a failure, and never written into the journal. "Exclude from insights" is stored on the device only.
- The whole session is sent each turn and read back from the prompt cache, so nothing is summarized away. The system prompt is frozen per session; relevant note sections are attached to the user message that needs them. The entry and note updates are written in one finalize call at the end of the session.

---

## Reference

- [CLAUDE.md](CLAUDE.md) — implementation context for development and Claude Code
- [ROADMAP.md](ROADMAP.md) — feature status and planned work
