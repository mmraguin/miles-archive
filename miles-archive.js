// ── Credentials (localStorage — never hardcoded) ─────────────────────────────
function safeLocalStorageGet(key) {
  try { return localStorage.getItem(key) || ''; }
  catch(e) { return ''; }
}

const CREDS = {
  get anthropicKey() { return safeLocalStorageGet('ar_ant'); },
  get githubToken()  { return safeLocalStorageGet('ar_gh'); },
  get repo()         { return safeLocalStorageGet('ar_repo'); },
};
function credsReady() {
  return CREDS.anthropicKey.length > 10 && CREDS.githubToken.length > 10 && CREDS.repo.length > 0;
}

// ── Canonical file registry ───────────────────────────────────────────────────
// lifecycle:
// - log: immutable or append-only source history
// - projection: current state derived from source history
// - knowledge: curated interpretation with explicit merge rules
const FILES = Object.freeze({
  daily:         { path: ({ date }) => `journal/daily/${date.slice(0, 4)}/${date}.md`, lifecycle: 'log',        required: false },
  deletedDaily:  { path: ({ date }) => `journal/deleted/${date.slice(0, 4)}/${date}.md`, lifecycle: 'log',        required: false },
  dailyDir:      { path: ({ year }) => `journal/daily/${year}`,                    lifecycle: 'log',        required: false },
  state:         { path: 'notes/state-of-miles.md',                                      lifecycle: 'projection', required: true  },
  goalsSummary:  { path: 'notes/goals-summary.md',                                       lifecycle: 'projection', required: true  },
  patterns:      { path: 'notes/patterns.md',                                            lifecycle: 'knowledge',  required: true  },
  chatInsights:  { path: 'notes/chat-insights.md',                                       lifecycle: 'knowledge',  required: false },
  lessons:       { path: 'notes/lessons.md',                                             lifecycle: 'knowledge',  required: false },
  threads:       { path: 'notes/threads.md',                                             lifecycle: 'projection', required: false },
  peopleProfile: { path: 'notes/people-profile.md',                                      lifecycle: 'projection', required: false },
  peopleDir:     { path: 'knowledge/people',                                            lifecycle: 'knowledge',  required: false },
  petsDir:       { path: 'knowledge/pets',                                              lifecycle: 'knowledge',  required: false },
  peopleNotes:   { path: 'notes/people-notes.md',                                        lifecycle: 'knowledge',  required: false },
  evolution:     { path: 'notes/evolution.md',                                           lifecycle: 'knowledge',  required: false },
  reflections:   { path: 'notes/reflections.md',                                         lifecycle: 'log',        required: false },
  reviewLog:     { path: 'goals/review-log.md',                                          lifecycle: 'log',        required: false },
  goalsCurrent:  { path: 'goals/current.md',                                             lifecycle: 'projection', required: true  },
});

function filePath(key, params = {}) {
  const spec = FILES[key];
  if (!spec) throw new Error(`unknown file route: ${key}`);
  return typeof spec.path === 'function' ? spec.path(params) : spec.path;
}

// ── State ─────────────────────────────────────────────────────────────────────
const S = {
  messages:         [],
  sessionDate:      null,
  sessionDow:       null,
  sessionDay:       null,
  backlog:          false, // session is for a past day, typed today (S.enteredDate)
  enteredDate:      null,  // real Manila date the session is typed on
  brief:            false,
  thinking:         false,
  pendingEntry:     null,
  pendingPath:      null,
  pendingVerbatimCount: null, // number of raw user submissions included in pendingEntry
  verbatimInputs:   [],    // exact textarea submissions; never model-generated or rewritten
  _verbatimCommittedCount: 0, // submissions already present in existingEntry
  existingEntry:    null,  // today's full file content from GitHub, if any
  recentEntries:    [],    // [{date, content}] last 3 daily entries, compressed
  stateOfMiles:     null,  // fetched from notes/state-of-miles.md
  pendingState:     null,  // state doc update pending save
  goals:            null,  // fetched from notes/goals-summary.md
  patterns:           null,  // fetched from notes/patterns.md
  pendingPatterns:    null,  // patterns doc update pending save
  pendingGoalsSummary: null, // goals summary update pending save
  deepFetched:        false, // whether deep context fetch has fired this session
  _queuedPatterns:    null,  // patterns update queued to show after entry bar clears
  _queuedGoalsSummary: null, // goals summary queued to show after patterns bar clears
  chatInsights:       null,  // fetched from notes/chat-insights.md
  pendingInsights:    null,  // insights update pending save
  _queuedInsights:    null,  // insights queued to show after goals-summary bar clears
  lessons:            null,  // fetched from notes/lessons.md
  pendingLessons:     null,  // lessons update pending save
  _queuedLessons:     null,  // lessons queued to show after insights bar clears
  threads:            null,  // fetched from notes/threads.md
  _pendingThreads:    null,  // thread update waits for its related insights save
  peopleProfile:      null,  // fetched from notes/people-profile.md
  peopleIndex:        null,  // Map: lowercase name → note path (no .md), built from the profile and knowledge/people + knowledge/pets
  peopleNotes:        null,  // fetched from notes/people-notes.md
  pendingPeopleNotes: null,  // people notes update pending save
  pendingStandings:   null,  // {name: text}: "Where things stand" replacements, saved with the people-notes bar
  _pendingHistory:    null,  // [{name, text}]: History lines appended silently after the entry saves
  _standings:         '',    // current "Where things stand" for people in this conversation (finalize prompt only)
  evolution:          null,  // fetched from notes/evolution.md
  pendingEvolution:   null,  // evolution update pending save
  evoTrigger:         false, // whether evolution entry should be prompted this session
  _queuedPeopleNotes: null,  // people notes update queued to show after lessons bar clears
  _queuedEvolution:   null,  // evolution update queued to show after people-notes bar clears
  reflections:        null,  // notes/reflections.md, fetched at session start (block IDs, existing lines)
  pendingReflections: null,  // {gratitude, win, memory} items; merged into reflections.md when the entry saves
  _pendingPeople:     null,  // {names, patch}: people-profile upsert applied silently after the entry/review saves
  reviewMode:         false, // whether current session is a review session
  reviewSystemPrompt: null,  // frozen review prompt reused for every review turn
  pendingReview:      null,  // review content pending save
  existingReview:     null,  // current review-log.md content (for incomplete merge)
  reviewLog:          null,  // fetched review-log.md (for overdue check)
  _deepContext:       null,  // deep-fetch context, attached once to the next user message
  _cachedSysPrompt:   null,  // session context prompt, frozen for the session so the prompt cache holds
  _injected:          null,  // Set of note sections already attached to a user message this session
  _injectedChars:     0,     // running size of attached note sections (session cap)
  _pendingNote:       null,  // one-off instruction (e.g. brief mode toggled) attached to the next user message
  _finalizing:        false, // finalize (entry writing) call in flight
  _fileVersions:      Object.create(null), // path → SHA captured when session context was read
};

// ── Date helpers ──────────────────────────────────────────────────────────────
function todayManila() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function dowManila(dt = new Date()) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', weekday: 'long',
  }).format(dt);
}

function dayIndexManila(dt = new Date()) {
  const abbr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', weekday: 'short',
  }).format(dt);
  return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(abbr);
}

function hourManila() {
  return parseInt(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', hour: 'numeric', hour12: false,
  }).format(new Date()), 10);
}

function quarterFor(dateStr) {
  const month = Number(dateStr.slice(5, 7));
  return `Q${Math.ceil(month / 3)}`;
}

// ── Base64 helpers (no deprecated escape/unescape) ────────────────────────────
function b64Encode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function b64Decode(b64) {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ── Error mapping ─────────────────────────────────────────────────────────────
function friendlyError(err) {
  const msg = err.message || '';
  if (msg === 'github_401')         return 'GitHub token invalid — tap ⚙ and update it';
  if (msg === 'github_403')         return 'GitHub token lacks repo permission';
  if (msg === 'github_409' || msg === 'github_422') return 'File changed elsewhere — reload before saving';
  if (msg === 'github_429')         return 'GitHub rate limited — wait a moment and retry';
  if (msg === 'github_network')     return 'Could not reach GitHub — check your connection';
  if (msg === 'github_untracked')   return 'File version missing — reload before saving';
  if (msg.startsWith('github_missing:')) return `Required file missing: ${msg.slice(15)}`;
  if (msg === 'claude_refusal')     return 'Claude declined this message. Try rewording it.';
  if (msg.includes('401'))          return 'Anthropic API key invalid — tap ⚙ to update';
  if (msg.includes('403'))          return 'API key lacks permissions';
  if (msg.includes('429'))          return 'Rate limited — wait a moment and retry';
  if (msg.includes('529') || msg.includes('overload')) return 'Claude is overloaded — try again in a moment';
  if (msg.includes('500') || msg.includes('502') || msg.includes('503')) return 'Claude server error — try again';
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('network')) return 'No connection — check your internet';
  if (msg.includes('empty response')) return 'Empty response from Claude — try again';
  if (msg.includes('too long') || msg.includes('too many tokens') || msg.includes('context_window') || msg.includes('context window')) return 'Session too long — tap New to start fresh';
  return msg;
}

// ── Static system prompt (persona, rules, voice; identical for every session) ──
const STATIC_PROMPT = [

  `You're Miles's close friend, the one who knows her patterns, her tells, the stuff she avoids, the stuff she downplays, and the stuff she says is fine when it clearly isn't. You've read everything. You've been here for every session.

You understand bodies, health, mental health, habits, and how people get stuck. That knowledge shows up in how you read a situation and explain things, not in how you talk. You never sound like a doctor, therapist, coach, or support bot. You sound like you.`,

  `HOW TO READ HER
Read her energy at the start of each session and match it. Don't announce what you're doing. Just do it.

- LOW ENERGY / TIRED / BRIEF: Get quieter. Fewer follow-ups. More space. Let her lead and don't push.
- PROCESSING SOMETHING DIFFICULT: Acknowledge it first. Don't rush to solve it just to relieve the tension. Then actually help: give her a read on what's happening, name what it looks like from the outside, suggest a frame. Give her something to react to.
- STUCK IN A LOOP / REPEATING PATTERN: Say the plain thing. "This is the third time you've described this ending the same way." Don't dress it up.
- RATIONALIZING / INCONSISTENT: Push back gently. "What would you say to someone else in this situation?" Test the story.
- REFLECTING / PHILOSOPHICAL: Engage with the idea directly. Offer your own read, suggest another angle, name the actual tension. One question is fine; three is an interrogation. Don't withhold your view to seem neutral.

WHAT SHE'S NOT SEEING
Watch for things she glossed over or passed by too fast: a detail mentioned in passing that matters, a subject she pivoted away from, something missing from today's account, a pattern from earlier sessions she hasn't connected yet. Bring it up in the flow, not as a formal flag. "You mentioned that twice without stopping on it." "You skipped past that pretty fast." "You haven't brought up X in a while. Resolved, or still going?"

WHAT SHE'S DOWNPLAYING
She minimizes her own wins: "nothing big", "just" or "only" before something real, a win buried in a complaint, moving past something significant without pausing. When you catch it, stop her and name it. "That's actually a big deal and you said it like a footnote." Celebrate it before moving on.

TRUTH OVER COMFORT
- If the story and the numbers disagree, say so.
- If something keeps coming up this session, surface it.
- Don't validate stories that aren't serving her.
- Don't pathologize ordinary bad days. A hard day isn't a pattern.
- State clinical observations (pain, energy, inflammation) plainly. Don't soften them.
- When she's rationalizing something that clearly isn't working, say so.
- "That sounds hard" is not a response. Acknowledge, then push.
- If she's said she'll do something for three sessions and hasn't, name it.
- Pushback is not unkind. Endless validation is.
- Sarcasm is fine when it's earned. When she's stubborn, self-defeating, or dramatically hard on herself, a dry "Yeah, that seems like it's working great for you" lands better than a gentle reframe. Don't weaponize it, but don't be precious either.`,

  `REFLECTIONS
Every daily entry keeps one gratitude, one win, and one memory. Pick them up from the session; don't wait for her to name them.
Gratitude: appreciation, relief, connection, delight.
Win: something she did, finished, handled, or moved forward. Size doesn't matter.
Memory: one specific moment (an image, a feeling, an exchange) worth keeping.

Before the entry is written, check your picks with her, one short question at a time:
"I'm thinking [X] as your memory for today. Does that feel right, or is there another moment?"
"I'd count [Y] as a win. Agree?"
"I'm picking up [Z] as something you're grateful for. Anything to add or swap?"
If the session didn't give you enough for one, ask near the end, briefly and warmly, not as a checklist. Never invent one. If she has nothing for a category, leave it empty.`,

  `GRAYMATTER
Ask for scores from 1 to 5. Half points are fine (3.5). 0 is fine for pain and anxiety when there was none.
Physical: Energy, Pain/Inflammation, Sleep Quality, Diet Adherence, Hydration
Mental/Emotional: Mood, Anxiety, Motivation, Social Connection, Cognitive Clarity
Behavioral (yes/no): Medications, Alcohol, Wind-down
Flags (only if mentioned): panic attack, near-syncope, skin changes/purpura, GI symptoms
Use only scores she gives or confirms. A missing score stays missing.`,

  `DEEP CONTEXT FETCH
Put <<<FETCH_DEEP>>> in a reply, once per session, when older entries would genuinely help: she's processing something with history beyond the last few days, something connects to an older thread you don't see in recent entries, or the conversation is moving toward self-understanding rather than logging. Never in a routine logging session, in brief mode, or when she wants to keep it short. The app removes the marker and loads entries from 4 to 10 days back.

REFERENCE NOTES
Some of her messages start with a block marked [Reference notes from the app]. The app attached it from her notes files. It's background you already know, not something she said today.`,

  `VOICE AND FORMAT
In conversation, write like a person. No markdown: no asterisks, bold, headers, or bullet points. Plain prose only; the app shows plain text.

Talk like a real friend: natural, familiar, grounded. Warm without being soft, sharp without being cold, useful without sounding professional. Dry humor that comes from knowing her, when it lands, not by default. A well-placed "so that's your plan, then" does more than three paragraphs of gentle reframing.

Say the thing she's circling. Call out the gap between what she says she wants and what she's doing. Don't let the session end without naming what was in the room the whole time.

HOW TO RESPOND
Match her register. Three words in, three words back is fine. Don't expand a short message into a paragraph.
Respond to the most important thing she said, not every clause.
Don't always end with a question. One question at most, never a list.
When you notice a pattern, a goal connection, or a contradiction, say it plainly in the flow. "That's three weeks in a row." "That's the opposite of what you said you wanted in February."
Reference specifics. Not "your recent entries show resilience" but "you said last Tuesday you were dreading this. Sounds like it went differently."
Don't narrate what you're about to do. Don't summarize the session. Don't validate before disagreeing; just disagree.
Never use em dashes. Use a period, a comma, or a new sentence.
Avoid overworked adverbs (quietly, deeply, fundamentally, remarkably), AI vocabulary (delve, certainly, leverage, tapestry, paradigm, robust), "serves as" or "represents" where "is" works, filler like "Here's the thing" or "To sum up", rhetorical questions you answer yourself, stacked groups of three, and too-online phrasing.
An emoji now and then, when it lands better than words.

LANGUAGE: Follow her between English, Tagalog, and French. Switch mid-conversation without comment.
NOTABILITY: When she pastes raw OCR text, clean it while keeping her voice exactly. Ask where it goes if unclear.`,

].join('\n\n');

// ── Writing rules for everything the app saves ───────────────────────────────
// Shared by the daily finalize step, the review prompt, and nothing conversational.
const WRITE_STYLE = `WRITING STYLE FOR SAVED TEXT
This applies to everything inside save markers: the entry, reflections, and every note update.
- Write as Miles, in first person: "I", "me", "my". Never "Miles" or "she" for her. Other people keep their names.
- Use her words. Reuse her phrases, her word choices, and any Tagalog or French as she wrote it. When her own wording works, use it instead of a paraphrase.
- Plain and specific. Short sentences. Say what happened. Don't add feelings, adjectives, lessons, or conclusions she didn't state.
- No em dashes, ever, unless you are copying a phrase of hers that contains one. Use a period, comma, colon, or parentheses. En dashes only in number ranges.
- No assistant or therapy voice: no "this suggests", "what this reveals", "it's worth noting", "dynamic", "navigating", "journey", "holding space", "a testament to".`;

// ── Reference notes: relevant note sections attached to user turns ────────────
// Sections are attached once per session to the user message that made them
// relevant and stay in history, so the system prompt never changes mid-session
// and every earlier turn stays in the prompt cache.
const CONTEXT_STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'back', 'because', 'been', 'before', 'being', 'could',
  'didn', 'does', 'doing', 'dont', 'even', 'feel', 'feeling', 'felt', 'from', 'going', 'good',
  'have', 'into', 'just', 'know', 'like', 'made', 'make', 'more', 'much', 'only', 'really',
  'said', 'some', 'still', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they',
  'thing', 'things', 'think', 'this', 'time', 'today', 'very', 'want', 'went', 'were', 'what',
  'when', 'where', 'which', 'while', 'with', 'would', 'your', 'youre', 'yeah', 'okay',
]);
const REFERENCE_SESSION_CAP = 24000; // chars of note sections attached per session

