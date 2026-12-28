/**
 * Math Facts logger
 * Google Apps Script web app, bound to the results Spreadsheet.
 *
 *   doPost  <-  the quiz posts a finished session (a Math Facts round, or a
 *               Problems quiz marked quiz:'problems'); we validate it, append
 *               a row and reply at once. The notification goes out separately,
 *               from sendPendingNotifications() on a timer (see
 *               installNotifyTrigger), so a hung ntfy never delays the quiz.
 *           <-  the dashboard posts {type:'settings'} to change a kid's
 *               range / problem count / timer.
 *   doGet   ->  the dashboard reads sessions + settings as JSON.
 *           ->  ?settings=1 returns just the settings (what the quiz asks for).
 *
 * IMPORTANT: this file lives in a PUBLIC GitHub repo, so the copy here
 * carries a placeholder topic. Put your real ntfy topic ONLY in the copy
 * inside the Apps Script editor. It never appears in the quiz or the
 * dashboard, which is the whole point of routing the push through here.
 */

// ============================== CONFIG ==============================
//
//  >>> RE-ENTER YOUR NTFY TOPIC EVERY TIME YOU PASTE THIS FILE IN. <<<
//
//  This copy lives in a public repo, so it ships with a placeholder. Pasting
//  a fresh copy over your script REPLACES your real topic with that
//  placeholder, and pushes then go to a world-readable topic whose name is
//  public. The script refuses to push while the placeholder is in place, and
//  the dashboard shows a warning, so this fails loudly rather than silently.
//
var CONFIG = {

  /* --- THE SIX SETTINGS YOU EDIT. All together on purpose: they used to be
     separated by long comments, someone added a second copy of two of them
     further up, and JavaScript silently kept the LAST of each duplicate key -
     so an 'email' setting was overwritten by the 'ntfy' one below it and the
     symptom looked like the option being ignored. Edit these in place; never
     add a second copy anywhere in this object. Explanations are underneath. */

  NTFY_TOPIC: 'PUT-YOUR-NTFY-TOPIC-HERE',
  NTFY_SERVER: 'https://ntfy.sh',
  NTFY_TITLE: 'Math facts',       // ASCII only - ntfy headers must be ASCII
  NTFY_TOKEN: '',                 // free ntfy account -> Account -> Access tokens
  NOTIFY_VIA: 'ntfy',             // 'ntfy' | 'email' | 'both'
  NOTIFY_EMAIL: '',               // required for 'email' and 'both'

  /* NTFY_TOKEN - ntfy.sh rations its free tier per IP, and Apps Script sends
     from Google's shared egress, so the daily quota is shared with every other
     Apps Script user hitting ntfy and pushes fail with HTTP 429 at
     unpredictable times. A token attributes the traffic to your account
     instead. Leave '' to send anonymously and take your chances.

     NOTIFY_VIA - 'ntfy' pushes and falls back to email on failure; 'email'
     never touches ntfy; 'both' emails every time and also pushes. Prefer
     'email' if ntfy keeps failing: a failed push can hang ~50s, doPost cannot
     answer the quiz until it returns, and the quiz gives up at 12s - so the
     kid is told the score did not send when it stored perfectly well.

     NOTIFY_EMAIL - email leaves through Google itself, so it does not depend
     on the route that breaks ntfy. Run testConnectivity() to see which of
     these values is actually in effect. */

  SESSIONS_SHEET: 'Sessions',
  SETTINGS_SHEET: 'Settings',

  // Optional. Leave '' and anyone with the /exec URL can change the kids'
  // settings from a copy of the dashboard. Set it to a short code and the
  // dashboard will ask for it once before saving. Because it is checked
  // HERE and not in the public page source, it is a real lock.
  PARENT_PIN: '',

  // How often the notification timer runs, once installNotifyTrigger() has
  // been run by hand. 1 means a result reaches your phone within about a minute.
  // Allowed: 1, 5, 10, 15 or 30.
  NOTIFY_EVERY_MINUTES: 1,

  MAX_PROBLEMS: 500,              // sanity ceiling on problems per session
  DEFAULT_LIMIT: 400              // rows doGet returns when ?limit is absent
};

// Seeded into the Settings tab the first time this script runs. After that
// the Sheet is the source of truth and you edit on the dashboard, not here.
//
// Keep this list in step with STUDENTS in config.js. A kid who is in config.js
// but NOT here appears in the quiz picker and is then refused by doPost as an
// unknown student, which is a confusing way to fail.
// focus: '' means a mixed round. A number drills that table, e.g. 12 gives
// 12×3 … 12×12 shuffled, with the orientation flipped at random.
//
// probTopics switches on the second quiz ("Problems": longer questions, a
// calculator, a slow timer). [] means that kid does not get it. These are
// also what an existing Settings row falls back to while its ProbTopics cell
// is still blank, i.e. until the dashboard has saved that kid once.
//
// geoTopics switches on the Geography quiz the same way (see GEO_TOPICS).
var DEFAULT_STUDENTS = [
  { key: 'caleb', name: 'Caleb', minFactor: 3, maxFactor: 12,
    problemsPerSession: 20, secondsPerProblem: 12, focus: '',
    probTopics: ['squares', 'triangles'], probCount: 8, probSeconds: 90,
    geoTopics: ['states', 'capitals', 'capstates'], geoSeconds: 10 },
  { key: 'ellie', name: 'Ellie', minFactor: 1, maxFactor: 10,
    problemsPerSession: 10, secondsPerProblem: 20, focus: '',
    probTopics: [], probCount: 8, probSeconds: 90,
    geoTopics: ['states', 'capitals', 'capstates'], geoSeconds: 20 },
  { key: 'daniel', name: 'Daniel', minFactor: 2, maxFactor: 12,
    problemsPerSession: 20, secondsPerProblem: 14, focus: '',
    probTopics: ['algebra', 'squares'], probCount: 8, probSeconds: 90,
    geoTopics: ['states', 'capitals', 'capstates'], geoSeconds: 10 }
];

// The Problems quiz topics. The quiz generates the questions; this list only
// decides which topic names are accepted from the dashboard and the quiz.
var PROB_TOPICS = ['squares', 'triangles', 'algebra'];

// The Geography quiz: name the highlighted state, state -> capital, and
// capital -> state. Multiple choice, US states only. The questions and the map
// are in the quiz (geography.js); this only decides which names are accepted.
var GEO_TOPICS = ['states', 'capitals', 'capstates'];
var GEO_REGIONS = ['NE', 'S', 'MW', 'W'];

// Every kind of session the quiz can send. '' is the original multiplication
// round. 'division' and 'addsub' are their own timed drills (never mixed into
// a multiplication round); 'problems' is the slow quiz with the calculator.
var QUIZ_KINDS = ['problems', 'division', 'addsub', 'geography'];
var QUIZ_LABELS = { problems: 'Problems quiz', division: 'Division', addsub: 'Add & subtract',
                    geography: 'Geography' };
var QUIZ_TITLES = { problems: 'Math problems', division: 'Math division', addsub: 'Math add/subtract',
                    geography: 'Geography' };
// ====================================================================

var HEADERS = [
  'Timestamp',        // A - when the session finished (phone clock), ISO text
  'ReceivedAt',       // B - when this script stored it, ISO text
  'StudentKey',       // C - 'caleb' / 'ellie'
  'Student',          // D - display name at the time of the session
  'Score',            // E
  'Total',            // F
  'Accuracy',         // G - 0..1
  'ElapsedSeconds',   // H
  'AvgSecPerProblem', // I
  'MissedCount',      // J
  'Missed',           // K - JSON: [{a,b,correct,given,timeout}, ...]
                      //     Problems quiz: [{q,correct,given,timeout,topic}, ...]
                      //     Division / add & subtract: [{a,b,op,correct,given,timeout}, ...]
                      //     with op '/', '+' or '-' (a / b, a + b, a - b)
                      //     Geography: [{q,correct,given,timeout,topic,st}, ...], st = 'IL'
  'Mode',             // L - '' for a mixed round, or the table drilled, e.g. 12
  'Notified',         // M - '' waiting | ISO time sent | 'retry N: why' | 'gave up: why'
                      //     | 'skipped: ...' | 'n/a ...' (stored before the queue existed)
  'Coins',            // N - Chore Bank coins: '' waiting | '+19 coins: ...' sent
                      //     | 'not sent: ...' (refused, never retried) | 'retry N: why'
                      //     | 'gave up: why' | 'skipped: ...' | 'n/a ...'
  'Quiz',             // O - '' multiplication | 'problems' | 'division' | 'addsub'
                      //     | 'geography'
  'Topics',           // P - Problems and Geography, JSON: {topic: [right, asked]}
  'States'            // Q - Geography only, JSON: {'IL': [right, asked], ...}
];
var COL_NOTIFIED = 13;   // M, 1-based
var COL_COINS = 14;      // N, 1-based
var COL_QUIZ = 15;       // O, 1-based
var COL_TOPICS = 16;     // P, 1-based
var COL_STATES = 17;     // Q, 1-based

