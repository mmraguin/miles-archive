// ── Insights screen ──────────────────────────────────────────────────────────
// Ratings, sleep duration and SpO₂ are read straight from your journal files.
// Missing days stay missing: lines break, nothing is interpolated or filled in.
(function () {
  if (!credsReady()) { window.location.href = 'index.html'; return; }

  const $ = id => document.getElementById(id);
  const TODAY = todayManila();
  const PHYS = AD.METRICS.physical, MENT = AD.METRICS.mental;
  const LABEL = Object.fromEntries([...PHYS, ...MENT].map(m => [m.k, m.label]));
  // clockwise from the top, matching the reference
  const RADAR = {
    physical: ['energy', 'pain', 'sleep_quality', 'diet', 'hydration'],
    mental:   ['mood', 'anxiety', 'clarity', 'social', 'motivation'],
  };
  const SHADES = ['#F0F2EF', '#C6CCC8', '#A0A8A4', '#7C8682', '#5E6967'];
  const TEAL = '#5DB5A6';

  const st = {
    period: 'week', section: 'overview',
    group: 'physical', pick: { physical: new Set(), mental: new Set() },
    health: 'sleep',
    recs: [], loading: true, error: null, progress: '',
    people: null, summary: null, themes: null,
    token: 0,
  };
  try { const p = sessionStorage.getItem('ar_ins_state'); if (p) Object.assign(st, JSON.parse(p)); st.pick = { physical: new Set(), mental: new Set() }; } catch(e) {}

  // ── Controls ────────────────────────────────────────────────────────────────
  $('menu-btn').innerHTML = AD_ICONS.dots;
  adMenu('menu-btn', 'pg-pop', [
    { label: 'Chat',    icon: AD_ICONS.chat,    run: () => { location.href = 'index.html'; } },
    { label: 'Entries', icon: AD_ICONS.book,    run: () => { location.href = 'entries.html'; } },
    '-',
    { label: 'Refresh', icon: AD_ICONS.refresh, run: () => load(true) },
  ]);
  function syncControls() {
    $('period').querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.p === st.period)));
    $('section').querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.s === st.section)));
    try { sessionStorage.setItem('ar_ins_state', JSON.stringify({ period: st.period, section: st.section, group: st.group, health: st.health })); } catch(e) {}
  }
  $('period').onclick = e => { const b = e.target.closest('button'); if (!b || b.dataset.p === st.period) return; st.period = b.dataset.p; syncControls(); load(false); };
  $('section').onclick = e => { const b = e.target.closest('button'); if (!b) return; st.section = b.dataset.s; if (st.section === 'physical' || st.section === 'mental') st.group = st.section; syncControls(); render(); };

  // ── Data ────────────────────────────────────────────────────────────────────
  function range() {
    if (st.period === 'week')  return [adAddDays(TODAY, -6), TODAY];
    if (st.period === 'month') return [adAddDays(TODAY, -29), TODAY];
    return [`${AD.SCOPE_START_YEAR}-01-01`, TODAY];
  }
  async function load(force) {
    const token = ++st.token;
    st.loading = true; st.error = null; st.progress = ''; st.summary = null; st.themes = null; render();
    try {
      const [from, to] = range();
      if (force) for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) await AD.listYear(y, true);
      const items = await AD.listRange(from, to);
      const recs = await AD.loadRecords(items, { onProgress: (d, n) => { if (token === st.token && n > 8) { st.progress = `Reading entries ${d}/${n}`; const el = $('prog'); if (el) el.textContent = st.progress; } } });
      if (token !== st.token) return;
      const ex = AD.excluded();
      st.failed = AD.lastFailed || 0;
      st.recs = recs.filter(r => !ex.has(r.date)).sort((a, b) => a.date.localeCompare(b.date));
      st.loading = false; render();
      loadExtras(token);
    } catch (err) {
      if (token !== st.token) return;
      st.loading = false; st.error = err; render();
    }
  }

  async function loadExtras(token) {
    // themes (labels written once per entry, counted here), people (name matches), weekly summary
    try {
      await AD.enrich(st.recs.filter(r => !r.enriched));
      if (token !== st.token) return;
      const counts = {};
      st.recs.forEach(r => (r.tags || []).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
      st.themes = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
    } catch(e) { st.themes = []; }
    try {
      const pf = await getFileInfo(filePath('peopleProfile'));
      const names = parsePeopleProfile(pf.content || '').map(p => p.name).filter(Boolean);
      st.people = AD.mentions(st.recs, names).slice(0, 8);
    } catch(e) { st.people = []; }
    if (token !== st.token) return;
    updateExtras();
    await weeklySummary(token);
  }

  async function weeklySummary(token) {
    const week = st.recs.filter(r => r.date >= adAddDays(TODAY, -6));
    if (week.length < 2) { st.summary = { empty: true }; updateExtras(); return; }
    const key = 'v3|' + week.map(r => r.date + ':' + r.sha).join('|');
    try {
      const c = JSON.parse(localStorage.getItem('ar_v2_weekly') || 'null');
      if (c && c.key === key) { st.summary = { text: c.text }; updateExtras(); return; }
    } catch(e) {}
    try { if (+localStorage.getItem('ar_v2_weekly_block') > Date.now()) { st.summary = { error: 'paused after a failed try. It will try again in a while.' }; updateExtras(); return; } } catch(e) {}
    try {
      const input = week.map(r => `### ${r.date}\n${r.text.slice(0, 1200)}`).join('\n\n');
      const text = (await AD.ask(MODELS.main,
        'You write a short weekly summary of someone\'s private journal, speaking directly to that person. Address them as "you", never in the third person, and never refer to them by name. Sound like a calm friend recalling the week, not a report. Use only what the entries say. Write 3 to 4 short sentences. Each sentence makes one point and has at most 18 words. Use plain everyday words in the past tense. Use only periods and commas. No dashes, semicolons, colons, parentheses or quotation marks. Name specific events or people when the entries do. No advice, no reassurance, no encouragement, no therapy language, no diagnoses, no conclusions the entries do not state, no ratings or numbers unless the entries state them. Do not start with "This week".',
        input, 400)).trim();
      if (token !== st.token) return;
      st.summary = { text };
      try { localStorage.setItem('ar_v2_weekly', JSON.stringify({ key, text })); } catch(e) {}
    } catch(e) {
      st.summary = { error: friendlyError(e) };
      try { localStorage.setItem('ar_v2_weekly_block', String(Date.now() + 3600000)); } catch(e2) {}
    }
    updateExtras();
  }

  // ── Math / helpers ──────────────────────────────────────────────────────────
  function stat(k) {
    const vals = st.recs.map(r => ({ r, v: r.scores ? r.scores[k] : null })).filter(x => x.v !== null && x.v !== undefined);
    if (!vals.length) return null;
    const last = vals[vals.length - 1];
    return { avg: vals.reduce((a, x) => a + x.v, 0) / vals.length, n: vals.length, last };
  }
  // One slot per day (Week, Month) or one per calendar month (All Time, shown as monthly averages).
  // kind: 'ratings' | 'health'. All Time starts at the first month that has data for that chart.
  const mean = arr => arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null;
  function slots(kind) {
    const has = r => kind === 'health' ? (r.sleepMin || r.spo2Min) : r.scores;
    const out = [];
    if (st.period !== 'all') {
      const [from, to] = range();
      for (let d = from; d <= to; d = adAddDays(d, 1)) out.push({ date: d, recs: st.recs.filter(r => r.date === d) });
      return out;
    }
    const first = st.recs.find(has)?.date; if (!first) return out;
    let y = +first.slice(0, 4), m = +first.slice(5, 7);
    const ty = +TODAY.slice(0, 4), tm = +TODAY.slice(5, 7);
    while (y < ty || (y === ty && m <= tm)) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      out.push({ date: key + '-01', recs: st.recs.filter(r => r.date.startsWith(key)) });
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }
  const monthly = () => st.period === 'all';
  const monthName = d => adDate(d, { month: 'long', year: 'numeric' });
  const f1 = n => (Math.round(n * 10) / 10).toString();

  // ── Radar ───────────────────────────────────────────────────────────────────
  function radarSVG(group) {
    const keys = RADAR[group], cx = 100, cy = 92, R = 56;
    const ang = i => -Math.PI / 2 + i * 2 * Math.PI / 5;
    const pt = (i, v) => [cx + Math.cos(ang(i)) * R * v / 100, cy + Math.sin(ang(i)) * R * v / 100]; // ratings are 0–100
    const stats = keys.map(stat);
    let g = '';
    for (let l = 20; l <= 100; l += 20) g += `<polygon class="rg" points="${keys.map((_, i) => pt(i, l).join(',')).join(' ')}"/>`;
    keys.forEach((_, i) => { const [x, y] = pt(i, 100); g += `<line class="ra" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/>`; });
    const full = stats.every(Boolean);
    if (full) g += `<polygon class="rp" points="${keys.map((k, i) => pt(i, stats[i].avg).join(',')).join(' ')}"/>`;
    else if (stats.some(Boolean)) {
      const pts = keys.map((k, i) => stats[i] ? pt(i, stats[i].avg).join(',') : null).filter(Boolean);
      if (pts.length > 2) g += `<polygon class="rp part" points="${pts.join(' ')}"/>`;
    }
    keys.forEach((k, i) => {
      const s = stats[i], [lx, ly] = [cx + Math.cos(ang(i)) * (R + 12), cy + Math.sin(ang(i)) * (R + 12)];
      const anchor = Math.abs(Math.cos(ang(i))) < 0.2 ? 'middle' : Math.cos(ang(i)) > 0 ? 'start' : 'end';
      const top = i === 0, below = Math.sin(ang(i)) > 0.5;
      const ny = top ? ly - 8 : below ? ly + 5 : ly - 1;
      g += `<g class="rl" data-m="${k}" data-g="${group}" tabindex="0" role="button" aria-label="${LABEL[k]}${s ? ', average ' + f1(s.avg) : ', no ratings'}">
        <text x="${lx}" y="${ny}" text-anchor="${anchor}" class="rn">${LABEL[k]}</text>
        <text x="${lx}" y="${ny + 10}" text-anchor="${anchor}" class="rv">${s ? f1(s.avg) : '–'}</text></g>`;
      if (s) { const [px, py] = pt(i, s.avg); g += `<circle class="rd" cx="${px}" cy="${py}" r="2.8"/><circle class="rh" data-m="${k}" data-g="${group}" cx="${px}" cy="${py}" r="13"/>`; }
    });
    return `<svg viewBox="0 0 200 190" class="radar" role="img" aria-label="${group} ratings radar chart, scale 0 to 5">${g}</svg>`;
  }

  function inspectRadar(k) {
    const s = stat(k), el = $('insp-radar'); if (!el) return;
    if (!s) { el.innerHTML = `<b>${LABEL[k]}</b> · no ratings in this period`; return; }
    const last = s.last;
    el.innerHTML = `<b>${LABEL[k]}</b> · average ${f1(s.avg)} across ${s.n} ${s.n === 1 ? 'entry' : 'entries'} · latest ${last.v} on ${adDate(last.r.date, { month: 'short', day: 'numeric' })} · <a href="entries.html#${last.r.date}">Open entry</a>`;
  }

  // ── Line chart (thin curves, fixed scales, gaps stay gaps) ──────────────────
  function monotone(pts) {
    const n = pts.length; if (n < 2) return '';
    const dx = [], dy = [], m = [];
    for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1][0] - pts[i][0]); dy.push(pts[i + 1][1] - pts[i][1]); m.push(dy[i] / dx[i]); }
    const t = [m[0]];
    for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
    t.push(m[n - 2]);
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
      const a = t[i] / m[i], b = t[i + 1] / m[i], h = Math.hypot(a, b);
      if (h > 3) { const s = 3 / h; t[i] = s * a * m[i]; t[i + 1] = s * b * m[i]; }
    }
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < n - 1; i++) {
      const c = dx[i] / 3;
      d += `C${pts[i][0] + c},${pts[i][1] + t[i] * c} ${pts[i + 1][0] - c},${pts[i + 1][1] - t[i + 1] * c} ${pts[i + 1][0]},${pts[i + 1][1]}`;
    }
    return d;
  }

  // opts: { id, dates, axes:{l:{min,max,ticks,fmt}, r?}, series:[{id,label,axis,color,vals,w,op,fill,meta(i)}] }
  function chartSVG(o) {
    const W = 340, H = 196, p = { l: 28, r: o.axes.r ? 30 : 10, t: 10, b: 24 };
    const n = o.dates.length, iw = W - p.l - p.r, ih = H - p.t - p.b;
    const X = i => p.l + (n === 1 ? iw / 2 : i * iw / (n - 1));
    const Y = (v, ax) => { const a = o.axes[ax]; return p.t + (1 - (v - a.min) / (a.max - a.min)) * ih; };
    let g = '';
    o.axes.l.ticks.forEach(tv => { const y = Y(tv, 'l'); g += `<line class="cg" x1="${p.l}" x2="${W - p.r}" y1="${y}" y2="${y}"/><text class="ct" x="${p.l - 6}" y="${y + 3}" text-anchor="end">${o.axes.l.fmt(tv)}</text>`; });
    if (o.axes.r) o.axes.r.ticks.forEach(tv => { const y = Y(tv, 'r'); g += `<text class="ct cr" x="${W - p.r + 6}" y="${y + 3}" text-anchor="start">${o.axes.r.fmt(tv)}</text>`; });
    // x labels
    const want = o.monthly ? n : (n <= 7 ? n : 5), idxs = new Set();
    for (let k = 0; k < want; k++) idxs.add(want === 1 ? 0 : Math.round(k * (n - 1) / (want - 1)));
    idxs.forEach(i => {
      const d = o.dates[i];
      const txt = o.monthly ? adDate(d, { month: 'short' }) : n <= 7 ? adDate(d, { weekday: 'short' }) : adDate(d, { month: 'short', day: 'numeric' });
      const edge = !o.monthly && n > 7;
      g += `<text class="ct" x="${X(i)}" y="${H - 6}" text-anchor="${edge && i === 0 ? 'start' : edge && i === n - 1 ? 'end' : 'middle'}">${txt}</text>`;
    });
    // series
    const dense = iw / Math.max(1, n - 1) < 4;   // fewer than 4px per day: lighten lines and shrink points
    o.series.forEach((s, si) => {
      const lw = dense ? Math.max(0.9, s.w * 0.6) : s.w, pr = dense ? 1.6 : (s.w > 1.8 ? 2.8 : 2.1);
      const runs = []; let cur = [];
      s.vals.forEach((v, i) => { if (v === null || v === undefined) { if (cur.length) runs.push(cur); cur = []; } else cur.push([X(i), Y(v, s.axis), i]); });
      if (cur.length) runs.push(cur);
      runs.forEach(run => {
        if (run.length > 1) {
          const d = monotone(run);
          if (s.fill) g += `<path class="cf" d="${d}L${run[run.length - 1][0]},${p.t + ih}L${run[0][0]},${p.t + ih}Z"/>`;
          g += `<path class="cl" d="${d}" stroke="${s.color}" stroke-width="${lw}" opacity="${s.op}"/>`;
        }
      });
      runs.flat().forEach(([x, y, i]) => {
        g += `<circle class="cd" cx="${x}" cy="${y}" r="${pr}" fill="${s.color}" opacity="${s.op}"/>`;
        g += `<circle class="ch" data-c="${o.id}" data-s="${si}" data-i="${i}" cx="${x}" cy="${y}" r="11"/>`;
      });
    });
    return `<svg viewBox="0 0 ${W} ${H}" class="chart" id="${o.id}" role="img" aria-label="${adEsc(o.label || 'Trend chart')}">${g}</svg>`;
  }

  function hasAny(vals) { return vals.some(v => v !== null && v !== undefined); }
  function seriesFor(group) {
    const sl = slots('ratings'), ds = sl.map(x => x.date), mo = monthly();
    const picks = st.pick[group], anyPick = picks.size > 0;
    const list = AD.METRICS[group].map((m, i) => {
      const pairs = sl.map(x => x.recs.filter(r => r.scores && r.scores[m.k] !== null && r.scores[m.k] !== undefined));
      const vals = pairs.map(p => p.length ? (mo ? mean(p.map(r => r.scores[m.k])) : p[0].scores[m.k]) : null);
      const on = !anyPick || picks.has(m.k);
      return {
        id: m.k, label: m.label, axis: 'l', color: anyPick && on ? SHADES[0] : SHADES[i],
        vals, w: anyPick && on ? 2.2 : 1.5, op: on ? 1 : 0.22,
        fill: anyPick && picks.size === 1 && on,
        meta: idx => {
          const p = pairs[idx], rec = p[p.length - 1];
          return mo
            ? { text: `<b>${m.label}</b> · average ${f1(vals[idx])} across ${p.length} ${p.length === 1 ? 'entry' : 'entries'}`, when: monthName(ds[idx]), rec, monthly: true }
            : { text: `<b>${m.label}</b> · ${vals[idx]} of 5`, date: ds[idx], rec };
        },
      };
    });
    return { ds, list, mo };
  }

  function trendBlock(group, locked) {
    const { ds, list, mo } = seriesFor(group);
    const any = list.some(s => hasAny(s.vals));
    const picks = st.pick[group];
    const seg = locked ? '' : `<div class="seg small" id="grp-seg">
      <button data-g="physical" aria-selected="${group === 'physical'}">Physical (All)</button>
      <button data-g="mental" aria-selected="${group === 'mental'}">Mental (All)</button></div>`;
    const pills = `<div class="pills tight" id="metric-pills">${AD.METRICS[group].map(m => `<button class="pill sm" data-m="${m.k}" aria-pressed="${picks.has(m.k)}">${m.label}</button>`).join('')}</div>`;
    const chart = any
      ? chartSVG({ id: 'trend-chart', monthly: mo, label: `${group} ratings over time${mo ? ', monthly averages' : ''}`, dates: ds, axes: { l: { min: 0, max: 100, ticks: [0, 20, 40, 60, 80, 100], fmt: v => v } }, series: list })
      : `<div class="state tight"><div class="state-title">No ${group} ratings in this period</div><div class="state-sub">Ratings you give in chat will appear here.</div></div>`;
    const legend = any ? `<div class="legend">${list.map((s, i) => `<span class="lg"><i style="background:${s.color};opacity:${Math.max(s.op, .5)}"></i>${s.label}</span>`).join('')}</div>` : '';
    const nSlots = any ? list.reduce((m, s) => Math.max(m, s.vals.filter(v => v !== null).length), 0) : 0;
    const counted = any ? `<div class="chart-note">${mo ? `Monthly averages of your ratings. ${nSlots} of ${ds.length} months have ratings. Gaps are months with none.` : `${nSlots} of ${ds.length} days have ratings. Gaps are days with no rating.`} Pain and anxiety: higher means more.</div>` : '';
    return `${seg}${pills}<div class="chart-wrap" id="trend-wrap">${chart}</div>${legend}<div class="insp" id="insp-trend" aria-live="polite"></div>${counted}`;
  }

  // ── Health (sleep h, SpO₂ %) ────────────────────────────────────────────────
  function healthData() {
    const sl = slots('health'), ds = sl.map(x => x.date), mo = monthly();
    const pick = (x, f) => x.recs.filter(r => f(r));
    const sleepRecs = sl.map(x => pick(x, r => r.sleepMin));
    const spo2Recs  = sl.map(x => pick(x, r => r.spo2Min));
    const sleep = sleepRecs.map(p => p.length ? (mo ? mean(p.map(r => r.sleepMin / 60)) : p[0].sleepMin / 60) : null);
    const spo2  = spo2Recs.map(p => p.length ? (mo ? mean(p.map(r => r.spo2Min)) : p[0].spo2Min) : null); // nightly minimum SpO₂
    const n = (p) => `${p.length} ${p.length === 1 ? 'night' : 'nights'}`;
    const sleepMeta = i => { const p = sleepRecs[i], rec = p[p.length - 1];
      return mo ? { text: `<b>Sleep</b> · average ${adHM(sleep[i] * 60)} across ${n(p)}`, when: monthName(ds[i]), rec, monthly: true }
                : { text: `<b>Sleep</b> · ${adHM(sleep[i] * 60)}`, date: ds[i], rec }; };
    const spo2Meta = i => { const p = spo2Recs[i], rec = p[p.length - 1];
      const low = p.map(r => r.spo2Min).filter(v => v).sort((a, b) => a - b)[0];
      return mo ? { text: `<b>SpO₂ low</b> · average ${f1(spo2[i])}% across ${n(p)}${low ? ` · lowest ${f1(low)}%` : ''}`, when: monthName(ds[i]), rec, monthly: true }
                : { text: `<b>SpO₂ low</b> · ${f1(spo2[i])}%`, date: ds[i], rec }; };
    return { ds, mo, sleep, spo2, sleepMeta, spo2Meta, hasSleep: sleep.some(v => v !== null), hasSpo2: spo2.some(v => v !== null) };
  }

  function healthBlock() {
    const h = healthData(), both = st.health === 'both';
    const showS = st.health !== 'spo2', showO = st.health !== 'sleep';
    const sv = h.sleep.filter(v => v !== null), ov = h.spo2.filter(v => v !== null);
    const pills = `<div class="seg small" id="health-seg">
      <button data-h="sleep" aria-selected="${st.health === 'sleep'}">Sleep (h)</button>
      <button data-h="spo2" aria-selected="${st.health === 'spo2'}">SpO₂ (%)</button>
      <button data-h="both" aria-selected="${both}">Compare</button></div>`;
    if ((showS && !showO && !sv.length) || (showO && !showS && !ov.length) || (both && !sv.length && !ov.length)) {
      return pills + `<div class="state tight"><div class="state-title">No ${st.health === 'spo2' ? 'SpO₂' : st.health === 'sleep' ? 'sleep' : 'sleep or SpO₂'} data in this period</div><div class="state-sub">These come from the Health section of your entries.</div></div>`;
    }
    const axisHours = (lo, hi) => { const a = Math.max(0, Math.floor(lo) - 1), b = Math.ceil(hi) + 1; const t = []; for (let v = a; v <= b; v += (b - a > 6 ? 2 : 1)) t.push(v); return { min: a, max: t[t.length - 1], ticks: t, fmt: v => v + 'h' }; };
    const axisPct = (lo, hi) => { const a = Math.floor(lo) - 2, b = Math.min(100, Math.ceil(hi) + 1); const t = []; const step = (b - a) > 8 ? 4 : 2; for (let v = a; v <= b; v += step) t.push(v); if (t[t.length - 1] < b) t.push(b); return { min: a, max: t[t.length - 1], ticks: t, fmt: v => v + '%' }; };
    const series = [], axes = {};
    if (showS && sv.length) {
      axes.l = axisHours(Math.min(...sv), Math.max(...sv));
      series.push({ id: 'sleep', label: 'Sleep (h)', axis: 'l', color: SHADES[0], vals: h.sleep, w: 2, op: 1, fill: !both, meta: h.sleepMeta });
    }
    if (showO && ov.length) {
      const ax = axisPct(Math.min(...ov), Math.max(...ov));
      const right = both && series.length > 0;
      if (right) axes.r = ax; else axes.l = ax;
      series.push({ id: 'spo2', label: 'SpO₂ (%)', axis: right ? 'r' : 'l', color: both ? TEAL : SHADES[0], vals: h.spo2, w: 2, op: 1, fill: !both, meta: h.spo2Meta });
    }
    const chart = chartSVG({ id: 'health-chart', monthly: h.mo, label: `Sleep duration and SpO2 over time${h.mo ? ', monthly averages' : ''}`, dates: h.ds, axes, series });
    const legend = both ? `<div class="legend"><span class="lg"><i style="background:${SHADES[0]}"></i>Sleep (h), left axis</span><span class="lg"><i style="background:${TEAL}"></i>SpO₂ (%), right axis</span></div>` : '';
    return `${pills}<div class="chart-wrap" id="health-wrap">${chart}</div>${legend}<div class="insp" id="insp-health" aria-live="polite"></div>
      <div class="chart-note">${h.mo ? 'Monthly averages of your logged values. ' : ''}Values come from the Health section of your entries. ${h.mo ? 'Months' : 'Days'} without a log are left blank.</div>`;
  }

  // ── Other insights ──────────────────────────────────────────────────────────
  function extrasHTML() {
    const themes = st.themes === null ? '<div class="muted small">Reading entries…</div>'
      : st.themes.length ? `<div class="chips-row">${st.themes.map(([t, c]) => `<span class="tag lg">${adEsc(t)}<b>${c}</b></span>`).join('')}</div>`
      : '<div class="muted small">No themes yet for this period.</div>';
    const people = st.people === null ? '<div class="muted small">Looking for names…</div>'
      : st.people.length ? `<div class="chips-row">${st.people.map(([n, c]) => `<span class="tag lg">${adEsc(n)}<b>${c}</b></span>`).join('')}</div>`
      : '<div class="muted small">No people from your profile appear in this period.</div>';
    const s = st.summary;
    const sum = !s ? '<div class="sk sk-l"></div><div class="sk sk-l"></div>'
      : s.empty ? '<div class="muted small">Not enough entries in the last 7 days for a summary.</div>'
      : s.error ? `<div class="muted small">Couldn’t write the summary: ${adEsc(s.error)}</div>`
      : `<p class="d-sum-p">${adEsc(s.text)}</p>`;
    return `<div class="ins-sec"><h3 class="d-h">Recurring themes</h3>${themes}</div>
      <div class="ins-sec"><h3 class="d-h">People mentioned</h3>${people}</div>
      <div class="ins-sec"><h3 class="d-h">Weekly summary</h3><div id="sum-box">${sum}</div></div>`;
  }
  function updateExtras() { const el = $('extras'); if (el) el.innerHTML = extrasHTML(); }

  // ── Render ──────────────────────────────────────────────────────────────────
  function render() {
    syncControls();
    const body = $('ins-body');
    if (st.loading) {
      body.innerHTML = `<div class="ins-skel"><div class="sk sk-h"></div><div class="sk sk-box"></div><div class="sk sk-box"></div></div><div class="muted small center" id="prog">${adEsc(st.progress || 'Reading your entries…')}</div>`;
      return;
    }
    if (st.error) {
      body.innerHTML = `<div class="state"><div class="state-title">Couldn’t load insights</div><div class="state-sub">${adEsc(friendlyError(st.error))}</div><button class="chip" id="retry">Try again</button></div>`;
      $('retry').onclick = () => load(true); return;
    }
    const rated = st.recs.filter(r => r.scores).length;
    let html = st.failed ? `<div class="warn-note">${st.failed} ${st.failed === 1 ? 'entry' : 'entries'} couldn’t be loaded, so some days may be missing below. Use Refresh in the menu to try again.</div>` : '';
    if (!st.recs.length) {
      html += `<div class="state"><div class="state-title">No entries in this period</div><div class="state-sub">Write in chat and they’ll show up here.</div></div>`;
    } else if (st.section === 'overview') {
      html += `<div class="ins-grid"><div class="ins-main"><div class="radars"><div class="radar-col"><div class="rt">Physical</div>${radarSVG('physical')}</div><div class="radar-col"><div class="rt">Mental</div>${radarSVG('mental')}</div></div>
        <div class="insp" id="insp-radar" aria-live="polite">${rated ? 'Tap a label or point to see its rating and entry.' : ''}</div>
        <div class="chart-note">Scale 0 to 5, centre is 0. Pain and anxiety show intensity: higher means more. Averages cover ${rated} rated ${rated === 1 ? 'entry' : 'entries'}.</div>
        <h2 class="sec-h">Trends</h2>${trendBlock(st.group, false)}</div>
        <aside class="ins-side"><div id="extras">${extrasHTML()}</div></aside></div>`;
    } else if (st.section === 'physical' || st.section === 'mental') {
      const g = st.section;
      html += `<div class="ins-grid two"><div class="ins-main"><div class="radar-solo"><div class="rt">${g === 'physical' ? 'Physical' : 'Mental'}</div>${radarSVG(g)}</div>
        <div class="insp" id="insp-radar" aria-live="polite">${rated ? 'Tap a label or point to see its rating and entry.' : ''}</div>
        <div class="chart-note">Scale 0 to 5, centre is 0.${g === 'physical' ? ' Pain shows intensity: higher means more.' : ' Anxiety shows intensity: higher means more.'}</div></div>
        <div class="ins-main"><h2 class="sec-h first">Trends</h2>${trendBlock(g, true)}</div></div>`;
    } else {
      html += `<div class="ins-narrow">${healthBlock()}</div>`;
    }
    body.innerHTML = html;
  }

  // ── Interactions (delegated) ────────────────────────────────────────────────
  const hmap = {};
  $('ins-body').addEventListener('click', e => {
    const t = e.target;
    const rl = t.closest('.rl, .rh');
    if (rl) {
      document.querySelectorAll('.rd.on').forEach(x => x.classList.remove('on'));
      const k = rl.dataset.m;
      const g = rl.dataset.g;
      inspectRadar(k);
      const svg = rl.closest('svg'), i = RADAR[g].indexOf(k);
      svg.querySelectorAll('.rd')[RADAR[g].filter((kk, ii) => ii < i && stat(kk)).length]?.classList.add('on');
      return;
    }
    const gb = t.closest('#grp-seg button');
    if (gb) { if (st.group === gb.dataset.g) st.pick[st.group].clear(); else st.group = gb.dataset.g; render(); return; }
    const mp = t.closest('#metric-pills .pill');
    if (mp) { const set = st.pick[st.section === 'physical' || st.section === 'mental' ? st.section : st.group]; const k = mp.dataset.m; set.has(k) ? set.delete(k) : set.add(k); render(); return; }
    const hb = t.closest('#health-seg button');
    if (hb) { st.health = hb.dataset.h; render(); return; }
    const hit = t.closest('.ch');
    if (hit) {
      const chart = hit.dataset.c, si = +hit.dataset.s, i = +hit.dataset.i;
      const svg = hit.closest('svg');
      svg.querySelectorAll('.ring').forEach(x => x.remove());
      const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      ring.setAttribute('class', 'ring'); ring.setAttribute('cx', hit.getAttribute('cx')); ring.setAttribute('cy', hit.getAttribute('cy')); ring.setAttribute('r', '6');
      svg.appendChild(ring);
      const series = chart === 'health-chart' ? currentHealthSeries() : seriesFor(st.section === 'physical' || st.section === 'mental' ? st.section : st.group).list;
      const m = series[si].meta(i);
      const box = $(chart === 'health-chart' ? 'insp-health' : 'insp-trend');
      box.innerHTML = `${m.text} · ${m.when || adDate(m.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}${m.rec ? ` · <a href="entries.html#${m.rec.date}">${m.monthly ? 'Open latest entry' : 'Open entry'}</a>` : ''}`;
    }
  });
  function currentHealthSeries() {
    const h = healthData(), out = [];
    if (st.health !== 'spo2' && h.hasSleep) out.push({ meta: h.sleepMeta });
    if (st.health !== 'sleep' && h.hasSpo2) out.push({ meta: h.spo2Meta });
    return out;
  }

  syncControls();
  load(false);
})();
