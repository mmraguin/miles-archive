#!/usr/bin/env node

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('miles-archive.js', 'utf8');
const storage = new Map([
  ['ar_ant', 'test-anthropic-key'],
  ['ar_gh', 'test-github-token'],
  ['ar_repo', 'owner/data-repo'],
]);

const context = vm.createContext({
  console,
  setTimeout,
  clearTimeout,
  TextEncoder,
  TextDecoder,
  Intl,
  Date,
  Promise,
  encodeURIComponent,
  btoa: value => Buffer.from(value, 'binary').toString('base64'),
  atob: value => Buffer.from(value, 'base64').toString('binary'),
  localStorage: {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  },
  document: {
    addEventListener() {},
    getElementById() { return null; },
  },
  fetch: async () => { throw new Error('fetch not mocked'); },
});

new vm.Script(source, { filename: 'miles-archive.js' }).runInContext(context);
const evaluate = expression => vm.runInContext(expression, context);
const occurrences = (text, needle) => text.split(needle).length - 1;

(async () => {
  assert.equal(
    evaluate(`filePath('daily', { date: '2026-10-12' })`),
    'journal/daily/2026/2026-10-12.md',
  );
  assert.equal(evaluate(`filePath('patterns')`), 'notes/patterns.md');
  assert.equal(evaluate(`quarterFor('2026-10-12')`), 'Q4');
  assert.equal(
    evaluate(`githubContentsUrl('journal/daily/2026/file copy.md')`),
    'https://api.github.com/repos/owner/data-repo/contents/journal/daily/2026/file%20copy.md',
  );
  assert.equal(
    evaluate(`parseLastReviewDate('## H1 2026 Review · [[2026-06-12]]\\n\\n## Q1 2026 Review · [[2026-04-05]]')`),
    '2026-06-12',
  );

  assert.throws(
    () => evaluate(`originalFileVersion('notes/patterns.md')`),
    /github_untracked/,
  );
  evaluate(`rememberFileVersion('notes/patterns.md', 'sha-original')`);
  assert.equal(evaluate(`originalFileVersion('notes/patterns.md')`), 'sha-original');

  context.fetch = async () => ({
    ok: false,
    status: 409,
    json: async () => ({}),
  });
  await assert.rejects(
    evaluate(`githubPut('notes/patterns.md', 'updated', 'test', 'sha-original')`),
    /github_409/,
  );

  context.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ content: { sha: 'sha-new' } }),
  });
  await evaluate(`githubPut('notes/patterns.md', 'updated', 'test', 'sha-original')`);
  assert.equal(evaluate(`originalFileVersion('notes/patterns.md')`), 'sha-new');

  context.fetch = async () => ({
    ok: false,
    status: 404,
    headers: { get: () => null },
    json: async () => ({}),
  });
  await assert.rejects(
    evaluate(`fetchEntry('notes/missing.md', { required: true, trackVersion: true })`),
    /github_missing:notes\/missing\.md/,
  );

  const rawFirst = '  I wrote *this* exactly.  \n\nTagalog stays: pagod ako.\n```notes\nkeep the fence\n```  ';
  const modelEntry = `---
schema_version: 2
kind: daily
date: 2026-10-12
---

## Summary
- A compact factual summary.

## Health
Stable.

## Verbatim
AI-generated text that must never be trusted as source.`;
  evaluate(`
    S.sessionDate = '2026-10-12';
    S.existingEntry = null;
    S.verbatimInputs = [${JSON.stringify(rawFirst)}];
    S._verbatimCommittedCount = 0;
  `);
  const finalized = evaluate(`finalizeDailyEntry(${JSON.stringify(modelEntry)})`);
  assert.match(finalized, /^---\nschema_version: 3\nkind: daily/m);
  assert.ok(finalized.includes(`<!-- VERBATIM_SESSION_START 2026-10-12 -->\n${rawFirst}\n<!-- VERBATIM_SESSION_END 2026-10-12 -->`));
  assert.ok(!finalized.includes('AI-generated text that must never be trusted as source.'));

  const rawSecond = 'Second submission — punctuation, spacing, and voice stay mine.';
  evaluate(`
    S.existingEntry = ${JSON.stringify(finalized)};
    S.verbatimInputs = [${JSON.stringify(rawFirst)}, ${JSON.stringify(rawSecond)}];
    S._verbatimCommittedCount = 1;
  `);
  const continued = evaluate(`finalizeDailyEntry(${JSON.stringify(modelEntry.replace('A compact factual summary.', 'An updated full-day summary.'))})`);
  assert.equal(occurrences(continued, rawFirst), 1);
  assert.equal(occurrences(continued, rawSecond), 1);
  assert.ok(!evaluate(`compressEntry(${JSON.stringify(continued)})`).includes(rawSecond));

  const bevel = 'Sleep score 72. Recovery: 78%. Resting HR 65.3. HRV: 36.2. SpO2 84%. Strain 12%.';
  assert.equal(evaluate(`shouldIncludeVerbatim(${JSON.stringify(bevel)})`), false);
  assert.equal(evaluate(`shouldIncludeVerbatim('Yes')`), false);
  assert.equal(evaluate(`shouldIncludeVerbatim('4, 0, 2, 3, 3')`), false);
  assert.equal(evaluate(`shouldIncludeVerbatim('Feeling normal')`), true);

  // Current schema-v3 shape: Narrative replaces Summary; compressEntry prefers it.
  const narrativeEntry = `---
schema_version: 3
kind: daily
date: 2026-10-12
---

## Health
Stable.

## Narrative
A cohesive account of the day.

## Verbatim
AI-generated text that must never be trusted as source.`;
  evaluate(`
    S.sessionDate = '2026-10-12';
    S.existingEntry = null;
    S.verbatimInputs = [${JSON.stringify(rawFirst)}];
    S._verbatimCommittedCount = 0;
  `);
  const finalizedNarrative = evaluate(`finalizeDailyEntry(${JSON.stringify(narrativeEntry)})`);
  assert.match(finalizedNarrative, /## Narrative\nA cohesive account of the day\./);
  assert.ok(!finalizedNarrative.includes('AI-generated text that must never be trusted as source.'));
  assert.equal(occurrences(finalizedNarrative, rawFirst), 1);
  const bothSections = `---\ndate: 2026-10-12\n---\n\n## Summary\n- old bullet\n\n## Narrative\nNew narrative.`;
  const compressedBoth = evaluate(`compressEntry(${JSON.stringify(bothSections)})`);
  assert.ok(compressedBoth.includes('New narrative.') && !compressedBoth.includes('old bullet'));

  const legacyEntry = `---
date: 2026-10-12
---

## Narrative
Earlier wording that must survive the first schema-v3 continuation.

## Graymatter
Energy: 3/5`;
  evaluate(`
    S.existingEntry = ${JSON.stringify(legacyEntry)};
    S.verbatimInputs = [${JSON.stringify(rawSecond)}];
    S._verbatimCommittedCount = 0;
  `);
  const upgraded = evaluate(`finalizeDailyEntry(${JSON.stringify(modelEntry)})`);
  assert.ok(upgraded.includes('Earlier wording that must survive the first schema-v3 continuation.'));

  evaluate(`
    S.messages = [{ role: 'user', content: 'trimmed chat copy' }];
    S.verbatimInputs = [${JSON.stringify(rawFirst)}, ${JSON.stringify(rawSecond)}];
    S._verbatimCommittedCount = 1;
    saveDraft();
  `);
  const savedDraft = JSON.parse(storage.get('ar_drafts'))[0];
  assert.deepEqual(savedDraft.verbatimInputs, [rawFirst, rawSecond]);
  assert.equal(savedDraft.verbatimCommittedCount, 1);
  assert.equal(
    JSON.stringify(evaluate(`recoverVerbatimInputs([
      { role: 'user', content: 'Start the journal session. Internal.' },
      { role: 'assistant', content: 'Ready.' },
      { role: 'user', content: 'A real older-draft submission.' }
    ])`)),
    JSON.stringify(['A real older-draft submission.']),
  );

  console.log('file routing, conflict, and verbatim-preservation tests passed');
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