// Focus is appended rather than slotted in before UpdatedAt on purpose: adding
// a column at the end needs no data shuffling, so an existing Settings tab
// upgrades itself by writing one header cell.
var SETTINGS_HEADERS = [
  'Key', 'Name', 'MinFactor', 'MaxFactor', 'ProblemsPerSession',
  'SecondsPerProblem', 'UpdatedAt', 'Focus',
  'ProbTopics',       // I - 'squares,triangles' | 'none' | blank = never set
  'ProbCount',        // J - problems per Problems quiz
  'ProbSeconds',      // K - seconds per problem in the Problems quiz
  'Division',         // L - 'on' | 'off' | blank = never set (off). Uses the
                      //     multiplication range, problem count and timer.
  'AddSubOps',        // M - 'add', 'sub', 'add,sub' | 'none' | blank (off)
  'AddSubDigits',     // N - sizes of the numbers, e.g. '2,3' = 2- and 3-digit
  'AddSubCount',      // O - problems per add & subtract round
  'AddSubSeconds',    // P - seconds per problem there
  'AddSubDigits2',    // Q - sizes of the SECOND number; blank = same as N
  'AddSubTens',       // R - 'on' | 'off': about half the problems have ones
                      //     digits that make ten (164 + 46, 230 - 47)
  'DivMin',           // S - division's own range; blank = the
  'DivMax',           // T - multiplication range (C and D)
  'GeoTopics',        // U - 'states,capitals,capstates' | 'none' | blank = never set
  'GeoRegions',       // V - 'NE,S,MW,W'; blank = all four
  'GeoCount',         // W - questions per Geography round
  'GeoSeconds',       // X - seconds per question there
  'GeoChoices'        // Y - answers to choose from: 4 or 6
];

// Guard rails applied to whatever the dashboard sends.
var LIMITS = {
  factor: { min: 1, max: 20 },
  problems: { min: 5, max: 100 },
  seconds: { min: 3, max: 60 },
  probCount: { min: 3, max: 50 },
  probSeconds: { min: 15, max: 600 },
  addCount: { min: 5, max: 100 },
  addSeconds: { min: 5, max: 300 },
  geoCount: { min: 5, max: 50 },
  geoSeconds: { min: 5, max: 120 }
};


/* ------------------------------ doPost ------------------------------ */

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json_({ ok: false, error: 'empty body' });
    }

    var payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return json_({ ok: false, error: 'body is not valid JSON' });
    }

    if (payload && payload.type === 'settings') return saveSettings_(payload);
    return saveSession_(payload);

  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}


function saveSession_(payload) {
  var settings = readSettings_();
  var check = validateSession_(payload, settings);
  // permanent: the phone will get this same answer however often it resends,
  // so it should stop queueing this session rather than let it block the rest.
  if (!check.ok) { check.permanent = true; return json_(check); }
  var s = check.session;

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getSessionsSheet_();

    // The phone retries anything it did not get a reply for, so a store that
    // succeeded here but whose response was lost arrives again. One session is
    // one (studentKey, timestamp), so treat a repeat as already done and let
    // the phone clear it from its queue.
    if (alreadyStored_(sheet, s)) {
      return json_({ ok: true, stored: true, duplicate: true, pushed: false });
    }

    sheet.appendRow([
      s.timestamp,
      new Date().toISOString(),
      s.studentKey,
      s.student,
      s.score,
      s.total,
      s.total ? s.score / s.total : 0,
      s.elapsedSeconds,
      s.total ? Math.round((s.elapsedSeconds / s.total) * 100) / 100 : 0,
      s.missed.length,
      JSON.stringify(s.missed),
      s.mode === '' ? '' : s.mode,
      '',                                 // Notified: waiting
      payload.test === true ? 'n/a (test row)' : '',  // Coins: waiting (a test row earns nothing)
      s.quiz,
      topicList_(s.quiz).length ? JSON.stringify(s.topics) : '',
      s.quiz === 'geography' ? JSON.stringify(s.states) : ''
    ]);
    var row = sheet.getLastRow();
  } finally {
    lock.releaseLock();
  }

  // Coins go now, so the score screen can show them. Chore Bank answers in well
  // under a second; if it can't be reached the cell is left for the timer, and
  // a second send of the same session is harmless (Chore Bank dedupes it).
  var coins = null;
  if (payload.test !== true) {
    try { coins = sendPendingCoins_(sheet, row); } catch (coinErr) {}
  }

  // Normal path: the timer sends the notification. Reply now — the quiz no
  // longer waits on ntfy, which used to hang ~50s and make a stored score look lost.
  if (notifyTriggerInstalled_()) {
    return json_({ ok: true, stored: true, queued: true, coins: coins });
  }

  // No timer installed (installNotifyTrigger never run): notify inline as
  // before, so results never silently stop arriving. A failed push must not
  // make the quiz think the session was lost — the row is already stored.
  var pushed = true;
  var pushError = '';
  try {
    notify_(s);
  } catch (pushErr) {
    pushed = false;
    // Surfaced rather than swallowed: a silent push failure has cost hours of
    // guesswork before. The row is already stored either way.
    pushError = String(pushErr && pushErr.message ? pushErr.message : pushErr).slice(0, 200);
  }
  try {
    sheet.getRange(row, COL_NOTIFIED).setValue(pushed ? new Date().toISOString()
                                                       : 'failed (inline): ' + pushError);
  } catch (e) {}

  return json_({ ok: true, stored: true, pushed: pushed, pushError: pushError, coins: coins });
}


function validateSession_(p, settings) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) {
    return { ok: false, error: 'payload must be a JSON object' };
  }

  // Accept either the key ('ellie') or the display name ('Ellie').
  var raw = String(p.studentKey || p.student || '').trim().toLowerCase();
  if (!raw) return { ok: false, error: 'missing student' };

  var key = null;
  for (var k in settings) {
    if (!settings.hasOwnProperty(k)) continue;
    if (k === raw || String(settings[k].name).toLowerCase() === raw) { key = k; break; }
  }
  if (!key) return { ok: false, error: 'unknown student' };

  var total = Math.round(Number(p.total));
  var score = Math.round(Number(p.score));
  var elapsed = Number(p.elapsedSeconds);

  if (!isFinite(total) || total < 1 || total > CONFIG.MAX_PROBLEMS) {
    return { ok: false, error: 'bad total' };
  }
  if (!isFinite(score) || score < 0 || score > total) {
    return { ok: false, error: 'bad score' };
  }
  if (!isFinite(elapsed) || elapsed < 0 || elapsed > 86400) {
    return { ok: false, error: 'bad elapsedSeconds' };
  }

  var quiz = quizKind_(p.quiz);

  var missed = [];
  if (Array.isArray(p.missed)) {
    missed = p.missed
      .slice(0, CONFIG.MAX_PROBLEMS)
      .map(missCleaner_(quiz))
      .filter(function (m) { return m !== null; });
  }

  var ts = String(p.timestamp == null ? '' : p.timestamp);
  if (!ts || isNaN(new Date(ts).getTime())) ts = new Date().toISOString();

  return {
    ok: true,
    session: {
      timestamp: ts,
      studentKey: key,
      student: settings[key].name,
      score: score,
      total: total,
      elapsedSeconds: Math.round(elapsed * 10) / 10,
      missed: missed,
      mode: quiz === '' ? normalizeFocus_(p.mode) : '',
      quiz: quiz,
      topics: cleanTopicTally_(p.topics, topicList_(quiz)),
      states: quiz === 'geography' ? cleanStateTally_(p.states) : {}
    }
  };
}


/** Has this exact (studentKey, timestamp) already been appended? */
function alreadyStored_(sheet, s) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;

  // A retry always lands within a few rows of the original, so only the tail
  // is worth scanning.
  var startRow = Math.max(2, lastRow - 50);
  var values = sheet.getRange(startRow, 1, lastRow - startRow + 1, 3).getValues();

  for (var i = 0; i < values.length; i++) {
    if (cellToIso_(values[i][0]) === s.timestamp &&
        String(values[i][2] || '').toLowerCase() === s.studentKey) {
      return true;
    }
  }
  return false;
}


