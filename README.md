# miles-archive

Personal journal and intelligence system. One daily conversation with Claude that captures the day, tracks health data, and saves structured markdown to a private GitHub repo.

Chat: `https://mmraguin.github.io/miles-archive/`
Dashboard: `https://mmraguin.github.io/miles-archive/dashboard.html`

---

## What It Is

Two-page web app on GitHub Pages. Vanilla HTML/CSS/JS, no build step. Uses the Anthropic API directly from the browser and the GitHub API for storage.

**Two-repo architecture:** App code lives in this public repo (`mmraguin/miles-archive`). All journal data, notes, and goals live in a separate private repo, configured via `ar_repo` in localStorage.

---

## Stack

| Layer | Detail |
|---|---|
| Hosting | GitHub Pages — public repo, app code only |
| Data | Private repo (configured via `ar_repo` in localStorage) |
| Frontend | Vanilla HTML/CSS/JS — no frameworks, no build step |
| AI | Anthropic API, `claude-sonnet-4-6` |
| Storage | GitHub API (entries + notes), localStorage (credentials + drafts) |
| Fonts | Fraunces (display serif) + DM Sans (body) + DM Mono (mono) |
| Accent | Teal `#4ecdb4` on near-black `#0a0a0a` |

---

## Self-Hosting

1. Fork this repo and enable GitHub Pages (root, main branch)
2. Create a second private repo for data
3. Open the app, tap ⚙, and set:
   - **Anthropic key** (`ar_ant`) — from console.anthropic.com
   - **GitHub PAT** (`ar_gh`) — classic token, `repo` scope
   - **Data repo** (`ar_repo`) — `owner/repo-name`

All credentials stay in `localStorage` on your device — nothing is sent to any server other than Anthropic and GitHub directly.

> Anthropic auto-revokes API keys found in chat or public repos — never paste your key into the chat UI.

## Data Safety

- All app-managed paths are declared in one canonical `FILES` registry.
- Daily output is routed explicitly to `journal/daily/YYYY/YYYY-MM-DD.md`; generated prose cannot select another destination.
- GitHub file SHAs are retained from the original read and used for replacement saves. If a file changes elsewhere during a session, the save is rejected instead of overwriting the newer version.
- New journal entries use schema version 3 while retaining the established Health, Narrative, Graymatter, and Reflection sections. The app appends a readable Verbatim section containing exact journal-like submissions, excluding detected Bevel payloads and questionnaire residue. Long messages are retained, as are short original thoughts whose wording carries tone. The model cannot write or replace that source section. Legacy Markdown remains readable and does not need to be rewritten.
- Long conversations keep the latest 24 messages plus a bounded temporary session ledger in the local draft. The ledger preserves facts, wording, corrections, decisions, and open threads for continuity; it is discarded with the session and is never saved as journal source.

---

## Reference

- [CLAUDE.md](CLAUDE.md) — implementation context for development and Claude Code
- [ROADMAP.md](ROADMAP.md) — feature status and planned work