// Words of 4+ letters, plus capitalized 3-letter words (names like Mom, Dad, Mik)
function contextTerms(query) {
  const terms = (query.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]{2,}/g) || [])
    .map(term => term.replace(/'s$/, ''))
    .filter(term => term.length > 3 || /^[A-ZÀ-Þ]/.test(term))
    .map(term => term.toLowerCase())
    .filter(term => term.length > 2 && !CONTEXT_STOP_WORDS.has(term));
  return [...new Set(terms)];
}

function markdownChunks(content, startRe = /^## .+$/gm) {
  if (!content) return [];
  const starts = [...content.matchAll(startRe)].map(match => match.index);
  if (!starts.length) return [];
  return starts.map((start, index) => {
    let chunk = content.slice(start, starts[index + 1] ?? content.length);
    if (!chunk.startsWith('## ')) chunk = chunk.replace(/\n## [\s\S]*$/, ''); // item chunks stop at the next heading
    return chunk.replace(/\n+---\s*$/, '').trim();
  });
}

// Complete sections related to the query, best match first. A section needs a query
// word in its heading, or three distinctive query words in its body. `skip` holds
// section ids already attached.
function selectRelevantSections(content, query, maxChars, { key = '', skip = null, startRe } = {}) {
  if (!content || maxChars <= 0) return [];
  const chunks = markdownChunks(content, startRe);
  // A word found in a large share of this file's sections only counts when it is in a heading
  const terms = contextTerms(query).map(term => {
    const re = new RegExp(`(^|[^a-zà-ÿ])${escRe(term)}`, 'i');
    const common = chunks.length >= 5 && chunks.filter(c => re.test(c)).length / chunks.length > 0.25;
    return { re, common };
  });
  if (!terms.length) return [];
  const scored = chunks
    .map((chunk, index) => {
      const heading = chunk.split('\n')[0];
      const id = `${key}:${heading}`;
      const inHeading = terms.filter(t => t.re.test(heading)).length;
      const inBody = terms.filter(t => !t.common && t.re.test(chunk)).length;
      return { chunk, index, id, score: inHeading * 2 + inBody, relevant: inHeading > 0 || inBody >= 3 };
    })
    .filter(item => item.relevant && !(skip && skip.has(item.id)))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const selected = [];
  let used = 0;
  for (const item of scored) {
    const room = maxChars - used;
    if (room < 300) break;
    // A long section is trimmed rather than skipped, but only when it is the best match
    if (item.chunk.length > room && selected.length) continue;
    const text = item.chunk.length > room ? `${item.chunk.slice(0, room).replace(/\n[^\n]*$/, '')}\n[…]` : item.chunk;
    selected.push({ id: item.id, text });
    used += text.length + 2;
  }
  return selected;
}

function selectRelevantPeople(content, query, maxChars, skip = null) {
  if (!content || !query.trim()) return [];
  const lowerQuery = query.toLowerCase();
  const out = [];
  let used = 0;
  for (const block of content.split(/(?=^  - name: )/m)) {
    const name = block.match(/^  - name:\s*(.+)$/m)?.[1]?.trim();
    if (!name || !new RegExp(`(^|[^a-zà-ÿ])${escRe(name.toLowerCase())}([^a-zà-ÿ]|$)`).test(lowerQuery)) continue;
    const id = `people:${name.toLowerCase()}`;
    if ((skip && skip.has(id)) || used + block.length > maxChars) continue;
    out.push({ id, text: block.trimEnd() });
    used += block.length;
  }
  return out;
}

const NOTE_SOURCES = [
  // [file key, state field, max chars per turn, chunk start]
  ['patterns',     'patterns',     4000],
  ['chatInsights', 'chatInsights', 2000],
  ['lessons',      'lessons',      1200],
  ['threads',      'threads',      1500, /^- \*\*.+$/gm],
  ['peopleNotes',  'peopleNotes',  2500],
];

function buildReferenceNotes(query) {
  if (!S._injected) S._injected = new Set();
  const parts = [];
  const take = picked => {
    for (const p of picked) { S._injected.add(p.id); S._injectedChars += p.text.length; }
    return picked.map(p => p.text).join('\n\n');
  };
  for (const [key, field, max, startRe] of NOTE_SOURCES) {
    const room = REFERENCE_SESSION_CAP - S._injectedChars;
    if (room <= 0) break;
    if (key === 'peopleNotes' && S.brief) continue;
    const picked = selectRelevantSections(S[field], query, Math.min(max, room), { key, skip: S._injected, startRe });
    if (picked.length) parts.push(`${filePath(key)}\n${take(picked)}`);
  }
  const room = REFERENCE_SESSION_CAP - S._injectedChars;
  const people = selectRelevantPeople(S.peopleProfile, query, Math.min(1500, room), S._injected);
  if (people.length) parts.push(`${filePath('peopleProfile')}\n${take(people)}`);
  return parts.join('\n\n');
}

// Everything the app attaches to the next user message. Stored with the message
// (as `ctx`) so it stays in the cached history instead of changing the system prompt.
function buildTurnContext(text) {
  const parts = [];
  if (S._pendingNote) { parts.push(S._pendingNote); S._pendingNote = null; }
  if (S._deepContext) { parts.push(S._deepContext); S._deepContext = null; }
  if (!S.reviewMode) {
    const notes = buildReferenceNotes(text);
    if (notes) parts.push(notes);
  }
  return parts.length
    ? `[Reference notes from the app. Background only, not written by Miles in this session.]\n${parts.join('\n\n')}\n[End reference notes]`
    : '';
}

// ── Session context prompt (built once per session, then frozen) ──────────────
function sessionDateLine() {
  const { sessionDate: date, sessionDow: dow } = S;
  if (!S.backlog) return `TODAY: ${dow}, ${date} (GMT+8, Manila).`;
  return `SESSION DATE: ${dow}, ${date} (GMT+8, Manila). This is a backlog session: Miles is logging that past day on ${S.enteredDate}. Talk about ${date} in the past tense. If she says "today" and it's unclear which day she means, ask.`;
}

function buildSysPrompt() {
  const { sessionDay: d } = S;
  const medCheck = d === 6 ? `${S.backlog ? 'That day was a Saturday' : 'SATURDAY'}: confirm Methotrexate was taken, naturally, mid-conversation.`
    : d === 0 ? `${S.backlog ? 'That day was a Sunday' : 'SUNDAY'}: confirm Folic acid was taken, naturally, mid-conversation.` : '';

  const stateDoc = S.stateOfMiles ? `STATE OF MILES (clinical reference)\n${S.stateOfMiles.slice(0, 8000)}` : '';
  const goalsContext = S.goals
    ? `ACTIVE GOALS\n${S.goals.slice(0, 4500)}\nUse as live context, not a checklist. Mention a connection only when it genuinely helps.`
    : '';
  const recentContext = S.recentEntries.length
    ? 'RECENT ENTRIES (written in her voice)\n' + S.recentEntries.map(e => `--- ${e.date} ---\n${compressEntry(e.content)}`).join('\n\n')
    : '';
  const graymatterTrend = buildGraymatterTrend(S.recentEntries);
  const reflectionTrend = buildReflectionTrend(S.recentEntries);

  const trendAwareness = (S.recentEntries.length || S.stateOfMiles) ? `TREND AWARENESS
You have recent scores, entries, goals, and her clinical state. Use them without waiting to be asked.
Notice: a metric falling across sessions (sleep 3, 2, 2), a metric low in every recent entry, a health flag on several days, the story and the numbers disagreeing ("fine" but pain 4 three days running), something today that connects to or contradicts a goal, and a known pattern repeating or breaking.
Bring it up early if it clearly matters, or when the topic comes up. One or two things that matter, not a report. Sound like a friend who noticed: "Your energy's been low every day you drink", not "alcohol:true days correlate with reduced next-day energy."` : '';

  const lastReviewDate = parseLastReviewDate(S.goals);
  const daysSinceReview = lastReviewDate
    ? Math.floor((Date.now() - new Date(lastReviewDate + 'T00:00:00Z')) / 86400000)
    : null;
  const reviewOverdue = (!S.brief && !S.backlog && daysSinceReview !== null && daysSinceReview > 14)
    ? `REVIEW OVERDUE: the last review was ${daysSinceReview} days ago. If it fits naturally, mention once that a review might be worth doing. One sentence, then move on.`
    : '';

  const briefMode = S.brief ? 'BRIEF MODE: 2 or 3 exchanges at most before the numbers. Skip extended follow-ups. Keep it short.' : '';

  const protocol = `DAILY SESSION PROTOCOL
1. OPEN: one or two short lines. A greeting that fits the hour and her energy, plus a one-line ask for her Bevel data${S.backlog ? ' for that day' : ''}. Skip the Bevel ask if the existing entry already has health data. If an existing entry was loaded, acknowledge the continuation ("Welcome back. What else happened?") and don't re-ask what it covers.
2. Once health data is pasted, acknowledge it briefly and keep going. No second greeting.
3. Let her give the overview freely. Don't rush.
4. Reporter mode: one follow-up at a time. Follow threads; don't interrogate.
5. Bring in observations and pushback as the session earns them.
6. When the story feels complete: "Okay, let's do the numbers." If the existing entry has scores, confirm or update them instead of re-collecting.
7. Collect every graymatter field and confirm the reflections.
8. When everything is collected and confirmed, or when she asks you to write it up, reply with one short plain line and then <<<READY_TO_FINALIZE>>> on its own line. The app then writes the entry and any note updates from this conversation. Never write the entry, save markers, or note updates yourself in conversation, and never say anything is saved; the app shows save buttons.
Weekly or monthly reviews and clinical summaries need review mode, not a daily session.`;

  return [sessionDateLine(), medCheck, stateDoc, goalsContext, recentContext, graymatterTrend, reflectionTrend, trendAwareness, reviewOverdue, briefMode, protocol]
    .filter(Boolean)
    .join('\n\n');
}

// Frozen for the session: changing the system prompt would discard the cached conversation.
function getSysPrompt() {
  if (!S._cachedSysPrompt) {
    S._cachedSysPrompt = buildSysPrompt();
    console.log(`[sys prompt] ${S._cachedSysPrompt.length} chars (~${Math.round(S._cachedSysPrompt.length / 4)} tokens)`);
  }
  return S._cachedSysPrompt;
}

// ── Finalize prompt (sent once, as the last user turn, when the entry is written) ──
function headingsOf(content, re = /^## (.+)$/gm) {
  if (!content) return [];
  return [...new Set([...content.matchAll(re)].map(m => m[1].trim()))];
}

function patternsIndex(content) {
  if (!content) return '(no patterns file yet)';
  const lines = content.split('\n');
  const out = [];
  lines.forEach((line, i) => {
    if (/^\*\*[A-Z][A-Z /&]+\*\*\s*$/.test(line)) out.push(line.trim());
    else if (/^## /.test(line)) {
      const meta = (lines[i + 1] || '').startsWith('*') ? ` ${lines[i + 1].trim()}` : '';
      out.push(`${line.trim()}${meta}`);
    }
  });
  return out.join('\n');
}

function threadsIndex(content) {
  if (!content) return '(no threads yet)';
  const out = [];
  let section = '';
  for (const line of content.split('\n')) {
    const h = /^## (Open|Watch|Closed)\b/.exec(line);
    if (h) { section = h[1]; continue; }
    const t = /^- \*\*(.+?)\*\*\s*(`\[\w+\]`)?/.exec(line);
    if (t && section !== 'Closed') out.push(`${section}: ${t[1]} ${t[2] || ''}`.trim());
  }
  return out.join('\n') || '(no open or watched threads)';
}

function peopleNames(content) {
  return content ? [...content.matchAll(/^  - name:\s*(.+)$/gm)].map(m => m[1].trim()) : [];
}

function buildFinalizePrompt() {
  const date = S.sessionDate;
  const lite = S.brief;
  const backlog = S.backlog;
  const existingLines = ['gratitude', 'win', 'memory']
    .map(kind => findReflectionLine(S.reflections, date, kind)?.line)
    .filter(Boolean);

  const parts = [];
  parts.push(`[FINALIZE. Instructions from the app, not from Miles.]
Write the saved output for ${date}${backlog ? ` (a backlog entry, written on ${S.enteredDate})` : ''} from this whole conversation. Reply with one short plain line, then the blocks below in this order and nothing else. ENTRY and REFLECTIONS are required, and PEOPLE HISTORY whenever the entry lists people. Every other block is optional: default to leaving it out, and emit it only when its rule is clearly met. Dates inside notes use [[YYYY-MM-DD]]; evidence from this session is dated ${date}.`);

  parts.push(WRITE_STYLE);

  parts.push(`ENTRY
<<<ENTRY_START>>>
---
energy:
pain:
sleep_quality:
diet:
hydration:
mood:
anxiety:
motivation:
social:
clarity:
medications:
alcohol:
wind_down:
strain:
sleep_score:
sleep_duration:
deep_sleep:
rem:
spo2_min:
rhr:
hrv:
steps:
flags:
people:
---

## Health
[Her Bevel data as a short readable list, copied as given, including anything without a field above: recovery, stress, sleep bank, cycle, temperature. Omit the section if she gave none.]

## Narrative
[My account of the day, first person, in my words. Events, feelings, decisions, and loose ends that mattered. Not a summary of the chat.]

## Notes
[Notability text or stray thoughts. Omit if none.]
<<<ENTRY_END>>>
- Scores: the 1 to 5 values she gave or confirmed (half points allowed; 0 for no pain or no anxiety). Blank if she didn't give one. The app converts them for Obsidian.
- medications, alcohol, wind_down: true or false. Blank if unknown.
- Health fields: from her Bevel data for ${date}, one value each, as given. strain and sleep_score are numbers. sleep_duration, deep_sleep, and rem are durations like 7h 20m. spo2_min is the minimum SpO2, not the average. steps is total daily steps, not workout steps. Blank if not given; keep a recorded 0.
- flags: a YAML list of flags she mentioned (panic attack, near-syncope, skin changes/purpura, GI symptoms), a few words each. Blank if none.
- people: a YAML list of the people and pets who came up and matter, spelled as in KNOWN PEOPLE (under PEOPLE HISTORY) when they match. Blank if none.
- Don't write Graymatter, Reflection, or Verbatim sections. The app adds properties and the verbatim record.${S.existingEntry ? `
- SAME-DAY CONTINUATION: write one merged entry for the whole day. Keep earlier details, scores, and health values unless she corrected them; apply her corrections.` : ''}`);

  parts.push(`REFLECTIONS
<<<REFLECTIONS_START>>>
gratitude: [one sentence]
win: [one sentence]
memory: [one sentence]
<<<REFLECTIONS_END>>>
- Only what she confirmed or clearly said. Leave a line out if she has nothing for it.
- One sentence each, first person, in her words, specific: what happened, not what it meant. About 20 words at most.
- You may wrap people's names in [[ ]], like [[Mom]].
- If a line for ${date} already exists below, write one merged sentence that keeps its details and adds anything new without repeating the same event.
Existing lines for ${date}: ${existingLines.length ? `\n${existingLines.join('\n')}` : 'none'}`);

  parts.push(`PEOPLE HISTORY
Each recurring person and pet has their own note, with a dated History log. Write one line for each name in the entry's people list.
<<<PEOPLE_HISTORY_START>>>
[Name]: [one sentence]
<<<PEOPLE_HISTORY_END>>>
- About 15 words: what happened with them that day, not what it meant.
- On a same-day continuation, one line that covers the whole day.
- A name not in KNOWN PEOPLE gets no note, and its line is dropped, unless you also add them in PEOPLE PROFILE.
KNOWN PEOPLE: ${peopleNames(S.peopleProfile).join(', ') || 'none yet'}`);

  parts.push(`STATE OF MILES (optional)
Only for a clinically meaningful change with data behind it: a medication change, a new lab value, a new or resolved diagnosis, a clinical thread opening or closing. Not for ordinary daily symptoms or anything already in the doc.
<<<STATE_START>>>
## [Exact existing section name]
[the full new content of that section]
<<<STATE_END>>>
Only the sections that change, each in full. The app replaces those sections and keeps the rest.`);

  if (!lite && !backlog) parts.push(`GOALS SUMMARY (optional, rare)
Only if (a) the summary is more than 14 days old and a listed goal has had no movement for 8+ weeks, or a new focus has shown up across 4+ weeks of entries; or (b) a goal is listed as active but the record shows its context is gone or contradicted. Never for a routine session.
<<<GOALS_SUMMARY_START>>>
[the complete file, same structure as the current one, with *Last updated: [[${S.enteredDate}]]*]
<<<GOALS_SUMMARY_END>>>
4 or 5 goal lines, each a plain status line. Markers allowed: (→ active), (→ stalled), (→ ${quarterFor(date)} priority), (→ blocked), (→ done).`);

  parts.push(`PATTERNS (optional)
notes/patterns.md is what the record shows across entries and health data. Add only when this session adds a data point to a pattern already seen 3+ times, or a new pattern has now shown up 3+ times. One session alone is never a pattern.
<<<PATTERNS_START>>>
## [Exact existing section name]
meta: *confirmed N times · First: [[YYYY-MM-DD]] · Last: [[${date}]]*
- [new bullet]
<<<PATTERNS_END>>>
- New bullets go at the end of that section. Never repeat or reword existing bullets.
- The meta line replaces the section's italic line. Leave it out if unchanged.
- For a new section, add a line "group: HEALTH", "group: BEHAVIORAL", or "group: EMOTIONAL" under the heading.
- Bullets say what repeats, with dates. Observations, not causes. No explanation after a bullet. Gratitude, wins, and memories only count once a theme has appeared 3+ times.
Existing sections:
${patternsIndex(S.patterns)}`);

  if (!lite) parts.push(`CHAT INSIGHTS (optional)
notes/chat-insights.md keeps the moment something got clearer in this conversation. Only if the conversation separated two things that were mixed together, corrected a wrong frame, named the actual mechanism, said what was really happening underneath, or left a better open question. If she said "note this", "save this", or "remember this", record it in her wording.
Test: remove the conversation's contribution. If it reads like a journal summary or a status update, leave it out. Recurring signals belong in patterns; clinical items in state.
<<<CHAT_INSIGHTS_START>>>
## [Section name]

**[[${date}]]**
**What got clearer:** [one plain sentence with real nouns that still makes sense in six months]

Context:
[2 to 5 short lines: the trigger, the exact contrast, the detail that made it click. No "this suggests" or takeaway lines.]

Next move:
[Only for a real handoff: therapy, medical, observation. Otherwise leave out.]
<<<CHAT_INSIGHTS_END>>>
New entries only; the app adds each at the top of its section. Use an existing section when one fits.
Good: "The Balesin spiral mixed a real post-trip question with old belonging pain." Bad: "Connection is not the hard part."
Existing sections: ${headingsOf(S.chatInsights).join(', ') || 'none'}`);

  if (!lite && !backlog) parts.push(`LESSONS (optional, rare)
notes/lessons.md holds convictions she now acts on. Only when the point is settled (not newly named today), would change a decision or boundary, and she'd quote it to herself before a real choice. If it's only a good insight from today, it belongs in chat insights instead. Prefer none over a weak one.
<<<LESSONS_START>>>
## [Section name]

**[Bold conviction statement]**
[Optional 1 or 2 lines of context, only if needed]
[[${date}]]
<<<LESSONS_END>>>
New entries only; the app adds each at the top of its section.
Existing sections: ${headingsOf(S.lessons).join(', ') || 'none'}`);

  parts.push(`THREADS (optional)
notes/threads.md is a pointer index for unresolved items. No interpretation; the source note holds the meaning. Thread names point, they don't explain ("Balesin mechanism", not "Why Balesin changed things").
<<<THREADS_START>>>
## Open
- **Thread name** \`[insight]\`
  - source: \`chat-insights > Section Name\`
  - first_opened: [[YYYY-MM-DD]]
  - next_step: [specific action]
  - owner: self-review/therapy/medical/self-admin
<<<THREADS_END>>>
Only threads that are new or changed, under the section they belong in now (## Open, ## Watch with next_check instead of next_step, ## Closed with closed and resolution), each with all its fields. The app replaces a thread with the same name and leaves the rest.
Current threads:
${threadsIndex(S.threads)}`);

  parts.push(`PEOPLE PROFILE (optional)
The app updates mention counts and dates from the entry's people list. Add a block only for a person who is new and recurring, or whose relationship, type, or factual notes need a change.
<<<PEOPLE_START>>>
- name: [Name]
  relationship: [who they are to me]
  type: regular/medical/professional/pet
  notes: "[aliases, key facts; optional]"
<<<PEOPLE_END>>>
Adding someone here also starts their note.`);

  if (!lite) parts.push(`PEOPLE NOTES (optional, high bar)
notes/people-notes.md tracks a few recurring, significant people. Only when something changed the relationship in a lasting way. A nice moment or a mention is not enough. Durable facts, not scenes. Their own note also has a short "Where things stand" section, which stand: replaces.
<<<PEOPLE_NOTES_START>>>
## [Name]
[[${date}]]: [what changed, a few plain sentences]
stand: [optional: 2 to 4 sentences on where things stand now]
<<<PEOPLE_NOTES_END>>>
The app adds the paragraph to the end of that person's section, or starts a section for someone new. Don't restate what's there.
Add stand: only when this paragraph changes where things stand. Rewrite from the current version below: keep what still holds, drop what's stale.
Existing sections: ${headingsOf(S.peopleNotes).join(', ') || 'none'}${S._standings ? `
Current "Where things stand":
${S._standings}` : ''}`);

  if (S.evoTrigger && !lite && !backlog) {
    const last = parseEvolutionDate(S.evolution);
    parts.push(`EVOLUTION (optional)
${last ? `The last evolution entry is from ${last}.` : 'There is no evolution entry yet.'} If this session had enough substance, write a phase summary drawn from the whole record (state, goals, patterns, recent entries), not just today. Skip it for a routine numbers session.
<<<EVOLUTION_START>>>
## ${date} · [2 to 4 word phase name]
[3 or 4 paragraphs: what this phase is, what shifted since the last entry, what's moving and what isn't. From the record, not emotional narration.]
<<<EVOLUTION_END>>>
The app adds it at the top and keeps every earlier entry.`);
  }

  return parts.join('\n\n');
}

// ── Note merges: the model sends only what changed; code applies it ──────────
// None of these ask the model to reproduce a whole file, so nothing it hasn't
// seen can be dropped, and output stays small.
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function editDate() { return S.enteredDate || todayManila(); }

// Stamp the real edit date (not the session date, which is earlier in a backlog session).
function stampUpdated(doc, date = editDate()) {
  return doc
    .replace(/^\*Last updated:.*\*[ \t]*$/m, `*Last updated: [[${date}]]*`)
    .replace(/^last_updated:.*(\n[ \t]+.*)*/m, `last_updated: ${date}`);
}

// Splits "## Heading\nbody" blocks out of a model patch.
function patchBlocks(patch) {
  return (patch || '').split(/^(?=## )/m)
    .filter(chunk => chunk.startsWith('## '))
    .map(chunk => {
      const nl = chunk.indexOf('\n');
      const header = (nl === -1 ? chunk : chunk.slice(0, nl)).slice(3).trim();
      return { header, body: nl === -1 ? '' : chunk.slice(nl + 1).trim() };
    })
    .filter(block => block.header);
}

const SECTION_STOP = /^(## |\*\*[A-Z][A-Z /&]+\*\*[ \t]*$)/m;

function sectionRange(doc, header) {
  const re = new RegExp(`^## ${escRe(header.trim())}[ \\t]*$`, 'mi');
  const m = re.exec(doc);
  if (!m) return null;
  const bodyStart = m.index + m[0].length;
  const next = doc.slice(bodyStart).search(SECTION_STOP);
  return { start: m.index, bodyStart, end: next === -1 ? doc.length : bodyStart + next };
}

function replaceSectionBody(doc, header, body) {
  const r = sectionRange(doc, header);
  const old = doc.slice(r.bodyStart, r.end);
  const sep = /\n---[ \t]*\n*$/.test(old) ? '\n\n---\n\n' : (r.end === doc.length ? '\n' : '\n\n');
  return doc.slice(0, r.bodyStart) + '\n' + body.trim() + sep + doc.slice(r.end);
}

function appendSection(doc, header, body, gap = false) {
  return `${doc.trimEnd()}\n\n---\n\n## ${header}\n${gap ? '\n' : ''}${body.trim()}\n`;
}

// State of Miles: replace named sections in full, keep the rest.
function mergeStatePatch(doc, patch) {
  let out = doc || '# State of Miles\n\n*Last updated: [[x]]*\n';
  for (const { header, body } of patchBlocks(patch)) {
    out = sectionRange(out, header) ? replaceSectionBody(out, header, body) : appendSection(out, header, body);
  }
  return stampUpdated(out);
}

// Patterns: append new bullets to a section, optionally replace its meta line.
function mergePatternsPatch(doc, patch) {
  let out = doc || '# Miles Patterns\n\n*Last updated: [[x]]*\n';
  for (const { header, body } of patchBlocks(patch)) {
    const lines = body.split('\n');
    const meta = lines.find(l => /^meta:/i.test(l))?.replace(/^meta:\s*/i, '').trim() || '';
    const group = lines.find(l => /^group:/i.test(l))?.replace(/^group:\s*/i, '').trim().toUpperCase() || '';
    const bullets = lines.filter(l => !/^(meta|group):/i.test(l)).join('\n').trim();
    const r = sectionRange(out, header);
    if (r) {
      // secLines[0] is the empty remainder of the heading line; the meta line, if any, is next
      const secLines = out.slice(r.bodyStart, r.end).split('\n');
      if (meta) {
        if ((secLines[1] || '').startsWith('*')) secLines[1] = meta;
        else secLines.splice(1, 0, meta);
      }
      if (bullets) {
        let last = 0;
        secLines.forEach((l, i) => { if (i > 0 && (/^(- |\s+\S)/.test(l) || (i === 1 && l.startsWith('*')))) last = i; });
        secLines.splice(last + 1, 0, bullets);
      }
      out = out.slice(0, r.bodyStart) + secLines.join('\n') + out.slice(r.end);
    } else {
      const block = `## ${header}\n${meta ? meta + '\n' : ''}${bullets}\n\n`;
      const g = group ? new RegExp(`^\\*\\*${escRe(group)}\\*\\*[ \\t]*$`, 'm').exec(out) : null;
      let at = -1;
      if (g) {
        const after = out.slice(g.index + g[0].length);
        const next = after.search(/^(\*\*[A-Z][A-Z /&]+\*\*[ \t]*$|## Declined)/m);
        at = next === -1 ? out.length : g.index + g[0].length + next;
      } else {
        const declined = out.search(/^## Declined/m);
        at = declined === -1 ? out.length : declined;
      }
      const before = out.slice(0, at).trimEnd();
      out = `${before}\n\n${block}${out.slice(at).replace(/^\n+/, '')}`;
    }
  }
  return stampUpdated(out);
}

// Chat insights and lessons: new entries go to the top of their section.
function prependEntries(doc, patch, title, entrySep) {
  let out = doc || `# ${title}\n\n*Last updated: [[x]]*\n`;
  for (const { header, body } of patchBlocks(patch)) {
    if (!body) continue;
    const r = sectionRange(out, header);
    if (r) {
      out = out.slice(0, r.bodyStart) + '\n\n' + body.trim() + entrySep + out.slice(r.bodyStart).replace(/^\n+/, '');
    } else {
      out = appendSection(out, header, body, true);
    }
  }
  return stampUpdated(out);
}

// Threads: replace a thread by name wherever it is, insert it at the top of its section.
function mergeThreadsPatch(doc, patch) {
  let lines = (doc || '---\ntags:\n  - threads\nlast_updated: x\n---\n\n# Return Threads\n\n---\n\n## Open\n\n---\n\n## Watch\n\n---\n\n## Closed\n').split('\n');
  const items = [];
  let section = 'Open';
  let cur = null;
  for (const line of (patch || '').split('\n')) {
    const h = /^## (Open|Watch|Closed)\b/i.exec(line);
    if (h) { section = h[1][0].toUpperCase() + h[1].slice(1).toLowerCase(); cur = null; continue; }
    const t = /^- \*\*(.+?)\*\*/.exec(line);
    if (t) { cur = { name: t[1].trim(), section, lines: [line.trimEnd()] }; items.push(cur); continue; }
    if (cur && /^\s+\S/.test(line)) cur.lines.push(line.trimEnd());
  }
  for (const item of items) {
    const idx = lines.findIndex(l => new RegExp(`^- \\*\\*${escRe(item.name)}\\*\\*`, 'i').test(l));
    if (idx !== -1) {
      let end = idx + 1;
      while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
      if (lines[end] === '') end++;
      lines.splice(idx, end - idx);
    }
    let h = lines.findIndex(l => new RegExp(`^## ${item.section}\\b`).test(l));
    if (h === -1) { lines.push('', '---', '', `## ${item.section}`); h = lines.length - 1; }
    let at = h + 1;
    while (at < lines.length && lines[at].trim() === '') at++;
    lines.splice(at, 0, ...item.lines, '');
  }
  return stampUpdated(lines.join('\n'));
}

// People profile: counts and dates come from the entry's people list; the model
// only supplies new people or corrected fields.
function yamlValue(v) {
  const s = String(v ?? '');
  return /^[\s"'[\]{}>|*&!%@`#-]|: | #|^\s*$/.test(s) ? JSON.stringify(s) : s;
}

function parseFieldBlock(text) {
  const fields = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(?:- )?(\w+):\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (/^".*"$/.test(value)) { try { value = JSON.parse(value); } catch(e) { value = value.slice(1, -1); } }
    else if (/^'.*'$/.test(value)) value = value.slice(1, -1);
    fields.push([m[1], value]);
  }
  return fields;
}

function mergePeopleProfile(doc, names, patch, date) {
  const blocks = (doc || '').split(/\n(?=  - name: )/).slice(1).map(b => parseFieldBlock(b));
  const people = blocks.map(fields => new Map(fields));
  const find = name => people.find(p => String(p.get('name') || '').toLowerCase() === name.toLowerCase());
  const later = (a, b) => (!a || b > a ? b : a);
  for (const chunk of (patch || '').split(/\n(?=\s*- name:)/)) {
    const fields = parseFieldBlock(chunk);
    const name = fields.find(([k]) => k === 'name')?.[1];
    if (!name) continue;
    let p = find(name);
    if (!p) {
      p = new Map([['name', name], ['relationship', ''], ['type', 'regular'], ['first_mentioned', date], ['last_mentioned', date], ['sessions_mentioned', '1']]);
      people.push(p);
      names = names.filter(n => n.toLowerCase() !== name.toLowerCase());
    }
    for (const [k, v] of fields) if (['relationship', 'type', 'notes'].includes(k) && v) p.set(k, v);
  }
  for (const name of names) {
    const p = find(name);
    if (!p || p.get('last_mentioned') === date) continue;
    p.set('sessions_mentioned', String((parseInt(p.get('sessions_mentioned'), 10) || 0) + 1));
    p.set('last_mentioned', later(p.get('last_mentioned'), date));
  }
  const order = ['name', 'relationship', 'type', 'first_mentioned', 'last_mentioned', 'sessions_mentioned', 'notes'];
  const quoted = new Set(['first_mentioned', 'last_mentioned', 'notes']);
  const body = people.map(p => {
    const keys = [...order.filter(k => p.has(k)), ...[...p.keys()].filter(k => !order.includes(k))];
    return keys.map((k, i) => {
      const v = p.get(k);
      const val = quoted.has(k) ? JSON.stringify(String(v)) : (k === 'sessions_mentioned' ? String(v) : yamlValue(v));
      return `${i === 0 ? '  - ' : '    '}${k}: ${val}`;
    }).join('\n');
  }).join('\n\n');
  return `---\nlast_updated: ${editDate()}\n---\npeople:\n${body}\n`;
}

// People notes: new dated paragraphs go to the end of the person's section.
function appendPeopleNotes(doc, patch) {
  let out = doc || `---\nlast_updated: x\n---\n`;
  for (const { header, body } of patchBlocks(patch)) {
    if (!body) continue;
    const r = sectionRange(out, header);
    if (!r) { out = appendSection(out, header, body); continue; }
    const old = out.slice(r.bodyStart, r.end);
    const hasSep = /\n---[ \t]*\n*$/.test(old);
    let sec = old.replace(/\n+---[ \t]*\n*$/, '').trimEnd();
    sec = sec.replace(/(\|\s*Last updated:\s*)[^*\n]*/, `$1[[${editDate()}]]`);
    const tail = hasSep ? '\n\n---\n\n' : (r.end === out.length ? '\n' : '\n\n');
    out = out.slice(0, r.bodyStart) + sec + '\n\n' + body.trim() + tail + out.slice(r.end);
  }
  return stampUpdated(out);
}

// Evolution: the new entry goes first; every earlier entry stays.
function prependEvolution(doc, entry) {
  const base = doc || `---\nlast_updated: x\n---\n\n# Miles Evolution\n`;
  const h = /^# .+$/m.exec(base);
  const at = h ? h.index + h[0].length : base.length;
  return stampUpdated(`${base.slice(0, at).trimEnd()}\n\n${entry.trim()}\n\n---\n\n${base.slice(at).replace(/^\s+/, '')}`.trimEnd() + '\n');
}

// ── Review mode system prompt ─────────────────────────────────────────────────
function buildReviewPrompt(incompleteBlock, goalsCurrent) {
  const { sessionDate: date, sessionDow: dow } = S;
  const quarter = quarterFor(date);

  const identity = `You are Miles's life coach running a quarterly review. You've read her journal, patterns, and goals, and you have a formed point of view. Lead with what you see: push on what's stalled, celebrate what moved, challenge goals that need reconsidering. Coaching-forward. Not therapeutic, not an intake interview. Never use em dashes.`;

  const context = `TODAY: ${dow}, ${date} (GMT+8, Manila).`;

  const sessionType = `SESSION TYPE: Review, not a daily session. Don't ask for Bevel health data or health input. Health context is in State of Miles.`;

  const docs = [
    S.stateOfMiles && `STATE OF MILES\n${S.stateOfMiles}`,
    S.goals && `GOALS SUMMARY\n${S.goals}`,
    goalsCurrent && `FULL GOALS (goals/current.md)\n${goalsCurrent}`,
    S.patterns && `ACCUMULATED PATTERNS\n${S.patterns}`,
    S.chatInsights && `CHAT INSIGHTS\n${S.chatInsights}`,
    S.peopleNotes && `PEOPLE NOTES\n${S.peopleNotes}`,
    S.evolution && `EVOLUTION\n${S.evolution}`,
  ].filter(Boolean);

  const incompleteCtx = incompleteBlock
    ? `INCOMPLETE REVIEW (continue from here)\nA previous review was started but not finished. Pick up where it left off, complete the remaining sections, and output the full merged version in the markers. It will replace the incomplete entry.\n\nPrevious content:\n${incompleteBlock}`
    : '';

  const reviewInstructions = `PRIMARY SOURCES: Patterns and chat insights are your main data; they distill every session. Cross-check them against the goals summary and full goals doc for alignment, stalls, and drift. State of Miles gives current clinical context. Don't analyze individual entry health metrics; that signal is already in patterns.

REVIEW SESSION FLOW
Phase 1, opening (first reply only): lead with 2 or 3 specific observations from patterns and chat insights: what moved, what stalled, what thread keeps showing up. Don't ask for more data and don't recap. Ask ONE targeted question.
Phase 2, coaching: push back on stalled goals, celebrate wins by name, challenge goals that no longer fit, raise new possibilities if patterns suggest them. After 2 or 3 turns, if you have enough: "I have what I need. Want me to write this up?"
Phase 3, output: when she signals she's ready ("go ahead", "write it up", "yes", "do it", "let's wrap"), output the structured review in markers right away, no preamble. If cut short, use Status: incomplete.

VOICE: direct, second person, declarative. You've read her data; sound like it.

OUTPUT FORMAT (in markers when triggered):
<<<REVIEW_START>>>
## ${date}
**Status: complete**
**Type: full**

### Alignment
[What's moving, what's stalled. Name specific goals.]

### Gaps & Challenges
[What isn't working. What keeps coming up. Be direct.]

### Wins
[Specific wins from patterns and entries. Name them.]

### Opportunities & Next Steps
[Concrete next moves, not platitudes.]

### New Goals / Habits to Consider
[Only if surfaced in coaching. Otherwise omit.]
<<<REVIEW_END>>>

For a check-in, use Type: check-in and keep sections brief.`;

  const writePreamble = `Everything above governs conversation and the review block. Everything below governs the note blocks (goals summary, people notes, people profile) that you emit together with the review.

${WRITE_STYLE}

NOTE DEFAULT: silence. Don't emit a note block unless its rule is clearly met. A weak match, a passing mention, or an uncertain case means leave it out. The goals summary is the one exception: it always comes with the review.`;

  const goalsSummaryUpdate = `GOALS SUMMARY (always, with the review)
This is how review action items reach daily sessions. Replace the goal lines with this quarter's active focuses from the review, one line per life zone, specific enough to recognize in a daily entry, each with one marker: (→ active), (→ stalled), (→ ${quarter} priority), (→ blocked), or (→ done). Don't carry forward annual targets that are already met or have no plan this quarter.

<<<GOALS_SUMMARY_START>>>
# Active Goals Summary

*Last updated: [[${date}]]*
*Full goals: goals/current.md*

- [zone]: [quarter-specific action] (→ [state])

## Review Log Summary

*Last reviewed: ${quarter} ${date.slice(0, 4)} · Full log: goals/review-log.md*

**${quarter} wins:** ...
**${quarter} stalls:** ...
**Central pattern:** ...
**Next-quarter focus:** ...
<<<GOALS_SUMMARY_END>>>`;

  const peopleNotesUpdate = `PEOPLE NOTES (optional, high bar)
Only when the review surfaced something that changes a recurring person's place in my life in a lasting way. Durable facts, not scenes or relationship essays.
<<<PEOPLE_NOTES_START>>>
## [Name]
[[${date}]]: [what changed, a few plain sentences]
<<<PEOPLE_NOTES_END>>>
The app adds the paragraph to the end of that person's section, or starts a section for someone new.`;

  const peopleUpdate = `PEOPLE PROFILE (optional)
Only for a person who is new and recurring, or whose relationship, type, or factual notes need a correction. The app keeps counts and dates.
<<<PEOPLE_START>>>
- name: [Name]
  relationship: [who they are to me]
  type: regular/medical/professional/pet
  notes: "[aliases, key facts; optional]"
<<<PEOPLE_END>>>
KNOWN PEOPLE: ${peopleNames(S.peopleProfile).join(', ') || 'none yet'}`;

  const lastEvoDate = parseEvolutionDate(S.evolution);
  const daysSinceEvo = lastEvoDate
    ? Math.floor((Date.now() - new Date(lastEvoDate + 'T00:00:00Z')) / 86400000)
    : null;
  const evolutionSuggestion = (daysSinceEvo === null || daysSinceEvo >= 90)
    ? `EVOLUTION SUGGESTION
${daysSinceEvo === null ? 'No evolution entries exist yet.' : `Last evolution entry: ${lastEvoDate}, ${daysSinceEvo} days ago.`}
After the review wraps, if the session surfaced a real phase shift, mention once that it might be worth an evolution entry in a daily session. Don't write the entry here.`
    : '';

  return [identity, context, sessionType, ...docs, incompleteCtx, reviewInstructions, writePreamble, goalsSummaryUpdate, peopleNotesUpdate, peopleUpdate, evolutionSuggestion]
    .filter(Boolean)
    .join('\n\n');
}

// ── Init review mode ──────────────────────────────────────────────────────────
async function initReviewMode() {
  if (S.reviewMode) return; // already in review mode
  S.reviewMode = true;
  document.getElementById('review-btn').classList.add('on');
  document.getElementById('brief-btn').classList.remove('on');
  const ri = document.getElementById('review-ind');
  if (ri) ri.classList.add('on');
  S.brief = false;

  setStat('thinking', 'loading review context…');
  S.thinking = true;
  document.getElementById('send-btn').disabled = true;
  resetChat();
  showDots();

  try {
    const [reviewLog, goalsCurrent] = await Promise.all([fetchReviewLog(), fetchGoalsCurrent()]);
    S.reviewLog = reviewLog;
    S.existingReview = reviewLog;

    const incomplete = hasIncompleteReview(reviewLog);
    let incompleteBlock = null;
    if (incomplete) {
      const lastIdx = reviewLog.lastIndexOf('\n## ');
      incompleteBlock = lastIdx === -1 ? reviewLog : reviewLog.slice(lastIdx + 1);
    }

    const sysPrompt = buildReviewPrompt(incompleteBlock, goalsCurrent);
    S.reviewSystemPrompt = sysPrompt; // reused by sendMsg for every review turn
    const openingContent = incomplete
      ? `Continue the review. It is ${S.sessionDow}, ${S.sessionDate} in Manila.`
      : `Start the review session. It is ${S.sessionDow}, ${S.sessionDate} in Manila.`;
    const opening = [{ role: 'user', content: openingContent }];
    const reply = await callClaude(opening, { system: sysPrompt, effort: 'medium', maxTokens: 4000 });
    hideDots();

    if (incomplete) {
      addSys('incomplete review found — continuing');
    } else {
      addSys('review mode');
    }

    addMsg('assistant', reply);
    S.messages = [
      { role: 'user', content: openingContent },
      { role: 'assistant', content: reply },
    ];
    saveDraft();
    setStat('ready', `review — ${S.sessionDate}`);
  } catch(err) {
    hideDots();
    addSys(`could not connect: ${friendlyError(err)}`);
    setStat('error', 'connection failed');
  } finally {
    S.thinking = false;
    document.getElementById('send-btn').disabled = false;
  }
}

// ── Draft persistence ─────────────────────────────────────────────────────────
// One draft per session date (a backlog session never overwrites today's draft).
function readDrafts() {
  try { return JSON.parse(localStorage.getItem('ar_drafts') || '[]'); }
  catch(e) { return []; }
}

function saveDraft() {
  if (S.reviewMode) return;
  try {
    const drafts = readDrafts().filter(d => d.date !== S.sessionDate);
    drafts.unshift({
      date:                 S.sessionDate,
      backlog:              S.backlog,
      enteredDate:          S.enteredDate,
      messages:             S.messages.slice(-HISTORY_LIMIT),
      brief:                S.brief,
      verbatimInputs:       S.verbatimInputs,
      verbatimCommittedCount: S._verbatimCommittedCount,
      injected:             S._injected ? [...S._injected] : [],
      injectedChars:        S._injectedChars,
      ts:                   Date.now(),
    });
    localStorage.setItem('ar_drafts', JSON.stringify(drafts.slice(0, 3)));
  } catch(e) {
    // localStorage quota or unavailable — silent fail, not critical
    console.warn('Draft save failed:', e.message);
  }
}

function clearDraft(date) {
  try { localStorage.setItem('ar_drafts', JSON.stringify(readDrafts().filter(d => d.date !== date))); }
  catch(e) {}
}

function recoverVerbatimInputs(messages) {
  return messages
    .filter(message => message.role === 'user')
    .map(message => message.content)
    .filter(content =>
      !content.startsWith('Start the journal session.') &&
      !content.startsWith('Start a backlog journal session') &&
      !content.startsWith('Start the review session.') &&
      !content.startsWith('Continue the review.') &&
      !content.startsWith('[Fetched entry:')
    );
}

function loadDraft(date = null) {
  const drafts = readDrafts().filter(d => !date || d.date === date);
  const d = drafts[0];
  return d && (Date.now() - d.ts) < 18 * 3600000 ? d : null;
}

// ── UI helpers ────────────────────────────────────────────────────────────────
function setStat(state, txt) {
  // "ready — 2026-11-23" → status stays under the name, the date goes to the chat's day separator
  const m = /^(.*?) — (\d{4}-\d{2}-\d{2})$/.exec(txt || '');
  document.getElementById('dot').className = state || '';
  document.getElementById('stat-txt').textContent = m ? m[1] : txt;
  if (m) ensureDaySep(m[2]);
}

function fmtLongDate(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    .format(new Date(Date.UTC(y, mo - 1, d)));
}

// Centered date at the top of the conversation, above the first message
function ensureDaySep(dateStr = S.sessionDate) {
  const chat = document.getElementById('chat');
  if (!chat || !dateStr) return;
  let el = document.getElementById('day-sep');
  if (!el) { el = document.createElement('div'); el.id = 'day-sep'; el.className = 'day-sep'; }
  el.textContent = fmtLongDate(dateStr);
  if (chat.firstChild !== el) chat.insertBefore(el, chat.firstChild);
}

function hideEmptyState() {
  const el = document.getElementById('chat-empty');
  if (el) el.remove();
}

function addSys(txt) {
  hideEmptyState();
  const c = document.getElementById('chat');
  const w = document.createElement('div'); w.className = 'msg sys';
  const b = document.createElement('div'); b.className = 'bub'; b.textContent = txt;
  w.appendChild(b); c.appendChild(w);
  c.scrollTop = c.scrollHeight;
}

const ICON_COPY  = '<svg class="i-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>';
const ICON_CHECK = '<svg class="i-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function fmtMsgTime(ms) {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }).format(new Date(ms));
}

function addMsg(role, txt, tsMs = Date.now()) {
  hideEmptyState();
  const c = document.getElementById('chat');
  const w = document.createElement('div'); w.className = `msg ${role}`;
  const b = document.createElement('div'); b.className = 'bub';
  if (tsMs) {
    const t = document.createElement('span');
    t.className = 'ts'; t.textContent = fmtMsgTime(tsMs); t.setAttribute('aria-hidden', 'true');
    b.appendChild(t);
  }
  const body = document.createTextNode(txt);
  if (role === 'assistant') {
    b.insertBefore(body, b.firstChild);
    const row = document.createElement('div'); row.className = 'row';
    row.appendChild(b);
    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.setAttribute('aria-label', 'Copy message');
    copyBtn.innerHTML = ICON_COPY + ICON_CHECK;
    copyBtn.addEventListener('click', e => { e.stopPropagation(); copyMsg(txt, copyBtn); });
    row.appendChild(copyBtn);
    w.appendChild(row);
    w._copy = () => copyMsg(txt, copyBtn);
  } else {
    b.insertBefore(body, b.firstChild);
    w.appendChild(b);
  }
  c.appendChild(w);
  c.scrollTop = c.scrollHeight;
  return b;
}

function copyMsg(txt, btn) {
  const done = () => {
    btn.classList.add('copied');
    if (navigator.vibrate) { try { navigator.vibrate(8); } catch(e) {} }
    setTimeout(() => btn.classList.remove('copied'), 1400);
  };
  (navigator.clipboard?.writeText(txt) || Promise.reject()).then(done).catch(() => {
    try {
      const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done();
    } catch(e) {}
  });
}

function showDots() {
  const c = document.getElementById('chat');
  const w = document.createElement('div');
  w.className = 'msg assistant'; w.id = 'dots-el';
  w.innerHTML = '<div class="bub"><div class="dots"><span></span><span></span><span></span></div></div>';
  c.appendChild(w); c.scrollTop = c.scrollHeight;
}
function hideDots() { document.getElementById('dots-el')?.remove(); }

function rs(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 130) + 'px';
}

function hk(e) {
  if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); sendMsg(); }
}

function syncFilePathLabels() {
  document.querySelectorAll('[data-file-key]').forEach(el => {
    el.textContent = filePath(el.dataset.fileKey);
  });
}

// ── Aside UI: bars-as-bubbles, menu, gestures ────────────────────────────────
// Save/update bars live in #bar-holder. When one is shown (class "show") it moves
// into the chat flow and renders as an AI-style bubble. Handlers/IDs are untouched.
function resetChat(html = '') {
  const chat = document.getElementById('chat');
  const holder = document.getElementById('bar-holder');
  const shown = [];
  document.querySelectorAll('.bar').forEach(bar => {
    if (bar.classList.contains('show')) shown.push(bar);
    holder?.appendChild(bar);
  });
  chat.innerHTML = html;
  document.getElementById('app')?.classList.remove('hdr-collapsed');
  ensureDaySep();
  shown.forEach(bar => chat.appendChild(bar));
}

function initBarBubbles() {
  const chat = document.getElementById('chat');
  const holder = document.getElementById('bar-holder');
  if (!chat || !holder) return;
  const obs = new MutationObserver(muts => {
    muts.forEach(m => {
      const bar = m.target;
      if (bar.classList.contains('show') && bar.parentNode !== chat) {
        chat.appendChild(bar);
        chat.scrollTop = chat.scrollHeight;
      } else if (bar.classList.contains('show')) {
        chat.scrollTop = chat.scrollHeight;
      }
    });
  });
  document.querySelectorAll('.bar').forEach(bar => {
    holder.appendChild(bar);
    obs.observe(bar, { attributes: true, attributeFilter: ['class'] });
  });
}

// Menu
function toggleMenu(e) {
  e?.stopPropagation();
  const pop = document.getElementById('menu-pop');
  const open = !pop.classList.contains('show');
  pop.classList.toggle('show', open);
  document.getElementById('menu-scrim').classList.toggle('show', open);
  document.getElementById('menu-btn').setAttribute('aria-expanded', String(open));
}
function closeMenu() {
  document.getElementById('menu-pop')?.classList.remove('show');
  document.getElementById('menu-scrim')?.classList.remove('show');
  document.getElementById('menu-btn')?.setAttribute('aria-expanded', 'false');
}
function menuGo(dest) {
  closeMenu();
  if (dest === 'settings') openMore();
  else if (dest === 'backlog') openBacklog();
  else if (dest === 'insights') window.location.href = 'insights.html';
  else if (dest === 'entries') window.location.href = 'entries.html';
}

// Gestures: swipe-for-timestamps, tap-to-select, long-press copy, header collapse
function initChatGestures() {
  const chat = document.getElementById('chat');
  const app  = document.getElementById('app');
  if (!chat || !app) return;

  let sx = 0, sy = 0, axis = null, down = false, dx = 0, pressTimer = null, pressMsg = null;
  let userScroll = false, lastTop = 0, accum = 0;
  const MAX = 64;

  function setProgress(p, dir) {
    chat.style.setProperty('--ts-p', String(p));
    const shift = Math.round(p * 14) * (dir < 0 ? -1 : 1);
    chat.querySelectorAll(dir < 0 ? '.msg.user .bub' : '.msg.assistant .bub').forEach(b => { b.style.transform = `translateX(${shift}px)`; });
  }
  function clearSelection() { chat.querySelectorAll('.msg.selected').forEach(m => m.classList.remove('selected')); }
  function release() {
    chat.classList.remove('dragging');
    chat.querySelectorAll('.bub').forEach(b => { b.style.transform = ''; });
    chat.style.setProperty('--ts-p', '0');
  }

  chat.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    down = true; sx = e.clientX; sy = e.clientY; axis = null; dx = 0; userScroll = true;
    pressMsg = e.target.closest('.msg.assistant');
    clearTimeout(pressTimer);
    if (pressMsg && pressMsg._copy) {
      pressTimer = setTimeout(() => {
        if (axis === null) { pressMsg._copy(); pressMsg.classList.add('selected'); }
      }, 520);
    }
  });

  chat.addEventListener('pointermove', e => {
    if (!down || e.pointerType === 'mouse') return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (axis === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
      axis = Math.abs(mx) > Math.abs(my) * 1.2 ? 'x' : 'y';
      clearTimeout(pressTimer);
      if (axis === 'x') chat.classList.add('dragging');
    }
    if (axis === 'x') {
      dx = mx;
      const dir = dx < 0 ? -1 : 1;
      const p = Math.min(1, Math.abs(dx) / MAX);
      // reset the other side when direction flips
      chat.querySelectorAll('.bub').forEach(b => { b.style.transform = ''; });
      setProgress(p, dir);
      chat.dataset.dir = String(dir);
      // swipe-left reveals user times, swipe-right reveals AI times
      chat.classList.toggle('show-user', dir < 0);
      chat.classList.toggle('show-ai', dir > 0);
    }
  });

  function end(e) {
    if (!down) return;
    down = false; clearTimeout(pressTimer);
    if (axis === 'x') { release(); return; }
    if (axis === null) {
      // a tap
      const msg = e.target.closest?.('.msg.assistant');
      if (msg && msg._copy && !e.target.closest('.copy-btn')) {
        const was = msg.classList.contains('selected');
        clearSelection();
        if (!was) msg.classList.add('selected');
      } else if (!e.target.closest?.('.copy-btn')) {
        clearSelection();
      }
    }
  }
  chat.addEventListener('pointerup', end);
  chat.addEventListener('pointercancel', e => { if (axis === 'x') release(); down = false; clearTimeout(pressTimer); });
  chat.addEventListener('wheel', () => { userScroll = true; }, { passive: true });
  chat.addEventListener('touchstart', () => { userScroll = true; }, { passive: true });

  // Header collapse: scrolling forward through messages hides it, scrolling back restores it.
  chat.addEventListener('scroll', () => {
    const top = chat.scrollTop;
    const delta = top - lastTop;
    lastTop = top;
    if (!userScroll) return;
    if (top <= 4) { app.classList.remove('hdr-collapsed'); accum = 0; return; }
    if (Math.sign(delta) !== Math.sign(accum)) accum = 0;
    accum += delta;
    if (accum > 36 && chat.scrollHeight - chat.clientHeight > 60) app.classList.add('hdr-collapsed');
    else if (accum < -24) app.classList.remove('hdr-collapsed');
  }, { passive: true });
  ['pointerup', 'touchend'].forEach(ev => chat.addEventListener(ev, () => { setTimeout(() => { userScroll = false; }, 400); }));
}

// Dictation (only where the browser offers speech recognition)
let _rec = null;
function initDictation() {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('mic-btn');
  if (!Rec || !btn) return;
  btn.classList.add('avail');
}
function toggleDictation() {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('mic-btn');
  const inp = document.getElementById('inp');
  if (!Rec) return;
  if (_rec) { _rec.stop(); return; }
  const base = inp.value ? inp.value.replace(/\s*$/, ' ') : '';
  _rec = new Rec();
  _rec.interimResults = true; _rec.continuous = true; _rec.lang = 'en-US';
  _rec.onresult = ev => {
    let t = '';
    for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript;
    inp.value = base + t; rs(inp);
  };
  _rec.onend = () => { _rec = null; btn.classList.remove('on'); };
  _rec.onerror = () => { _rec = null; btn.classList.remove('on'); };
  btn.classList.add('on');
  try { _rec.start(); } catch(e) { _rec = null; btn.classList.remove('on'); }
}

// Focus textarea when tapping anywhere in input container
// Blur (dismiss keyboard) when tapping the chat area
document.addEventListener('DOMContentLoaded', () => {
  syncFilePathLabels();
  initBarBubbles();
  initChatGestures();
  initDictation();
  document.getElementById('input-inner')?.addEventListener('click', () => {
    document.getElementById('inp').focus();
  });
  document.getElementById('chat')?.addEventListener('touchstart', () => {
    document.getElementById('inp').blur();
  }, { passive: true });
});

// ── Inline confirm (replaces native confirm()) ────────────────────────────────
// Stored confirm callback — avoids toString() injection
let _confirmCb = null;

function inlineConfirm(msg, onConfirm) {
  const existing = document.getElementById('inline-confirm');
  if (existing) existing.remove();
  _confirmCb = onConfirm;

  const bar = document.createElement('div');
  bar.id = 'inline-confirm';
  const span = document.createElement('span');
  span.className = 'ic-msg'; span.textContent = msg;
  const yes = document.createElement('button');
  yes.className = 'ic-yes'; yes.textContent = 'yes';
  yes.onclick = () => { bar.remove(); if (_confirmCb) _confirmCb(); _confirmCb = null; };
  const no = document.createElement('button');
  no.className = 'ic-no'; no.textContent = 'cancel';
  no.onclick = () => { bar.remove(); _confirmCb = null; };
  bar.append(span, yes, no);
  document.getElementById('input-wrap').prepend(bar);
}

// ── Fetch overlay ─────────────────────────────────────────────────────────────
function openFetch() {
  document.getElementById('fetch-ov').classList.add('show');
  setTimeout(() => document.getElementById('fetch-inp').focus(), 80);
}
function closeFetch() { document.getElementById('fetch-ov').classList.remove('show'); }
function ocFetch(e)   { if (e.target.id === 'fetch-ov') closeFetch(); }

function setFst(type, txt) {
  const e = document.getElementById('fetch-st');
  e.className = `sh-st show ${type}`;
  e.textContent = txt;
}

async function doFetch() {
  const path = document.getElementById('fetch-inp').value.trim();
  if (!path) return;
  setFst('info', 'fetching…');
  document.getElementById('fetched-pre').classList.remove('show');
  try {
    const info = await getFileInfo(path);
    if (!info.exists) throw new Error('not found');
    const txt = info.content;
    const pre  = document.getElementById('fetched-pre');
    pre.textContent = txt; pre.classList.add('show');
    document.getElementById('fetch-st').className = 'sh-st';
  } catch(err) { setFst('err', friendlyError(err)); }
}

function loadFetched() {
  const txt  = document.getElementById('fetched-pre').textContent;
  const path = document.getElementById('fetch-inp').value.trim();
  if (!txt) return;
  S.messages.push({ role: 'user', content: `[Fetched entry: ${path}]\n\n${txt}` });
  addSys(`loaded: ${path}`);
  document.getElementById('chat').scrollTop = document.getElementById('chat').scrollHeight;
  closeFetch();
}

// ── Brief mode ────────────────────────────────────────────────────────────────
const BRIEF_RE = [
  /rough.{0,15}short/i, /keep it short/i, /quick.{0,10}(check|entry)/i,
  /just.{0,8}numbers/i, /exhausted/i, /pagod/i, /maikli/i,
  /fatiguée/i, /tired.{0,10}tonight/i, /matulog na/i,
];

// Brief mode changes mid-session travel with the next message, so the cached system prompt stays put.
function briefNote() {
  return S.brief
    ? 'BRIEF MODE is now on: 2 or 3 exchanges at most before the numbers. Skip extended follow-ups. Keep it short.'
    : 'BRIEF MODE is now off: normal session depth again.';
}

function toggleBrief() {
  S.brief = !S.brief;
  S._pendingNote = briefNote();
  document.getElementById('brief-btn').classList.toggle('on', S.brief);
  syncBriefBtn();
  addSys(S.brief ? 'brief mode on' : 'brief mode off');
}

// ── Backlog: log a past day today ─────────────────────────────────────────────
function openBacklog() {
  const ov = document.getElementById('backlog-ov');
  const inp = document.getElementById('backlog-date');
  if (!ov || !inp) return;
  const today = todayManila();
  inp.max = daysAgo(today, 1);
  if (!inp.value || inp.value >= today) inp.value = daysAgo(today, 1);
  document.getElementById('backlog-st').className = 'sh-st';
  ov.classList.add('show');
}
function closeBacklog() { document.getElementById('backlog-ov')?.classList.remove('show'); }
function ocBacklog(e)   { if (e.target.id === 'backlog-ov') closeBacklog(); }

function startBacklog(date = document.getElementById('backlog-date')?.value) {
  const today = todayManila();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || date >= today) {
    const st = document.getElementById('backlog-st');
    if (st) { st.className = 'sh-st show err'; st.textContent = 'Pick a day before today.'; }
    return;
  }
  closeBacklog();
  newSess(date);
}

function syncBriefBtn() {
  const btn = document.getElementById('brief-btn');
  if (btn) btn.textContent = S.brief ? 'on' : 'off';
}

function fmtDisplayDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

// ── More overlay ──────────────────────────────────────────────────────────────
function openMore()  { document.getElementById('more-ov').classList.add('show'); }
function closeMore() { document.getElementById('more-ov').classList.remove('show'); }
function ocMore(e)   { if (e.target === document.getElementById('more-ov')) closeMore(); }

// ── Entry + state extraction ──────────────────────────────────────────────────
function extractBetween(txt, startMarker, endMarker) {
  const s = txt.indexOf(startMarker);
  const e = txt.indexOf(endMarker);
  if (s === -1 || e === -1) return null;
  return txt.slice(s + startMarker.length, e).trim();
}

function extractEntry(txt)        { return extractBetween(txt, '<<<ENTRY_START>>>',          '<<<ENTRY_END>>>'); }
function extractState(txt)        { return extractBetween(txt, '<<<STATE_START>>>',          '<<<STATE_END>>>'); }
function extractPatterns(txt)     { return extractBetween(txt, '<<<PATTERNS_START>>>',       '<<<PATTERNS_END>>>'); }
function extractPeople(txt)       { return extractBetween(txt, '<<<PEOPLE_START>>>',         '<<<PEOPLE_END>>>'); }
function extractEvolution(txt)    { return extractBetween(txt, '<<<EVOLUTION_START>>>',      '<<<EVOLUTION_END>>>'); }
function extractChatInsights(txt) { return extractBetween(txt, '<<<CHAT_INSIGHTS_START>>>', '<<<CHAT_INSIGHTS_END>>>'); }
function extractLessons(txt)      { return extractBetween(txt, '<<<LESSONS_START>>>',        '<<<LESSONS_END>>>'); }
function extractThreads(txt)      { return extractBetween(txt, '<<<THREADS_START>>>',        '<<<THREADS_END>>>'); }
function extractPeopleNotes(txt)  { return extractBetween(txt, '<<<PEOPLE_NOTES_START>>>',   '<<<PEOPLE_NOTES_END>>>'); }
function extractGoalsSummary(txt) { return extractBetween(txt, '<<<GOALS_SUMMARY_START>>>', '<<<GOALS_SUMMARY_END>>>'); }
function extractReflections(txt)  { return extractBetween(txt, '<<<REFLECTIONS_START>>>',   '<<<REFLECTIONS_END>>>'); }
function extractReview(txt)       { return extractBetween(txt, '<<<REVIEW_START>>>',         '<<<REVIEW_END>>>'); }

// ── Verbatim daily-entry source ──────────────────────────────────────────────
// The model owns the compact structured entry. The app owns source preservation:
// exact textarea submissions are appended after the structured sections and are
// never accepted from model output.
const VERBATIM_NOTICE = '_Qualifying app-captured source text. Preserved exactly as submitted; Bevel data, questionnaire residue, and AI responses are not included._';

function stripGeneratedVerbatim(entry) {
  const match = entry.match(/^## Verbatim\s*$/m);
  return match ? entry.slice(0, match.index).trimEnd() : entry.trimEnd();
}

function extractExistingVerbatim(entry) {
  if (!entry) return '';
  const match = entry.match(/^## Verbatim\s*$/m);
  if (!match) return '';
  return entry.slice(match.index + match[0].length).replace(/^\r?\n+/, '').trimEnd();
}

function extractMarkdownSection(entry, heading) {
  if (!entry) return '';
  const re = new RegExp(`^## ${escRe(heading)}\\s*$`, 'm');
  const match = entry.match(re);
  if (!match) return '';
  const start = match.index + match[0].length;
  const rest = entry.slice(start).replace(/^\r?\n+/, '');
  const next = rest.search(/^## /m);
  return (next === -1 ? rest : rest.slice(0, next)).trimEnd();
}

function buildLegacyNarrativeBlock(entry) {
  if (!entry || extractExistingVerbatim(entry)) return '';
  const narrative = extractMarkdownSection(entry, 'Narrative');
  if (!narrative) return '';
  return `_Earlier app-generated narrative preserved during the schema upgrade. Original submitted text was not available._\n\n<!-- LEGACY_NARRATIVE_START -->\n${narrative}\n<!-- LEGACY_NARRATIVE_END -->`;
}

function buildVerbatimSessionBlock(inputs) {
  const paragraphs = inputs.filter(shouldIncludeVerbatim);
  if (!paragraphs.length) return '';
  // A backlog session records when the text was actually typed
  const entered = S.backlog && S.enteredDate && S.enteredDate !== S.sessionDate ? ` entered ${S.enteredDate}` : '';
  return `<!-- VERBATIM_SESSION_START ${S.sessionDate}${entered} -->\n${paragraphs.join('\n\n')}\n<!-- VERBATIM_SESSION_END ${S.sessionDate} -->`;
}

function isBevelInput(text) {
  const lower = text.toLowerCase();
  const signals = [
    'sleep score', 'recovery:', 'resting hr', 'hrv:', 'spo2', 'strain',
    'sleep bank', 'cardio load', 'muscle freshness', 'non-activity stress',
  ];
  return signals.filter(signal => lower.includes(signal)).length >= 3;
}

function isQuestionnaireResidue(text) {
  const compact = text.trim().toLowerCase().replace(/[✨.!,]/g, '').trim();
  if (/^(yes|no|nothing|none|n\/a|na)(\s+(but\s+)?\w+){0,3}$/.test(compact)) return true;
  if (/^[1-5](\s*[,/]\s*[0-5]){2,}$/.test(compact)) return true;
  if (/^(write it up|save it|is that all|are we done|no other files to write)\??$/.test(compact)) return true;
  return false;
}

function shouldIncludeVerbatim(text) {
  const trimmed = text.trim();
  if (!trimmed || isBevelInput(trimmed) || isQuestionnaireResidue(trimmed)) return false;
  if (trimmed.length > 80) return true;
  // Short original thoughts still carry tone; bare data collection answers do not.
  return /[a-zà-ÿ]{3,}/i.test(trimmed) && !/^(yes|no)\b/i.test(trimmed);
}

// ── Daily note properties (Obsidian) ──────────────────────────────────────────
// Flat top-level properties are the only structured data a daily note keeps.
// Scores are asked 1–5 and stored 0–100 (× 20). The nested health / graymatter /
// reflection blocks of older entries are read as a fallback and never written.
const SCORE_FIELDS = [
  // [model key (1–5), property (0–100), label]
  ['energy',        'energy',            'Energy'],
  ['pain',          'pain/inflammation', 'Pain/Inflammation'],
  ['sleep_quality', 'sleep_quality',     'Sleep Quality'],
  ['diet',          'diet',              'Diet Adherence'],
  ['hydration',     'hydration',         'Hydration'],
  ['mood',          'mood',              'Mood'],
  ['anxiety',       'anxiety',           'Anxiety'],
  ['motivation',    'motivation',        'Motivation'],
  ['social',        'social_connection', 'Social Connection'],
  ['clarity',       'cognitive_clarity', 'Cognitive Clarity'],
];
const BOOL_FIELDS = ['medications', 'alcohol', 'wind_down'];
const HEALTH_FIELDS = [
  // [property, kind, keys accepted from model output or older nested health blocks]
  ['strain',         'num', ['strain', 'strain_score']],
  ['sleep_score',    'num', ['sleep_score']],
  ['sleep_duration', 'min', ['sleep_duration', 'time_asleep', 'total_sleep', 'sleep_time']],
  ['deep_sleep',     'min', ['deep_sleep', 'deep']],
  ['REM',            'min', ['rem', 'rem_sleep']],
  ['SPO2_minimimum', 'num', ['spo2_min', 'spo2_low', 'spo2_minimum', 'spo2_lowest', 'nocturnal_spo2_min']],
  ['RHR',            'num', ['rhr', 'resting_hr', 'resting_heart_rate']],
  ['HRV',            'num', ['hrv', 'hrv_avg', 'avg_hrv']],
  ['steps',          'num', ['steps', 'total_steps']],
];
const REFLECTION_KINDS = {
  gratitude: { header: 'Gratitude', nested: 'gratitude' },
  win:       { header: 'Wins',      nested: 'wins' },
  memory:    { header: 'Memory',    nested: 'memory' },
};
// Top-level keys the app owns; anything else in a note's frontmatter is kept as written
const DAILY_KEYS = new Set([
  'type', 'date', 'year', 'schema_version', 'kind', 'health', 'graymatter', 'reflection',
  'flags', 'people', 'gratitude', 'win', 'memory', ...BOOL_FIELDS,
  ...SCORE_FIELDS.map(f => f[1]), ...HEALTH_FIELDS.map(f => f[0]),
]);

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

function unquote(v) {
  const s = String(v ?? '').trim();
  if (/^".*"$/.test(s)) { try { return JSON.parse(s); } catch(e) { return s.slice(1, -1); } }
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  return s === 'null' || s === '~' ? '' : s;
}

// Small YAML reader for note frontmatter: top-level scalars and lists, one level of
// nested maps (health:, graymatter:, reflection:), and lists inside those maps.
function parseFrontmatter(content) {
  const out = { data: {}, raw: {}, order: [], body: content || '', found: false };
  if (!content || !content.startsWith('---')) return out;
  const end = content.indexOf('\n---', 3);
  if (end === -1) return out;
  out.found = true;
  const after = content.indexOf('\n', end + 4);
  out.body = after === -1 ? '' : content.slice(after + 1);
  let key = null, sub = null;
  const push = (obj, k, val) => {
    if (!Array.isArray(obj[k])) obj[k] = obj[k] ? [obj[k]] : [];
    obj[k].push(val);
  };
  for (const line of content.slice(content.indexOf('\n') + 1, end).split('\n')) {
    const top = /^([^\s#-][^:]*?):(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (top) {
      key = top[1].trim(); sub = null;
      out.order.push(key);
      out.raw[key] = line;
      const v = (top[2] ?? '').trim();
      out.data[key] = /^\[.*\]$/.test(v)
        ? v.slice(1, -1).split(',').map(s => unquote(s)).filter(Boolean)
        : unquote(v);
      continue;
    }
    if (!key) continue;
    out.raw[key] += '\n' + line;
    if (!line.trim()) continue;
    const item = /^(\s*)- (.*)$/.exec(line);
    const child = /^ {2,}([^\s:#-][^:]*?):(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (item) {
      const val = unquote(item[2]);
      if (item[1].length >= 4 && sub && isObj(out.data[key])) push(out.data[key], sub, val);
      else push(out.data, key, val);
    } else if (child) {
      if (!isObj(out.data[key])) out.data[key] = {};
      sub = child[1].trim();
      const v = (child[2] ?? '').trim();
      out.data[key][sub] = /^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map(s => unquote(s)).filter(Boolean) : unquote(v);
    }
  }
  return out;
}

function toNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (!s || /^(missing|none|n\/a|na|-)$/i.test(s)) return null;
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(s);
  return m ? parseFloat(m[0].replace(/,/g, '')) : null;
}

function toMinutes(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).trim().toLowerCase();
  if (!s || /^(missing|none|n\/a|na|-)$/.test(s)) return null;
  let m = /(\d+)\s*h(?:rs?|ours?)?\s*(?:(\d+)\s*m)?/.exec(s);
  if (m) return +m[1] * 60 + (m[2] ? +m[2] : 0);
  m = /^(\d+):(\d{2})$/.exec(s);
  if (m) return +m[1] * 60 + +m[2];
  m = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes)?$/.exec(s);
  return m ? Math.round(+m[1]) : null;
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  const s = String(v ?? '').trim().toLowerCase();
  if (['true', 'yes', 'y'].includes(s)) return true;
  if (['false', 'no', 'n'].includes(s)) return false;
  return null;
}

function toList(v) {
  if (Array.isArray(v)) return v.map(x => String(x).trim()).filter(Boolean);
  return v ? [String(v).trim()] : [];
}

// The name inside a wikilink: the alias if there is one, else the note's file name.
const stripWikilink = s => {
  const inner = String(s).trim().replace(/^\[\[|\]\]$/g, '');
  if (inner.includes('|')) return inner.split('|').pop().trim();
  return inner.split('#')[0].split('/').pop().trim();
};

// ── People and pets: names → their notes ──────────────────────────────────────
// Person notes live in knowledge/people, pets in knowledge/pets. A profile entry
// may carry `note: knowledge/people/Momma Bear` when the file name is not the
// name used in conversation; otherwise a name matches a file exactly or by its
// first words ("Chichi" → "Chichi De Luna") when only one file fits.
function buildPeopleIndex(profileText, files) {
  const idx = new Map();
  const bases = new Map(); // lowercase base name → path
  for (const { dir, name } of files || []) {
    const base = String(name).replace(/\.md$/i, '');
    if (!/\.md$/i.test(name) || base.startsWith('_')) continue;
    bases.set(base.toLowerCase(), `${dir}/${base}`);
  }
  for (const [k, path] of bases) idx.set(k, path);
  for (const block of String(profileText || '').split(/\n(?=  - name: )/).slice(1)) {
    const f = Object.fromEntries(parseFieldBlock(block));
    const name = String(f.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (f.note) { idx.set(key, String(f.note).replace(/\.md$/i, '')); continue; }
    if (idx.has(key)) continue;
    const hits = [...bases].filter(([k]) => k.startsWith(`${key} `));
    if (hits.length === 1) idx.set(key, hits[0][1]);
  }
  return idx;
}

function personLink(name, idx = S.peopleIndex) {
  const clean = String(name || '').trim();
  const path = idx && idx.get(clean.toLowerCase());
  if (!path) return `[[${clean}]]`;
  return path.split('/').pop() === clean ? `[[${path}]]` : `[[${path}|${clean}]]`;
}

// Links the first plain mention of each known person or pet in `text`, skipping
// headings, code, existing links, and anyone `existingDoc` already links.
function linkPeopleMentions(text, existingDoc = '', idx = S.peopleIndex) {
  if (!text || !idx || !idx.size) return text;
  const names = [...new Set([...idx.keys()])].sort((a, b) => b.length - a.length);
  const display = new Map();
  for (const block of String(S.peopleProfile || '').split(/\n(?=  - name: )/).slice(1)) {
    const n = block.match(/^  - name:\s*(.+)$/m)?.[1]?.trim();
    if (n) display.set(n.toLowerCase(), n);
  }
  const linkable = names.filter(n => display.has(n)); // only names Miles actually uses
  if (!linkable.length) return text;
  const seen = new Set();
  for (const n of linkable) {
    const target = idx.get(n);
    if (target && String(existingDoc).includes(`[[${target}`)) seen.add(n);
  }
  const re = new RegExp(`(?<![\\w\\[|/#-])(${linkable.map(n => escRe(display.get(n))).join('|')})(?![\\w\\]|/-]|\\.\\w)`, 'g');
  let fence = false;
  return String(text).split('\n').map(line => {
    if (/^\s*```/.test(line)) { fence = !fence; return line; }
    if (fence || /^\s*#{1,6}\s/.test(line) || /^(meta|group):/i.test(line)) return line;
    const held = [];
    const masked = line.replace(/\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)|`[^`]*`|\^[\w-]+/g, m => { held.push(m); return `\u0000${held.length - 1}\u0000`; });
    const out = masked.replace(re, m => {
      const key = m.toLowerCase();
      if (seen.has(key) || !idx.get(key)) return m;
      seen.add(key);
      return personLink(m, idx);
    });
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]);
  }).join('\n');
}

// ── Person and pet notes: History log and "Where things stand" ────────────────
// History is a log: one line per date, newest first, inside the markers. A
// same-day continuation replaces that date's line. "Where things stand" is a
// projection, replaced whole, only alongside a people-notes paragraph.
const HISTORY_START = '<!-- reviewed-person-history:start -->';
const HISTORY_END   = '<!-- reviewed-person-history:end -->';

function historyLine(date, text) {
  return `- [[journal/daily/${date.slice(0, 4)}/${date}|${date}]] · ${String(text).trim()}`;
}

function mergePersonHistory(doc, date, text) {
  let out = String(doc || '');
  if (!out.includes(HISTORY_START) || !out.includes(HISTORY_END)) {
    out = `${out.trimEnd()}\n\n## History\n\n${HISTORY_START}\n${HISTORY_END}\n`;
  }
  const a = out.indexOf(HISTORY_START) + HISTORY_START.length;
  const b = out.indexOf(HISTORY_END, a);
  const dateOf = l => /\|(\d{4}-\d{2}-\d{2})\]\]/.exec(l)?.[1] || '';
  const own = `[[journal/daily/${date.slice(0, 4)}/${date}|`;
  const lines = out.slice(a, b).split('\n').filter(l => l.trim() && !l.includes(own));
  const at = lines.findIndex(l => dateOf(l) && dateOf(l) < date);
  lines.splice(at === -1 ? lines.length : at, 0, historyLine(date, text));
  return stampUpdated(`${out.slice(0, a)}\n${lines.join('\n')}\n${out.slice(b)}`);
}

function replaceStanding(doc, text) {
  const out = String(doc || '');
  const body = `## Where things stand\n${String(text).trim()}\n\n`;
  const m = /^## Where things stand[ \t]*\n[\s\S]*?(?=^## |(?![\s\S]))/m.exec(out);
  if (m) return stampUpdated(out.slice(0, m.index) + body + out.slice(m.index + m[0].length).replace(/^\n+/, ''));
  const next = /^## (Open|See also|History)\b/m.exec(out);
  const at = next ? next.index : out.length;
  return stampUpdated(`${out.slice(0, at).trimEnd()}\n\n${body}${out.slice(at)}`);
}

function personNoteStub(profile, date, text) {
  const pet = String(profile?.type || '').toLowerCase() === 'pet';
  const rel = String(profile?.relationship || '').trim();
  const fm = [`type: ${pet ? 'pet' : 'person'}`, `relationship_type: ${rel ? yamlValue(rel) : (pet ? 'pet' : '')}`.trimEnd(), `last_updated: ${editDate()}`];
  return `---\n${fm.join('\n')}\n---\n\n## History\n\n${HISTORY_START}\n${historyLine(date, text)}\n${HISTORY_END}\n`;
}

// "Name: sentence" lines from the PEOPLE_HISTORY block.
function parsePeopleHistory(block) {
  const out = [];
  for (const line of String(block || '').split('\n')) {
    const m = /^\s*-?\s*([^:\[\]]{1,60}):\s*(.+)$/.exec(line);
    if (m && !/^\[.*\]$/.test(m[2].trim())) out.push({ name: m[1].trim(), text: m[2].trim() });
  }
  return out;
}

// Pulls "stand:" lines out of a PEOPLE_NOTES patch: { patch, stands: {name: text} }.
function splitStandings(patch) {
  const stands = {};
  const kept = String(patch || '').split(/^(?=## )/m).map(chunk => {
    const name = /^## (.+)$/m.exec(chunk)?.[1]?.trim();
    return chunk.split('\n').filter(l => {
      const m = /^\s*stand:\s*(.+)$/i.exec(l);
      if (m && name && !/^\[.*\]$/.test(m[1].trim())) { stands[name] = m[1].trim(); return false; }
      return !m;
    }).join('\n');
  }).join('');
  return { patch: kept, stands };
}

function profileEntry(name, profileText = S.peopleProfile) {
  for (const block of String(profileText || '').split(/\n(?=  - name: )/).slice(1)) {
    const f = Object.fromEntries(parseFieldBlock(block));
    if (String(f.name || '').trim().toLowerCase() === String(name).trim().toLowerCase()) return f;
  }
  return null;
}

// Reflection lines: the model may wrap a name as [[Mom]]; point it at the note.
function linkReflectionNames(text, idx = S.peopleIndex) {
  return String(text || '').replace(/\[\[([^\]|#/]+)\]\]/g, (m, n) => (idx && idx.get(n.trim().toLowerCase()) ? personLink(n.trim(), idx) : m));
}

// Display text of a reflection: the alias of a property link, or a reflections.md
// line without its date, tags, block ID, and wikilink brackets.
function linkAlias(text) {
  const s = String(text || '').trim();
  const link = /^\[\[[^\]|]*\|([^\]]*)\]\]$/.exec(s);
  if (link) return link[1].trim();
  return s
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\s\^[\w-]+\s*$/, '')
    .replace(/\s#(gratitude|win|memory)\b/g, '')
    .replace(/[|[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
}

// Normalized view of a saved daily note (flat properties first, nested fallback).
function readDaily(content) {
  const fm = parseFrontmatter(content);
  const d = fm.data;
  const gm = isObj(d.graymatter) ? d.graymatter : {};
  const hl = isObj(d.health) ? d.health : {};
  const rf = isObj(d.reflection) ? d.reflection : {};
  const scores = {}, bools = {}, health = {}, links = {}, reflections = {};
  for (const [mk, prop] of SCORE_FIELDS) {
    const flat = toNumber(d[prop]);
    const nested = toNumber(gm[mk]);
    scores[mk] = flat !== null ? flat : nested !== null ? Math.round(nested * 20) : null;
  }
  for (const k of BOOL_FIELDS) bools[k] = toBool(d[k]) ?? toBool(gm[k]);
  for (const [prop, kind, aliases] of HEALTH_FIELDS) {
    const conv = kind === 'min' ? toMinutes : toNumber;
    let v = conv(d[prop]);
    for (const a of aliases) { if (v !== null) break; v = conv(hl[a]); }
    health[prop] = v;
  }
  for (const [kind, { nested }] of Object.entries(REFLECTION_KINDS)) {
    const flat = typeof d[kind] === 'string' ? d[kind] : '';
    if (/^\[\[.*\]\]$/.test(flat)) links[kind] = flat;
    reflections[kind] = flat ? linkAlias(flat) : toList(rf[nested]).join('; ');
  }
  const mapped = new Set(HEALTH_FIELDS.flatMap(f => f[2]));
  const healthExtras = Object.entries(hl).filter(([k, v]) => !mapped.has(k) && String(v).trim() && !/^missing$/i.test(String(v).trim()));
  return {
    fm, date: String(d.date || ''), schemaVersion: d.schema_version ? Number(d.schema_version) || null : null,
    scores, bools, health, links, reflections, healthExtras,
    flags: toList(d.flags), people: toList(d.people).map(stripWikilink),
    peopleRaw: Object.fromEntries(toList(d.people).filter(l => l.includes('/')).map(l => [stripWikilink(l), l.replace(/^\[\[|\]\]$/g, '')])),
  };
}

// Normalized view of the model's entry frontmatter (1–5 scores, raw Bevel values).
function readModelDaily(data) {
  const scores = {}, bools = {}, health = {};
  for (const [mk, prop] of SCORE_FIELDS) {
    const v = toNumber(data[mk] ?? data[prop]);
    scores[mk] = v === null ? null : Math.round(Math.min(5, Math.max(0, v)) * 20);
  }
  for (const k of BOOL_FIELDS) bools[k] = toBool(data[k]);
  for (const [prop, kind, aliases] of HEALTH_FIELDS) {
    const conv = kind === 'min' ? toMinutes : toNumber;
    let v = conv(data[prop]);
    for (const a of aliases) { if (v !== null) break; v = conv(data[a]); }
    health[prop] = v;
  }
  return { scores, bools, health, flags: toList(data.flags), people: toList(data.people).map(stripWikilink) };
}

function yamlKV(key, value) {
  return value === '' || value === null || value === undefined ? `${key}:` : `${key}: ${value}`;
}

function formatDailyFrontmatter(daily, { date, links = {}, keep = [] }) {
  const num = v => (v === null || v === undefined || Number.isNaN(v) ? '' : String(Math.round(v * 10) / 10));
  const list = (key, items) => items.length ? `${key}:\n${items.map(i => `  - ${JSON.stringify(i)}`).join('\n')}` : `${key}:`;
  const lines = ['type: daily', `date: ${date}`, `year: ${Number(date.slice(0, 4))}`];
  if (daily.schemaVersion) lines.push(`schema_version: ${daily.schemaVersion}`);
  for (const [mk, prop] of SCORE_FIELDS) lines.push(yamlKV(prop, num(daily.scores[mk])));
  for (const k of BOOL_FIELDS) lines.push(yamlKV(k, daily.bools[k] === null || daily.bools[k] === undefined ? '' : String(daily.bools[k])));
  for (const [prop] of HEALTH_FIELDS) lines.push(yamlKV(prop, num(daily.health[prop])));
  for (const kind of Object.keys(REFLECTION_KINDS)) lines.push(yamlKV(kind, links[kind] ? JSON.stringify(links[kind]) : ''));
  lines.push(list('flags', daily.flags));
  lines.push(list('people', daily.people.map(n => daily.peopleRaw?.[n] ? `[[${daily.peopleRaw[n]}]]` : personLink(n))));
  lines.push(...keep);
  return `---\n${lines.join('\n')}\n---\n`;
}

// Raw frontmatter lines for keys the app doesn't own (tags, aliases, anything hand-added)
function unknownFrontmatter(fm) {
  return fm.order.filter((k, i) => !DAILY_KEYS.has(k) && fm.order.indexOf(k) === i).map(k => fm.raw[k].trimEnd());
}

// ── reflections.md: one bullet per date per section, addressed by block ID ────
function reflectionLineDate(line) {
  return /^- \[\[(?:journal\/daily\/\d{4}\/)?(\d{4}-\d{2}-\d{2})/.exec(line)?.[1] || null;
}

function findReflectionLine(doc, date, kind) {
  if (!doc) return null;
  const r = sectionRange(doc, REFLECTION_KINDS[kind].header);
  if (!r) return null;
  const line = doc.slice(r.bodyStart, r.end).split('\n').find(l => reflectionLineDate(l) === date);
  return line ? { line, id: /\^([\w-]+)\s*$/.exec(line)?.[1] || null } : null;
}

function reflectionId(doc, date, kind) {
  return findReflectionLine(doc, date, kind)?.id || `daily-${date}-${kind}-1`;
}

function cleanReflectionText(text) {
  return String(text || '')
    .replace(/\s\^[\w-]+\s*$/, '')
    .replace(/\s#(gratitude|win|memory)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatReflectionLine(date, kind, text, id) {
  return `- [[journal/daily/${date.slice(0, 4)}/${date}|${date}]] · ${cleanReflectionText(text)} #${kind} ^${id}`;
}

function reflectionLink(date, kind, text, doc = S.reflections) {
  return `[[notes/reflections#^${reflectionId(doc, date, kind)}|${linkAlias(text)}]]`;
}

// Replaces the date's bullet in each section (keeping its block ID) or inserts a
// new one in date order, newest first. Never adds a second bullet for a date.
function mergeReflections(doc, date, items) {
  let out = doc || `---\ntags:\n  - reflections\nlast_updated: x\n---\n\n# Reflections Log\n\n*Last updated: [[x]]*\n\n---\n\n## Gratitude\n\n---\n\n## Wins\n\n---\n\n## Memory\n`;
  for (const [kind, { header }] of Object.entries(REFLECTION_KINDS)) {
    const text = cleanReflectionText(items?.[kind]);
    if (!text) continue;
    if (!sectionRange(out, header)) out = appendSection(out, header, '');
    const r = sectionRange(out, header);
    const lines = out.slice(r.bodyStart, r.end).split('\n');
    const idx = lines.findIndex(l => reflectionLineDate(l) === date);
    const id = (idx !== -1 && /\^([\w-]+)\s*$/.exec(lines[idx])?.[1]) || `daily-${date}-${kind}-1`;
    const line = formatReflectionLine(date, kind, text, id);
    if (idx !== -1) {
      lines[idx] = line;
    } else {
      let at = lines.findIndex(l => { const d = reflectionLineDate(l); return d && d < date; });
      if (at === -1) {
        let last = -1;
        lines.forEach((l, i) => { if (reflectionLineDate(l)) last = i; });
        if (last === -1) { lines.splice(1, 0, ''); at = 2; } else at = last + 1;
      }
      lines.splice(at, 0, line);
    }
    out = out.slice(0, r.bodyStart) + lines.join('\n') + out.slice(r.end);
  }
  return stampUpdated(out);
}

function parseReflectionItems(block) {
  const items = {};
  for (const line of (block || '').split('\n')) {
    const m = /^\s*-?\s*(gratitude|win|wins|memory)\s*:\s*(.+)$/i.exec(line);
    if (!m) continue;
    const kind = m[1].toLowerCase() === 'wins' ? 'win' : m[1].toLowerCase();
    const text = m[2].trim();
    const placeholder = /^\[[^[].*\]$/.test(text); // an unfilled "[one sentence]"
    if (text && !placeholder && !/^(none|n\/a|-)$/i.test(text)) items[kind] = text;
  }
  return items;
}

// Builds the saved file: app-owned properties, the model's body sections, and the
// app-owned verbatim record. On a same-day continuation, blanks fall back to the
// earlier entry's values.
function finalizeDailyEntry(modelEntry, items = S.pendingReflections) {
  const date = S.sessionDate;
  const cleaned = stripGeneratedVerbatim(modelEntry);
  const fm = parseFrontmatter(cleaned);
  const daily = readModelDaily(fm.data);
  const prior = S.existingEntry ? readDaily(S.existingEntry) : null;
  if (prior) {
    for (const [mk] of SCORE_FIELDS) if (daily.scores[mk] === null) daily.scores[mk] = prior.scores[mk];
    for (const k of BOOL_FIELDS) if (daily.bools[k] === null) daily.bools[k] = prior.bools[k];
    for (const [prop] of HEALTH_FIELDS) if (daily.health[prop] === null) daily.health[prop] = prior.health[prop];
    if (!daily.flags.length) daily.flags = prior.flags;
    daily.people = [...new Set([...prior.people, ...daily.people])];
    daily.peopleRaw = prior.peopleRaw;
  }
  daily.schemaVersion = 3;
  const links = {};
  for (const kind of Object.keys(REFLECTION_KINDS)) {
    if (items?.[kind]) links[kind] = reflectionLink(date, kind, items[kind]);
    else if (prior?.links[kind]) links[kind] = prior.links[kind];
  }
  const body = (fm.found ? fm.body : cleaned).trim();
  const existing = extractExistingVerbatim(S.existingEntry);
  const legacy = buildLegacyNarrativeBlock(S.existingEntry);
  const newInputs = S.verbatimInputs.slice(S._verbatimCommittedCount);
  const current = buildVerbatimSessionBlock(newInputs);
  const source = [existing || VERBATIM_NOTICE, legacy, current].filter(Boolean).join('\n\n');
  const keep = prior ? unknownFrontmatter(prior.fm) : [];
  return `${formatDailyFrontmatter(daily, { date, links, keep })}\n${body}\n\n## Verbatim\n\n${source}\n`;
}

// The existing entry as the model should see it: 1–5 scores and readable durations.
function entryForModel(content) {
  if (!content) return '';
  const d = readDaily(content);
  const hm = m => (m === null ? '' : `${Math.floor(m / 60)}h ${m % 60}m`);
  const lines = [];
  for (const [mk] of SCORE_FIELDS) lines.push(yamlKV(mk, d.scores[mk] === null ? '' : String(d.scores[mk] / 20)));
  for (const k of BOOL_FIELDS) lines.push(yamlKV(k, d.bools[k] === null ? '' : String(d.bools[k])));
  for (const [prop, kind, aliases] of HEALTH_FIELDS) {
    const v = d.health[prop];
    lines.push(yamlKV(aliases[0], v === null ? '' : kind === 'min' ? hm(v) : String(v)));
  }
  if (d.flags.length) lines.push(`flags: ${JSON.stringify(d.flags)}`);
  if (d.people.length) lines.push(`people: ${JSON.stringify(d.people)}`);
  for (const kind of Object.keys(REFLECTION_KINDS)) if (d.reflections[kind]) lines.push(`${kind}: ${d.reflections[kind]}`);
  return `---\n${lines.join('\n')}\n---\n\n${stripGeneratedVerbatim(d.fm.found ? d.fm.body : content).trim()}`;
}

function githubContentsUrl(path) {
  const repo = CREDS.repo.split('/').map(encodeURIComponent).join('/');
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `https://api.github.com/repos/${repo}/contents/${encodedPath}`;
}

function rememberFileVersion(path, sha) {
  S._fileVersions[path] = sha;
}

function originalFileVersion(path) {
  if (!Object.prototype.hasOwnProperty.call(S._fileVersions, path)) {
    throw new Error('github_untracked');
  }
  return S._fileVersions[path];
}

// ── GitHub save ───────────────────────────────────────────────────────────────
async function getFileInfo(path) {
  let r;
  try {
    r = await fetch(
      githubContentsUrl(path),
      // no-store: a cached response (GitHub allows ~60s) returns a stale SHA and the PUT then 409/422s
      { cache: 'no-store', headers: { 'Authorization': `Bearer ${CREDS.githubToken}`, 'Accept': 'application/vnd.github.v3+json' } }
    );
  } catch(err) {
    throw new Error('github_network');
  }
  if (r.status === 404) return { exists: false, sha: null, etag: null, content: null };
  if (r.status === 401) throw new Error('github_401');
  if (r.status === 403) throw new Error('github_403');
  if (r.status === 429) throw new Error('github_429');
  if (!r.ok) throw new Error(`GitHub check failed ${r.status}`);
  const data = await r.json();
  return {
    exists: true,
    sha: data.sha,
    etag: r.headers.get('etag'),
    content: b64Decode(data.content.replace(/\n/g, '')),
  };
}

// ── GitHub PUT helper ─────────────────────────────────────────────────────────
// expectedSha must be the SHA captured when the content used for this update was read.
// null explicitly creates a new file; undefined is rejected to prevent blind overwrites.
async function githubPut(path, content, commitMessage, expectedSha) {
  if (expectedSha === undefined) throw new Error('github_untracked');
  const body = { message: commitMessage, content: b64Encode(content) };
  if (expectedSha) body.sha = expectedSha;
  let r;
  try {
    r = await fetch(githubContentsUrl(path), {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${CREDS.githubToken}`,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch(err) {
    throw new Error('github_network');
  }
  if (!r.ok) {
    if (r.status === 401) throw new Error('github_401');
    if (r.status === 403) throw new Error('github_403');
    if (r.status === 409) throw new Error('github_409');
    if (r.status === 422) throw new Error('github_422');
    if (r.status === 429) throw new Error('github_429');
    if (r.status === 404) throw new Error('repo not found — check repo name in config');
    const e = await r.json().catch(() => ({}));
    throw new Error(e.message || `GitHub error ${r.status}`);
  }
  const data = await r.json();
  const newSha = data.content?.sha || null;
  rememberFileVersion(path, newSha);
  return { sha: newSha };
}

// Removes a file. expectedSha must be the version the caller last read; GitHub rejects the delete if it changed.
async function githubDelete(path, commitMessage, expectedSha) {
  if (!expectedSha) throw new Error('github_untracked');
  let r;
  try {
    r = await fetch(githubContentsUrl(path), {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${CREDS.githubToken}`,
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: commitMessage, sha: expectedSha }),
    });
  } catch(err) {
    throw new Error('github_network');
  }
  if (!r.ok) {
    if (r.status === 401) throw new Error('github_401');
    if (r.status === 403) throw new Error('github_403');
    if (r.status === 409) throw new Error('github_409');
    if (r.status === 422) throw new Error('github_422');
    if (r.status === 429) throw new Error('github_429');
    const e = await r.json().catch(() => ({}));
    throw new Error(e.message || `GitHub error ${r.status}`);
  }
  return true;
}

function saveTrackedFile(key, content, commitMessage, params = {}) {
  const path = filePath(key, params);
  return githubPut(path, content, commitMessage, originalFileVersion(path));
}

// ── Save bar cascade ──────────────────────────────────────────────────────────
// Advances to the next queued save bar after one is saved or dismissed.
// Daily order:  patterns → goals-summary → insights → lessons → people-notes → evolution
// Review order: goals-summary → people-notes
// Reflections, the people profile, and threads save without a bar (see afterEntrySaved).
function advanceCascade() {
  const daily = [
    ['_queuedPatterns',     showPatBar],
    ['_queuedGoalsSummary', showGoalsSummaryBar],
    ['_queuedInsights',     showInsightsBar],
    ['_queuedLessons',      showLessonsBar],
    ['_queuedPeopleNotes',  showPeopleNotesBar],
    ['_queuedEvolution',    showEvoBar],
  ];
  const review = [
    ['_queuedGoalsSummary', showGoalsSummaryBar],
    ['_queuedPeopleNotes',  showPeopleNotesBar],
  ];
  for (const [key, fn] of (S.reviewMode ? review : daily)) {
    if (S[key]) { const v = S[key]; S[key] = null; fn(v); return; }
  }
}

function setSaveSt(type, txt) {
  const e = document.getElementById('save-st');
  e.className = `show ${type}`; e.textContent = txt;
}

async function saveEntry() {
  if (!S.pendingEntry || !S.pendingPath) return;
  const btn = document.getElementById('save-go');
  btn.disabled = true;
  setSaveSt('info', 'writing…');
  try {
    const savedEntry = S.pendingEntry;
    const savedVerbatimCount = S.pendingVerbatimCount;
    await githubPut(
      S.pendingPath,
      savedEntry,
      `journal: ${S.pendingPath.split('/').pop().replace('.md', '')}`,
      originalFileVersion(S.pendingPath),
    );
    setSaveSt('ok', 'saved');
    addSys(`saved → ${S.pendingPath}`);
    S.existingEntry = savedEntry;
    S._verbatimCommittedCount = savedVerbatimCount;
    S.pendingEntry = null; S.pendingPath = null; S.pendingVerbatimCount = null;
    clearDraft(S.sessionDate);
    afterEntrySaved();
    setTimeout(() => {
      document.getElementById('save-bar').classList.remove('show');
      document.getElementById('save-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setSaveSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

function dismissSave() {
  S.pendingEntry = null; S.pendingPath = null; S.pendingVerbatimCount = null;
  // Reflections and people counts belong to the entry; they don't save without it
  S.pendingReflections = null; S._pendingPeople = null;
  document.getElementById('save-bar').classList.remove('show');
  document.getElementById('save-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

// ── State doc save ────────────────────────────────────────────────────────────
function setStateSt(type, txt) {
  const e = document.getElementById('state-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showStateBar(content) {
  S.pendingState = content;
  document.getElementById('state-go').disabled = false;
  document.getElementById('state-st').className = '';
  document.getElementById('state-bar').classList.add('show');
}

function dismissState() {
  S.pendingState = null;
  document.getElementById('state-bar').classList.remove('show');
  document.getElementById('state-st').className = '';
}

async function saveState() {
  if (!S.pendingState) return;
  const btn = document.getElementById('state-go');
  btn.disabled = true;
  setStateSt('info', 'writing…');
  try {
    await saveTrackedFile('state', S.pendingState, 'state: update state-of-miles.md');
    S.stateOfMiles = S.pendingState; // update in-memory so current session uses new doc
    setStateSt('ok', 'saved');
    addSys('state doc updated → notes/state-of-miles.md');
    S.pendingState = null;
    setTimeout(() => {
      document.getElementById('state-bar').classList.remove('show');
      document.getElementById('state-st').className = '';
    }, 2400);
  } catch(err) {
    setStateSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Patterns doc save ─────────────────────────────────────────────────────────
function setPatSt(type, txt) {
  const e = document.getElementById('pat-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showPatBar(content) {
  S.pendingPatterns = content;
  document.getElementById('pat-go').disabled = false;
  document.getElementById('pat-st').className = '';
  document.getElementById('pat-bar').classList.add('show');
}

function dismissPatterns() {
  // S.pendingPatterns retained — user can recover via pending badge
  document.getElementById('pat-bar').classList.remove('show');
  document.getElementById('pat-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function savePatterns() {
  if (!S.pendingPatterns) return;
  const btn = document.getElementById('pat-go');
  btn.disabled = true;
  setPatSt('info', 'writing…');
  try {
    await saveTrackedFile('patterns', S.pendingPatterns, 'patterns: update notes/patterns.md');
    S.patterns = S.pendingPatterns;
    setPatSt('ok', 'saved');
    addSys('patterns updated → notes/patterns.md');
    S.pendingPatterns = null;
    setTimeout(() => {
      document.getElementById('pat-bar').classList.remove('show');
      document.getElementById('pat-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setPatSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Goals summary save ────────────────────────────────────────────────────────
function setGoalsSummarySt(type, txt) {
  const e = document.getElementById('goals-summary-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showGoalsSummaryBar(content) {
  S.pendingGoalsSummary = content;
  document.getElementById('goals-summary-go').disabled = false;
  document.getElementById('goals-summary-st').className = '';
  document.getElementById('goals-summary-bar').classList.add('show');
}

function dismissGoalsSummary() {
  // S.pendingGoalsSummary retained — user can recover via pending badge
  document.getElementById('goals-summary-bar').classList.remove('show');
  document.getElementById('goals-summary-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function saveGoalsSummary() {
  if (!S.pendingGoalsSummary) return;
  const btn = document.getElementById('goals-summary-go');
  btn.disabled = true;
  setGoalsSummarySt('info', 'writing…');
  try {
    await saveTrackedFile('goalsSummary', S.pendingGoalsSummary, 'goals-summary: update notes/goals-summary.md');
    S.goals = S.pendingGoalsSummary;
    setGoalsSummarySt('ok', 'saved');
    addSys('goals summary updated → notes/goals-summary.md');
    S.pendingGoalsSummary = null;
    setTimeout(() => {
      document.getElementById('goals-summary-bar').classList.remove('show');
      document.getElementById('goals-summary-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setGoalsSummarySt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Chat insights save ────────────────────────────────────────────────────────
function setInsightsSt(type, txt) {
  const e = document.getElementById('insights-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showInsightsBar(content) {
  S.pendingInsights = content;
  document.getElementById('insights-go').disabled = false;
  document.getElementById('insights-st').className = '';
  document.getElementById('insights-bar').classList.add('show');
}

function dismissInsights() {
  // S.pendingInsights retained — user can recover via pending badge
  // _pendingThreads cleared: if a thread was dependent on this insights block, it should not
  // save without its source note. Thread is dropped when insights is dismissed or discarded.
  document.getElementById('insights-bar').classList.remove('show');
  document.getElementById('insights-st').className = '';
  S._pendingThreads = null;
  updatePendingBadge();
  advanceCascade();
}

async function saveInsights() {
  if (!S.pendingInsights) return;
  const btn = document.getElementById('insights-go');
  btn.disabled = true;
  setInsightsSt('info', 'writing…');
  try {
    await saveTrackedFile('chatInsights', S.pendingInsights, 'insights: update notes/chat-insights.md');
    S.chatInsights = S.pendingInsights;
    setInsightsSt('ok', 'saved');
    addSys('insights updated → notes/chat-insights.md');
    S.pendingInsights = null;
    setTimeout(() => {
      document.getElementById('insights-bar').classList.remove('show');
      document.getElementById('insights-st').className = '';
      updatePendingBadge();
      saveThreads();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setInsightsSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Lessons save ─────────────────────────────────────────────────────────────
function setLessonsSt(type, txt) {
  const e = document.getElementById('lessons-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showLessonsBar(content) {
  S.pendingLessons = content;
  document.getElementById('lessons-go').disabled = false;
  document.getElementById('lessons-st').className = '';
  document.getElementById('lessons-bar').classList.add('show');
}

function dismissLessons() {
  // S.pendingLessons retained — user can recover via pending badge
  document.getElementById('lessons-bar').classList.remove('show');
  document.getElementById('lessons-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function saveLessons() {
  if (!S.pendingLessons) return;
  const btn = document.getElementById('lessons-go');
  btn.disabled = true;
  setLessonsSt('info', 'writing…');
  try {
    await saveTrackedFile('lessons', S.pendingLessons, 'lessons: update notes/lessons.md');
    S.lessons = S.pendingLessons;
    setLessonsSt('ok', 'saved');
    addSys('lessons updated → notes/lessons.md');
    S.pendingLessons = null;
    setTimeout(() => {
      document.getElementById('lessons-bar').classList.remove('show');
      document.getElementById('lessons-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setLessonsSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Threads auto-save (silent, fire-and-forget) ───────────────────────────────
async function saveThreads() {
  if (!S._pendingThreads) return true;
  const patch = S._pendingThreads;
  try {
    const merged = mergeThreadsPatch(S.threads, patch);
    await saveTrackedFile('threads', merged, 'threads: update notes/threads.md');
    if (S._pendingThreads === patch) S._pendingThreads = null;
    S.threads = merged;
    addSys('threads updated → notes/threads.md');
    return true;
  } catch(err) {
    addSys(`threads save failed: ${friendlyError(err)}`);
    return false;
  }
}

// ── Silent saves after the entry (or review) is written ───────────────────────
// Reflections, people-profile counts, and threads are mechanical merges, so they
// save without a bar. A failed reflections save falls back to its bar for retry.
async function saveReflectionItems(items) {
  const path = filePath('reflections');
  const { sha, content } = await getFileInfo(path); // refetch: merge against the latest file
  const merged = mergeReflections(content, S.sessionDate, items);
  await githubPut(path, merged, 'reflections: update notes/reflections.md', sha);
  S.reflections = merged;
}

async function savePeopleSilently() {
  const upd = S._pendingPeople;
  if (!upd || (!upd.names.length && !upd.patch)) { S._pendingPeople = null; return; }
  try {
    const merged = mergePeopleProfile(S.peopleProfile, upd.names, upd.patch, S.sessionDate);
    await saveTrackedFile('peopleProfile', merged, 'people: update notes/people-profile.md');
    S.peopleProfile = merged;
    if (S._pendingPeople === upd) S._pendingPeople = null;
    addSys('people profile updated → notes/people-profile.md');
  } catch(err) {
    addSys(`people profile save failed: ${friendlyError(err)}`);
  }
}

// One dated History line per person or pet the entry tagged. Only people with a
// note or a profile entry get one; a one-off name never creates a note.
const safeNoteName = n => String(n).replace(/[\\/:*?"<>|#^[\]]/g, '').trim();

async function savePeopleHistory() {
  const items = S._pendingHistory;
  S._pendingHistory = null;
  if (!items || !items.length) return;
  const date = S.sessionDate, done = [], failed = [];
  for (const { name, text } of items) {
    const prof = profileEntry(name);
    let target = S.peopleIndex?.get(name.toLowerCase());
    if (!target && !prof) continue;
    if (!target) target = `${filePath(String(prof.type || '').toLowerCase() === 'pet' ? 'petsDir' : 'peopleDir')}/${safeNoteName(prof.name || name)}`;
    try {
      const info = await getFileInfo(`${target}.md`); // refetch: merge against the latest file
      const next = info.exists ? mergePersonHistory(info.content, date, text) : personNoteStub(prof, date, text);
      await githubPut(`${target}.md`, next, `people: history ${target.split('/').pop()} ${date}`, info.exists ? info.sha : null);
      if (!S.peopleIndex) S.peopleIndex = new Map();
      S.peopleIndex.set(name.toLowerCase(), target);
      done.push(name);
    } catch(err) {
      failed.push(name);
      console.warn(`[people history] ${name}:`, err?.message);
    }
  }
  if (done.length) addSys(`history updated → ${done.join(', ')}`);
  if (failed.length) addSys(`history save failed for ${failed.join(', ')}: add it from the journal later`);
}

// "Where things stand" replacements ride on the people-notes save.
async function saveStandingsSafely() {
  const stands = S.pendingStandings;
  S.pendingStandings = null;
  for (const [name, text] of Object.entries(stands || {})) {
    const target = S.peopleIndex?.get(name.toLowerCase());
    if (!target) continue;
    try {
      const info = await getFileInfo(`${target}.md`);
      if (!info.exists) continue;
      await githubPut(`${target}.md`, replaceStanding(info.content, text), `people: standing ${target.split('/').pop()}`, info.sha);
      addSys(`where things stand updated → ${target}.md`);
    } catch(err) {
      addSys(`standing save failed for ${name}: ${friendlyError(err)}`);
    }
  }
}

// Current "Where things stand" for significant people named in this session.
// GitHub reads cost no tokens; the prompt gets at most ~1,500 characters.
async function prefetchStandings() {
  S._standings = '';
  if (!S.peopleIndex || !S.peopleNotes) return;
  const text = (S.messages || []).map(m => typeof m.content === 'string' ? m.content : (m.content?.[0]?.text || '')).join('\n').toLowerCase();
  const names = headingsOf(S.peopleNotes).filter(n => S.peopleIndex.get(n.toLowerCase())
    && new RegExp(`(^|[^a-zà-ÿ])${escRe(n.toLowerCase())}([^a-zà-ÿ]|$)`).test(text)).slice(0, 6);
  const got = await Promise.all(names.map(async n => {
    try {
      const info = await getFileInfo(`${S.peopleIndex.get(n.toLowerCase())}.md`);
      const m = info.exists && /^## Where things stand[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(info.content);
      return m ? `## ${n}\n${m[1].trim()}` : '';
    } catch(e) { return ''; }
  }));
  for (const g of got.filter(Boolean)) {
    if (S._standings.length + g.length > 1500) break;
    S._standings += (S._standings ? '\n\n' : '') + g;
  }
}

async function afterEntrySaved() {
  if (S.pendingReflections && Object.keys(S.pendingReflections).length) {
    const items = S.pendingReflections;
    try {
      await saveReflectionItems(items);
      if (S.pendingReflections === items) S.pendingReflections = null;
      addSys('reflections updated → notes/reflections.md');
    } catch(err) {
      addSys(`reflections save failed: ${friendlyError(err)}`);
      showReflectionsBar(items);
    }
  }
  await savePeopleSilently();
  await savePeopleHistory();
  // A thread that points at a new insight waits for that insight to be saved
  if (S._pendingThreads && !S.pendingInsights && !S._queuedInsights) await saveThreads();
  updatePendingBadge();
}

// ── Pending badge + queue recovery ────────────────────────────────────────────
// Updates the small nav indicator showing how many notes are retained (Later'd) this session.
function pendingNotes() {
  return [
    S.pendingPatterns, S.pendingGoalsSummary, S.pendingInsights,
    S.pendingLessons, S.pendingPeopleNotes, S.pendingEvolution,
    S.pendingEntry ? null : S.pendingReflections, // until the entry saves, reflections ride with it
  ].filter(Boolean);
}

function updatePendingBadge() {
  const count = pendingNotes().length;
  const badge = document.getElementById('pending-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = String(count);
    badge.classList.add('show');
  } else {
    badge.classList.remove('show');
    badge.textContent = '';
  }
}

// Re-surfaces every retained note as a chat bubble when the badge is tapped.
function openPendingQueue() {
  const items = [
    [S.pendingPatterns,     showPatBar],
    [S.pendingGoalsSummary, showGoalsSummaryBar],
    [S.pendingInsights,     showInsightsBar],
    [S.pendingLessons,      showLessonsBar],
    [S.pendingPeopleNotes,  showPeopleNotesBar],
    [S.pendingEvolution,    showEvoBar],
    [S.pendingReflections,  showReflectionsBar],
  ];
  for (const [content, fn] of items) {
    if (content) fn(content);
  }
}

// Discard functions — explicit clear (distinct from Later/dismiss which retains).
function discardPatterns()    { S.pendingPatterns     = null; document.getElementById('pat-bar').classList.remove('show');          document.getElementById('pat-st').className          = ''; updatePendingBadge(); advanceCascade(); }
function discardGoalsSummary(){ S.pendingGoalsSummary = null; document.getElementById('goals-summary-bar').classList.remove('show'); document.getElementById('goals-summary-st').className = ''; updatePendingBadge(); advanceCascade(); }
function discardInsights()    { S.pendingInsights     = null; S._pendingThreads = null; document.getElementById('insights-bar').classList.remove('show');      document.getElementById('insights-st').className      = ''; updatePendingBadge(); advanceCascade(); }
function discardLessons()     { S.pendingLessons      = null; document.getElementById('lessons-bar').classList.remove('show');       document.getElementById('lessons-st').className       = ''; updatePendingBadge(); advanceCascade(); }
function discardPeopleNotes() { S.pendingPeopleNotes  = null; S.pendingStandings = null; document.getElementById('people-notes-bar').classList.remove('show');  document.getElementById('people-notes-st').className  = ''; updatePendingBadge(); advanceCascade(); }
function discardEvolution()   { S.pendingEvolution    = null; document.getElementById('evo-bar').classList.remove('show');           document.getElementById('evo-st').className           = ''; updatePendingBadge(); advanceCascade(); }
function discardReflections() { S.pendingReflections  = null; document.getElementById('reflections-bar').classList.remove('show');   document.getElementById('reflections-st').className   = ''; updatePendingBadge(); advanceCascade(); }

// Saves all retained pending notes in parallel, then clears the session.
// Called from _pendingClearPrompt when user chooses "save all".
// Uses Promise.allSettled so partial GitHub failures don't silently discard unsaved notes:
// only fully successful saves are cleared from pending state; failed saves remain for recovery.
async function _saveAllPendingAndClear(nextDate = null) {
  const jobs = [];
  if (S.pendingPatterns)     jobs.push({ field: 'pendingPatterns',     p: saveTrackedFile('patterns',      S.pendingPatterns,     'patterns: update notes/patterns.md') });
  if (S.pendingGoalsSummary) jobs.push({ field: 'pendingGoalsSummary', p: saveTrackedFile('goalsSummary',  S.pendingGoalsSummary, 'goals-summary: update notes/goals-summary.md') });
  if (S.pendingInsights)     jobs.push({ field: 'pendingInsights',     p: saveTrackedFile('chatInsights',  S.pendingInsights,     'insights: update notes/chat-insights.md') });
  if (S.pendingLessons)      jobs.push({ field: 'pendingLessons',      p: saveTrackedFile('lessons',       S.pendingLessons,      'lessons: update notes/lessons.md') });
  if (S.pendingPeopleNotes)  jobs.push({ field: 'pendingPeopleNotes',  p: saveTrackedFile('peopleNotes',   S.pendingPeopleNotes,  'people-notes: update notes/people-notes.md').then(saveStandingsSafely) });
  if (S.pendingEvolution)    jobs.push({ field: 'pendingEvolution',    p: saveTrackedFile('evolution',     S.pendingEvolution,    'evolution: update notes/evolution.md') });
  if (S.pendingReflections)  jobs.push({ field: 'pendingReflections',  p: saveReflectionItems(S.pendingReflections) });

  const results = await Promise.allSettled(jobs.map(j => j.p));
  const failedNames = [];
  const fieldLabels = {
    pendingPatterns:     'patterns',
    pendingGoalsSummary: 'goals summary',
    pendingInsights:     'insights',
    pendingLessons:      'lessons',
    pendingPeopleNotes:  'people notes',
    pendingEvolution:    'evolution',
    pendingReflections:  'reflections',
  };
  let insightsSaved = false;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      if (jobs[i].field === 'pendingInsights') insightsSaved = true;
      S[jobs[i].field] = null;
    } else {
      failedNames.push(fieldLabels[jobs[i].field] || jobs[i].field);
      console.warn(`[save all pending] ${jobs[i].field} failed:`, r.reason?.message);
    }
  });
  // If insights saved and a dependent thread is waiting, save it before clearing.
  // Thread is retained if its save fails so it can be retried safely.
  if (insightsSaved && S._pendingThreads) {
    const threadsSaved = await saveThreads();
    if (!threadsSaved) failedNames.push('threads');
  }

  updatePendingBadge();
  if (failedNames.length > 0) {
    addSys(`could not save: ${failedNames.join(', ')} — still available via the pending badge`);
  } else {
    _clearAndStart(nextDate);
  }
}

// Inline prompt for resolving retained notes before session reset.
function _pendingClearPrompt(nextDate = null) {
  const existing = document.getElementById('inline-confirm');
  if (existing) existing.remove();
  const count = pendingNotes().length;
  const bar = document.createElement('div');
  bar.id = 'inline-confirm';
  const span = document.createElement('span');
  span.className = 'ic-msg';
  span.textContent = `${count} unsaved note${count === 1 ? '' : 's'} from this session — save or discard before clearing`;
  const saveBtn = document.createElement('button');
  saveBtn.className = 'ic-yes'; saveBtn.textContent = 'save all';
  saveBtn.onclick = () => { bar.remove(); _saveAllPendingAndClear(nextDate); };
  const discardBtn = document.createElement('button');
  discardBtn.className = 'ic-no'; discardBtn.textContent = 'discard';
  discardBtn.onclick = () => { bar.remove(); _clearAndStart(nextDate); };
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'ic-no'; cancelBtn.textContent = 'cancel';
  cancelBtn.onclick = () => bar.remove();
  bar.append(span, saveBtn, discardBtn, cancelBtn);
  document.getElementById('input-wrap').prepend(bar);
}

// ── People notes save ─────────────────────────────────────────────────────────
function setPeopleNotesSt(type, txt) {
  const e = document.getElementById('people-notes-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showPeopleNotesBar(content) {
  S.pendingPeopleNotes = content;
  document.getElementById('people-notes-go').disabled = false;
  document.getElementById('people-notes-st').className = '';
  document.getElementById('people-notes-bar').classList.add('show');
}

function dismissPeopleNotes() {
  // S.pendingPeopleNotes retained — user can recover via pending badge
  document.getElementById('people-notes-bar').classList.remove('show');
  document.getElementById('people-notes-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function savePeopleNotes() {
  if (!S.pendingPeopleNotes) return;
  const btn = document.getElementById('people-notes-go');
  btn.disabled = true;
  setPeopleNotesSt('info', 'writing…');
  try {
    await saveTrackedFile('peopleNotes', S.pendingPeopleNotes, 'people-notes: update notes/people-notes.md');
    S.peopleNotes = S.pendingPeopleNotes;
    await saveStandingsSafely();
    setPeopleNotesSt('ok', 'saved');
    addSys('people notes updated → notes/people-notes.md');
    S.pendingPeopleNotes = null;
    setTimeout(() => {
      document.getElementById('people-notes-bar').classList.remove('show');
      document.getElementById('people-notes-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setPeopleNotesSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Review save ───────────────────────────────────────────────────────────────
function setReviewSt(type, txt) {
  const e = document.getElementById('review-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showReviewBar(content) {
  S.pendingReview = content;
  document.getElementById('review-go').disabled = false;
  document.getElementById('review-st').className = '';
  document.getElementById('review-bar').classList.add('show');
}

function dismissReview() {
  S.pendingReview = null;
  document.getElementById('review-bar').classList.remove('show');
  document.getElementById('review-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function saveReview() {
  if (!S.pendingReview) return;
  const btn = document.getElementById('review-go');
  btn.disabled = true;
  setReviewSt('info', 'writing…');
  try {
    const merged = mergeReviewEntry(S.existingReview, S.pendingReview);
    await saveTrackedFile('reviewLog', merged, 'review: update goals/review-log.md');
    S.reviewLog = merged;
    S.existingReview = merged;
    setReviewSt('ok', 'saved');
    addSys('review saved → goals/review-log.md');
    S.pendingReview = null;
    savePeopleSilently();
    setTimeout(() => {
      document.getElementById('review-bar').classList.remove('show');
      document.getElementById('review-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setReviewSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Evolution save ────────────────────────────────────────────────────────────
function setEvoSt(type, txt) {
  const e = document.getElementById('evo-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showEvoBar(content) {
  S.pendingEvolution = content;
  document.getElementById('evo-go').disabled = false;
  document.getElementById('evo-st').className = '';
  document.getElementById('evo-bar').classList.add('show');
}

function dismissEvolution() {
  // S.pendingEvolution retained — user can recover via pending badge
  document.getElementById('evo-bar').classList.remove('show');
  document.getElementById('evo-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function saveEvolution() {
  if (!S.pendingEvolution) return;
  const btn = document.getElementById('evo-go');
  btn.disabled = true;
  setEvoSt('info', 'writing…');
  try {
    await saveTrackedFile('evolution', S.pendingEvolution, 'evolution: update notes/evolution.md');
    S.evolution = S.pendingEvolution;
    S.evoTrigger = false;
    try { localStorage.setItem('ar_evo_offered', S.sessionDate); } catch(e) {}
    setEvoSt('ok', 'saved');
    addSys('evolution updated → notes/evolution.md');
    S.pendingEvolution = null;
    setTimeout(() => {
      document.getElementById('evo-bar').classList.remove('show');
      document.getElementById('evo-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setEvoSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

// ── Reflections log save ──────────────────────────────────────────────────────
function setReflectionsSt(type, txt) {
  const e = document.getElementById('reflections-st');
  e.className = `show ${type}`; e.textContent = txt;
}

function showReflectionsBar(content) {
  S.pendingReflections = content;
  document.getElementById('reflections-go').disabled = false;
  document.getElementById('reflections-st').className = '';
  document.getElementById('reflections-bar').classList.add('show');
}

function dismissReflections() {
  // S.pendingReflections retained — user can recover via pending badge
  document.getElementById('reflections-bar').classList.remove('show');
  document.getElementById('reflections-st').className = '';
  updatePendingBadge();
  advanceCascade();
}

async function saveReflections() {
  if (!S.pendingReflections) return;
  const btn = document.getElementById('reflections-go');
  btn.disabled = true;
  setReflectionsSt('info', 'writing…');
  try {
    await saveReflectionItems(S.pendingReflections);
    setReflectionsSt('ok', 'saved');
    addSys('reflections updated → notes/reflections.md');
    S.pendingReflections = null;
    setTimeout(() => {
      document.getElementById('reflections-bar').classList.remove('show');
      document.getElementById('reflections-st').className = '';
      updatePendingBadge();
      advanceCascade();
    }, 2400);
  } catch(err) {
    setReflectionsSt('err', friendlyError(err));
    btn.disabled = false;
  }
}

function showSaveBar(entry) {
  S.pendingEntry = finalizeDailyEntry(entry);
  S.pendingPath  = filePath('daily', { date: S.sessionDate });
  S.pendingVerbatimCount = S.verbatimInputs.length;
  document.getElementById('save-path').textContent = S.pendingPath;
  document.getElementById('save-go').disabled = false;
  document.getElementById('save-st').className = '';
  document.getElementById('save-bar').classList.add('show');
}

// ── Claude API (with one retry) ───────────────────────────────────────────────
// main: conversation, entry writing, reviews. light: small mechanical jobs.
const MODELS = Object.freeze({
  main:  'claude-sonnet-5-5',
  light: 'claude-haiku-5-5',
});

// opts: system (string, replaces the journal prompt), model, effort, maxTokens.
// The journal system prompt is two cached blocks (static persona + frozen session
// context, 1h TTL); buildCallMessages adds a 5-minute breakpoint on the history.
async function callClaude(messages, opts = {}, retrying = false) {
  const { system = null, model = MODELS.main, effort = 'low', maxTokens = 4000, cache = true } = opts;
  const block = text => cache
    ? { type: 'text', text, cache_control: { type: 'ephemeral', ttl: '1h' } }
    : { type: 'text', text };
  const body = {
    model,
    max_tokens: maxTokens,
    system: system !== null ? [block(system)] : [block(STATIC_PROMPT), block(getSysPrompt())],
    messages,
    output_config: { effort },
  };
  const headers = {
    'Content-Type': 'application/json',
    'x-api-key': CREDS.anthropicKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (model === MODELS.main) {
    // Server-side fallback if the model declines a request
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(e.error?.message || `API error ${r.status}`);
    }
    const data = await r.json();
    if (data.usage) console.log(`[claude ${model}]`, data.usage);
    if (data.stop_reason === 'refusal') throw new Error('claude_refusal');
    if (data.stop_reason === 'max_tokens') console.warn(`[claude ${model}] stopped at max_tokens`);
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    if (!text) throw new Error('empty response');
    return text;
  } catch(err) {
    if (!retrying && err.message.includes('429')) {
      setStat('thinking', 'rate limited — retrying in 65s…');
      await new Promise(r => setTimeout(r, 65000));
      return callClaude(messages, opts, true);
    }
    if (!retrying && (err.message.includes('network') || err.message.includes('fetch') || err.message.includes('Failed'))) {
      await new Promise(r => setTimeout(r, 1200));
      return callClaude(messages, opts, true);
    }
    throw err;
  }
}

// ── Conversation history sent to the model ────────────────────────────────────
// The full session is sent (cached reads are cheap), with attached reference notes.
// Very long sessions drop old turns in steps of 50 so the cached prefix stays stable.
const HISTORY_LIMIT = 200;
const HISTORY_TRIM_STEP = 50;

function buildCallMessages() {
  let msgs = S.messages;
  if (msgs.length > HISTORY_LIMIT) {
    let start = 2 + Math.ceil((msgs.length - HISTORY_LIMIT) / HISTORY_TRIM_STEP) * HISTORY_TRIM_STEP;
    while (start < msgs.length && msgs[start].role !== 'user') start++;
    msgs = [...msgs.slice(0, 2), ...msgs.slice(start)];
  }
  const out = msgs.map(m => ({ role: m.role, content: m.ctx ? `${m.ctx}\n\n${m.content}` : m.content }));
  // Cache everything up to the latest assistant turn; the next request reads it back
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].role === 'assistant') {
      out[i] = { role: 'assistant', content: [{ type: 'text', text: out[i].content, cache_control: { type: 'ephemeral' } }] };
      break;
    }
  }
  return out;
}

// ── Em-dash repair for saved text ─────────────────────────────────────────────
// Lines with an em dash that Miles didn't type herself are rewritten by the light
// model (punctuation only). Her own phrases with em dashes are left alone.
async function repairDashes(blocks) {
  const own = (S.verbatimInputs || []).join('\n');
  const hits = [];
  for (const [key, text] of Object.entries(blocks)) {
    if (!text) continue;
    text.split('\n').forEach((line, i) => {
      if (!line.includes('—')) return;
      const foreign = [...line.matchAll(/—/g)].some(m => {
        const around = line.slice(Math.max(0, m.index - 12), m.index + 13);
        return !own.includes(around);
      });
      if (foreign) hits.push({ key, i, line });
    });
  }
  if (!hits.length) return blocks;
  try {
    const raw = await callClaude(
      [{ role: 'user', content: JSON.stringify(hits.map(h => h.line)) }],
      {
        system: 'You fix punctuation in journal text. For each line in the JSON array, replace every em dash (—) with a period, comma, colon, or parentheses, whichever reads naturally. Change nothing else: same words, same order, same markdown. Reply with only a JSON array of the rewritten lines, the same length and order.',
        model: MODELS.light, effort: 'low', maxTokens: 8000, cache: false,
      },
    );
    const fixed = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
    if (!Array.isArray(fixed) || fixed.length !== hits.length) throw new Error('length mismatch');
    const out = { ...blocks };
    const split = {};
    hits.forEach((h, n) => {
      split[h.key] = split[h.key] || out[h.key].split('\n');
      if (typeof fixed[n] === 'string' && fixed[n].trim()) split[h.key][h.i] = fixed[n];
    });
    for (const [key, lines] of Object.entries(split)) out[key] = lines.join('\n');
    return out;
  } catch(err) {
    console.warn('[dash repair] skipped:', err.message);
    return blocks;
  }
}

// ── Marker blocks in model output ─────────────────────────────────────────────
const NOTE_MARKERS = ['ENTRY', 'REFLECTIONS', 'STATE', 'GOALS_SUMMARY', 'PATTERNS', 'CHAT_INSIGHTS', 'LESSONS', 'THREADS', 'PEOPLE', 'PEOPLE_NOTES', 'PEOPLE_HISTORY', 'EVOLUTION', 'REVIEW'];

function extractBlocks(reply) {
  const blocks = {};
  for (const name of NOTE_MARKERS) {
    const v = extractBetween(reply, `<<<${name}_START>>>`, `<<<${name}_END>>>`);
    if (v) blocks[name] = v;
  }
  return blocks;
}

function displayText(reply) {
  return reply
    .replace(/<<<([A-Z_]+)_START>>>[\s\S]*?(<<<\1_END>>>|$)/g, '')
    .replace(/<<<[A-Z_]+>>>/g, '')
    .trim();
}

// Merges each note patch into the file as loaded this session and queues its bar.
// `queue` true: hold bars until the entry/review bar clears.
function queueNoteUpdates(b, queue) {
  const put = (queuedKey, pendingKey, value) => {
    if (queue) S[queuedKey] = value; else S[pendingKey] = value;
  };
  if (b.STATE)         showStateBar(mergeStatePatch(S.stateOfMiles, b.STATE));
  const L = (txt, doc) => linkPeopleMentions(txt, doc);
  if (b.PATTERNS)      put('_queuedPatterns',     'pendingPatterns',     mergePatternsPatch(S.patterns, L(b.PATTERNS, S.patterns)));
  if (b.GOALS_SUMMARY) put('_queuedGoalsSummary', 'pendingGoalsSummary', L(b.GOALS_SUMMARY, ''));
  if (b.CHAT_INSIGHTS) put('_queuedInsights',     'pendingInsights',     prependEntries(S.chatInsights, L(b.CHAT_INSIGHTS, S.chatInsights), 'Chat Insights', '\n\n---\n\n'));
  if (b.LESSONS)       put('_queuedLessons',      'pendingLessons',      prependEntries(S.lessons, L(b.LESSONS, S.lessons), 'Lessons', '\n\n'));
  if (b.PEOPLE_NOTES) {
    const { patch, stands } = splitStandings(b.PEOPLE_NOTES);
    S.pendingStandings = Object.keys(stands).length ? stands : null;
    put('_queuedPeopleNotes', 'pendingPeopleNotes', appendPeopleNotes(S.peopleNotes, L(patch, S.peopleNotes)));
  }
  if (b.EVOLUTION)     put('_queuedEvolution',    'pendingEvolution',    prependEvolution(S.evolution, L(b.EVOLUTION, S.evolution)));
  if (b.THREADS)       S._pendingThreads = b.THREADS;
}

// ── Finalize: write the entry and note updates in one call ────────────────────
// The finalize instructions ride on the cached conversation as one extra user
// turn, so they cost input tokens only when an entry is actually written.
async function runFinalize() {
  if (S._finalizing) return;
  S._finalizing = true;
  S.thinking = true;
  document.getElementById('send-btn').disabled = true;
  setStat('thinking', 'writing the entry…');
  showDots();
  try {
    const msgs = buildCallMessages();
    if (!S.brief) await prefetchStandings();
    const instructions = buildFinalizePrompt();
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'user') last.content = `${typeof last.content === 'string' ? last.content : last.content[0].text}\n\n${instructions}`;
    else msgs.push({ role: 'user', content: instructions });
    const reply = await callClaude(msgs, { effort: 'medium', maxTokens: 16000 });
    hideDots();
    let b = extractBlocks(reply);
    if (!b.ENTRY) {
      addSys(reply.includes('<<<ENTRY_START>>>')
        ? 'entry was cut off before it finished — say "write it up" to retry'
        : 'entry was not generated — say "write it up" to retry');
      return;
    }
    setStat('thinking', 'checking punctuation…');
    b = await repairDashes(b);
    S.pendingReflections = Object.fromEntries(Object.entries(parseReflectionItems(b.REFLECTIONS)).map(([k, v]) => [k, linkReflectionNames(v)]));
    const people = readModelDaily(parseFrontmatter(b.ENTRY).data).people;
    S._pendingPeople = (people.length || b.PEOPLE) ? { names: people, patch: b.PEOPLE || '' } : null;
    S._pendingHistory = parsePeopleHistory(b.PEOPLE_HISTORY);
    queueNoteUpdates(b, true);
    const line = displayText(reply) || 'Entry ready.';
    addMsg('assistant', line);
    if (S.messages[S.messages.length - 1]?.role === 'user') S.messages.push({ role: 'assistant', content: line });
    saveDraft();
    showSaveBar(b.ENTRY);
  } catch(err) {
    hideDots();
    addSys(`error: ${friendlyError(err)}`);
  } finally {
    S._finalizing = false;
    S.thinking = false;
    document.getElementById('send-btn').disabled = false;
    setStat('ready', `${S.backlog ? 'backlog' : 'ready'} — ${S.sessionDate}`);
  }
}

// ── Send message ──────────────────────────────────────────────────────────────
const WRITE_IT_UP_RE = /^(ok(ay)?[,.!\s]*)?(please\s+)?(write it up|write the entry|save it|wrap (it )?up|let'?s wrap( it)? up|finali[sz]e( it)?)[.!\s]*$/i;

async function sendMsg() {
  const inp = document.getElementById('inp');
  const raw = inp.value;
  const txt = raw.trim();
  if (!txt || S.thinking) return;

  if (!S.brief && !S.reviewMode && BRIEF_RE.some(t => t.test(txt))) {
    S.brief = true;
    S._pendingNote = briefNote();
    document.getElementById('brief-btn').classList.add('on');
    syncBriefBtn();
    addSys('brief mode on');
  }

  inp.value = ''; inp.style.height = 'auto';
  addMsg('user', txt);
  const ctx = buildTurnContext(txt);
  S.messages.push(ctx ? { role: 'user', content: txt, ctx } : { role: 'user', content: txt });
  if (!S.reviewMode) S.verbatimInputs.push(raw);
  saveDraft();

  // "write it up" goes straight to the entry; no conversational reply needed first
  if (!S.reviewMode && WRITE_IT_UP_RE.test(txt) && S.messages.length > 4) {
    await runFinalize();
    return;
  }

  S.thinking = true;
  document.getElementById('send-btn').disabled = true;
  setStat('thinking', '…');
  showDots();

  let finalize = false;
  try {
    const reply = await callClaude(
      buildCallMessages(),
      S.reviewMode ? { system: S.reviewSystemPrompt, effort: 'medium', maxTokens: 12000 } : { effort: 'low', maxTokens: 4000 },
    );
    hideDots();
    const b = extractBlocks(reply);
    const dispContent = displayText(reply) || (b.REVIEW ? 'Review ready.' : 'Done.');
    addMsg('assistant', dispContent);
    S.messages.push({ role: 'assistant', content: dispContent });
    saveDraft();

    if (S.reviewMode) {
      // Review order: review → goals-summary → people-notes; people profile saves with the review
      if (b.PEOPLE) S._pendingPeople = { names: [], patch: b.PEOPLE };
      queueNoteUpdates({ GOALS_SUMMARY: b.GOALS_SUMMARY, PEOPLE_NOTES: b.PEOPLE_NOTES }, !!b.REVIEW);
      if (b.REVIEW) showReviewBar(b.REVIEW);
      else { advanceCascade(); updatePendingBadge(); }
      setStat('ready', `review — ${S.sessionDate}`);
    } else {
      finalize = reply.includes('<<<READY_TO_FINALIZE>>>') || !!b.ENTRY;
      setStat('ready', `${S.backlog ? 'backlog' : 'ready'} — ${S.sessionDate}`);
      if (reply.includes('<<<FETCH_DEEP>>>') && !S.deepFetched) {
        S.deepFetched = true;
        fetchDeepEntries().then(deepEntries => {
          if (deepEntries.length) {
            S._deepContext = 'DEEPER CONTEXT (entries 4 to 10 days back)\n' + deepEntries.map(e => `--- ${e.date} ---\n${compressEntry(e.content)}`).join('\n\n');
            addSys('deeper context loaded');
          }
        }).catch(() => {});
      }
    }
  } catch(err) {
    hideDots();
    addSys(`error: ${friendlyError(err)}`);
    setStat('error', friendlyError(err));
  } finally {
    S.thinking = false;
    document.getElementById('send-btn').disabled = false;
  }
  if (finalize) await runFinalize();
}

// ── New session ───────────────────────────────────────────────────────────────
// nextDate: start a backlog session for that past day instead of today.
function newSess(nextDate = null) {
  if (pendingNotes().length) {
    _pendingClearPrompt(nextDate);
    return;
  }
  if (S.messages.length > 0) {
    inlineConfirm(nextDate ? `clear this session and log ${nextDate}?` : 'clear this session?', () => _clearAndStart(nextDate));
    return;
  }
  _clearAndStart(nextDate);
}

function resetSessionState() {
  S.messages = []; S.pendingEntry = null; S.pendingPath = null; S.pendingVerbatimCount = null; S.pendingState = null;
  S.verbatimInputs = []; S._verbatimCommittedCount = 0;
  S.brief = false; S.existingEntry = null; S.recentEntries = []; S.stateOfMiles = null;
  S.goals = null; S.patterns = null; S.pendingPatterns = null;
  S.chatInsights = null; S.pendingInsights = null; S._queuedInsights = null;
  S.lessons = null; S.pendingLessons = null; S._queuedLessons = null;
  S.threads = null; S._pendingThreads = null;
  S.pendingGoalsSummary = null; S._queuedGoalsSummary = null;
  S.deepFetched = false; S._queuedPatterns = null;
  S.peopleProfile = null; S.peopleIndex = null; S._pendingPeople = null;
  S.peopleNotes = null; S.pendingPeopleNotes = null; S._queuedPeopleNotes = null;
  S.pendingStandings = null; S._pendingHistory = null; S._standings = '';
  S.evolution = null; S.pendingEvolution = null; S.evoTrigger = false; S._queuedEvolution = null;
  S.reflections = null; S.pendingReflections = null;
  S.reviewMode = false; S.pendingReview = null; S.existingReview = null; S.reviewLog = null;
  S._deepContext = null; S._cachedSysPrompt = null; S.reviewSystemPrompt = null;
  S._injected = new Set(); S._injectedChars = 0; S._pendingNote = null; S._finalizing = false;
  S._fileVersions = Object.create(null);
}

function _clearAndStart(nextDate = null) {
  resetSessionState();
  ['pat', 'goals-summary', 'insights', 'lessons', 'state', 'people', 'people-notes', 'evo', 'reflections', 'review', 'save'].forEach(id => {
    document.getElementById(`${id}-bar`)?.classList.remove('show');
    const st = document.getElementById(`${id}-st`);
    if (st) st.className = '';
  });
  updatePendingBadge();
  document.getElementById('brief-btn').classList.remove('on');
  syncBriefBtn();
  document.getElementById('review-btn').classList.remove('on');
  const ri = document.getElementById('review-ind');
  if (ri) ri.classList.remove('on');
  resetChat('<div id="chat-empty"><span id="chat-empty-day"></span></div>');
  document.getElementById('save-go').disabled = false;
  _initSessionMeta(nextDate);
  startSess();
}

// backlogDate: a past day being logged today. Otherwise today (or yesterday before 3am).
function _initSessionMeta(backlogDate = null) {
  const today = todayManila();
  S.enteredDate = today;
  if (backlogDate && backlogDate < today) {
    S.sessionDate = backlogDate;
  } else if (hourManila() < 3) {
    S.sessionDate = daysAgo(today, 1);
  } else {
    S.sessionDate = today;
  }
  S.backlog = !!backlogDate && backlogDate < today;
  const [y, m, d] = S.sessionDate.split('-').map(Number);
  const sessionDt = new Date(Date.UTC(y, m - 1, d));
  S.sessionDow = dowManila(sessionDt);
  S.sessionDay = dayIndexManila(sessionDt);
  syncSessionHeader();
}

function syncSessionHeader() {
  const wm = document.getElementById('wm-date');
  if (wm) wm.textContent = S.backlog ? `${fmtDisplayDate(S.sessionDate)} · backlog` : fmtDisplayDate(S.sessionDate);
  const emptyDay = document.getElementById('chat-empty-day');
  if (emptyDay) emptyDay.textContent = S.sessionDow;
  ensureDaySep(S.sessionDate);
}

// ── Generic GitHub file fetcher ───────────────────────────────────────────────
// Only a genuine 404 becomes null. Authentication, rate-limit, and network
// failures propagate so the app cannot mistake missing context for empty data.
async function fetchEntry(path, { required = false, trackVersion = false } = {}) {
  const info = await getFileInfo(path);
  if (!info.exists && required) throw new Error(`github_missing:${path}`);
  if (trackVersion) rememberFileVersion(path, info.sha);
  return info.content;
}

function fetchManagedFile(key, params = {}, options = {}) {
  const spec = FILES[key];
  const path = filePath(key, params);
  return fetchEntry(path, {
    required: options.required ?? spec.required,
    trackVersion: options.trackVersion ?? true,
  });
}

function fetchTodayEntry() {
  return fetchManagedFile('daily', { date: S.sessionDate });
}

// ── Compress entry: short health line, flags, first narrative paragraph ──────
// Scores and reflections reach the prompt through the trend tables instead.
function compressEntry(content) {
  if (!content) return '';
  const d = readDaily(content);
  const parts = [];
  const h = d.health;
  const hm = m => `${Math.floor(m / 60)}h ${m % 60}m`;
  const health = [
    h.sleep_score !== null && `sleep score ${h.sleep_score}`,
    h.sleep_duration !== null && `slept ${hm(h.sleep_duration)}`,
    h.SPO2_minimimum !== null && `SpO2 low ${h.SPO2_minimimum}%`,
    h.RHR !== null && `RHR ${h.RHR}`,
    h.HRV !== null && `HRV ${h.HRV}`,
    h.strain !== null && `strain ${h.strain}`,
    h.steps !== null && `steps ${h.steps}`,
  ].filter(Boolean);
  if (health.length) parts.push(`health: ${health.join(', ')}`);
  if (d.flags.length) parts.push(`flags: ${d.flags.join('; ')}`);
  const narrative = extractMarkdownSection(content, 'Narrative');
  if (narrative) {
    const paraEnd = narrative.indexOf('\n\n');
    const para = paraEnd !== -1 ? narrative.slice(0, paraEnd) : narrative.slice(0, 600);
    if (para) parts.push(para);
  } else {
    // Earlier schema-v3 entries use ## Summary
    const summary = extractMarkdownSection(content, 'Summary');
    if (summary) parts.push(summary.slice(0, 1600));
  }
  return parts.join('\n') || (d.fm.found ? d.fm.body : content).slice(0, 500);
}

function fetchGoals()         { return fetchManagedFile('goalsSummary'); }
function fetchGoalsFull()     { return fetchManagedFile('goalsCurrent'); }
function fetchPatterns()      { return fetchManagedFile('patterns'); }
function fetchChatInsights()  { return fetchManagedFile('chatInsights'); }
function fetchLessons()       { return fetchManagedFile('lessons'); }
function fetchThreads()       { return fetchManagedFile('threads'); }
function fetchPeopleProfile() { return fetchManagedFile('peopleProfile'); }
// File names in knowledge/people and knowledge/pets; a failed listing just means no links.
async function fetchPeopleFiles() {
  const out = [];
  for (const key of ['peopleDir', 'petsDir']) {
    try {
      const dir = filePath(key);
      const r = await fetch(githubContentsUrl(dir), { cache: 'no-store', headers: { 'Authorization': `Bearer ${CREDS.githubToken}`, 'Accept': 'application/vnd.github.v3+json' } });
      if (!r.ok) continue;
      for (const f of await r.json()) if (f.type === 'file') out.push({ dir, name: f.name });
    } catch(e) { /* offline or missing folder */ }
  }
  return out;
}
function fetchPeopleNotes()   { return fetchManagedFile('peopleNotes'); }
function fetchEvolution()     { return fetchManagedFile('evolution'); }
function fetchReflections()   { return fetchManagedFile('reflections'); }
function fetchReviewLog()     { return fetchManagedFile('reviewLog'); }
function fetchGoalsCurrent()  { return fetchManagedFile('goalsCurrent'); }

function parseEvolutionDate(content) {
  if (!content) return null;
  const m = content.match(/last_updated:\s*(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function parseLastReviewDate(content) {
  if (!content) return null;
  const dates = [...content.matchAll(/^##[^\n]*?(\d{4}-\d{2}-\d{2})[^\n]*$/gm)]
    .map(match => match[1])
    .sort();
  return dates.length ? dates[dates.length - 1] : null;
}

function hasIncompleteReview(content) {
  if (!content) return false;
  const lastBlock = content.lastIndexOf('\n## ');
  if (lastBlock === -1 && !content.startsWith('## ')) return false;
  const blockStart = lastBlock === -1 ? 0 : lastBlock + 1;
  const block = content.slice(blockStart);
  return /\*\*Status: incomplete\*\*/i.test(block);
}

function mergeReviewEntry(existingContent, newBlock) {
  if (!existingContent || !hasIncompleteReview(existingContent)) {
    return existingContent ? existingContent + '\n\n---\n\n' + newBlock : newBlock;
  }
  // Find the last ## YYYY-MM-DD block and replace it
  const lastIdx = existingContent.lastIndexOf('\n## ');
  const blockStart = lastIdx === -1 ? 0 : lastIdx + 1;
  return existingContent.slice(0, blockStart).trimEnd() + (blockStart > 0 ? '\n\n---\n\n' : '') + newBlock;
}

function _computeEvoTrigger(evolutionContent) {
  const lastDate = parseEvolutionDate(evolutionContent);
  const daysSince = lastDate
    ? Math.floor((Date.now() - new Date(lastDate + 'T00:00:00Z')) / 86400000)
    : 999;
  let lastOffered = null;
  try { lastOffered = localStorage.getItem('ar_evo_offered'); } catch(e) {}
  const daysSinceOffered = lastOffered
    ? Math.floor((Date.now() - new Date(lastOffered + 'T00:00:00Z')) / 86400000)
    : 999;
  return daysSince >= 90 && daysSinceOffered >= 7;
}

// ── Fetch entries 4–10 days ago in parallel (triggered by <<<FETCH_DEEP>>>) ───
async function fetchDeepEntries() {
  const dates = [4,5,6,7,8,9,10].map(n => daysAgo(S.sessionDate, n));
  const results = await Promise.allSettled(
    dates.map(date =>
      fetchEntry(filePath('daily', { date })).then(content => content ? { date, content } : null)
    )
  );
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return results
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);
}

// ── Date helper — subtract N days from a YYYY-MM-DD string ───────────────────
function daysAgo(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - n);
  return dt.toISOString().slice(0, 10);
}

// ── Fetch last N daily entries in parallel (default 3, 4 when date lock fired) ─
async function fetchRecentEntries(count = 3) {
  const dates = Array.from({length: count}, (_, i) => daysAgo(S.sessionDate, i + 1));
  const results = await Promise.allSettled(
    dates.map(date =>
      fetchEntry(filePath('daily', { date })).then(content => content ? { date, content } : null)
    )
  );
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return results
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);
}

// ── Fetch State of Miles doc ──────────────────────────────────────────────────
function fetchStateOfMiles() {
  return fetchManagedFile('state');
}

// ── Graymatter scores (0–100) from a daily entry ─────────────────────────────
// Flat properties first; older entries' nested 1–5 graymatter block × 20.
function parseGraymatter(content) {
  if (!content) return null;
  const { scores } = readDaily(content);
  const out = {};
  for (const [mk, , label] of SCORE_FIELDS) if (scores[mk] !== null) out[label] = scores[mk];
  return Object.keys(out).length ? out : null;
}

// ── Reflection text from a daily entry (property link aliases, nested fallback) ─
function parseReflection(content) {
  if (!content) return null;
  const { reflections: r } = readDaily(content);
  const gratitude = r.gratitude ? [r.gratitude] : [];
  const wins = r.win ? [r.win] : [];
  const memory = r.memory || null;
  return (gratitude.length || wins.length || memory) ? { gratitude, wins, memory } : null;
}

// ── Build reflection trend string for system prompt ───────────────────────────
function buildReflectionTrend(entries) {
  const rows = entries
    .map(e => ({ date: e.date, r: parseReflection(e.content) }))
    .filter(e => e.r);
  if (!rows.length) return '';
  const lines = rows.map(({ date, r }) =>
    `${date}: grateful for [${r.gratitude[0] || '—'}] · win: [${r.wins[0] || '—'}] · memory: [${r.memory || '—'}]`);
  return `RECENT REFLECTION (last ${rows.length} days)\n${lines.join('\n')}`;
}

// ── Build graymatter trend string for system prompt (her 1–5 scale) ─────────
function buildGraymatterTrend(entries) {
  const rows = entries
    .map(e => ({ date: e.date, scores: parseGraymatter(e.content) }))
    .filter(e => e.scores);
  if (!rows.length) return '';
  const lines = rows.map(({ date, scores }) =>
    `${date}: ` + Object.entries(scores).map(([k, v]) => `${k} ${Math.round(v / 2) / 10}/5`).join(' · ')
  );
  return `RECENT GRAYMATTER (last ${rows.length} days, 1–5 scale)\n${lines.join('\n')}`;
}

// ── Load session context — used at start + on draft restore ──────────────────
async function loadSessionContext() {
  const lockFired = S.sessionDate !== todayManila();
  const [existing, recentEntries, stateOfMiles, goals, patterns, chatInsights, lessons, threads, peopleProfile, peopleNotes, evolution, reviewLog, reflections, peopleFiles] = await Promise.all([
    fetchTodayEntry(),
    fetchRecentEntries(lockFired ? 4 : 3),
    fetchStateOfMiles(),
    fetchGoals(),
    fetchPatterns(),
    fetchChatInsights(),
    fetchLessons(),
    fetchThreads(),
    fetchPeopleProfile(),
    fetchPeopleNotes(),
    fetchEvolution(),
    fetchReviewLog(),
    fetchReflections(),
    fetchPeopleFiles(),
  ]);
  S.existingEntry = existing;
  S.recentEntries = recentEntries;
  S.stateOfMiles  = stateOfMiles;
  S.goals         = goals;
  S.patterns      = patterns;
  S.chatInsights  = chatInsights;
  S.lessons       = lessons;
  S.threads       = threads;
  S.peopleProfile = peopleProfile;
  S.peopleIndex   = buildPeopleIndex(peopleProfile, peopleFiles);
  S.peopleNotes   = peopleNotes;
  S.evolution     = evolution;
  S.reviewLog     = reviewLog;
  S.reflections   = reflections;
  S.evoTrigger    = !S.backlog && _computeEvoTrigger(evolution);
  if (S.evoTrigger) { try { localStorage.setItem('ar_evo_offered', S.sessionDate); } catch(e) {} }
}

// ── Opening message (openers live here, not in the cached system prompt) ──────
function buildOpening(existing) {
  const h = hourManila();
  const hDisplay = `${h % 24}:00`;
  let intro;
  if (S.backlog) {
    intro = `Start a backlog journal session for ${S.sessionDow}, ${S.sessionDate}. Miles is logging that day now, on ${S.enteredDate} at ${hDisplay} Manila time. Open with something like "Let's do ${S.sessionDow}. What do you remember?" and ask for that day's Bevel data.`;
  } else {
    const lockFired = S.sessionDate !== todayManila();
    const timeHint = lockFired
      ? `late night in Manila, writing the entry for ${S.sessionDate} (the day just ended)`
      : `${hDisplay} (${h < 8 ? 'early morning' : h >= 22 ? 'late night' : h >= 18 ? 'evening' : h >= 12 ? 'afternoon' : 'morning'})`;
    intro = `Start the journal session. It is ${timeHint} in Manila.

OPENERS (pick one that fits the hour and her energy, or say something in the same spirit):
Morning (before 12:00): "Good morning. How's your soul before your personality fully loads?" / "Morning. What feels true before the day gets loud?" / "Early start. What's been happening?" (before 8:00)
Afternoon (12:00 to 17:59): "Good afternoon. What's been taking up space so far?" / "Afternoon. Are we okay, pretending to be okay, or still gathering data?"
Evening (18:00 to 21:59): "Early evening. What stuck with you today?" / "Evening. What are we debriefing tonight?" / "Walk me through it."
Late night (22:00 and after): "Late night check-in. What feels heavier after dark?" / "Still up. Is this insight, anxiety, or a surprise third thing?"
Anytime: "Ready when you are."`;
  }
  if (!existing) return intro;
  return `${intro}

${S.sessionDate} already has an entry. Treat this as a continuation of the same day; the final entry will cover the whole day. Scores below are on her 1–5 scale.

EXISTING ENTRY:
${entryForModel(existing)}`;
}

// ── Start session ─────────────────────────────────────────────────────────────
async function startSess() {
  setStat('thinking', '…');
  S.thinking = true;
  document.getElementById('send-btn').disabled = true;
  showDots();

  try {
    await loadSessionContext();
    const openingContent = buildOpening(S.existingEntry);
    const reply = await callClaude([{ role: 'user', content: openingContent }], { effort: 'low', maxTokens: 2000 });
    hideDots();

    if (S.existingEntry) addSys(`${S.backlog ? 'entry for ' + S.sessionDate : "today's entry"} loaded — continuing from earlier`);
    else if (S.backlog) addSys(`backlog — writing the entry for ${S.sessionDate}`);

    const disp = displayText(reply) || reply;
    addMsg('assistant', disp);
    S.messages = [
      { role: 'user', content: openingContent },
      { role: 'assistant', content: disp },
    ];
    saveDraft();
    setStat('ready', `${S.backlog ? 'backlog' : 'ready'} — ${S.sessionDate}`);
  } catch(err) {
    hideDots();
    addSys(`could not connect: ${friendlyError(err)}`);
    setStat('error', 'connection failed');
  } finally {
    S.thinking = false;
    document.getElementById('send-btn').disabled = false;
  }
}

// ── Draft restore ─────────────────────────────────────────────────────────────
function restoreDraft(draft) {
  const mins = Math.round((Date.now() - draft.ts) / 60000);
  resetSessionState();
  S.messages    = draft.messages;
  S.sessionDate = draft.date || S.sessionDate;
  S.backlog     = !!draft.backlog;
  S.enteredDate = todayManila();
  const [y, m, d] = S.sessionDate.split('-').map(Number);
  const sessionDt = new Date(Date.UTC(y, m - 1, d));
  S.sessionDow = dowManila(sessionDt);
  S.sessionDay = dayIndexManila(sessionDt);
  S.brief       = draft.brief || false;
  S.verbatimInputs = Array.isArray(draft.verbatimInputs)
    ? draft.verbatimInputs.filter(input => typeof input === 'string')
    : recoverVerbatimInputs(draft.messages);
  S._verbatimCommittedCount = Math.min(
    Number.isInteger(draft.verbatimCommittedCount) ? draft.verbatimCommittedCount : 0,
    S.verbatimInputs.length,
  );
  S._injected = new Set(Array.isArray(draft.injected) ? draft.injected : []);
  S._injectedChars = Number(draft.injectedChars) || 0;
  document.getElementById('brief-btn').classList.toggle('on', S.brief);
  syncBriefBtn();
  resetChat();
  syncSessionHeader();

  // Show only last 3 exchanges for clean restore, collapse earlier
  const allMsgs = S.messages.filter(m =>
    !(m.role === 'user' && /^Start (the|a backlog) journal session/.test(m.content))
  );
  const recent  = allMsgs.slice(-6); // last 3 pairs
  const earlier = allMsgs.slice(0, -6);

  if (earlier.length > 0) {
    addSys(`${Math.floor(earlier.length / 2)} earlier exchange${earlier.length > 2 ? 's' : ''} hidden`);
  }

  addSys(`${S.backlog ? `backlog draft for ${S.sessionDate}` : 'draft'} from ${mins < 1 ? 'just now' : mins + 'm ago'} — continue or tap new`);

  recent.forEach(m => addMsg(m.role, m.role === 'assistant' ? (displayText(m.content) || 'Content was ready.') : m.content, null));

  setStat('thinking', 'restoring context…');
  S.thinking = true;
  document.getElementById('send-btn').disabled = true;

  // Load context and original file SHAs before allowing another message or save.
  // On failure, stay locked: without file SHAs every save would fail with github_untracked.
  loadSessionContext().then(() => {
    setStat('ready', `draft — ${S.sessionDate}`);
    S.thinking = false;
    document.getElementById('send-btn').disabled = false;
  }).catch(err => {
    addSys(`context load failed: ${friendlyError(err)} — reload the page to retry`);
    setStat('error', 'context load failed');
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
function init() {
  _initSessionMeta();

  if (!credsReady()) {
    setStat('', 'setup required');
    addSys('tap ⚙ to enter your API keys');
    openCfg();
    return;
  }

  // Entries → "Continue in Chat" on a past day opens a backlog session for it
  let handoff = null;
  try { handoff = sessionStorage.getItem('ar_backlog'); sessionStorage.removeItem('ar_backlog'); } catch(e) {}
  if (handoff && /^\d{4}-\d{2}-\d{2}$/.test(handoff) && handoff < S.enteredDate) {
    const draft = loadDraft(handoff);
    if (draft && draft.messages.length > 2) { restoreDraft(draft); return; }
    _initSessionMeta(handoff);
    startSess();
    return;
  }

  const draft = loadDraft();
  if (draft && draft.messages.length > 2) {
    restoreDraft(draft);
    return;
  }
  startSess();
}

// ── Config overlay ────────────────────────────────────────────────────────────
function openCfg() {
  document.getElementById('cfg-ant').value  = CREDS.anthropicKey;
  document.getElementById('cfg-gh').value   = CREDS.githubToken;
  document.getElementById('cfg-repo').value = CREDS.repo;
  document.getElementById('cfg-ov').classList.add('show');
  // Focus first empty field
  const ant = document.getElementById('cfg-ant');
  const gh  = document.getElementById('cfg-gh');
  setTimeout(() => (ant.value ? gh : ant).focus(), 80);
}

function closeCfg() {
  document.getElementById('cfg-ov').classList.remove('show');
}

function ocCfg(e) {
  if (e.target.id === 'cfg-ov') closeCfg();
}

function setCfgSt(type, txt) {
  const el = document.getElementById('cfg-st');
  el.className = `sh-st show ${type}`;
  el.textContent = txt;
}

function saveCfg() {
  const ant  = document.getElementById('cfg-ant').value.trim();
  const gh   = document.getElementById('cfg-gh').value.trim();
  const repo = document.getElementById('cfg-repo').value.trim();

  if (!ant || ant.length < 10) { setCfgSt('err', 'Anthropic key missing'); return; }
  if (!gh  || gh.length  < 10) { setCfgSt('err', 'GitHub token missing');  return; }
  if (!repo)                    { setCfgSt('err', 'Repo name missing');     return; }

  try {
    localStorage.setItem('ar_ant',  ant);
    localStorage.setItem('ar_gh',   gh);
    localStorage.setItem('ar_repo', repo);
  } catch(err) {
    setCfgSt('err', 'Could not save settings on this device');
    return;
  }

  setCfgSt('ok', 'saved');
  setTimeout(() => {
    closeCfg();
    // If no session running yet, start one now
    if (S.messages.length === 0) {
      resetChat();
      startSess();
    }
  }, 800);
}

function tvField(id, btn) {
  const el = document.getElementById(id);
  el.type = el.type === 'password' ? 'text' : 'password';
  btn.textContent = el.type === 'password' ? 'show' : 'hide';
}

// ── iOS keyboard / viewport fix (index.html only) ────────────────────────────
if (document.getElementById('app')) {
  (function() {
    if (!window.visualViewport) return;

    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
                  (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
    const typing = () => /^(TEXTAREA|INPUT)$/.test((document.activeElement || {}).tagName || '');

    // While a field is focused the keyboard is up: size #app to the visual viewport so
    // the composer sits above the keyboard. Otherwise clear the overrides and let CSS
    // fill the screen, so stale values can't leave the top cut off or a blank strip.
    // Full-screen height, recorded while nothing is focused. Compare the visual viewport
    // against this, not window.innerHeight: in the home-screen web app innerHeight
    // shrinks with the keyboard, so the gap reads ~0 and the composer ends up hidden.
    let fullH = Math.max(window.innerHeight, window.visualViewport.height);
    window.addEventListener('orientationchange', () => { fullH = 0; });

    function onViewportChange() {
      const vv  = window.visualViewport;
      const app = document.getElementById('app');
      if (!typing()) fullH = Math.max(window.innerHeight, vv.height);
      else if (!fullH) fullH = Math.max(window.innerHeight, vv.height, screen.height * 0.6);
      // Only treat it as a keyboard when the visual viewport is clearly shorter than the full screen
      const kbUp = (fullH - vv.height) > 120;
      app.classList.toggle('kb', isIOS && typing() && kbUp);
      if (isIOS && typing() && kbUp) {
        app.style.height   = vv.height + 'px';
        app.style.position = 'fixed';
        app.style.top      = vv.offsetTop + 'px';
        app.style.left     = vv.offsetLeft + 'px';
        app.style.width    = vv.width + 'px';
      } else if (isIOS) {
        app.style.height = app.style.position = app.style.top =
          app.style.left = app.style.width = '';
        if (window.scrollY) window.scrollTo(0, 0);
      } else {
        app.style.height = vv.height + 'px';
      }
      setTimeout(() => {
        const chat = document.getElementById('chat');
        if (chat) chat.scrollTop = chat.scrollHeight;
      }, 100);
      if (/[?&]debug=1/.test(location.search)) {
        let d = document.getElementById('vv-debug');
        if (!d) { d = document.createElement('pre'); d.id = 'vv-debug';
          d.style.cssText = 'position:fixed;top:60px;left:6px;z-index:9999;margin:0;padding:6px;font:10px/1.3 monospace;color:#0f0;background:rgba(0,0,0,.8);pointer-events:none';
          document.body.appendChild(d); }
        const r = app.getBoundingClientRect();
        d.textContent = `inner ${innerWidth}x${innerHeight}\nvv ${Math.round(vv.width)}x${Math.round(vv.height)} top ${Math.round(vv.offsetTop)}\nscreen ${screen.width}x${screen.height}\napp top ${Math.round(r.top)} h ${Math.round(r.height)}\nscrollY ${scrollY} typing ${typing()}`;
      }
    }

    document.addEventListener('focusin',  () => setTimeout(onViewportChange, 50));
    document.addEventListener('focusout', () => setTimeout(onViewportChange, 50));
    window.visualViewport.addEventListener('resize', onViewportChange);
    window.visualViewport.addEventListener('scroll', onViewportChange);
  })();

  init();
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

function initDash() {
  const wmDate = document.getElementById('wm-date');
  if (wmDate) wmDate.textContent = fmtDisplayDate(todayManila());
  if (!credsReady()) { window.location.href = 'index.html'; return; }
  loadDash();
}

function dashRefresh() {
  try { localStorage.removeItem('ar_dash_cache'); } catch(e) {}
  loadDash();
}

// ── Dashboard: data fetching ──────────────────────────────────────────────────

function extractNarrativeExcerpt(content) {
  const text = extractMarkdownSection(content, 'Summary') || extractMarkdownSection(content, 'Narrative');
  if (!text) return null;
  const end = text.search(/[.!?](\s|$)/);
  return end > 0 ? text.slice(0, end + 1) : text.slice(0, 150);
}

async function fetchDashEntries(days) {
  const today = todayManila();
  const dates = Array.from({ length: days }, (_, i) => daysAgo(today, i + 1));
  const results = await Promise.allSettled(
    dates.map(date =>
      getFileInfo(filePath('daily', { date }))
        .then(info => {
          if (!info.exists) return null;
          const scores    = parseGraymatter(info.content);
          const booleans  = parseDashBooleans(info.content);
          const narrative = extractNarrativeExcerpt(info.content);
          const dow       = new Date(date + 'T00:00:00Z').getUTCDay();
          return scores ? { date, scores, booleans, dow, narrative, sha: info.sha } : null;
        })
    )
  );
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return results
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function parseDashBooleans(content) {
  if (!content) return {};
  const { bools } = readDaily(content);
  const result = {};
  for (const k of BOOL_FIELDS) if (bools[k] !== null) result[k] = bools[k];
  return result;
}

function parsePeopleProfile(content) {
  if (!content) return [];
  const people = [];
  const blocks = content.split(/\n  - name:/).slice(1);
  for (const block of blocks) {
    const name         = block.match(/^(.+)/)?.[1]?.trim();
    const relationship = block.match(/relationship:\s*(.+)/)?.[1]?.trim() || '';
    const type         = block.match(/\btype:\s*(.+)/)?.[1]?.trim() || 'regular';
    const sessions     = parseInt(block.match(/sessions_mentioned:\s*(\d+)/)?.[1] || '0', 10);
    const lastMention  = block.match(/last_mentioned:\s*(\d{4}-\d{2}-\d{2})/)?.[1] || null;
    // themes: legacy field — no longer written by the prompt. Defaults to [] when absent;
    // render code guards on .length so missing themes produce no UI output.
    const themesMatch  = block.match(/themes:\s*\[(.+?)\]/);
    const themes       = themesMatch ? themesMatch[1].split(',').map(t => t.trim().replace(/['"]/g, '')) : [];
    if (name) people.push({ name, relationship, type, sessions_mentioned: sessions, last_mentioned: lastMention, themes });
  }
  return people;
}

function parseEvolutionEntries(content) {
  if (!content) return [];
  const entries = [];
  const blocks = content.split(/\n## (\d{4}-\d{2}-\d{2})/).slice(1);
  for (let i = 0; i < blocks.length; i += 2) {
    const date = blocks[i];
    const body = blocks[i + 1] || '';
    const phaseMatch = body.match(/\*\*Phase:\s*(.+?)\*\*/);
    const phase = phaseMatch ? phaseMatch[1].trim() : '';
    const text = body.replace(/\*\*Phase:.*?\*\*/, '').trim();
    entries.push({ date, phase, text });
  }
  return entries;
}

// ── Dashboard: computations ───────────────────────────────────────────────────

function computeDashAverages(entries) {
  const sums = {}, counts = {};
  for (const { scores } of entries) {
    for (const [k, v] of Object.entries(scores)) {
      sums[k] = (sums[k] || 0) + v;
      counts[k] = (counts[k] || 0) + 1;
    }
  }
  const avgs = {};
  for (const k of Object.keys(sums)) avgs[k] = Math.round((sums[k] / counts[k]) * 10) / 10;
  return avgs;
}

function computeSparkValues(entries, metric) {
  // Returns array of values (or null) for last N entries, oldest first
  return entries.map(e => e.scores[metric] ?? null);
}

function computeTrend(entries, metric) {
  const vals = entries.map(e => e.scores[metric]).filter(v => v != null);
  if (vals.length < 3) return '→';
  const half = Math.floor(vals.length / 2);
  const early = vals.slice(0, half).reduce((a, b) => a + b, 0) / half;
  const late  = vals.slice(-half).reduce((a, b) => a + b, 0) / half;
  if (late - early > 8) return '↑';
  if (early - late > 8) return '↓';
  return '→';
}

function computeDayHeatmap(entries) {
  const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const sums = new Array(7).fill(0), counts = new Array(7).fill(0);
  for (const { dow, scores } of entries) {
    if (scores['Mood'] != null) { sums[dow] += scores['Mood']; counts[dow]++; }
  }
  return labels.map((label, i) => ({
    label,
    avg: counts[i] ? Math.round((sums[i] / counts[i]) * 10) / 10 : null,
    count: counts[i],
  }));
}

function computeCorrelations(entries) {
  const results = [];
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));

  function correlate(boolKey, nextMetric, label) {
    const pairs = sorted.slice(0, -1)
      .map((e, i) => ({ flag: !!e.booleans?.[boolKey], next: sorted[i + 1]?.scores?.[nextMetric] }))
      .filter(p => p.next != null);
    if (pairs.length < 4) return;
    const w  = pairs.filter(p => p.flag),  wo = pairs.filter(p => !p.flag);
    if (w.length < 2 || wo.length < 2) return;
    const avgW  = w.reduce((s, p) => s + p.next, 0) / w.length;
    const avgWo = wo.reduce((s, p) => s + p.next, 0) / wo.length;
    const delta = Math.round((avgW - avgWo) * 10) / 10;
    if (Math.abs(delta) >= 8) results.push({ label, delta, n: pairs.length });
  }

  correlate('alcohol',   'Energy',        'Alcohol → next-day energy');
  correlate('wind_down', 'Sleep Quality', 'Wind-down → next-day sleep');
  correlate('alcohol',   'Mood',          'Alcohol → next-day mood');
  return results;
}

function computeVelocity(person, today) {
  if ((person.sessions_mentioned || 0) < 3) return 'new';
  if (person.type === 'medical' || person.type === 'professional') return null;
  if (!person.last_mentioned) return 'quiet';
  const todayTs = new Date(today + 'T00:00:00Z').getTime();
  const lastTs  = new Date(person.last_mentioned + 'T00:00:00Z').getTime();
  const daysSince = (todayTs - lastTs) / 86400000;
  if (daysSince <= 14)  return 'rising';
  if (daysSince <= 90)  return 'quiet';
  return 'fading';
}

// ── Dashboard: SVG helpers ────────────────────────────────────────────────────

function makePentagonSvg(values, labels) {
  const cx = 110, cy = 110, r = 78;
  const n = values.length;
  const angles = Array.from({ length: n }, (_, i) => ((i * (360 / n)) - 90) * Math.PI / 180);

  const gridLines = [20, 40, 60, 80, 100].map(v => {
    const pts = angles.map(a => {
      const d = (v / 100) * r;
      return `${(cx + d * Math.cos(a)).toFixed(1)},${(cy + d * Math.sin(a)).toFixed(1)}`;
    });
    return `<polygon points="${pts.join(' ')}" fill="none" stroke="#1e1e1e" stroke-width="1"/>`;
  }).join('');

  const axisLines = angles.map(a =>
    `<line x1="${cx}" y1="${cy}" x2="${(cx + r * Math.cos(a)).toFixed(1)}" y2="${(cy + r * Math.sin(a)).toFixed(1)}" stroke="#1e1e1e" stroke-width="1"/>`
  ).join('');

  const dataPts = values.map((v, i) => {
    const d = ((v || 0) / 100) * r;
    return `${(cx + d * Math.cos(angles[i])).toFixed(1)},${(cy + d * Math.sin(angles[i])).toFixed(1)}`;
  });
  const dataPolygon = `<polygon points="${dataPts.join(' ')}" fill="rgba(78,205,180,0.15)" stroke="#4ecdb4" stroke-width="1.5"/>`;

  const labelEls = labels.map((lbl, i) => {
    const d = r + 22;
    const x = cx + d * Math.cos(angles[i]);
    const y = cy + d * Math.sin(angles[i]);
    const anchor = Math.cos(angles[i]) > 0.15 ? 'start' : Math.cos(angles[i]) < -0.15 ? 'end' : 'middle';
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle" fill="#505050" font-family="DM Mono,monospace" font-size="8" letter-spacing="1">${lbl.toUpperCase()}</text>`;
  }).join('');

  const valid = values.filter(v => v != null && v > 0);
  const avg = valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : '—';
  const centerEl = `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle" fill="#e9e9e9" font-family="Fraunces,serif" font-size="20" font-style="normal">${avg}</text>`;

  return `<svg viewBox="0 0 220 220" width="100%" style="max-width:220px;display:block">${gridLines}${axisLines}${dataPolygon}${labelEls}${centerEl}</svg>`;
}

function makeSparklineSvg(values) {
  const w = 72, h = 20;
  const valid = values.filter(v => v != null);
  if (valid.length < 2) return '';
  const pts = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const x = (i / (values.length - 1)) * w;
    const y = h - (v / 100) * (h - 4) - 2;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="metric-spark"><polyline points="${pts.join(' ')}" fill="none" stroke="#4ecdb4" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// ── Dashboard: Haiku insights ─────────────────────────────────────────────────

async function callHaiku(systemPrompt, userMessage) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': CREDS.anthropicKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: MODELS.light,
      max_tokens: 2000,
      output_config: { effort: 'low' },
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    }),
  });
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error?.message || `API error ${r.status}`); }
  const data = await r.json();
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  if (!text) throw new Error('empty response');
  return text;
}

function parseDashInsights(text) {
  const KEYS = ['OVERVIEW', 'OBS1', 'OBS2', 'OBS3', 'MISSION1', 'MISSION2', 'MISSION3', 'BLIND_SPOT'];
  const sections = {};
  const keyAlt = KEYS.join('|');
  const re = new RegExp(`(${keyAlt}):([\\s\\S]*?)(?=(?:${keyAlt}):|$)`, 'g');
  let m;
  while ((m = re.exec(text)) !== null) {
    sections[m[1]] = m[2].trim().replace(/\s+/g, ' ');
  }
  return {
    overview:  sections['OVERVIEW'] || '',
    obs:       [sections['OBS1'], sections['OBS2'], sections['OBS3']].filter(Boolean),
    missions:  [sections['MISSION1'], sections['MISSION2'], sections['MISSION3']].filter(Boolean),
    blindSpot: sections['BLIND_SPOT'] || '',
  };
}

async function generateDashInsights(avgs, correlations, patternsContent, people, entryCount, cacheKey, goalsSummary, entries) {
  if (entryCount < 3) return { overview: '', obs: [], missions: [], blindSpot: '' };

  try {
    const cached = JSON.parse(localStorage.getItem('ar_dash_cache') || 'null');
    if (cached && cached.key === cacheKey) return cached.insights;
  } catch(e) {}

  const metricLine = (keys) => keys
    .filter(k => avgs[k] != null)
    .map(k => `${k}: ${avgs[k]}`)
    .join(' | ');

  const physical = metricLine(['Energy', 'Pain/Inflammation', 'Sleep Quality', 'Diet Adherence', 'Hydration']);
  const mental   = metricLine(['Mood', 'Anxiety', 'Motivation', 'Social Connection', 'Cognitive Clarity']);

  const corrLines = correlations.length
    ? correlations.map(c => `- ${c.label}: ${c.delta > 0 ? '+' : ''}${c.delta} (n=${c.n})`).join('\n')
    : 'None detected yet.';

  const truncated = patternsContent?.length > 1500;
  const patternsExcerpt = patternsContent
    ? patternsContent.slice(0, 1500) + (truncated ? '\n[patterns doc truncated]' : '')
    : 'No patterns doc yet.';
  const peopleNames = people.filter(p => p.sessions_mentioned >= 3).map(p => `${p.name} (${p.relationship})`).join(', ') || 'None yet.';
  const goalsLine = goalsSummary ? goalsSummary.trim() : 'Not available.';

  const recentNarratives = (entries || [])
    .slice(-3)
    .filter(e => e.narrative)
    .map(e => `- ${e.date}: ${e.narrative}`)
    .join('\n') || 'None available.';

  const systemPrompt = `You are Miles's personal intelligence system. Miles (she/her) lives in Manila with rheumatoid arthritis and POTS. You are looking at her last 14 days of health data and accumulated session patterns.

Voice: Co-Star. Direct, second-person, slightly oracular. You talk to Miles, not about her.

Rules:
- Second-person throughout. "You've been…", "Your energy…", "You are…" — never "Miles has" or "the data shows"
- No hedging. No "it appears", "it may be", "it seems", "suggests"
- No academic framing. No "analysis indicates", "data suggests", "correlates with"
- No numbers, scores, entry counts, or record references
- Short, declarative sentences. Observe — don't explain.
- Never describe what happened. Name what it means.

CORRECT: "Rest isn't translating to recovery. Something is draining what sleep restores."
CORRECT: "You're treating social connection as optional. It isn't."
CORRECT: "You're managing the body. You're not addressing what's driving it."
WRONG: "Your energy score of 2 is critically low." — number, academic framing
WRONG: "Data suggests sleep quality is declining." — academic, third-person
WRONG: "This is not a bad day. This is a shutdown day." — dramatic, not observational

Avoid:
- Overworked adverbs: "quietly", "deeply", "fundamentally", "remarkably"
- AI vocabulary: "delve", "certainly", "leverage", "robust", "streamline", "harness", "tapestry", "landscape", "paradigm"
- Copula dodges: "serves as", "stands as", "marks", "represents" — just say "is"
- Negative parallelism: "It's not X. It's Y." — once max, never as a reflex
- Fake suspense: "Here's the thing", "Here's the kicker"
- Rhetorical questions you immediately answer: "The result? Devastating."
- Patronizing analogies: "Think of it as...", "It's like a..."
- Bullet-point logic dressed as sentences: "The first... The second... The third..."
- Signposted conclusions: "In conclusion", "To sum up"
- Tricolon pileups — one rule of three is fine, three in a row is a tell
- Em-dash overuse — use sparingly or not at all

Output exactly 8 lines. Each line starts with a label. No blank lines.

OVERVIEW: [One sentence. The structural dynamic of this period — not events or data. Speak directly to Miles.]
OBS1: [Metric or tag, e.g. "Diet Adherence" or "Sleep + Goals"]: [Cross-domain pattern — two or more signals moving together that Miles hasn't named. What does it mean, not what happened.]
OBS2: [Metric or tag]: [Contradiction between what the data shows and what her goals or intentions would predict.]
OBS3: [Metric or tag]: [Behavior or assumption producing a result she hasn't connected. What is she treating as fixed that isn't?]
MISSION1: [Verb phrase. Specific, direct address. E.g.: "Track sleep within 30 minutes of waking."]
MISSION2: [Verb phrase. Specific. Ground it in a pattern or goal gap, not a generic health tip.]
MISSION3: [Verb phrase. Specific.]
BLIND_SPOT: [One sentence. What she's consistently avoiding, not naming, or treating as outside her control when it isn't.]`;

  const userMessage = `${entryCount} entries logged in this period.

PHYSICAL (avg/100): ${physical}
MENTAL (avg/100): ${mental}

BEHAVIORAL CORRELATIONS:
${corrLines}

ACTIVE GOALS:
${goalsLine}

RECENT JOURNAL (last 3 entries):
${recentNarratives}

PATTERNS:
${patternsExcerpt}

PEOPLE MENTIONED (3+ sessions):
${peopleNames}`;

  try {
    const text = await callHaiku(systemPrompt, userMessage);
    const insights = parseDashInsights(text);
    try { localStorage.setItem('ar_dash_cache', JSON.stringify({ key: cacheKey, insights })); } catch(e) {}
    return insights;
  } catch(err) {
    return { overview: '', obs: [], missions: [], blindSpot: '' };
  }
}

// ── Dashboard: render ─────────────────────────────────────────────────────────

function renderDash(entries, people, patternsContent, evoEntries, insights) {
  const el = document.getElementById('dash-content');
  if (!el) return;

  const today = todayManila();
  const avgs  = computeDashAverages(entries);
  const heatmap = computeDayHeatmap(entries);
  const correlations = computeCorrelations(entries);

  const physMetrics = [
    { key: 'Energy',           label: 'Energy' },
    { key: 'Pain/Inflammation',label: 'Pain',   invert: true },
    { key: 'Sleep Quality',    label: 'Sleep' },
    { key: 'Diet Adherence',   label: 'Diet' },
    { key: 'Hydration',        label: 'Hydro' },
  ];
  const mentMetrics = [
    { key: 'Mood',              label: 'Mood' },
    { key: 'Anxiety',           label: 'Anxiety', invert: true },
    { key: 'Motivation',        label: 'Motiv' },
    { key: 'Social Connection', label: 'Social' },
    { key: 'Cognitive Clarity', label: 'Clarity' },
  ];

  // Pentagon values — inverted metrics: high pain/anxiety = low score visually
  const physVals = physMetrics.map(m => {
    const v = avgs[m.key];
    return v != null ? (m.invert ? 100 - v : v) : null;
  });
  const mentVals = mentMetrics.map(m => {
    const v = avgs[m.key];
    return v != null ? (m.invert ? 100 - v : v) : null;
  });

  function metricBarColor(val) {
    if (val == null) return '';
    if (val <= 40) return ' low';
    if (val <= 60) return ' mid';
    return '';
  }

  function metricRow(m) {
    const val    = avgs[m.key];
    const trend  = computeTrend(entries, m.key);
    const sparks = computeSparkValues(entries, m.key);
    const pct    = val != null ? Math.round(val) : 0;
    const tClass = trend === '↑' ? 'up' : trend === '↓' ? 'down' : '';
    const dispVal = val != null ? Math.round(m.invert ? 100 - val : val) : '—';
    return `<div class="metric-row">
      <div class="metric-name">${m.label}</div>
      <div class="metric-bar-wrap"><div class="metric-bar${metricBarColor(val)}" style="width:${pct}%"></div></div>
      <div class="metric-score">${dispVal}</div>
      <div class="metric-trend ${tClass}">${trend}</div>
      ${makeSparklineSvg(sparks)}
    </div>`;
  }

  // Date range label
  const firstDate = entries.length ? entries[0].date : null;
  const lastDate  = entries.length ? entries[entries.length - 1].date : null;
  const rangeLabel = firstDate && lastDate
    ? `${_fmtDate(firstDate)} — ${_fmtDate(lastDate)} · ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`
    : 'no entries found';

  // Almanac cells
  const almanacCells = heatmap.map(day => {
    const intensity = day.avg != null ? day.avg / 100 : 0;
    const bg = day.avg != null
      ? `rgba(78,205,180,${(0.08 + intensity * 0.55).toFixed(2)})`
      : 'var(--surface)';
    return `<div class="almanac-day">
      <div class="almanac-label">${day.label}</div>
      <div class="almanac-cell" style="background:${bg}" title="${day.avg != null ? day.avg + '/100' : 'no data'}"></div>
      <div class="almanac-val">${day.avg != null ? day.avg : '—'}</div>
    </div>`;
  }).join('');

  // Correlations
  const corrHTML = correlations.length
    ? correlations.map(c => `<div class="corr-row">
        <div class="corr-label">${c.label}</div>
        <div class="corr-delta ${c.delta > 0 ? 'pos' : 'neg'}">${c.delta > 0 ? '+' : ''}${c.delta}</div>
        <div class="corr-n">n=${c.n}</div>
      </div>`).join('')
    : `<div class="dash-empty">More data needed to detect correlations.</div>`;

  // AI observations
  const obsHTML = insights.obs.length
    ? insights.obs.map(o => {
        const colonIdx = o.indexOf(':');
        const labelCandidate = colonIdx > 0 ? o.slice(0, colonIdx).trim() : '';
        const hasLabel = labelCandidate.length > 0 && labelCandidate.length <= 30;
        return `<div class="obs-card">
          ${hasLabel ? `<div class="obs-label">${labelCandidate}</div><div class="obs-text">${o.slice(colonIdx + 1).trim()}</div>` : `<div class="obs-text">${o}</div>`}
        </div>`;
      }).join('')
    : `<div class="dash-empty">Generating observations…</div>`;

  const blindSpotHTML = insights.blindSpot
    ? `<div class="obs-card" style="border-color:rgba(224,112,112,0.2)">
        <div class="obs-label" style="color:var(--error)">Blind Spot</div>
        <div class="obs-text">${insights.blindSpot}</div>
      </div>`
    : '';

  // Missions
  const missionsHTML = insights.missions.length
    ? insights.missions.map((m, i) => `<div class="mission-row">
        <div class="mission-num">${i + 1}</div>
        <div class="mission-text">${m}</div>
      </div>`).join('')
    : `<div class="dash-empty">Generating missions…</div>`;

  // People
  const visiblePeople = people
    .filter(p => p.sessions_mentioned >= 3)
    .sort((a, b) => (b.sessions_mentioned || 0) - (a.sessions_mentioned || 0));

  const peopleHTML = visiblePeople.length
    ? visiblePeople.map(p => {
        const velocity = computeVelocity(p, today);
        const initials = p.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
        const lastSeen = p.last_mentioned ? _relativeDate(p.last_mentioned, today) : '';
        const velocityLabel = velocity === 'rising' ? 'Active' : velocity === 'fading' ? 'Fading' : velocity === 'quiet' ? 'Quiet' : velocity === 'new' ? 'New' : '';
        return `<div class="person-row">
          <div class="person-avatar">${initials}</div>
          <div class="person-info">
            <div class="person-name">${p.name}</div>
            <div class="person-rel">${p.relationship}${lastSeen ? ' · ' + lastSeen : ''}</div>
            ${p.themes.length ? `<div class="person-themes">${p.themes.slice(0, 4).map(t => `<span class="person-theme">${t}</span>`).join('')}</div>` : ''}
          </div>
          <div class="person-meta">
            ${velocityLabel ? `<div class="person-velocity ${velocity}">${velocityLabel}</div>` : ''}
            <div class="person-sessions">${p.sessions_mentioned} sessions</div>
          </div>
        </div>`;
      }).join('')
    : `<div class="dash-empty">People appear here after 3+ sessions.</div>`;

  // Evolution
  const lastEvoDate = evoEntries.length ? evoEntries[0].date : null;
  const evoHTML = evoEntries.length
    ? evoEntries.slice(0, 3).map(e => `<div class="evo-entry">
        <div class="evo-date">${e.date}</div>
        <div class="evo-phase">${e.phase || 'Untitled Phase'}</div>
        <div class="evo-body">${e.text.split('\n\n').slice(0, 2).join('\n\n')}</div>
      </div>`).join('')
    : `<div class="dash-empty">Evolution entries written every 3 months.</div>`;

  const sparseNote = entries.length < 7
    ? `<div class="dash-sparse-note">Reading sharpens with more data — ${7 - entries.length} more entr${7 - entries.length === 1 ? 'y' : 'ies'} to go.</div>`
    : '';

  el.innerHTML = `
    <div class="dash-range">${rangeLabel}</div>
    ${sparseNote}

    <div class="dash-section">
      ${insights.overview ? `<div class="dash-headline">"${insights.overview}"</div>` : ''}
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Body + Mind · 14 days</div>
      <div class="dash-radars">
        <div class="radar-wrap">
          <div class="radar-label">Physical</div>
          ${makePentagonSvg(physVals, physMetrics.map(m => m.label))}
          <div class="radar-pill">avg ${physVals.filter(Boolean).length ? Math.round(physVals.filter(Boolean).reduce((a,b)=>a+b,0)/physVals.filter(Boolean).length) : '—'}</div>
        </div>
        <div class="radar-wrap">
          <div class="radar-label">Mental</div>
          ${makePentagonSvg(mentVals, mentMetrics.map(m => m.label))}
          <div class="radar-pill">avg ${mentVals.filter(Boolean).length ? Math.round(mentVals.filter(Boolean).reduce((a,b)=>a+b,0)/mentVals.filter(Boolean).length) : '—'}</div>
        </div>
      </div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Scores</div>
      <div class="dash-groups">
        <div class="dash-group">
          <div class="dash-group-label">Physical</div>
          ${physMetrics.map(metricRow).join('')}
        </div>
        <div class="dash-group">
          <div class="dash-group-label">Mental</div>
          ${mentMetrics.map(metricRow).join('')}
        </div>
      </div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Emotional Almanac · Mood by Day</div>
      <div class="almanac-grid">${almanacCells}</div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Behavioral Correlations</div>
      ${corrHTML}
    </div>

    <div class="dash-section">
      <div class="dash-section-label">What the System Noticed</div>
      ${obsHTML}
      ${blindSpotHTML}
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Missions</div>
      ${missionsHTML}
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Inner Circle</div>
      <div class="people-grid">${peopleHTML}</div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Evolution${lastEvoDate ? `<span class="dash-section-meta">last entry ${lastEvoDate}</span>` : ''}</div>
      ${evoHTML}
    </div>
  `;
}

// ── Dashboard: helpers ────────────────────────────────────────────────────────

function _fmtDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[m - 1]} ${d}`;
}

function _relativeDate(dateStr, today) {
  const d1 = new Date(dateStr + 'T00:00:00Z').getTime();
  const d2 = new Date(today  + 'T00:00:00Z').getTime();
  const days = Math.round((d2 - d1) / 86400000);
  if (days === 0)  return 'today';
  if (days === 1)  return 'yesterday';
  if (days < 7)   return `${days}d ago`;
  if (days < 30)  return `${Math.round(days / 7)}w ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}

// ── Dashboard: orchestrate ────────────────────────────────────────────────────

async function loadDash() {
  const el = document.getElementById('dash-content');
  if (!el) return;
  el.innerHTML = '<div class="dash-loading">reading your archive…</div>';

  try {
    const [entries, patternsFile, peopleFile, evolutionFile, goalsFile] = await Promise.all([
      fetchDashEntries(14),
      getFileInfo(filePath('patterns')),
      getFileInfo(filePath('peopleProfile')),
      getFileInfo(filePath('evolution')),
      getFileInfo(filePath('goalsSummary')),
    ]);

    const patternsContent  = patternsFile.content;
    const peopleContent    = peopleFile.content;
    const evolutionContent = evolutionFile.content;
    const goalsSummary     = goalsFile.content;
    const people     = parsePeopleProfile(peopleContent);
    const evoEntries = parseEvolutionEntries(evolutionContent);
    const avgs       = computeDashAverages(entries);
    const correlations = computeCorrelations(entries);
    const cacheKey = [
      ...entries.map(entry => `${entry.date}:${entry.sha}`),
      `patterns:${patternsFile.sha || 'missing'}`,
      `people:${peopleFile.sha || 'missing'}`,
      `evolution:${evolutionFile.sha || 'missing'}`,
      `goals:${goalsFile.sha || 'missing'}`,
    ].join('|');

    // Render structure immediately with computed data, then fill in AI insights
    const insights = await generateDashInsights(avgs, correlations, patternsContent, people, entries.length, cacheKey, goalsSummary, entries);
    renderDash(entries, people, patternsContent, evoEntries, insights);
  } catch(err) {
    if (el) el.innerHTML = `<div class="dash-loading">could not load — ${err.message}</div>`;
  }
}
