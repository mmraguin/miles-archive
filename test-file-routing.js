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

  // People and pets: names resolve to their notes, and existing links round-trip
  evaluate(`S.peopleProfile = '---\\nlast_updated: x\\n---\\npeople:\\n  - name: Mom\\n    note: knowledge/people/Momma Bear\\n\\n  - name: Chichi\\n\\n  - name: Kaia\\n    type: pet\\n'`);
  evaluate(`S.peopleIndex = buildPeopleIndex(S.peopleProfile, [
    { dir: 'knowledge/people', name: 'Momma Bear.md' }, { dir: 'knowledge/people', name: 'Chichi De Luna.md' },
    { dir: 'knowledge/pets', name: 'Kaia.md' }])`);
  assert.equal(evaluate(`personLink('Mom')`), '[[knowledge/people/Momma Bear|Mom]]');
  assert.equal(evaluate(`personLink('Chichi')`), '[[knowledge/people/Chichi De Luna|Chichi]]');
  assert.equal(evaluate(`personLink('Kaia')`), '[[knowledge/pets/Kaia]]');
  assert.equal(evaluate(`personLink('Unknown')`), '[[Unknown]]');
  assert.equal(evaluate(`stripWikilink('[[knowledge/people/Momma Bear|Mom]]')`), 'Mom');
  assert.equal(evaluate(`stripWikilink('[[knowledge/people/Hannah]]')`), 'Hannah');
  assert.equal(
    evaluate(`linkPeopleMentions('## Mom\\nMom and Kaia went out. Mom came back.', '')`),
    '## Mom\n[[knowledge/people/Momma Bear|Mom]] and [[knowledge/pets/Kaia]] went out. Mom came back.',
  );
  assert.equal(evaluate(`linkPeopleMentions('Kaia slept.', '[[knowledge/pets/Kaia]] earlier')`), 'Kaia slept.');
  assert.equal(
    evaluate(`linkReflectionNames('Walk with [[Kaia]] and [[Mom]]')`),
    'Walk with [[knowledge/pets/Kaia]] and [[knowledge/people/Momma Bear|Mom]]',
  );
  const fmPeople = evaluate(`formatDailyFrontmatter({ scores: {}, bools: {}, health: {}, flags: [], people: ['Lulay', 'Mom', 'Kaia'],
    peopleRaw: readDaily('---\\ntype: daily\\ndate: 2026-05-07\\npeople: ["[[knowledge/people/Lulay]]","[[knowledge/people/Momma Bear|Mom]]"]\\n---\\n').peopleRaw }, { date: '2026-05-07' })`);
  assert.ok(fmPeople.includes('"[[knowledge/people/Lulay]]"') && fmPeople.includes('"[[knowledge/people/Momma Bear|Mom]]"') && fmPeople.includes('"[[knowledge/pets/Kaia]]"'));

  // Person notes: History is a newest-first log, one line per date; standings replace whole
  const personDoc = [
    '---', 'type: person', 'last_updated: 2026-01-01', '---', '', '## Who she is to me', 'Friend.', '',
    '## Where things stand', 'Old standing.', '', '## Open', '- x', '', '## History', '',
    '<!-- reviewed-person-history:start -->',
    '- [[journal/daily/2026/2026-04-14|2026-04-14]] · Later.',
    '- [[journal/daily/2026/2026-04-09|2026-04-09]] · Earlier.',
    '<!-- reviewed-person-history:end -->', '',
  ].join('\n');
  context.personDoc = personDoc;
  const withLine = evaluate(`mergePersonHistory(personDoc, '2026-04-10', 'Middle.')`);
  assert.ok(withLine.indexOf('Later.') < withLine.indexOf('Middle.') && withLine.indexOf('Middle.') < withLine.indexOf('Earlier.'));
  context.withLine = withLine;
  const replaced = evaluate(`mergePersonHistory(withLine, '2026-04-10', 'Middle, merged.')`);
  assert.equal(occurrences(replaced, '2026-04-10|2026-04-10'), 1);
  assert.ok(replaced.includes('Middle, merged.') && !replaced.includes('· Middle.'));
  const stood = evaluate(`replaceStanding(personDoc, 'New standing.')`);
  assert.ok(stood.includes('## Where things stand\nNew standing.\n\n## Open') && !stood.includes('Old standing.'));
  assert.deepEqual(
    JSON.parse(evaluate(`JSON.stringify(splitStandings('## Hannah\\n[[2026-04-14]]: She left.\\nstand: Intact.\\n').stands)`)),
    { Hannah: 'Intact.' },
  );
  assert.deepEqual(
    JSON.parse(evaluate(`JSON.stringify(parsePeopleHistory('Mom: Drove out.\\n[Name]: [one sentence]\\nTita My: Tacos.'))`)),
    [{ name: 'Mom', text: 'Drove out.' }, { name: 'Tita My', text: 'Tacos.' }],
  );
  assert.ok(evaluate(`personNoteStub({ type: 'pet' }, '2026-11-30', 'Slept.')`).includes('type: pet'));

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
  const finalized = evaluate(`finalizeDailyEntry(${JSON.stringify(modelEntry)}, {})`);
  assert.match(finalized, /^---\ntype: daily\ndate: 2026-10-12\nyear: 2026\nschema_version: 3\n/);
  assert.ok(!/^kind:/m.test(finalized));
  assert.ok(finalized.includes(`<!-- VERBATIM_SESSION_START 2026-10-12 -->\n${rawFirst}\n<!-- VERBATIM_SESSION_END 2026-10-12 -->`));
  assert.ok(!finalized.includes('AI-generated text that must never be trusted as source.'));

  const rawSecond = 'Second submission — punctuation, spacing, and voice stay mine.';
  evaluate(`
    S.existingEntry = ${JSON.stringify(finalized)};
    S.verbatimInputs = [${JSON.stringify(rawFirst)}, ${JSON.stringify(rawSecond)}];
    S._verbatimCommittedCount = 1;
  `);
  const continued = evaluate(`finalizeDailyEntry(${JSON.stringify(modelEntry.replace('A compact factual summary.', 'An updated full-day summary.'))}, {})`);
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
  const finalizedNarrative = evaluate(`finalizeDailyEntry(${JSON.stringify(narrativeEntry)}, {})`);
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
  const upgraded = evaluate(`finalizeDailyEntry(${JSON.stringify(modelEntry)}, {})`);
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

  // Obsidian properties: 1–5 answers stored 0–100, health values normalized, reflection links
  evaluate(`
    S.sessionDate = '2026-11-29';
    S.existingEntry = null;
    S.verbatimInputs = [];
    S._verbatimCommittedCount = 0;
    S.reflections = '## Wins\\n\\n- [[journal/daily/2026/2026-11-29|2026-11-29]] · Old #win ^daily-2026-11-29-win-2\\n';
  `);
  const props = evaluate(`finalizeDailyEntry(${JSON.stringify(`---
energy: 3.5
pain: 0
mood:
strain: 12%
sleep_duration: 7h 20m
spo2_min: 84%
steps: 1,452
people:
  - Mom
---

## Narrative
I went out.`)}, { gratitude: '[[Mom]] driving me.', win: 'Finished it' })`);
  assert.match(props, /\nenergy: 70\npain\/inflammation: 0\n/);
  assert.match(props, /\nmood:\n/);
  assert.match(props, /\nstrain: 12\n[\s\S]*\nsleep_duration: 440\n[\s\S]*\nSPO2_minimimum: 84\n[\s\S]*\nsteps: 1452\n/);
  assert.ok(props.includes('gratitude: "[[notes/reflections#^daily-2026-11-29-gratitude-1|Mom driving me]]"'));
  assert.ok(props.includes('win: "[[notes/reflections#^daily-2026-11-29-win-2|Finished it]]"'));
  assert.ok(props.includes('people:\n  - "[[Mom]]"'));

  const merged = evaluate(`mergeReflections(S.reflections, '2026-11-29', { win: 'Finished it' })`);
  assert.equal(occurrences(merged, '2026-11-29|2026-11-29'), 1);
  assert.ok(merged.includes('· Finished it #win ^daily-2026-11-29-win-2'));

  // Note patches never drop existing content
  const people = evaluate(`mergePeopleProfile('---\\nlast_updated: 2026-11-01\\n---\\npeople:\\n  - name: Mom\\n    relationship: mother\\n    type: regular\\n    first_mentioned: "2026-01-01"\\n    last_mentioned: "2026-11-01"\\n    sessions_mentioned: 4\\n\\n  - name: Hannah\\n    relationship: friend\\n    type: regular\\n    first_mentioned: "2026-04-09"\\n    last_mentioned: "2026-06-01"\\n    sessions_mentioned: 5', ['Mom'], '', '2026-11-29')`);
  assert.ok(people.includes('sessions_mentioned: 5\n') && people.includes('- name: Hannah') && people.includes('last_mentioned: "2026-11-29"'));

  console.log('file routing, conflict, verbatim-preservation, and property tests passed');
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