function cleanMiss_(m) {
  if (!m || typeof m !== 'object') return null;
  var a = Math.round(Number(m.a));
  var b = Math.round(Number(m.b));
  if (!isFinite(a) || !isFinite(b)) return null;
  var given = (m.given === null || m.given === undefined) ? '' : String(m.given).slice(0, 8);
  return { a: a, b: b, correct: a * b, given: given, timeout: !!m.timeout };
}


/** '' (multiplication) unless it is one of the other known kinds. */
function quizKind_(value) {
  var v = String(value == null ? '' : value);
  return QUIZ_KINDS.indexOf(v) === -1 ? '' : v;
}

function missCleaner_(quiz) {
  return quiz === 'problems' ? cleanProblemMiss_
       : quiz === 'geography' ? cleanGeoMiss_
       : quiz === '' ? cleanMiss_ : cleanArithMiss_;
}

/**
 * A division or add & subtract miss: {a, b, op}. The right answer is worked
 * out here, never taken from the phone, exactly as for a multiplication miss.
 */
function cleanArithMiss_(m) {
  if (!m || typeof m !== 'object') return null;
  var a = Math.round(Number(m.a));
  var b = Math.round(Number(m.b));
  var op = String(m.op || '');
  if (!isFinite(a) || !isFinite(b) || Math.abs(a) > 1e6 || Math.abs(b) > 1e6) return null;
  var correct;
  if (op === '+') correct = a + b;
  else if (op === '-') correct = a - b;
  else if (op === '/') {
    if (b === 0 || a % b !== 0) return null;
    correct = a / b;
  } else return null;
  var given = (m.given === null || m.given === undefined) ? '' : String(m.given).slice(0, 8);
  return { a: a, b: b, op: op, correct: correct, given: given, timeout: !!m.timeout };
}


/**
 * A Problems quiz miss. There is no a x b to recompute the answer from, so
 * the question text and the right answer are stored as the quiz sent them.
 */
function cleanProblemMiss_(m) {
  if (!m || typeof m !== 'object') return null;
  var q = String(m.q == null ? '' : m.q).slice(0, 80);
  if (!q) return null;
  var given = (m.given === null || m.given === undefined) ? '' : String(m.given).slice(0, 12);
  var topic = String(m.topic || '');
  return {
    q: q,
    correct: String(m.correct == null ? '' : m.correct).slice(0, 12),
    given: given,
    timeout: !!m.timeout,
    topic: PROB_TOPICS.indexOf(topic) === -1 ? '' : topic
  };
}


/** A Geography miss: text like a Problems one, plus which state it was about. */
function cleanGeoMiss_(m) {
  if (!m || typeof m !== 'object') return null;
  var q = String(m.q == null ? '' : m.q).slice(0, 80);
  if (!q) return null;
  var topic = String(m.topic || '');
  var st = String(m.st || '');
  return {
    q: q,
    correct: String(m.correct == null ? '' : m.correct).slice(0, 30),
    given: String(m.given == null ? '' : m.given).slice(0, 30),
    timeout: !!m.timeout,
    topic: GEO_TOPICS.indexOf(topic) === -1 ? '' : topic,
    st: /^[A-Z]{2}$/.test(st) ? st : ''
  };
}


/** The topic names a kind of session can carry; [] for the plain drills. */
function topicList_(quiz) {
  return quiz === 'problems' ? PROB_TOPICS : quiz === 'geography' ? GEO_TOPICS : [];
}


/** {'IL': [right, asked]}: two-letter keys only, so at most a short cell. */
function cleanStateTally_(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return cleanTopicTally_(raw, Object.keys(raw).filter(function (k) {
    return /^[A-Z]{2}$/.test(k);
  }).slice(0, 50));
}


/** {topic: [right, asked]} for the given topics only, with sane counts. */
function cleanTopicTally_(raw, topics) {
  var out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (var i = 0; i < topics.length; i++) {
    var t = raw[topics[i]];
    if (!Array.isArray(t)) continue;
    var asked = Math.round(Number(t[1]));
    var right = Math.round(Number(t[0]));
    if (!isFinite(asked) || asked < 1 || asked > CONFIG.MAX_PROBLEMS) continue;
    if (!isFinite(right) || right < 0) right = 0;
    out[topics[i]] = [Math.min(right, asked), asked];
  }
  return out;
}


/**
 * Topic list from an array or a 'squares,triangles' cell. Returns null when
 * the value was never set (blank / missing), so the caller can tell "not set
 * yet" from an explicit "none".
 */
function cleanTopics_(value, known) {
  if (value === null || value === undefined) return null;
  var parts;
  if (Array.isArray(value)) {
    parts = value;
  } else {
    var text = String(value).trim().toLowerCase();
    if (!text) return null;
    parts = text.split(/[\s,]+/);
  }
  var out = [];
  for (var i = 0; i < known.length; i++) {
    for (var j = 0; j < parts.length; j++) {
      if (String(parts[j]).trim().toLowerCase() === known[i]) { out.push(known[i]); break; }
    }
  }
  return out;
}


/** 'NE,S' cell or ['NE','S'] -> known regions. None chosen means all four. */
function cleanRegions_(value) {
  var parts = Array.isArray(value) ? value : String(value == null ? '' : value).split(/[\s,]+/);
  var out = GEO_REGIONS.filter(function (g) {
    return parts.some(function (x) { return String(x).trim().toUpperCase() === g; });
  });
  return out.length ? out : GEO_REGIONS.slice();
}

/** 'add,sub' cell or ['add','sub'] -> the known operations, in a fixed order. */
function cleanOps_(value) {
  var parts = Array.isArray(value) ? value : String(value == null ? '' : value).toLowerCase().split(/[\s,]+/);
  return ['add', 'sub'].filter(function (op) {
    return parts.some(function (x) { return String(x).trim().toLowerCase() === op; });
  });
}

/** '2,3' cell or [2,3] -> digit counts 1..3. Empty means "not chosen". */
function cleanDigits_(value) {
  var parts = Array.isArray(value) ? value : String(value == null ? '' : value).split(/[\s,]+/);
  return [1, 2, 3].filter(function (d) {
    return parts.some(function (x) { return Number(x) === d; });
  });
}


function defaultStudent_(key) {
  for (var i = 0; i < DEFAULT_STUDENTS.length; i++) {
    if (DEFAULT_STUDENTS[i].key === key) return DEFAULT_STUDENTS[i];
  }
  return null;
}


/* ----------------------------- settings ----------------------------- */

