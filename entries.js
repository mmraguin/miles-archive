// ── Entries screen ───────────────────────────────────────────────────────────
// List: week strip + chronological timeline. Detail (#YYYY-MM-DD): editorial view of one entry.
(function () {
  if (!credsReady()) { window.location.href = 'index.html'; return; }

  const $ = id => document.getElementById(id);
  const TODAY = todayManila();
  const PAGE = 15;

  const st = {
    sel: TODAY,
    items: [],            // [{date, sha, path}] newest first, across loaded years
    years: new Set(),
    shown: PAGE,
    filters: { ratings: false, flagged: false },
    query: '',
    recs: {},             // date -> record
    searchReady: false,
    detail: null,         // { date, content, sha, rec, editing }
  };

  // ── Boot ────────────────────────────────────────────────────────────────────
  $('menu-btn').innerHTML = AD_ICONS.dots;
  $('d-menu-btn').innerHTML = AD_ICONS.dots;

  const closeMenu = adMenu('menu-btn', 'pg-pop', [
    { label: 'Search',  icon: AD_ICONS.search, run: () => openTools(true) },
    { label: 'Filter',  icon: AD_ICONS.filter, run: () => openTools(false) },
    '-',
    { label: 'Chat',     icon: AD_ICONS.chat,  run: () => { location.href = 'index.html'; } },
    { label: 'Insights', icon: AD_ICONS.chart, run: () => { location.href = 'insights.html'; } },
  ]);

  async function ensureYear(y) {
    if (st.years.has(y)) return;
    const arr = await AD.listYear(y);
    st.years.add(y);
    st.items = st.items.concat(arr).sort((a, b) => b.date.localeCompare(a.date));
  }

  async function boot() {
    renderTimelineState('loading');
    try {
      await ensureYear(+TODAY.slice(0, 4));
      // land on the newest entry's week if today has none and the list is non-empty
      renderCal();
      await renderTimeline();
      route();
    } catch (err) {
      renderTimelineState('error', err);
    }
  }

  // ── Calendar strip ──────────────────────────────────────────────────────────
  function weekStart(d) {
    const dow = new Date(d + 'T00:00:00Z').getUTCDay();
    return adAddDays(d, -dow);
  }
  function renderCal() {
    const start = weekStart(st.sel);
    const have = new Set(st.items.map(i => i.date));
    $('cal-month').textContent = adDate(st.sel, { month: 'long', year: 'numeric' });
    $('cal-days').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const d = adAddDays(start, i);
      const future = d > TODAY;
      const cls = ['cal-day', d === st.sel ? 'sel' : '', have.has(d) ? 'has' : '', d === TODAY ? 'today' : ''].join(' ');
      return `<button class="${cls}" data-d="${d}" ${future ? 'disabled' : ''} aria-label="${adDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}${have.has(d) ? ', has entry' : ''}"><span>${+d.slice(8)}</span></button>`;
    }).join('');
  }
  async function selectDate(d) {
    if (d > TODAY) d = TODAY;
    st.sel = d; st.shown = PAGE;
    try { await ensureYear(+d.slice(0, 4)); } catch(e) {}
    renderCal(); await renderTimeline(true);
  }
  $('cal-days').addEventListener('click', e => { const b = e.target.closest('.cal-day'); if (b) selectDate(b.dataset.d); });
  $('cal-prev').onclick = () => selectDate(adAddDays(st.sel, -7));
  $('cal-next').onclick = () => selectDate(adAddDays(st.sel, 7));
  $('cal-month').onclick = () => selectDate(TODAY);

  // swipe the strip
  (function () {
    let x0 = null;
    const el = $('cal');
    el.addEventListener('pointerdown', e => { x0 = e.clientX; });
    el.addEventListener('pointerup', e => {
      if (x0 === null) return; const dx = e.clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) selectDate(adAddDays(st.sel, dx < 0 ? 7 : -7));
    });
  })();

  // ── Search + filter ─────────────────────────────────────────────────────────
  function openTools(focusSearch) {
    $('tools').hidden = false;
    if (focusSearch) setTimeout(() => $('q').focus(), 50);
  }
  $('q').addEventListener('input', debounce(async () => {
    st.query = $('q').value.trim(); $('q-clear').hidden = !st.query;
    await renderTimeline(true);
  }, 220));
  $('q-clear').onclick = () => { $('q').value = ''; st.query = ''; $('q-clear').hidden = true; renderTimeline(true); };
  $('filters').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const f = b.dataset.f; st.filters[f] = !st.filters[f];
    b.setAttribute('aria-pressed', String(st.filters[f]));
    renderTimeline(true);
  });
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  // ── Timeline ────────────────────────────────────────────────────────────────
  function renderTimelineState(kind, err) {
    const el = $('timeline');
    if (kind === 'loading') {
      el.innerHTML = Array.from({ length: 3 }, () => '<div class="entry skel"><div class="e-main"><div class="sk sk-s"></div><div class="sk sk-t"></div><div class="sk sk-l"></div></div></div>').join('');
    } else if (kind === 'empty') {
      el.innerHTML = `<div class="state"><div class="state-title">${adEsc(err || 'No entries yet')}</div></div>`;
    } else if (kind === 'error') {
      el.innerHTML = `<div class="state"><div class="state-title">Couldn’t load entries</div><div class="state-sub">${adEsc(friendlyError(err))}</div><button class="chip" id="retry">Try again</button></div>`;
      $('retry').onclick = boot;
    }
  }

  async function candidates() {
    const filtering = st.filters.ratings || st.filters.flagged || st.query;
    let list;
    if (st.query) {
      // searching needs content: load everything in scope (cached by SHA after the first time)
      if (!st.searchReady) {
        $('tools-note').textContent = 'Reading entries to search…';
        for (let y = AD.SCOPE_START_YEAR; y <= +TODAY.slice(0, 4); y++) await ensureYear(y);
        const inScope = st.items.filter(i => +i.date.slice(0, 4) >= AD.SCOPE_START_YEAR);
        const recs = await AD.loadRecords(inScope, { onProgress: (d, n) => { $('tools-note').textContent = `Reading entries to search… ${d}/${n}`; } });
        recs.forEach(r => { st.recs[r.date] = r; });
        st.searchReady = true;
      }
      $('tools-note').textContent = `Searching entries since ${AD.SCOPE_START_YEAR}`;
      const q = st.query.toLowerCase();
      list = st.items.filter(i => {
        const r = st.recs[i.date]; if (!r) return false;
        return (r.title + ' ' + r.summary + ' ' + (r.tags || []).join(' ') + ' ' + r.text).toLowerCase().includes(q);
      });
    } else {
      $('tools-note').textContent = '';
      list = st.items.filter(i => i.date <= st.sel);
    }
    if (st.filters.ratings || st.filters.flagged) {
      // filters need parsed content; load what we need (cached)
      const need = list.filter(i => !st.recs[i.date]).slice(0, 120);
      if (need.length) (await AD.loadRecords(need)).forEach(r => { st.recs[r.date] = r; });
      list = list.filter(i => {
        const r = st.recs[i.date]; if (!r) return false;
        return (!st.filters.ratings || r.scores) && (!st.filters.flagged || r.flags.length);
      });
    }
    return { list, filtering };
  }

  let renderToken = 0;
  async function renderTimeline(reset) {
    const token = ++renderToken;
    const el = $('timeline');
    if (reset) { renderTimelineState('loading'); el.scrollTop = 0; }
    try {
      const { list } = await candidates();
      if (token !== renderToken) return;
      const slice = list.slice(0, st.shown);
      const need = slice.filter(i => !st.recs[i.date]);
      if (need.length) (await AD.loadRecords(need)).forEach(r => { st.recs[r.date] = r; });
      if (token !== renderToken) return;
      const failedNow = AD.lastFailed || 0;
      const recs = slice.map(i => st.recs[i.date]).filter(Boolean);
      if (!recs.length) { renderTimelineState('empty', st.query ? 'Nothing matches that search' : (st.filters.ratings || st.filters.flagged) ? 'No entries match these filters' : 'No entries on or before this date'); return; }
      el.innerHTML = (failedNow ? `<div class="warn-note">${failedNow} ${failedNow === 1 ? 'entry' : 'entries'} couldn’t be loaded. Pull down to reload the page and try again.</div>` : '') + recs.map(rowHTML).join('') +
        (list.length > st.shown ? '<button class="more" id="more">Earlier entries</button>' : '<div class="end">That’s everything</div>');
      markActive(location.hash.replace('#', ''));
      const more = $('more'); if (more) more.onclick = () => { st.shown += PAGE; renderTimeline(false); };
      AD.enrich(recs.filter(r => !r.enriched)).then(() => { if (token === renderToken) patchTitles(recs); });
    } catch (err) {
      if (token === renderToken) renderTimelineState('error', err);
    }
  }
  function rowHTML(r) {
    const yr = r.date.slice(0, 4) !== TODAY.slice(0, 4) ? ', yyyy' : '';
    const dateStr = adDate(r.date, { weekday: 'short', month: 'short', day: 'numeric', ...(yr ? { year: 'numeric' } : {}) });
    const ex = AD.excluded().has(r.date);
    return `<a class="entry" role="listitem" href="#${r.date}" data-d="${r.date}">
      <div class="e-main">
        <div class="e-date">${adEsc(dateStr)}${ex ? ' · excluded from insights' : ''}</div>
        <div class="e-title">${adEsc(r.title)}</div>
        <div class="e-sum">${adEsc(r.summary)}</div>
        ${(r.tags || []).length ? `<div class="e-tags">${r.tags.map(t => `<span class="tag">${adEsc(t)}</span>`).join('')}</div>` : ''}
      </div>
      <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>
    </a>`;
  }
  function patchTitles(recs) {
    recs.forEach(r => {
      const row = document.querySelector(`.entry[data-d="${r.date}"]`); if (!row) return;
      row.querySelector('.e-title').textContent = r.title;
      const tags = row.querySelector('.e-tags');
      const html = (r.tags || []).map(t => `<span class="tag">${adEsc(t)}</span>`).join('');
      if (tags) tags.innerHTML = html;
      else if (html) row.querySelector('.e-main').insertAdjacentHTML('beforeend', `<div class="e-tags">${html}</div>`);
    });
  }

  // ── Detail ──────────────────────────────────────────────────────────────────
  // Wide screens (iPad landscape, desktop) show the list and the open entry side by side.
  const wideMQ = window.matchMedia('(min-width: 900px)');
  function markActive(d) {
    document.querySelectorAll('.entry.active').forEach(x => x.classList.remove('active'));
    if (d) document.querySelector(`.entry[data-d="${d}"]`)?.classList.add('active');
  }
  function route() {
    const h = location.hash.replace('#', '');
    const wide = wideMQ.matches;
    if (/^\d{4}-\d{2}-\d{2}$/.test(h)) {
      $('list-screen').hidden = !wide;
      markActive(h);
      openDetail(h);
    } else {
      $('list-screen').hidden = false;
      markActive(null);
      st.detail = null;
      $('detail-screen').hidden = !wide;
      if (wide) $('detail').innerHTML = '<div class="state"><div class="state-title">Select an entry</div><div class="state-sub">Pick one from the list to read it here.</div></div>';
    }
  }
  wideMQ.addEventListener?.('change', route);
  window.addEventListener('hashchange', route);
  $('back-btn').onclick = () => { if (history.length > 1) history.back(); else location.hash = ''; };

  async function openDetail(date) {
    $('list-screen').hidden = !wideMQ.matches; $('detail-screen').hidden = false;
    const el = $('detail');
    el.innerHTML = '<div class="sk sk-s"></div><div class="sk sk-h"></div><div class="sk sk-l"></div><div class="sk sk-l"></div>';
    try {
      const path = filePath('daily', { date });
      const info = await getFileInfo(path);
      if (!info.exists) { el.innerHTML = '<div class="state"><div class="state-title">This entry doesn’t exist</div></div>'; return; }
      const rec = Object.assign(AD.parseEntry(info.content, date, info.sha), pickEnriched(AD.cached(date)));
      st.detail = { date, content: info.content, sha: info.sha, rec, editing: false };
      AD.put(rec);
      renderDetail();
      if (!rec.enriched) AD.enrich([rec]).then(() => { if (st.detail && st.detail.date === date) renderDetail(); });
    } catch (err) {
      el.innerHTML = `<div class="state"><div class="state-title">Couldn’t open this entry</div><div class="state-sub">${adEsc(friendlyError(err))}</div></div>`;
    }
  }
  function pickEnriched(c) { return c && c.enriched ? { title: c.title, tags: c.tags, enriched: true } : {}; }

  function renderDetail() {
    const d = st.detail, r = d.rec, el = $('detail');
    const narrative = AD.section(d.content, 'Narrative') || AD.section(d.content, 'Summary');
    const paras = narrative ? narrative.split(/\n{2,}/) : [];
    const msgs = AD.parseVerbatim(d.content);
    const ex = AD.excluded().has(d.date);
    const flagged = r.flags.length ? `<div class="d-flags">${r.flags.map(f => `<span class="tag">${adEsc(f)}</span>`).join('')}</div>` : '';
    el.innerHTML = `
      <div class="d-date">${adEsc(adDate(d.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</div>
      <h2 class="d-title">${adEsc(r.title)}</h2>
      ${d.editing
        ? `<textarea id="edit-ta" class="edit-ta" aria-label="Narrative">${adEsc(narrative)}</textarea>
           <div class="edit-row"><button class="sh-cta" id="edit-save">Save</button><button class="sh-cancel" id="edit-cancel">Cancel</button><span class="sh-st" id="edit-st"></span></div>
           <div class="state-sub">Edits the Narrative section only. Your original messages stay as they were.</div>`
        : `<div class="d-sum">${narrative ? paras.map((p, i) => `<p${i > 0 && !d.expanded ? ' hidden' : ''}>${adEsc(p)}</p>`).join('') : '<p class="muted">No summary has been written for this entry.</p>'}</div>
           ${paras.length > 1 ? `<button class="read-more" id="read-more">${d.expanded ? 'Show less' : 'Read more'}</button>` : ''}`}
      ${(r.tags || []).length ? `<div class="e-tags">${r.tags.map(t => `<span class="tag">${adEsc(t)}</span>`).join('')}</div>` : ''}
      ${ex ? '<div class="d-note">Excluded from insights on this device.</div>' : ''}
      ${flagged}
      <div class="d-rule"></div>
      <h3 class="d-h">Conversation</h3>
      ${msgs.length
        ? `<div class="d-msgs">${msgs.map(m => `<div class="msg user"><div class="bub">${adEsc(m)}</div></div>`).join('')}</div>`
        : '<div class="muted small">No original messages were stored for this entry.</div>'}
      <button class="open-chat" id="open-chat">Continue in Chat</button>
    `;
    $('open-chat').onclick = openInChat;
    if ($('read-more')) $('read-more').onclick = () => { d.expanded = !d.expanded; renderDetail(); };
    if (d.editing) {
      $('edit-cancel').onclick = () => { d.editing = false; renderDetail(); };
      $('edit-save').onclick = saveEdit;
      setTimeout(() => $('edit-ta').focus(), 30);
    }
    adMenu('d-menu-btn', 'd-menu-pop', [
      { label: 'Edit summary', icon: AD_ICONS.edit, run: () => { if (!narrative) return; d.editing = true; renderDetail(); } },
      { label: ex ? 'Include in insights' : 'Exclude from insights', icon: AD_ICONS.eyeoff, run: () => { AD.setExcluded(d.date, !ex); renderDetail(); } },
      '-',
      { label: 'Open in Chat', icon: AD_ICONS.chat, run: openInChat },
      '-',
      { label: 'Delete entry', icon: AD_ICONS.trash, danger: true, run: confirmDelete },
    ]);
  }

  // Delete = move to journal/deleted/ (copy, then remove the original). Nothing is erased from the repo.
  function confirmDelete() {
    const d = st.detail, r = d.rec;
    const ov = document.createElement('div');
    ov.className = 'ov show';
    ov.innerHTML = `<div class="sheet" role="dialog" aria-label="Delete entry">
      <div class="sh-handle"></div>
      <div class="sh-title">Delete this entry?</div>
      <div class="state-sub left">${adEsc(r.title)}, ${adEsc(adDate(d.date, { month: 'long', day: 'numeric', year: 'numeric' }))}.<br>It moves to a deleted folder in your repo and stops showing in Entries and Insights. You can restore it from that folder or from git history.</div>
      <div class="sh-actions"><button class="sh-cta danger" id="del-go">Delete</button><button class="sh-cancel" id="del-no">Cancel</button><span class="sh-st" id="del-st"></span></div>
    </div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener('click', ev => { if (ev.target === ov) close(); });
    ov.querySelector('#del-no').onclick = close;
    ov.querySelector('#del-go').onclick = async () => {
      const go = ov.querySelector('#del-go'), msg = ov.querySelector('#del-st');
      go.disabled = true; msg.className = 'sh-st show info'; msg.textContent = 'Moving…';
      try {
        const src = filePath('daily', { date: d.date }), dest = filePath('deletedDaily', { date: d.date });
        const existing = await getFileInfo(dest);                        // a retry after a half-finished delete must not fail
        await githubPut(dest, d.content, `journal: move ${d.date} to deleted`, existing.exists ? existing.sha : null);
        await githubDelete(src, `journal: delete ${d.date} (moved to ${dest})`, d.sha);
        AD.drop(d.date); delete st.recs[d.date];
        st.items = st.items.filter(i => i.date !== d.date);
        try { await AD.listYear(+d.date.slice(0, 4), true); } catch(x) {}
        st.detail = null; close();
        location.hash = '';
        renderCal(); renderTimeline(true);
      } catch (err) {
        go.disabled = false; msg.className = 'sh-st show err'; msg.textContent = friendlyError(err);
      }
    };
  }

  function openInChat() {
    const d = st.detail;
    // A past day opens as a backlog session for that date (its entry loads as a continuation)
    try { if (d.date !== TODAY) sessionStorage.setItem('ar_backlog', d.date); } catch(e) {}
    location.href = 'index.html';
  }

  function replaceNarrative(content, text) {
    const m = /^## Narrative\s*$/m.exec(content);
    if (!m) return null;
    const after = content.slice(m.index + m[0].length);
    const next = after.search(/^## /m);
    const tail = next === -1 ? '' : after.slice(next);
    return content.slice(0, m.index) + '## Narrative\n\n' + text.trim() + '\n\n' + tail;
  }
  async function saveEdit() {
    const d = st.detail, st_ = $('edit-st'), btn = $('edit-save');
    const text = $('edit-ta').value;
    if (!text.trim()) { st_.className = 'sh-st show err'; st_.textContent = 'The summary can’t be empty.'; return; }
    const next = replaceNarrative(d.content, text);
    if (!next) { st_.className = 'sh-st show err'; st_.textContent = 'This entry has no Narrative section to edit.'; return; }
    btn.disabled = true; st_.className = 'sh-st show info'; st_.textContent = 'Saving…';
    try {
      // d.sha is the version this edit was built from; GitHub rejects the write if the file changed since.
      await githubPut(d.path || filePath('daily', { date: d.date }), next, `journal: edit narrative ${d.date}`, d.sha);
      const info = await getFileInfo(filePath('daily', { date: d.date }));
      d.content = info.content; d.sha = info.sha;
      const fresh = AD.parseEntry(info.content, d.date, info.sha);
      d.rec = Object.assign(fresh, { title: d.rec.title, tags: d.rec.tags, enriched: d.rec.enriched });
      AD.put(d.rec); st.recs[d.date] = d.rec;
      d.editing = false; renderDetail();
    } catch (err) {
      st_.className = 'sh-st show err'; st_.textContent = friendlyError(err); btn.disabled = false;
    }
  }

  boot();
})();
