// Runs MathFacts' apps-script/Code.gs under Node with stubbed Google services,
// against a local Chore Bank (wrangler dev on :8787). Usage: node mf_harness.mjs <path to Code.gs>
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

// ---- a tiny in-memory sheet ----
function makeSheet(rows) {
  const data = rows.map((r) => r.slice());
  const colOf = (a) => a.charCodeAt(0) - 64;
  const range = (r, c, nr = 1, nc = 1) => ({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (data[r - 1 + i] || [])[c - 1 + j] ?? '')),
    getValue: () => (data[r - 1] || [])[c - 1] ?? '',
    setValues: (v) => v.forEach((row, i) => row.forEach((x, j) => { (data[r - 1 + i] ||= [])[c - 1 + j] = x; })),
    setValue: (x) => { (data[r - 1] ||= [])[c - 1] = x; },
    setNumberFormat: () => {}, setFontWeight: () => {},
  });
  return {
    data,
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(...data.map((r) => r.length), 0),
    getRange: (a, b, c, d) => (typeof a === 'string' ? range(1, colOf(a[0]), 1, 1) : range(a, b, c, d)),
    appendRow: (r) => data.push(r.slice()),
    setFrozenRows: () => {}, insertColumnBefore: () => { throw new Error('unexpected migrate'); },
  };
}

const OLD_HEADERS = ['Timestamp', 'ReceivedAt', 'StudentKey', 'Student', 'Score', 'Total', 'Accuracy', 'ElapsedSeconds', 'AvgSecPerProblem', 'MissedCount', 'Missed', 'Mode', 'Notified'];
const iso = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString();
const sessions = makeSheet([OLD_HEADERS,
  [iso(86400e3 * 3), iso(86400e3 * 3), 'caleb', 'Caleb', 18, 20, 0.9, 90, 4.5, 2, '[]', '', 'n/a (before the notify queue)'],
  [iso(86400e3 * 2), iso(86400e3 * 2), 'daniel', 'Daniel', 19, 20, 0.95, 80, 4, 1, '[]', '', '2026-12-11T00:00:00Z'],
]);
const settingsSheet = makeSheet([
  ['Key', 'Name', 'MinFactor', 'MaxFactor', 'ProblemsPerSession', 'SecondsPerProblem', 'UpdatedAt', 'Focus'],
  ['caleb', 'Caleb', 2, 12, 20, 14, iso(), ''], ['ellie', 'Ellie', 1, 11, 15, 15, iso(), ''], ['daniel', 'Daniel', 2, 12, 20, 10, iso(), ''],
]);

const props = { seededStudents: JSON.stringify(['caleb', 'ellie', 'daniel']) };
let triggers = [];
const fetchLog = [];
const sandbox = {
  console,
  Logger: { log: (m) => fetchLog.push('LOG ' + m) },
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => (n === 'Sessions' ? sessions : settingsSheet), getUrl: () => 'x' }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }), getDocumentLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
  ScriptApp: { getProjectTriggers: () => triggers },
  MailApp: { sendEmail() {} },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s }) },
  UrlFetchApp: {
    fetch(url, o = {}) {
      if (!url.startsWith('http://localhost') && !url.startsWith('http://127.0.0.1')) {
        fetchLog.push('NTFY ' + url);
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      }
      fetchLog.push('CB ' + (o.method || 'get') + ' ' + url);
      const args = ['-s', '-o', '-', '-w', '\n%{http_code}', '-X', (o.method || 'get').toUpperCase(), url];
      for (const [k, v] of Object.entries(o.headers || {})) args.push('-H', `${k}: ${v}`);
      if (o.contentType) args.push('-H', `Content-Type: ${o.contentType}`);
      if (o.payload) args.push('--data-binary', o.payload);
      let out;
      try { out = execFileSync('curl', args, { encoding: 'utf8' }); } catch (e) { throw new Error('Address unavailable: ' + url); }
      const i = out.lastIndexOf('\n');
      const code = Number(out.slice(i + 1));
      if (!code) throw new Error('Address unavailable: ' + url);
      return { getResponseCode: () => code, getContentText: () => out.slice(0, i) };
    },
  },
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), sandbox);
const run = (code) => vm.runInContext(code, sandbox);
const post = (body) => JSON.parse(run(`doPost(${JSON.stringify({ postData: { contents: JSON.stringify(body) } })}).getContent()`));
const coinsCell = (row) => sessions.data[row - 1][13];
const lastCoins = () => coinsCell(sessions.data.length);
const sess = (key, score, extra = {}) => ({ studentKey: key, timestamp: iso(), score, total: 20, elapsedSeconds: 85.4, missed: [], ...extra });

console.log('Upgrade');
run('getSessionsSheet_()');
check('Coins header added', sessions.data[0][13] === 'Coins');
check('old rows marked n/a', coinsCell(2) === 'n/a (before coins)' && coinsCell(3) === 'n/a (before coins)');
check('Notified untouched', sessions.data[2][12] === '2026-12-11T00:00:00Z');

console.log('No token');
check('session stored', post(sess('caleb', 18)).ok);
check('no token: cell waits, nothing sent', lastCoins() === '' && !fetchLog.some((l) => l.startsWith('CB')));
const waitingRow = sessions.data.length;