function saveSettings_(payload) {
  if (CONFIG.PARENT_PIN && String(payload.pin || '') !== String(CONFIG.PARENT_PIN)) {
    return json_({ ok: false, error: 'wrong PIN' });
  }

  var current = readSettings_();

  // {type:'settings', remove:['ellie']} takes a kid off the roster. Their
  // sessions stay in the Sessions tab, and they do not come back on their own:
  // DEFAULT_STUDENTS seeds each kid only once (see ensureDefaultStudents_).
  if (Array.isArray(payload.remove) && payload.remove.length) {
    var gone = payload.remove.map(function (k) { return String(k).trim().toLowerCase(); });
    var left = Object.keys(current).filter(function (k) { return gone.indexOf(k) === -1; });
    if (!left.length) return json_({ ok: false, error: 'cannot remove the last kid' });
    for (var g = 0; g < gone.length; g++) {
      if (!current[gone[g]]) return json_({ ok: false, error: 'no kid with the id ' + gone[g] });
      delete current[gone[g]];
    }
    writeSettings_(current);
    return json_({ ok: true, saved: true, removed: gone, settings: readSettings_() });
  }

  if (!payload.students || typeof payload.students !== 'object') {
    return json_({ ok: false, error: 'missing students' });
  }

  var keys = Object.keys(payload.students);
  if (!keys.length) return json_({ ok: false, error: 'no students supplied' });

  for (var i = 0; i < keys.length; i++) {
    var key = String(keys[i]).trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,20}$/.test(key)) {
      return json_({ ok: false, error: 'bad student key: ' + keys[i] });
    }

    var incoming = payload.students[keys[i]] || {};
    var base = current[key] || { key: key, name: key, minFactor: 2, maxFactor: 12,
                                 problemsPerSession: 20, secondsPerProblem: 10, focus: '',
                                 probTopics: [], probCount: 8, probSeconds: 90,
                                 division: false, addOps: [], addDigits: [2, 3],
                                 addCount: 10, addSeconds: 30, addTens: false,
                                 geoTopics: [], geoRegions: GEO_REGIONS.slice(),
                                 geoCount: 15, geoSeconds: 10, geoChoices: 4 };

    var name = String(incoming.name == null ? base.name : incoming.name).trim().slice(0, 30);
    if (!name) return json_({ ok: false, error: 'name cannot be empty' });

    var minF = clampInt_(incoming.minFactor, base.minFactor, LIMITS.factor);
    var maxF = clampInt_(incoming.maxFactor, base.maxFactor, LIMITS.factor);
    if (minF > maxF) return json_({ ok: false, error: 'smallest number is above the largest for ' + name });

    current[key] = {
      key: key,
      name: name,
      minFactor: minF,
      maxFactor: maxF,
      problemsPerSession: clampInt_(incoming.problemsPerSession, base.problemsPerSession, LIMITS.problems),
      secondsPerProblem: clampInt_(incoming.secondsPerProblem, base.secondsPerProblem, LIMITS.seconds),
      focus: (incoming.focus === undefined) ? (base.focus || '') : normalizeFocus_(incoming.focus),
      probTopics: (incoming.probTopics === undefined)
        ? (base.probTopics || [])
        : (cleanTopics_(incoming.probTopics, PROB_TOPICS) || []),
      probCount: clampInt_(incoming.probCount, base.probCount || 8, LIMITS.probCount),
      probSeconds: clampInt_(incoming.probSeconds, base.probSeconds || 90, LIMITS.probSeconds),
      division: (incoming.division === undefined) ? !!base.division : (incoming.division === true),
      addOps: (incoming.addOps === undefined) ? (base.addOps || []) : cleanOps_(incoming.addOps),
      addDigits: digitsOrDefault_((incoming.addDigits === undefined) ? base.addDigits
                                                                    : cleanDigits_(incoming.addDigits)),
      addCount: clampInt_(incoming.addCount, base.addCount || 10, LIMITS.addCount),
      addSeconds: clampInt_(incoming.addSeconds, base.addSeconds || 30, LIMITS.addSeconds),
      addTens: (incoming.addTens === undefined) ? !!base.addTens : (incoming.addTens === true),
      geoTopics: (incoming.geoTopics === undefined)
        ? base.geoTopics
        : (cleanTopics_(incoming.geoTopics, GEO_TOPICS) || []),
      geoRegions: (incoming.geoRegions === undefined) ? base.geoRegions
                                                      : cleanRegions_(incoming.geoRegions),
      geoCount: clampInt_(incoming.geoCount, base.geoCount, LIMITS.geoCount),
      geoSeconds: clampInt_(incoming.geoSeconds, base.geoSeconds, LIMITS.geoSeconds),
      geoChoices: (incoming.geoChoices === undefined) ? base.geoChoices
                                                      : (Number(incoming.geoChoices) === 6 ? 6 : 4),
      updatedAt: new Date().toISOString()
    };
    var row = current[key];
    // The second number's sizes follow the first until they are set apart.
    var second = (incoming.addDigits2 === undefined) ? base.addDigits2
                                                     : cleanDigits_(incoming.addDigits2);
    row.addDigits2 = (second && second.length) ? second : row.addDigits.slice();
    // Division keeps its own range once one has been saved for it.
    row.divMin = clampInt_(incoming.divMin, base.divMin || minF, LIMITS.factor);
    row.divMax = clampInt_(incoming.divMax, base.divMax || maxF, LIMITS.factor);
    if (row.divMin > row.divMax) {
      return json_({ ok: false, error: 'division: smallest number is above the largest for ' + name });
    }
  }

  writeSettings_(current);
  return json_({ ok: true, saved: true, settings: readSettings_() });
}


/**
 * '' for a mixed round, otherwise the table being drilled as a number.
 * Anything unparseable becomes '' — a bad value should mean "mixed", never
 * a broken session.
 */
function normalizeFocus_(value) {
  if (value === null || value === undefined || value === '') return '';
  var n = Math.round(Number(value));
  if (!isFinite(n) || n < LIMITS.factor.min || n > LIMITS.factor.max) return '';
  return n;
}


function clampInt_(value, fallback, limit) {
  var n = Math.round(Number(value));
  if (!isFinite(n)) return fallback;
  return Math.max(limit.min, Math.min(limit.max, n));
}


function readSettings_() {
  var sh = getSettingsSheet_();
  var out = {};
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return out;

  var values = sh.getRange(2, 1, lastRow - 1, SETTINGS_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var key = String(r[0] || '').trim().toLowerCase();
    if (!key) continue;
    out[key] = {
      key: key,
      name: String(r[1] || key),
      minFactor: Number(r[2]) || 1,
      maxFactor: Number(r[3]) || 12,
      problemsPerSession: Number(r[4]) || 20,
      secondsPerProblem: Number(r[5]) || 10,
      updatedAt: cellToIso_(r[6]),
      focus: normalizeFocus_(r[7]),
      probTopics: topicsFromCell_(key, r[8]),
      probCount: clampInt_(r[9] === '' ? NaN : r[9], 8, LIMITS.probCount),
      probSeconds: clampInt_(r[10] === '' ? NaN : r[10], 90, LIMITS.probSeconds),
      // Both new drills are OFF until switched on from the dashboard.
      division: String(r[11] || '').trim().toLowerCase() === 'on',
      addOps: cleanOps_(r[12]),
      addDigits: digitsOrDefault_(cleanDigits_(r[13])),
      addCount: clampInt_(r[14] === '' ? NaN : r[14], 10, LIMITS.addCount),
      addSeconds: clampInt_(r[15] === '' ? NaN : r[15], 30, LIMITS.addSeconds),
      addTens: String(r[17] || '').trim().toLowerCase() === 'on',
      geoTopics: geoTopicsFromCell_(key, r[20]),
      geoRegions: cleanRegions_(r[21]),
      geoCount: clampInt_(r[22] === '' ? NaN : r[22], 15, LIMITS.geoCount),
      geoSeconds: clampInt_(r[23] === '' ? NaN : r[23],
                            (defaultStudent_(key) || {}).geoSeconds || 10, LIMITS.geoSeconds),
      geoChoices: Number(r[24]) === 6 ? 6 : 4
    };
    var row = out[key];
    var second = cleanDigits_(r[16]);
    row.addDigits2 = second.length ? second : row.addDigits.slice();
    row.divMin = clampInt_(r[18] === '' ? NaN : r[18], row.minFactor, LIMITS.factor);
    row.divMax = clampInt_(r[19] === '' ? NaN : r[19], row.maxFactor, LIMITS.factor);
    if (row.divMin > row.divMax) row.divMax = row.divMin;
  }
  return out;
}


/** Never an empty list: with no sizes there would be no problem to ask. */
function digitsOrDefault_(digits) {
  return (digits && digits.length) ? digits : [2, 3];
}


/** The drill and geography columns (L..Y) for one settings row. */
function drillCells_(s) {
  return [s.division ? 'on' : 'off',
          (s.addOps && s.addOps.length) ? s.addOps.join(',') : 'none',
          digitsOrDefault_(s.addDigits).join(','),
          s.addCount || 10,
          s.addSeconds || 30,
          (s.addDigits2 && s.addDigits2.length) ? s.addDigits2.join(',') : '',
          s.addTens ? 'on' : 'off',
          s.divMin || '',
          s.divMax || '',
          (s.geoTopics && s.geoTopics.length) ? s.geoTopics.join(',') : 'none',
          (s.geoRegions || GEO_REGIONS).join(','),
          s.geoCount || 15,
          s.geoSeconds || 10,
          s.geoChoices || 4];
}


/**
 * A blank ProbTopics cell means the row predates the Problems quiz, so it
 * takes that kid's default (nothing, for a kid added on the dashboard).
 * Once saved, an empty choice is written as 'none' and stays off.
 */
function topicsFromCell_(key, cell) {
  var topics = cleanTopics_(cell, PROB_TOPICS);
  if (topics !== null) return topics;
  var d = defaultStudent_(key);
  return (d && d.probTopics) ? d.probTopics.slice() : [];
}


/** Same rule for Geography: blank = that kid's default, 'none' = off. */
function geoTopicsFromCell_(key, cell) {
  var topics = cleanTopics_(cell, GEO_TOPICS);
  if (topics !== null) return topics;
  var d = defaultStudent_(key);
  return (d && d.geoTopics) ? d.geoTopics.slice() : [];
}


