// ── Archive data layer ─────────────────────────────────────────────────────────
// Shared by entries.html and insights.html. Reads journal/daily/* through the
// existing GitHub helpers in miles-archive.js, parses each file into a small
// record, and caches records by file SHA in localStorage so repeat visits are cheap.
// Nothing here writes ratings or health numbers: values come straight from the files.

const AD = (() => {
  const CACHE_KEY = 'ar_v2_records_1';
  const EXCL_KEY  = 'ar_v2_excluded';
  const SCOPE_START_YEAR = 2026;   // "All Time" = every entry since Jan 1 of this year (ratings begin Mar 2026)

  const METRICS = {
    physical: [
      { k: 'energy',        label: 'Energy' },
      { k: 'pain',          label: 'Pain' },
      { k: 'sleep_quality', label: 'Sleep' },
      { k: 'diet',          label: 'Nutrition' },
      { k: 'hydration',     label: 'Hydration' },
    ],
    mental: [
      { k: 'mood',       label: 'Mood' },
      { k: 'anxiety',    label: 'Anxiety' },
      { k: 'motivation', label: 'Motivation' },
      { k: 'social',     label: 'Social' },
      { k: 'clarity',    label: 'Clarity' },
    ],
  };
  const ALL_KEYS = [...METRICS.physical, ...METRICS.mental].map(m => m.k);

  let store = {};
  try { store = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch(e) { store = {}; }
  function persist() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(store)); }
    catch(e) { // quota: drop the heavy text field and retry once
      Object.values(store).forEach(r => { r.text = (r.text || '').slice(0, 600); });
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(store)); } catch(e2) {}
    }
  }

  // ── Excluded-from-insights set (device-local) ───────────────────────────────
  function excluded() { try { return new Set(JSON.parse(localStorage.getItem(EXCL_KEY) || '[]')); } catch(e) { return new Set(); } }
  function setExcluded(date, on) {
    const s = excluded(); on ? s.add(date) : s.delete(date);
    try { localStorage.setItem(EXCL_KEY, JSON.stringify([...s])); } catch(e) {}
  }

  // ── Directory listing ───────────────────────────────────────────────────────
  const _dirCache = {};
  async function listYear(year, force = false) {
    if (_dirCache[year] && !force) return _dirCache[year];
    let r;
    try {
      r = await fetch(githubContentsUrl(filePath('dailyDir', { year })), {
        cache: 'no-store',
        headers: { 'Authorization': `Bearer ${CREDS.githubToken}`, 'Accept': 'application/vnd.github.v3+json' },
      });
    } catch(e) { throw new Error('github_network'); }
    if (r.status === 404) return (_dirCache[year] = []);
    if (r.status === 401) throw new Error('github_401');
    if (r.status === 403) throw new Error('github_403');
    if (!r.ok) throw new Error(`GitHub list failed ${r.status}`);
    const arr = await r.json();
    const items = arr
      .filter(f => /^\d{4}-\d{2}-\d{2}\.md$/.test(f.name))
      .map(f => ({ date: f.name.slice(0, 10), sha: f.sha, path: filePath('daily', { date: f.name.slice(0, 10) }) }))
      .sort((a, b) => b.date.localeCompare(a.date));
    return (_dirCache[year] = items);
  }

  // All entries between two dates inclusive (YYYY-MM-DD), newest first
  async function listRange(from, to) {
    const y1 = +from.slice(0, 4), y2 = +to.slice(0, 4);
    const out = [];
    for (let y = y2; y >= y1; y--) out.push(...await listYear(y));
    return out.filter(i => i.date >= from && i.date <= to);
  }

  // ── Parsing ─────────────────────────────────────────────────────────────────
  function frontmatter(content) {
    if (!content || !content.startsWith('---')) return '';
    const end = content.indexOf('\n---', 3);
    return end === -1 ? '' : content.slice(3, end);
  }
  function section(content, name) {
    const re = new RegExp(`^## ${name}\\s*$`, 'm');
    const m = re.exec(content); if (!m) return '';
    const rest = content.slice(m.index + m[0].length);
    const next = rest.search(/^## /m);
    return (next === -1 ? rest : rest.slice(0, next)).trim();
  }
  function parseScores(yaml) {
    const i = yaml.indexOf('graymatter:'); if (i === -1) return null;
    const out = {}; let any = false;
    for (const line of yaml.slice(i + 11).split('\n')) {
      if (line && !/^\s/.test(line)) break;   // left the block
      const m = line.match(/^\s{2}(\w+):\s*(\d|null)/);
      if (m && ALL_KEYS.includes(m[1])) { out[m[1]] = m[2] === 'null' ? null : parseInt(m[2], 10); if (out[m[1]] !== null) any = true; }
    }
    return any ? out : null;
  }
  function durMin(s) {
    const m = /(\d+)\s*h(?:\s*(\d+)\s*m)?/i.exec(s || '');
    if (m) return +m[1] * 60 + (m[2] ? +m[2] : 0);
    const n = /^(\d+)\s*m/i.exec(s || ''); return n ? +n[1] : null;
  }
  function parseVerbatim(content) {
    const v = section(content, 'Verbatim'); if (!v) return [];
    const blocks = [];
    const re = /<!-- VERBATIM_SESSION_START[^>]*-->([\s\S]*?)<!-- VERBATIM_SESSION_END[^>]*-->/g;
    let m; while ((m = re.exec(v))) blocks.push(m[1].trim());
    const text = blocks.length ? blocks.join('\n\n') : '';
    return text.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
  }
  function trimWords(s, n) {
    const w = s.split(/\s+/).filter(Boolean);
    return w.length > n ? w.slice(0, n).join(' ') + '…' : w.join(' ');
  }
  function sentences(s) { return (s.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || []).map(x => x.trim()).filter(Boolean); }

  function parseEntry(content, date, sha) {
    const yaml = frontmatter(content);
    const scores = parseScores(yaml);
    // Sleep duration: frontmatter first. Older Garmin-format entries: only the "Duration:" line inside the **Sleep** block.
    const sleepBlock = /\*\*Sleep\*\*([\s\S]*?)(?=\n\*\*|\n## |$)/.exec(content)?.[1] || '';
    const sleepRaw = /^\s{2}sleep_duration:\s*(.+)$/m.exec(yaml)?.[1] || /Duration:\s*(\d+h(?:\s*\d+m)?)/.exec(sleepBlock)?.[1] || '';
    const spo2Raw  = /^\s{2}spo2_avg:\s*([\d.]+)/m.exec(yaml)?.[1];
    const spo2Min  = /^\s{2}spo2_min:\s*([\d.]+)/m.exec(yaml)?.[1];
    const flags = [...(yaml.match(/^flags:\s*\n((?:\s+-[^\n]*\n?)+)/m)?.[1] || '').matchAll(/-\s*"?([^"\n]+)"?/g)].map(m => m[1].trim());
    const narrative = section(content, 'Narrative') || section(content, 'Summary');
    const verbatim = parseVerbatim(content);
    const fallbackBody = narrative || content.replace(/^---[\s\S]*?\n---/, '').replace(/^#.*$/gm, '').trim();
    const sent = sentences(narrative || fallbackBody);
    return {
      date, sha, path: filePath('daily', { date }),
      title: trimWords((sent[0] || 'Untitled').replace(/[.!?]+$/, ''), 7),
      summary: trimWords(sent.slice(1).join(' ') || sent[0] || '', 28),
      hasNarrative: !!narrative,
      scores,
      sleepMin: durMin(sleepRaw),
      spo2: spo2Raw ? parseFloat(spo2Raw) : null,
      spo2Min: spo2Min ? parseFloat(spo2Min) : null,
      flags,
      verbatimCount: verbatim.length,
      text: (narrative + '\n' + verbatim.join('\n')).slice(0, 2500),
      tags: [], enriched: false,
    };
  }

  // ── Loading with SHA-keyed cache ────────────────────────────────────────────
  async function loadRecords(items, { concurrency = 6, onProgress } = {}) {
    let done = 0, firstErr = null, failed = 0;
    const queue = items.slice();
    const out = {};
    async function worker() {
      while (queue.length) {
        const it = queue.shift();
        const cached = store[it.date];
        if (cached && cached.sha === it.sha) { out[it.date] = cached; }
        else {
          try {
            const info = await getFileInfo(it.path);
            if (info.exists) {
              const rec = parseEntry(info.content, it.date, info.sha || it.sha);
              if (cached && cached.enriched && cached.title) { rec.title = cached.title; rec.tags = cached.tags || []; rec.enriched = true; }
              store[it.date] = rec; out[it.date] = rec;
            }
          } catch(e) { firstErr = firstErr || e; failed++; }
        }
        done++; onProgress && onProgress(done, items.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length || 1) }, worker));
    persist();
    api.lastFailed = failed;   // entries that could not be read in the latest load
    if (firstErr && !Object.keys(out).length) throw firstErr;
    return items.map(i => out[i.date]).filter(Boolean);
  }

  // ── Model helpers (cheap, cached) ───────────────────────────────────────────
  async function ask(model, system, user, maxTokens = 1500) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'x-api-key': CREDS.anthropicKey,
        'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error?.message || `API error ${r.status}`); }
    const d = await r.json();
    return d.content?.[0]?.text || '';
  }

  // Short titles + topic tags, one batched call per 25 entries. Falls back silently to derived titles.
  const BLOCK_KEY = 'ar_v2_enrich_block';
  async function enrich(records) {
    // after a failed attempt, wait an hour before spending tokens again
    try { if (+localStorage.getItem(BLOCK_KEY) > Date.now()) return; } catch(e) {}
    const todo = records.filter(r => !r.enriched && r.text && r.text.length > 40);
    for (let i = 0; i < todo.length; i += 25) {
      const batch = todo.slice(i, i + 25);
      const input = batch.map(r => `### ${r.date}\n${r.text.slice(0, 700)}`).join('\n\n');
      try {
        const raw = await ask('claude-haiku-4-5-20251001',
          'You label private journal entries. For each entry return a short title (2 to 6 words, sentence case, concrete, no quotes, no trailing period) and 1 to 3 lowercase topic tags (one or two words each, concrete, like work, family, sleep, migraine, yoga). Use only what the text says. Reply with JSON only: {"YYYY-MM-DD":{"title":"...","tags":["..."]}}',
          input, 2500);
        const json = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
        batch.forEach(r => {
          const j = json[r.date]; if (!j || !j.title) return;
          r.title = String(j.title).trim(); r.tags = (j.tags || []).map(t => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 3); r.enriched = true;
          if (store[r.date]) Object.assign(store[r.date], { title: r.title, tags: r.tags, enriched: true });
        });
      } catch(e) {
        console.warn('enrich failed:', e.message);
        try { localStorage.setItem(BLOCK_KEY, String(Date.now() + 3600000)); } catch(e2) {}
        break;
      }
    }
    persist();
  }

  function mentions(records, names) {
    const counts = {};
    for (const n of names) {
      const re = new RegExp(`(^|[^A-Za-z])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z]|$)`);
      const c = records.filter(r => re.test(r.text || '')).length;
      if (c) counts[n] = c;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }

  function put(rec) { store[rec.date] = rec; persist(); }
  function drop(date) { delete store[date]; persist(); }
  function cached(date) { return store[date] || null; }
  function allCached() { return Object.values(store).sort((a, b) => b.date.localeCompare(a.date)); }

  const api = { lastFailed: 0, METRICS, ALL_KEYS, SCOPE_START_YEAR, listYear, listRange, loadRecords, parseEntry, section, parseVerbatim, enrich, ask, mentions, excluded, setExcluded, put, drop, cached, allCached, persist };
  return api;
})();