console.log('Token set, no timer (inline)');
props.CHOREBANK_TOKEN = 'dev-mathfacts-token-0123456789abc';
props.CHOREBANK_URL = 'http://127.0.0.1:8787/';
const r1 = post(sess('caleb', 18));
check('stored', r1.ok && r1.stored, JSON.stringify(r1));
check('inline: +16 coins (9 + daily 5 + streak 2)', /^\+16 coins: /.test(lastCoins()), lastCoins());
check('inline sends only its own row', coinsCell(waitingRow) === '');
check('reply carries the coins for the score screen', r1.coins && r1.coins.coins === 16 && r1.coins.balance === 16 && r1.coins.streak === 1 && r1.coins.counted === true, JSON.stringify(r1.coins));
const r1row = sessions.data.length;
const re = post(sess('ellie', 15, { total: 15 }));
check('Ellie: not sent (404), final', /^not sent: HTTP 404/.test(lastCoins()), lastCoins());
check('Ellie: no coins in the reply', re.ok && re.coins === null, JSON.stringify(re));

console.log('Timer installed');
triggers = [{ getHandlerFunction: () => 'sendPendingNotifications' }];
run("CONFIG.NTFY_TOPIC = 'harness-topic'");
const rd = post(sess('daniel', 20, { elapsedSeconds: 70.2 }));
const dRow = sessions.data.length;
check('timer installed: coins still sent in the upload', rd.queued && rd.coins && rd.coins.coins === 17, JSON.stringify(rd));
check('Daniel perfect: +17 (10 + 5 + 2)', /^\+17 coins: /.test(coinsCell(dRow)), coinsCell(dRow));
check('notification left for the timer', sessions.data[dRow - 1][12] === '');
fetchLog.length = 0;
run('sendPendingNotifications()');
check('timer sent the earlier waiting row', /^\+\d+ coins: /.test(coinsCell(waitingRow)), coinsCell(waitingRow));
check('coins before notifications', fetchLog.findIndex((l) => l.startsWith('CB')) < fetchLog.findIndex((l) => l.startsWith('NTFY')), fetchLog.join(' | '));
check('nothing sent twice', fetchLog.filter((l) => l.startsWith('CB')).length === 1, fetchLog.join(' | '));

console.log('Retries, duplicates, short and old sessions');
sessions.data[r1row - 1][13] = '';
run('sendPendingNotifications()');
check('resend of a paid session pays nothing more', /^\+16 coins: /.test(coinsCell(r1row)), coinsCell(r1row));
const st = JSON.parse(execFileSync('curl', ['-s', '-H', `Authorization: Bearer ${props.CHOREBANK_TOKEN}`, 'http://127.0.0.1:8787/api/coins/status?kid=caleb'], { encoding: 'utf8' }));
check('Caleb balance counts each session once', st.coins === 16 + 4, JSON.stringify(st)); // 2nd session: half of 9 = 4
const rr = post(sess('caleb', 20, { elapsedSeconds: 25 }));
check('rushed session: 0 coins, says why', /^0 coins: Too short/.test(lastCoins()), lastCoins());
check('rushed: reply explains', rr.coins && rr.coins.coins === 0 && /Too short/.test(rr.coins.message), JSON.stringify(rr.coins));
props.CHOREBANK_URL = 'http://127.0.0.1:1';
const rdown = post(sess('daniel', 15));
check('Chore Bank down: upload still ok, no coins', rdown.ok && rdown.coins === null, JSON.stringify(rdown));
check('Chore Bank down: retry 1', /^retry 1: /.test(lastCoins()), lastCoins());
for (let i = 0; i < 4; i++) run('sendPendingNotifications()');
check('after 5 tries: gave up', /^gave up: /.test(lastCoins()), lastCoins());
props.CHOREBANK_URL = 'http://127.0.0.1:8787';
sessions.appendRow([iso(86400e3 * 2), iso(86400e3 * 2), 'caleb', 'Caleb', 20, 20, 1, 90, 4.5, 0, '[]', '', '', '']);
run('sendPendingNotifications()');
check('day-old row skipped', lastCoins() === 'skipped: older than a day', lastCoins());
run('testAppendRow()');
check('testAppendRow earns nothing', lastCoins() === 'n/a (test row)', lastCoins());
props.CHOREBANK_TOKEN = 'dev-mathfacts-token-wrong-000000';
post(sess('daniel', 18));
check('wrong token: not sent (401), no retry', /^not sent: HTTP 401/.test(lastCoins()), lastCoins());
props.CHOREBANK_TOKEN = 'dev-mathfacts-token-0123456789abc';
fetchLog.length = 0;
run('testChoreBank()');
check('testChoreBank logs each kid', fetchLog.filter((l) => /^LOG (caleb|daniel|ellie)/.test(l)).length === 3, fetchLog.join(' | '));
const g = JSON.parse(run('doGet({parameter:{}}).getContent()'));
check('doGet still works', g.ok && g.sessions.length === sessions.data.length - 1, JSON.stringify(g).slice(0, 200));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