function writeSettings_(settingsObj) {
  var sh = getSettingsSheet_();
  var keys = Object.keys(settingsObj).sort();
  var rows = keys.map(function (k) {
    var s = settingsObj[k];
    return [s.key, s.name, s.minFactor, s.maxFactor,
            s.problemsPerSession, s.secondsPerProblem,
            s.updatedAt || new Date().toISOString(),
            (s.focus === '' || s.focus === undefined) ? '' : s.focus,
            (s.probTopics && s.probTopics.length) ? s.probTopics.join(',') : 'none',
            s.probCount || 8,
            s.probSeconds || 90].concat(drillCells_(s));
  });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (sh.getLastRow() > 1) {
      sh.getRange(2, 1, sh.getLastRow() - 1, SETTINGS_HEADERS.length).clearContent();
    }
    if (rows.length) {
      sh.getRange(2, 1, rows.length, SETTINGS_HEADERS.length).setValues(rows);
    }
  } finally {
    lock.releaseLock();
  }
}


/* ------------------------------- ntfy ------------------------------- */

var NTFY_PLACEHOLDER = 'PUT-YOUR-NTFY-TOPIC-HERE';
var EMAIL_PLACEHOLDER = 'your-email@wherever.com';

/**
 * Defaults for anything hand-editing may have deleted. A missing NTFY_SERVER
 * used to build the URL "http://undefined/<topic>" and fail as a DNS error,
 * which reads like a network fault rather than a missing line.
 */
function ntfyServer_() {
  var s = String(CONFIG.NTFY_SERVER || 'https://ntfy.sh').trim();
  return s.replace(/\/+$/, '');
}

function ntfyTitle_() {
  return String(CONFIG.NTFY_TITLE || 'Math facts');
}

/** '' when unset or still the committed example address. */
function notifyEmail_() {
  var e = String(CONFIG.NOTIFY_EMAIL || '').trim();
  if (!e || e === EMAIL_PLACEHOLDER) return '';
  return (e.indexOf('@') > 0) ? e : '';
}

/** False while the committed placeholder is still in place. */
function topicConfigured_() {
  var t = String(CONFIG.NTFY_TOPIC || '').trim();
  return !!t && t !== NTFY_PLACEHOLDER;
}


function notify_(s) {
  var via = String(CONFIG.NOTIFY_VIA || 'ntfy').toLowerCase();
  var wantsNtfy = (via === 'ntfy' || via === 'both');

  // Never push to the placeholder: it is named in a public repo, so anyone
  // could subscribe to it. Better to send nothing and flag it.
  if (wantsNtfy && !topicConfigured_()) {
    throw new Error('ntfy topic is still the placeholder - set NTFY_TOPIC');
  }
  if (!wantsNtfy && !notifyEmail_()) {
    throw new Error('NOTIFY_VIA is ' + via + ' but NOTIFY_EMAIL is empty');
  }

  var quiz = quizKind_(s.quiz);
  var isProblems = (quiz === 'problems');
  var body = (quiz === '' ? 'Finished: ' : QUIZ_LABELS[quiz] + ': ') +
             s.score + '/' + s.total + ' in ' + mmss_(s.elapsedSeconds) +
             ((quiz !== '' || s.mode === '' || s.mode === undefined) ? '' : ' (' + s.mode + 'x table)');

  if (s.missed.length) {
    body += '\nMissed: ' + s.missed.map(function (m) {
      // A timeout keeps whatever was typed: "had it, never pressed check" is a
      // different miss from a blank. Problems answers are text, so compare as numbers.
      var hadIt = m.given !== '' && Number(m.given) === Number(m.correct);
      var said = m.timeout
        ? (m.given === '' ? 'ran out of time'
           : (hadIt ? 'had ' + m.given + ', did not press check'
                    : 'typed ' + m.given + ', ran out of time'))
        : (m.given === '' ? 'left blank' : 'said ' + m.given);
      if (quiz === 'geography') return m.q + ': ' + m.correct + ' (' + said + ')';
      if (isProblems) return m.q + ' = ' + m.correct + ' (' + said + ')';
      return m.a + (m.op || 'x') + m.b + '=' + m.correct + ' (' + said + ')';
    }).join(isProblems || quiz === 'geography' ? '\n' : ', ');
  } else {
    body += '\nNo misses.';
  }

  var pct = Math.round((100 * s.score) / s.total);
  var tags = pct === 100 ? 'tada' : (pct >= 80 ? 'white_check_mark' : 'warning');

  var title = ascii_((quiz === '' ? ntfyTitle_() : QUIZ_TITLES[quiz]) +
                     ' - ' + s.student + ' ' + s.score + '/' + s.total);
  var problem = '';

  // 'email' / 'both': send it, and for 'email' we are done - no ntfy attempt,
  // so no 50s hang in front of the quiz's reply.
  if (notifyEmail_() && (via === 'email' || via === 'both')) {
    MailApp.sendEmail(notifyEmail_(), title, body);
    if (via === 'email') return;
  }

  // Deliberately ONE attempt. UrlFetchApp has no timeout setting, and an
  // unreachable ntfy takes ~50s to give up - retrying would multiply that,
  // and doPost cannot answer the quiz until this returns.
  try {
    var headers = { 'Title': title, 'Tags': tags, 'Priority': pct < 80 ? '4' : '3' };
    var token = String(CONFIG.NTFY_TOKEN || '').trim();
    if (token) headers.Authorization = 'Bearer ' + token;

    var res = UrlFetchApp.fetch(ntfyServer_() + '/' + encodeURIComponent(CONFIG.NTFY_TOPIC), {
      method: 'post',
      contentType: 'text/plain; charset=utf-8',
      payload: body,
      headers: headers,
      muteHttpExceptions: true
    });

    // muteHttpExceptions means a rejected topic returns quietly instead of
    // throwing, which is how a broken push can look like a working one.
    var code = res && res.getResponseCode ? res.getResponseCode() : 0;
    if (code && (code < 200 || code >= 300)) {
      problem = 'ntfy returned HTTP ' + code + ': ' +
                String(res.getContentText ? res.getContentText() : '').slice(0, 120);
    }
  } catch (err) {
    problem = String(err && err.message ? err.message : err);
  }

  if (!problem) return;

  // ntfy did not take it. Under 'both' the email already went out. Under
  // 'ntfy', fall back to email so a result still reaches you.
  if (via === 'both') return;

  if (notifyEmail_()) {
    try {
      MailApp.sendEmail(notifyEmail_(), title, body + '\n\n(ntfy failed: ' + problem + ')');
      return;
    } catch (mailErr) {
      problem += ' | email fallback also failed: ' +
                 String(mailErr && mailErr.message ? mailErr.message : mailErr);
    }
  }

  throw new Error(problem);
}


/* ------------------------- notification queue ------------------------ */

var NOTIFY_MAX_ATTEMPTS = 5;            // then 'gave up' — about 5 runs of the timer
var NOTIFY_MAX_AGE_MS = 24 * 3600 * 1000; // never push a result older than a day
var NOTIFY_RUN_BUDGET_MS = 4 * 60 * 1000; // Apps Script stops a run at 6 minutes
var NOTIFY_SCAN_ROWS = 200;             // only the tail of Sessions can be waiting

function isWaiting_(status) {
  var v = String(status == null ? '' : status);
  return v === '' || v.indexOf('retry ') === 0;
}

function attemptsSoFar_(status) {
  var m = /^retry (\d+):/.exec(String(status || ''));
  return m ? Number(m[1]) : 0;
}

/**
 * Run by the timer (installNotifyTrigger). Sends one notification per stored
 * session that is still waiting, oldest first, and records the outcome in the
 * Notified column.
 *
 * On a failure it stops for this run: the route is down, and every further
 * attempt could cost another ~50s hang. The row is retried on the next run, up
 * to NOTIFY_MAX_ATTEMPTS. With NOTIFY_EMAIL set, notify_ already falls back to
 * email, so a failure here means both routes failed.
 *
 * Uses the DOCUMENT lock, not the script lock doPost takes to append rows — a
 * hung push held under the script lock would stall the kids' uploads again.
 */