// ── Small shared UI helpers ────────────────────────────────────────────────────
function adEsc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function adDate(dateStr, opts) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(new Date(Date.UTC(y, m - 1, d)));
}
function adAddDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function adHM(min) { return `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`; }

// Shared three-dot menu for the Entries / Insights pages
function adMenu(btnId, popId, items) {
  const btn = document.getElementById(btnId), pop = document.getElementById(popId);
  pop.innerHTML = items.map((it, i) => it === '-' ? '<div class="pop-sep"></div>' :
    `<button class="menu-item${it.danger ? ' danger' : ''}" data-i="${i}">${it.icon || ''}${adEsc(it.label)}</button>`).join('');
  const close = () => { pop.classList.remove('show'); btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = e => { e.stopPropagation(); const open = !pop.classList.contains('show'); pop.classList.toggle('show', open); btn.setAttribute('aria-expanded', String(open)); };
  pop.onclick = e => { const b = e.target.closest('.menu-item'); if (!b) return; close(); items[+b.dataset.i].run(); };
  document.addEventListener('click', e => { if (!pop.contains(e.target)) close(); });
  return close;
}
const AD_ICONS = {
  chat:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.1A8 8 0 1 1 20 12z"/></svg>',
  book:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 1 1.5 1.5z"/></svg>',
  chart:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V11M12 20V5M19 20v-6"/></svg>',
  search:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>',
  filter:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  edit:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  eyeoff:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 8.5 4 9.5 6a14 14 0 0 1-2.6 3.3M6.7 7.6A14 14 0 0 0 2.5 12c1 2 4.5 6 9.5 6 1.5 0 2.8-.4 4-.9"/></svg>',
  trash:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5"/></svg>',
  dots:    '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>',
};