function sendPendingNotifications() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) return;      // the previous run is still going
  try {
    var sheet = getSessionsSheet_();
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return;

    // Coins first: Chore Bank is quick and reliable, ntfy can hang ~50s.
    try { sendPendingCoins_(sheet); } catch (coinErr) {}

    var startRow = Math.max(2, lastRow - NOTIFY_SCAN_ROWS + 1);
    var values = sheet.getRange(startRow, 1, lastRow - startRow + 1, HEADERS.length).getValues();
    var began = new Date().getTime();

    for (var i = 0; i < values.length; i++) {
      var r = values[i];
      if (!r[0] && !r[3]) continue;                       // blank row
      if (!isWaiting_(r[COL_NOTIFIED - 1])) continue;
      if (new Date().getTime() - began > NOTIFY_RUN_BUDGET_MS) return;

      var rowNum = startRow + i;
      var cell = sheet.getRange(rowNum, COL_NOTIFIED);

      var received = new Date(cellToIso_(r[1]) || cellToIso_(r[0])).getTime();
      if (isFinite(received) && new Date().getTime() - received > NOTIFY_MAX_AGE_MS) {
        cell.setValue('skipped: older than a day');
        continue;
      }

      try {
        notify_(sessionFromRow_(r));
        cell.setValue(new Date().toISOString());
      } catch (err) {
        var why = String(err && err.message ? err.message : err).slice(0, 150);
        var n = attemptsSoFar_(r[COL_NOTIFIED - 1]) + 1;
        cell.setValue(n >= NOTIFY_MAX_ATTEMPTS ? 'gave up: ' + why : 'retry ' + n + ': ' + why);
        return;
      }
    }
  } finally {
    lock.releaseLock();
  }
}

/** The shape notify_ wants, rebuilt from a Sessions row. */
function sessionFromRow_(r) {
  var missed = [];
  try { missed = JSON.parse(String(r[10] || '[]')); } catch (e) {}
  if (!Array.isArray(missed)) missed = [];
  var quiz = quizKind_(r[COL_QUIZ - 1]);
  return {
    student: String(r[3] || r[2] || ''),
    score: Number(r[4]) || 0,
    total: Number(r[5]) || 0,
    elapsedSeconds: Number(r[7]) || 0,
    mode: normalizeFocus_(r[11]),
    quiz: quiz,
    missed: missed.map(missCleaner_(quiz))
                  .filter(function (m) { return m !== null; })
  };
}

/**
 * Editor > pick installNotifyTrigger > Run, ONCE (approve the new permission).
 * Safe to run again: it replaces any existing timer rather than adding one.
 */
function installNotifyTrigger() {
  removeNotifyTrigger();
  var every = [1, 5, 10, 15, 30].indexOf(Number(CONFIG.NOTIFY_EVERY_MINUTES)) !== -1
    ? Number(CONFIG.NOTIFY_EVERY_MINUTES) : 1;
  ScriptApp.newTrigger('sendPendingNotifications').timeBased().everyMinutes(every).create();
  CacheService.getScriptCache().remove('notifyTrigger');
  Logger.log('Notification timer installed: every ' + every + ' minute(s).');
}

/** Editor > removeNotifyTrigger > Run, to go back to notifying inside doPost. */
function removeNotifyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendPendingNotifications') ScriptApp.deleteTrigger(t);
  });
  CacheService.getScriptCache().remove('notifyTrigger');
}

/**
 * Is the timer in place? Cached for 10 minutes: asking ScriptApp on every
 * upload would add latency, and a timer is rarely removed.
 */
function notifyTriggerInstalled_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('notifyTrigger');
  if (hit !== null && hit !== undefined) return hit === '1';
  var on = false;
  try {
    on = ScriptApp.getProjectTriggers().some(function (t) {
      return t.getHandlerFunction() === 'sendPendingNotifications';
    });
  } catch (e) {
    on = false;    // not yet authorized for triggers: behave as before
  }
  cache.put('notifyTrigger', on ? '1' : '0', 600);
  return on;
}

/** For the dashboard: is the queue running, and is anything stuck? */
function notifyStatus_(sheet) {
  var out = { timer: notifyTriggerInstalled_(), waiting: 0, gaveUp: 0, lastError: '' };
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return out;
  var startRow = Math.max(2, lastRow - 49);
  var col = sheet.getRange(startRow, COL_NOTIFIED, lastRow - startRow + 1, 1).getValues();
  col.forEach(function (c) {
    var v = String(c[0] == null ? '' : c[0]);
    if (isWaiting_(v)) out.waiting++;
    if (v.indexOf('gave up: ') === 0 || v.indexOf('failed (inline): ') === 0) {
      out.gaveUp++;
      out.lastError = v;
    } else if (v.indexOf('retry ') === 0) {
      out.lastError = v;
    }
  });
  return out;
}


/* ------------------------- Chore Bank coins -------------------------- */
//
// Each stored session earns coins in Chore Bank (the family chore app), which
// keeps every balance and applies the daily cap and bonuses. This script only
// reports the session. The token can't go in the quiz (it is public on GitHub
// Pages), so it lives in this project's Script Properties, which survive
// pasting a fresh copy of this file:
//   Project Settings (gear) > Script properties > Add
//     CHOREBANK_TOKEN  the MATHFACTS_TOKEN line from Chore Bank's secrets.local.txt
//     CHOREBANK_URL    optional; defaults to the address below
// No token = coins are not sent (cells stay waiting and are skipped after a day).
// Then run testChoreBank() once from the editor.

var CHOREBANK_DEFAULT_URL = 'https://chorebank.chorebank.workers.dev';
var COINS_PER_SESSION = 10;   // a perfect round; scaled by accuracy

// Harder quizzes pay a little more, to make them worth trying: a perfect
// round is 10 x this. A kind that is not listed pays x1. Multiplication is
// 'facts'. Chore Bank's daily cap and bonuses still apply on top.
var COIN_MULTIPLIER = {
  facts: 1,
  addsub: 1,
  division: 1.2,
  problems: 1.3,
  geography: 1            // multiple choice, so guessing already earns a little
};

function coinMultiplier_(quiz) {
  var m = Number(COIN_MULTIPLIER[quiz || 'facts']);
  return (isFinite(m) && m > 0) ? Math.min(m, 3) : 1;
}

/**
 * For the quiz's start screen, which labels a quiz that pays more: what each
 * kind earns over a multiplication round, in percent ({ division: 20,
 * problems: 30 }). null when coins are not set up, so nothing is promised.
 * Sent from here, never written into the quiz, so the label cannot drift from
 * what is actually paid.
 */
function coinBonus_() {
  if (!choreBank_()) return null;
  var base = coinMultiplier_('facts');
  var out = {};
  for (var i = 0; i < QUIZ_KINDS.length; i++) {
    var pct = Math.round((coinMultiplier_(QUIZ_KINDS[i]) / base - 1) * 100);
    if (pct > 0) out[QUIZ_KINDS[i]] = pct;
  }
  return out;
}
var COINS_MAX_ATTEMPTS = 5;

function choreBank_() {
  var props = PropertiesService.getScriptProperties();
  var token = String(props.getProperty('CHOREBANK_TOKEN') || '').trim();
  if (!token) return null;
  var url = String(props.getProperty('CHOREBANK_URL') || CHOREBANK_DEFAULT_URL).trim().replace(/\/+$/, '');
  return { url: url, token: token };
}

/** What Chore Bank's POST /api/coins/earn wants, from a Sessions row. */
function coinsPayload_(r) {
  var key = String(r[2] || '').trim().toLowerCase();
  var ts = cellToIso_(r[0]);
  var score = Number(r[4]) || 0;
  var total = Number(r[5]) || 0;
  var accuracy = total ? Math.min(1, Math.max(0, score / total)) : 0;
  return {
    kid_id: key,
    source: 'session',
    session_id: 'mf-' + key + '-' + ts,   // (studentKey, timestamp) is one session here too
    amount: Math.round(COINS_PER_SESSION * accuracy * coinMultiplier_(quizKind_(r[COL_QUIZ - 1]))),
    problems: total,
    seconds: Math.round(Number(r[7]) || 0),
    accuracy: Math.round(accuracy * 1000) / 1000,
    timestamp: ts
  };
}

/**
 * Sends one session. Returns { text: for the Coins cell, reply: what the quiz's
 * score screen shows (null when nothing was paid out or refused) }, or throws
 * when it is worth trying again (network trouble, Chore Bank down). A refusal
 * (4xx, e.g. a kid who isn't in Chore Bank) is final: the same request would
 * get the same answer.
 */
function sendCoins_(cb, r) {
  var res = UrlFetchApp.fetch(cb.url + '/api/coins/earn', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + cb.token },
    payload: JSON.stringify(coinsPayload_(r)),
    muteHttpExceptions: true,     // checked below, never swallowed
    followRedirects: false
  });
  var code = res.getResponseCode();
  var body = {};
  try { body = JSON.parse(res.getContentText()); } catch (e) {}
  if (code === 200) {
    var n = Number(body.coins) || 0;
    return {
      text: (n > 0 ? '+' + n : '0') + ' coins: ' + String(body.message || '').slice(0, 120),
      // Only what the score screen needs.
      reply: { coins: n, balance: Number(body.balance) || 0, streak: Number(body.streak) || 0,
               counted: !!body.counted, message: String(body.message || '').slice(0, 120) }
    };
  }
  var why = 'HTTP ' + code + (body.error ? ': ' + String(body.error).slice(0, 120) : '');
  if (code >= 400 && code < 500 && code !== 408 && code !== 429) return { text: 'not sent: ' + why, reply: null };
  throw new Error(why);
}

/**
 * Sends every waiting session's coins, oldest first (or just onlyRow). Stops
 * at the first failure that is worth retrying; the next run picks it up.
 * Returns Chore Bank's reply for the last session sent (what doPost hands the
 * quiz for onlyRow), or null.
 */
function sendPendingCoins_(sheet, onlyRow) {
  var cb = choreBank_();
  if (!cb) return null;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var last = null;
  var startRow = onlyRow || Math.max(2, lastRow - NOTIFY_SCAN_ROWS + 1);
  var endRow = onlyRow || lastRow;
  var values = sheet.getRange(startRow, 1, endRow - startRow + 1, HEADERS.length).getValues();

  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    if (!r[0] && !r[3]) continue;                       // blank row
    var status = r[COL_COINS - 1];
    if (!isWaiting_(status)) continue;
    var cell = sheet.getRange(startRow + i, COL_COINS);

    // Chore Bank counts a session on the day it arrives, so a late one would
    // land on the wrong day (and could break or fake a streak).
    var received = new Date(cellToIso_(r[1]) || cellToIso_(r[0])).getTime();
    if (isFinite(received) && new Date().getTime() - received > NOTIFY_MAX_AGE_MS) {
      cell.setValue('skipped: older than a day');
      continue;
    }

    try {
      var sent = sendCoins_(cb, r);
      cell.setValue(sent.text);
      last = sent.reply;
    } catch (err) {
      var why = String(err && err.message ? err.message : err).slice(0, 150);
      var n = attemptsSoFar_(status) + 1;
      cell.setValue(n >= COINS_MAX_ATTEMPTS ? 'gave up: ' + why : 'retry ' + n + ': ' + why);
      return null;
    }
  }
  return last;
}

/**
 * Editor > pick testChoreBank > Run, then read the log. Checks the token and
 * shows each kid's coins; it sends nothing.
 */
function testChoreBank() {
  var cb = choreBank_();
  if (!cb) { Logger.log('CHOREBANK_TOKEN is not set (Project Settings > Script properties).'); return; }
  Object.keys(readSettings_()).forEach(function (key) {
    var res = UrlFetchApp.fetch(cb.url + '/api/coins/status?kid=' + encodeURIComponent(key), {
      headers: { Authorization: 'Bearer ' + cb.token }, muteHttpExceptions: true
    });
    Logger.log(key + '  ->  HTTP ' + res.getResponseCode() + '  ' + res.getContentText().slice(0, 200));
  });
  Logger.log('A 404 for a kid means they are not in Chore Bank: their sessions are marked "not sent".');
}


/**
 * Editor > pick testConnectivity > Run, then read the log.
 *
 * Tells you whether Apps Script can reach the outside world at all, or just
 * not ntfy. If example.com succeeds and ntfy.sh does not, ntfy is refusing
 * Google's servers and NOTIFY_VIA should be 'email'. If everything fails,
 * outbound requests are blocked for this account and email is the only option.
 */
function testConnectivity() {
  ['https://example.com', 'https://ntfy.sh', CONFIG.NTFY_SERVER + '/' + CONFIG.NTFY_TOPIC]
    .forEach(function (url) {
      var started = new Date().getTime();
      try {
        var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
        Logger.log(url + '  ->  HTTP ' + res.getResponseCode() +
                   '  (' + (new Date().getTime() - started) + 'ms)');
      } catch (e) {
        Logger.log(url + '  ->  FAILED: ' + (e && e.message ? e.message : e) +
                   '  (' + (new Date().getTime() - started) + 'ms)');
      }
    });
  Logger.log('NOTIFY_VIA=' + CONFIG.NOTIFY_VIA +
             '  NOTIFY_EMAIL=' + (notifyEmail_() ? 'set' : 'EMPTY or still the example address') +
             '  NTFY_SERVER=' + ntfyServer_());
}


/* ------------------------------- doGet ------------------------------ */

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};

    if (params.ping) {
      return json_({ ok: true, pong: true, time: new Date().toISOString() });
    }

    // The quiz only needs settings, and asks for them on every open.
    if (params.settings) {
      return json_({ ok: true, settings: readSettings_(), coinBonus: coinBonus_() });
    }

    var limit = parseInt(params.limit, 10);
    if (!isFinite(limit) || limit < 1) limit = CONFIG.DEFAULT_LIMIT;
    limit = Math.min(limit, 5000);

    var sheet = getSessionsSheet_();
    var lastRow = sheet.getLastRow();
    var sessions = [];

    if (lastRow > 1) {
      var startRow = Math.max(2, lastRow - limit + 1);
      var values = sheet.getRange(startRow, 1, lastRow - startRow + 1, HEADERS.length).getValues();

      for (var i = 0; i < values.length; i++) {
        var r = values[i];
        if (!r[0] && !r[3]) continue;             // blank row

        var missed = [];
        try {
          if (r[10]) missed = JSON.parse(String(r[10]));
          if (!Array.isArray(missed)) missed = [];
        } catch (jsonErr) {
          missed = [];
        }

        sessions.push({
          timestamp: cellToIso_(r[0]),
          receivedAt: cellToIso_(r[1]),
          studentKey: String(r[2] || '').toLowerCase(),
          student: String(r[3] || ''),
          score: Number(r[4]) || 0,
          total: Number(r[5]) || 0,
          accuracy: Number(r[6]) || 0,
          elapsedSeconds: Number(r[7]) || 0,
          avgSecPerProblem: Number(r[8]) || 0,
          missedCount: Number(r[9]) || 0,
          missed: missed,
          mode: normalizeFocus_(r[11]),
          quiz: quizKind_(r[COL_QUIZ - 1]),
          topics: parseTally_(r[COL_TOPICS - 1], function (t) {
            return cleanTopicTally_(t, topicList_(quizKind_(r[COL_QUIZ - 1])));
          }),
          states: parseTally_(r[COL_STATES - 1], cleanStateTally_)
        });
      }
    }

    return json_({
      ok: true,
      count: sessions.length,
      sessions: sessions,
      settings: readSettings_(),
      pinRequired: !!CONFIG.PARENT_PIN,
      notify: notifyStatus_(sheet),
      topicConfigured: topicConfigured_(),
      // Handed to the dashboard so it can link to the Sheet. Deliberately
      // served from here rather than written into config.js, which is public
      // on GitHub — this way the spreadsheet id is not in the repo. Opening
      // it still requires a Google account with access.
      spreadsheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl()
    });

  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}


function parseTally_(cell, clean) {
  if (!cell) return {};
  try { return clean(JSON.parse(String(cell))); } catch (e) { return {}; }
}


/* ------------------------------ helpers ----------------------------- */

function getSessionsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SESSIONS_SHEET);
  if (!sh) sh = ss.insertSheet(CONFIG.SESSIONS_SHEET);

  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sh.setFrozenRows(1);
    // Keep the ISO timestamps as plain text so Sheets does not quietly
    // reformat them into locale date values on the way back out.
    sh.getRange('A:B').setNumberFormat('@');
    sh.getRange('M:N').setNumberFormat('@');
    return sh;
  }

  migrateSessionsSheet_(sh);

  // Rows stored before the Notified column existed were notified (or not)
  // back then. Without this the timer would see them all as waiting.
  var hadNotified = String(sh.getRange(1, COL_NOTIFIED).getValue()) === 'Notified';
  // Likewise Coins: sessions from before coins existed must not be paid now.
  var hadCoins = String(sh.getRange(1, COL_COINS).getValue()) === 'Coins';
  ensureHeaders_(sh, HEADERS);
  if (!hadCoins) {
    var lastC = sh.getLastRow();
    sh.getRange('N:N').setNumberFormat('@');
    if (lastC > 1) {
      var fillC = [];
      for (var c = 2; c <= lastC; c++) fillC.push(['n/a (before coins)']);
      sh.getRange(2, COL_COINS, fillC.length, 1).setValues(fillC);
    }
  }
  if (!hadNotified) {
    var last = sh.getLastRow();
    if (last > 1) {
      var fill = [];
      for (var i = 2; i <= last; i++) fill.push(['n/a (before the notify queue)']);
      sh.getRange(2, COL_NOTIFIED, fill.length, 1).setValues(fill);
    }
    sh.getRange('M:M').setNumberFormat('@');
  }
  return sh;
}


/**
 * v1.0.0 wrote 10 columns with the display name in C and no StudentKey.
 * v1.1.0 writes 11 with the key in C. Without this, old rows would be read
 * one column out of step and come back as nonsense. Idempotent: it checks
 * the header and does nothing once the sheet is current.
 */
function migrateSessionsSheet_(sh) {
  var width = Math.max(sh.getLastColumn(), 1);
  var header = sh.getRange(1, 1, 1, width).getValues()[0];

  if (String(header[2]) === 'StudentKey') return;   // already migrated
  if (String(header[2]) !== 'Student') return;      // not a shape we know; leave it alone

  sh.insertColumnBefore(3);
  sh.getRange(1, 3).setValue('StudentKey');

  var lastRow = sh.getLastRow();
  if (lastRow > 1) {
    // The display name has shifted into D; derive the key from it.
    var names = sh.getRange(2, 4, lastRow - 1, 1).getValues();
    var keys = names.map(function (r) {
      return [String(r[0] == null ? '' : r[0]).trim().toLowerCase()];
    });
    sh.getRange(2, 3, keys.length, 1).setValues(keys);
  }

  sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
}


/**
 * Later versions add columns at the END of a tab, so upgrading an existing
 * sheet is just writing the header row — no data moves, and old rows simply
 * have the new cells blank. Safe to run every time.
 */
function ensureHeaders_(sh, headers) {
  var current = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  for (var i = 0; i < headers.length; i++) {
    if (String(current[i]) !== headers[i]) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      return;
    }
  }
}


function getSettingsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CONFIG.SETTINGS_SHEET);
  if (!sh) sh = ss.insertSheet(CONFIG.SETTINGS_SHEET);

  if (sh.getLastRow() === 0) {
    sh.appendRow(SETTINGS_HEADERS);
    sh.getRange(1, 1, 1, SETTINGS_HEADERS.length).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('G:G').setNumberFormat('@');

    var now = new Date().toISOString();
    var seed = DEFAULT_STUDENTS.map(function (s) {
      return [s.key, s.name, s.minFactor, s.maxFactor,
              s.problemsPerSession, s.secondsPerProblem, now, s.focus || '',
              (s.probTopics && s.probTopics.length) ? s.probTopics.join(',') : 'none',
              s.probCount || 8, s.probSeconds || 90].concat(drillCells_(s));
    });
    sh.getRange(2, 1, seed.length, SETTINGS_HEADERS.length).setValues(seed);
    markSeeded_(DEFAULT_STUDENTS.map(function (s) { return s.key; }));
    return sh;
  }

  ensureHeaders_(sh, SETTINGS_HEADERS);
  ensureDefaultStudents_(sh);
  return sh;
}


/**
 * Add any DEFAULT_STUDENTS that have never been seeded, leaving every row that
 * is already there alone.
 *
 * Without this, seeding only happened when the tab was empty — so a kid added
 * to the script later never reached the Sheet, showed up in the quiz picker
 * anyway (that list comes from config.js), and then had every session refused
 * as an unknown student.
 *
 * Each kid is seeded ONCE, remembered in Script Properties. It used to re-add
 * any missing default kid on every request, so removing a kid — from the
 * dashboard or by deleting the row in the Sheet — never stuck.
 */
function ensureDefaultStudents_(sh) {
  var lastRow = sh.getLastRow();
  var existing = {};

  if (lastRow > 1) {
    var keys = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      var k = String(keys[i][0] == null ? '' : keys[i][0]).trim().toLowerCase();
      if (k) existing[k] = true;
    }
  }

  var seeded = seededKeys_() || {};

  // A default kid not yet recorded is either already in the Sheet (seeded by
  // an older version of this script) or about to be seeded now. Either way it
  // is recorded, and from then on its absence means it was removed on purpose.
  var missing = DEFAULT_STUDENTS.filter(function (s) {
    return !existing[s.key] && !seeded[s.key];
  });
  var unrecorded = DEFAULT_STUDENTS
    .map(function (s) { return s.key; })
    .filter(function (k) { return !seeded[k]; });
  if (unrecorded.length) markSeeded_(unrecorded);

  if (!missing.length) return;

  var now = new Date().toISOString();
  var rows = missing.map(function (s) {
    return [s.key, s.name, s.minFactor, s.maxFactor,
            s.problemsPerSession, s.secondsPerProblem, now, s.focus || '',
            (s.probTopics && s.probTopics.length) ? s.probTopics.join(',') : 'none',
            s.probCount || 8, s.probSeconds || 90].concat(drillCells_(s));
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, SETTINGS_HEADERS.length).setValues(rows);
}


var SEEDED_PROP = 'seededStudents';

/** {key: true} for every default kid ever seeded, or null if never tracked. */
function seededKeys_() {
  var raw = PropertiesService.getScriptProperties().getProperty(SEEDED_PROP);
  if (raw === null || raw === undefined) return null;
  try {
    var arr = JSON.parse(raw);
    var out = {};
    (Array.isArray(arr) ? arr : []).forEach(function (k) { out[k] = true; });
    return out;
  } catch (e) { return {}; }
}

function markSeeded_(keys) {
  var have = seededKeys_() || {};
  keys.forEach(function (k) { have[k] = true; });
  PropertiesService.getScriptProperties()
    .setProperty(SEEDED_PROP, JSON.stringify(Object.keys(have)));
}


function cellToIso_(v) {
  if (v instanceof Date) return v.toISOString();
  return String(v || '');
}

function mmss_(totalSeconds) {
  var t = Math.max(0, Math.round(Number(totalSeconds) || 0));
  var m = Math.floor(t / 60);
  var s = t % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

function ascii_(str) {
  return String(str).replace(/[^\x20-\x7E]/g, '');
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


/* ---------------------- run these by hand to test -------------------- */

/** Editor > pick testNotification > Run. Your phone should buzz. */
function testNotification() {
  Logger.log('effective config -> NOTIFY_VIA=' + CONFIG.NOTIFY_VIA +
             '  NOTIFY_EMAIL=' + (notifyEmail_() || '(none)') +
             '  NTFY_TOPIC=' + CONFIG.NTFY_TOPIC +
             '  NTFY_TOKEN=' + (CONFIG.NTFY_TOKEN ? 'set' : 'none'));
  notify_({
    student: 'Caleb',
    score: 18,
    total: 20,
    elapsedSeconds: 161,
    mode: '',
    missed: [
      { a: 7, b: 8, correct: 56, given: '54', timeout: false },
      { a: 9, b: 6, correct: 54, given: '', timeout: true }
    ]
  });
}

/**
 * Editor > pick testAppendRow > Run. Writes one fake session. With the timer
 * installed it is pushed on the next run (or run sendPendingNotifications).
 */
function testAppendRow() {
  var fake = {
    postData: {
      contents: JSON.stringify({
        studentKey: 'caleb',
        timestamp: new Date().toISOString(),
        score: 18,
        total: 20,
        elapsedSeconds: 161,
        missed: [{ a: 7, b: 8, given: '54', timeout: false }],
        test: true                       // no Chore Bank coins for a fake session
      })
    }
  };
  Logger.log(doPost(fake).getContent());
}

/** Editor > pick testProblemsNotification > Run. Same, for the Problems quiz. */
function testProblemsNotification() {
  notify_({
    student: 'Caleb',
    quiz: 'problems',
    score: 6,
    total: 8,
    elapsedSeconds: 412,
    mode: '',
    missed: [
      { q: 'legs 5 and 7, hypotenuse?', correct: '8.6', given: '12', timeout: false, topic: 'triangles' },
      { q: '\u221A144', correct: '12', given: '', timeout: true, topic: 'squares' }
    ]
  });
}

/** Editor > pick showSettings > Run, then View > Logs. */
function showSettings() {
  Logger.log(JSON.stringify(readSettings_(), null, 2));
}
