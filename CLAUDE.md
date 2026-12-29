# Math Facts — project handoff

Timed multiplication-facts PWA for Brian's kids — **Caleb** (13), **Daniel** (11,
strong at mental math, doing algebra) and **Ellie** (younger) — plus a parent
dashboard. Kids can be added and removed from the dashboard; the roster lives in the
Sheet. Since v1.11 it also has a second, slower "Problems" quiz (see below). Sibling project to Palabritas (`C:\Users\brian\Desktop\Spelling`) and
deliberately follows the same shape: vanilla HTML/CSS/JS, no build step, no
dependencies, GitHub Pages, Add to Home Screen.

- **Quiz:** https://gwallee.github.io/MathFacts/?student=caleb (and ?student=ellie)
- **Dashboard:** https://gwallee.github.io/MathFacts/dashboard.html
- **Repo:** https://github.com/gwallee/MathFacts (public)

## Architecture

```
quiz (index.html) --POST session--> Apps Script doPost --> Sessions tab
                  --GET  settings-->            doGet   <-- Settings tab
                                        |
          time-driven trigger: sendPendingNotifications --UrlFetchApp--> ntfy.sh --> phone
dashboard.html    --GET  all-------->            doGet   <-- both tabs
                  --POST settings--->            doPost  --> Settings tab
```

Unlike Palabritas (all local storage), the source of truth here is a Google Sheet that
**nobody in the family ever opens directly**. The Apps Script web app is the only door
in or out.

## Hard requirements (from Brian)

- The Math Facts quiz is multiplication only. (Harder material lives in the separate
  Problems quiz, which Brian asked for in Dec 2026 — do not fold it into the facts
  drill.) **Per kid** ranges: Caleb 3–12 (Brian explicitly excluded ×2 —
  "don't need 5 x 2, but I do want 5 x 3" — and capped it at 12, "don't go past 12
  either"); Ellie 1–10 (20s per problem as of v1.6; the Sheet is authoritative).
- Timeout counts as a miss.
- **Purely random selection — no adaptive weighting.** Misses are logged for analysis
  on the dashboard, never re-asked in the session. (This is the opposite of Palabritas,
  which re-queues misses. Do not "improve" it into an adaptive quiz.)
- **The timer and range must be changeable from the parent dashboard**, not by editing
  code — that is why practice settings live in the Sheet rather than `config.js`.
- The **ntfy topic must never appear in the quiz or dashboard source** — only in the
  Apps Script. The committed `apps-script/Code.gs` therefore carries a placeholder.
- No login on the dashboard; an obscure URL is accepted security.
- If the upload fails, the score screen must tell the kid to show a parent.
- One Sheet for all kids, named `Math Facts` (Brian's call — the file name is cosmetic,
  only the tab names matter to the code).

## File map

- `config.js` — `SCRIPT_URL` (the only required edit) plus shared UI/dashboard
  constants. The `STUDENTS` block here is a **fallback only**: it seeds the Sheet's
  `Settings` tab on first run and is what the quiz uses before it has ever reached the
  network. Live per-kid settings come from the Sheet. Both HTML files carry their own
  `DEFAULTS` object in case `config.js` fails to load entirely.
- `index.html` — the quiz. Four screens (pick / start / play / done) in one file.
  - Which kid is decided by `?student=<key>` → `localStorage['mathfacts_student_v1']`
    → picker. Choosing `history.replaceState`s the key back into the URL.
  - **iOS 16.4+ gotcha (v1.1.1):** Safari now honors web app manifests, so Add to
    Home Screen installs the manifest's `start_url` and *throws away* `?student=`.
    Fixed two ways at once: `applyHomeScreenIdentity()` swaps the `<link rel=manifest>`
    to that kid's own `<key>.webmanifest` (whose `start_url` carries the key, and whose
    `short_name` labels the icon with their name), and the last kid chosen is
    remembered on the device as a fallback. A missing `<key>.webmanifest` degrades
    safely — the manifest is ignored and iOS falls back to the current URL, which
    still has the query. Do not put `start_url` back into the shared
    `manifest.webmanifest` as anything but `./`.
  - Settings resolution: `localStorage['mathfacts_settings_v1']` → `config.js`
    fallback, then a background `?settings=1` fetch updates both. `refreshSettings()`
    deliberately **no-ops for the whole round** (`inSession`, Start → score screen —
    not `acceptingInput`, which is also off in the pause between problems); the copy
    it saved is used next round. `S.seconds` is frozen at session start too. If the
    current kid has been removed from the roster, the phone drops to the picker.
  - **Timing (v1.6):** `ElapsedSeconds` is *answering time* — the sum, per problem,
    of shown → answered (capped at the timer). The 0.45s/1.7s feedback pauses are
    excluded; before v1.6 they were counted, which inflated seconds-per-problem and
    tied it to the miss count. Expect a one-time step down in the dashboard speed
    chart at v1.6.
  - **Timeout keeps what was typed (v1.6):** `given` is whatever was on screen, so a
    timeout with the right answer typed ("had 56, didn't press ✓") is distinguishable
    from a blank. It still counts as a miss.
  - **Sending:** `SEND_TIMEOUT_MS` (12s) only switches the message to "Still
    sending…"; the request is abandoned at `SEND_GIVE_UP_MS` (60s), because the
    usual cause of a slow reply is the ntfy hang *after* the row is stored.
    Queue (`mathfacts_pending_v1`): a network failure stops a flush; a refusal does
    not. A **permanent** refusal (`permanent: true` from the script, or a known
    validation message from an older one) is moved to `mathfacts_rejected_v1` so it
    can never block the scores behind it — it used to, forever. The server dedupes
    on (studentKey, timestamp), so resends are safe.
  - Countdown is a `requestAnimationFrame` loop against a `performance.now()` deadline
    drawn as an SVG ring; rAF is throttled when the tab is hidden, so backgrounding the
    app mid-problem loses that problem — deliberate, it stops the timer being dodged.
- `dashboard.html` — parent analytics + the settings editor. One tab per kid; every
  chart and the trouble list are filtered to the selected kid. Hand-rolled inline SVG
  line/bar charts, no libraries. Trouble-fact ranking normalizes commutative pairs
  (`7×9` ≡ `9×7`) and needs a fact missed in ≥2 of the last 10 sessions before it
  surfaces. The settings card posts `{type:'settings'}` back to the Apps Script and
  shows each kid's `?student=` link for texting to them.
- `apps-script/Code.gs` — the copy to paste into the Apps Script editor.
  - `doPost` branches on `payload.type`: `'settings'` → validate + rewrite the
    `Settings` tab; anything else → a session (validate → append → **reply at once**).
  - **Notification queue (v1.8):** the push is sent by `sendPendingNotifications()`,
    run by a time-driven trigger that `installNotifyTrigger()` creates (run by hand,
    once; every `NOTIFY_EVERY_MINUTES`, default 1). It walks the last 200 rows for a
    waiting `Notified` cell, oldest first, stops the run at the first failure (each
    failure can be a ~50s hang), retries on later runs up to 5 times, skips rows over
    a day old, and holds the **document** lock — never the script lock doPost appends
    under, or a hung push would stall uploads again. If no trigger exists
    (`notifyTriggerInstalled_`, cached 10 min), doPost notifies inline as before, so
    results never silently stop. The upgrade marks existing rows `n/a …` so history is
    not re-pushed. `ScriptApp` needs a new permission: **approve it in the editor
    (run installNotifyTrigger) before deploying the version**, or the web app can
    fail every request. `doGet` returns `notify: {timer, waiting, gaveUp, lastError}`
    for the dashboard banner.
  - `doGet` returns sessions + settings; `?settings=1` returns settings and `coinBonus`
    only (what the quiz asks for on every open); `?ping=1` is a health check.
  - Sessions are accepted by student **key or display name**, and only for a kid that
    exists in the `Settings` tab. Settings writes are clamped by `LIMITS`, never
    trusted. `{type:'settings', remove:[key]}` removes a kid (refuses the last one);
    their sessions stay. `DEFAULT_STUDENTS` are seeded **once each**, recorded in the
    Script Property `seededStudents` — previously any missing default kid was re-added
    on every request, so removals never stuck. (On the first run of v1.6 a default kid
    already missing from the Sheet is re-seeded once.) Session validation failures
    return `permanent: true`. `PARENT_PIN` (default `''`) optionally gates settings writes — it works
    precisely because it is checked here and not in the public page source.
  - `testNotification` / `testAppendRow` / `showSettings` / `testChoreBank` are for running
    by hand. `testAppendRow` sends `test: true`, so its fake row earns no coins.
- `geography.js` (v1.16) — the 50 states: names, capitals, regions, decoy cities, map
  outlines, and `US_GEO.svg()`. Used by both pages, loaded `async`; each defines
  `window.geographyReady` for when it arrives late. Data only, no settings.
- `sw.js` — since v1.7 **`APP_VERSION` in index.html is the only number to bump on
  a deploy.** `CACHE = 'mathfacts-vN'` changes only when sw.js's own caching scheme
  changes: every successful network fetch overwrites the cached copy, so a release
  bump bought nothing once the pages went network-first. Pages and `config.js` are network-first
  with a **2.5s cutoff** to the cache (`networkFirst()`); config.js needs it as much as
  the pages, since it is a blocking script in `<head>`. Only `ok` responses are cached,
  and an error response falls back to the cached copy. Icons and manifests are
  cache-first with background refresh.
  Navigations are cached under their **bare path** — without that, `?student=ellie`
  misses the cache and offline breaks. Cross-origin requests — i.e. the Apps Script
  calls — are never intercepted.
- `dev-server.mjs` + `.claude/launch.json` (name `mathfacts`, port 8318). Uses
  `fileURLToPath`, not `URL.pathname`, because the directory name contains a space.
- Icons are generated, not hand-drawn: a white × on a blue gradient, written by a
  throwaway Node PNG encoder. Regenerate rather than editing by hand.

## Data model (two tabs in one spreadsheet)

**`Sessions`** — `Timestamp | ReceivedAt | StudentKey | Student | Score | Total |
Accuracy | ElapsedSeconds | AvgSecPerProblem | MissedCount | Missed`

- `Timestamp` is the phone's clock at finish (what the dashboard groups by);
  `ReceivedAt` is the server's. Both stored as ISO **text** — column format is forced
  to `@` so Sheets does not reformat them into locale dates.
- `StudentKey` is the stable id (`caleb`); `Student` is the display name *at the time
  of that session*, so renaming a kid does not rewrite history.
- `Missed` is JSON: `[{a, b, correct, given, timeout}]`. On a timeout `given` is what
  was typed (`''` if nothing; always `''` before v1.6).
- `Mode` (column L) is `''` for a mixed round or the table drilled (e.g. `7`).
- `ElapsedSeconds` is answering time from v1.6, wall-clock (incl. pauses) before.
- `Notified` (column M, v1.8): `''` waiting, ISO time sent, `retry N: why`,
  `gave up: why`, `skipped: older than a day`, `failed (inline): why` (no trigger),
  `n/a (before the notify queue)`.
- `Coins` (column N, v1.9): Chore Bank coins. `''` waiting, `+N coins: …` sent,
  `not sent: HTTP 4xx …` (refused, final; e.g. Ellie isn't in Chore Bank), `retry N: why`,
  `gave up: why`, `skipped: older than a day`, `n/a (before coins)`, `n/a (test row)`.
- `Quiz` (column O, v1.11): `''` Math Facts, `problems` the Problems quiz. `Topics`
  (column P): Problems only, JSON `{topic: [right, asked]}`. A Problems row's `Missed`
  is `[{q, correct, given, timeout, topic}]`.

**`Settings`** — `Key | Name | MinFactor | MaxFactor | ProblemsPerSession |
SecondsPerProblem | UpdatedAt | Focus`

- Seeded from `DEFAULT_STUDENTS` in the script on first run, then owned by the
  dashboard. Rewritten wholesale on save, so a partial edit merges against the current
  row rather than blanking the untouched fields.

## The Problems quiz (v1.11)

Brian asked for harder problems (right triangles for Caleb, algebra for Daniel),
said the kids would need a calculator and more time, and chose a **second quiz**
over mixing them into the facts drill. Since v1.14 the start screen shows it as one
card per subject, **Algebra** and **Geometry** (see "The start screen" below).

- Topics: `squares`, `triangles`, `algebra` (`PROB_TOPICS`, in `index.html`, the
  dashboard and `Code.gs` — keep the three lists in step). Generators are in
  `index.html` (`genSquares` / `genTriangle` / `genAlgebra`); the script only stores
  text. Still purely random, misses never re-asked.
- Per kid, in the `Settings` tab: `ProbTopics | ProbCount | ProbSeconds`, appended
  after `Focus`. `ProbTopics` is `squares,triangles`, or `none`, or **blank = never
  set**, which falls back to that kid's `DEFAULT_STUDENTS.probTopics` (Caleb squares +
  triangles, Daniel algebra + squares, Ellie and dashboard-added kids none). That is
  why an explicit off is written as `none` and not as an empty cell. **Those defaults
  are not what the kids have** — the Sheet is. As of 2026-12-23 Caleb has triangles +
  algebra and no squares (Brian's dashboard screenshot); ask rather than assume.
- Sessions go in the same `Sessions` tab with two appended columns: `Quiz`
  (`''` | `problems`) and `Topics` (JSON `{topic: [right, asked]}`). A Problems miss
  is `{q, correct, given, timeout, topic}` — text, because there is no `a × b` to
  recompute from. A facts payload is byte-for-byte what it was before.
- The dashboard never mixes the two: `sessionsFor()` is facts only and feeds every
  old chart; `problemSessionsFor()` feeds the one **Problems quiz** section.
- **Version skew is handled by absence.** An Apps Script older than v1.11 returns
  settings with no `probTopics`, and would store a Problems session as a facts round
  with its misses dropped. So no `probTopics` means: quiz hides the Problems button,
  dashboard shows "Not available yet" instead of the switches. Pages can therefore be
  deployed before the script is updated.
- The calculator is on the quiz screen on purpose — switching apps backgrounds the
  quiz and loses the problem. It is immediate-execution (no precedence), with x² and
  √, and ± (v1.15; pressed right after an operator it starts a negative second
  number, so 5 × −3 works — the − key there only replaces the operator). No "copy to answer" button on purpose: rounding and typing it in is part of the
  work. Brian asked about one in v1.14 and chose the middle option instead: leaving
  the calculator shows its last result under the answer box (`showCalcResult()`,
  "Calculator: 8.602325267") in the line that is empty until the verdict, so it costs
  no height. It is never put into the answer.
- Decimal answers (`dp: 1`) are right when they round to the same tenth, or are
  within 0.05 of the true value (v1.14) — so `12.25` for 12.2474 counts, where
  rounding it a second time used to mark it wrong. Algebra answers are whole; about
  a quarter are negative, hence the ± key.
- Short screens: the Problems screen has `max-height` media queries (700px, 600px).
  Checked at 320×568, 375×620, 390×664 and 375×812 with the keypad and the calculator
  open. Re-check those if anything is added to that screen.

## The start screen (v1.14)

Brian's complaints about v1.13, from a screenshot of Caleb's phone: the greeting was
hidden under the status bar's blur, the buttons were four different sizes ("lazy
design"), nothing told a kid how to choose, and "Problems" said nothing.

- **One quiz → the big Start button, as before. More than one → a list of cards**
  (`quizCards()` / `paintStart()`), all the same size: colored tile, name, one line
  of what/how many/how long, and that quiz's own "Last · Best" (or a first-time
  line). The single-button layout still has "Can you beat 17?"; the cards do not.
- **Problems is one card per subject** — `PROB_CATS`: Algebra = `algebra` + `squares`,
  Geometry = `triangles` — and a round asks only that subject's topics (of the ones
  the kid has). Quiz-side only: the row is still `Quiz = problems` with the usual
  `Topics` tally, so `Code.gs` and the dashboard are untouched. Every topic must be
  in exactly one subject or it is never asked. History keys are
  `<kid>#problems-<subject>`; the old mixed `<kid>#problems` history is left unused.
- **"+20% coins" tags** come from the script, never from the page: `?settings=1`
  returns `coinBonus` (`coinBonus_()`: percent over a multiplication round, from
  `COIN_MULTIPLIER`; `null` with no `CHOREBANK_TOKEN`). Cached in
  `mathfacts_bonus_v1`. Absent = older script = no tags. It is not per kid: a kid who
  is not in Chore Bank would see the tag on any extra quiz switched on for them.
- **Why the greeting was blurred:** the column was 740px tall in a ~716px box, and
  `justify-content:center` splits overflow between top and bottom, so the top went
  under the status bar where nothing can scroll to it. The pick and start screens
  now scroll, and the column is centered with auto margins (`.col`), which collapse
  to zero instead of overflowing upward. Do not put `justify-content:center` back.
  The measurements also suggested iOS reporting `100dvh` a status-bar short in the
  home-screen app; unconfirmed, and the layout no longer depends on it.
- **The "shake":** not reproduced (no iPhone here). Defensive only:
  `overscroll-behavior:none`, a `scroll` listener that puts a shifted page back at
  0,0, and `paintStart()` leaves the card list alone when its HTML is unchanged
  (it used to rebuild on every settings reply, about a second after each open).
- Checked at 402×874, 393×852, 375×667 (five cards fit, equal heights) and 320×568
  (descriptions wrap and the screen scrolls).

## Geography (v1.16)

Brian asked for states and capitals, chose multiple choice ("four or even six"), all
three kids, US only for now. Session kind `geography`; its own card and dashboard section.

- Topics `states` / `capitals` / `capstates` (`GEO_TOPICS` in `index.html` and `Code.gs`,
  `GEO_TOPIC_ORDER` on the dashboard: keep in step). Settings columns U–Y: `GeoTopics`
  (blank = that kid's `DEFAULT_STUDENTS.geoTopics`, all three on; `none` = off),
  `GeoRegions` (`NE,S,MW,W`), `GeoCount`, `GeoSeconds`, `GeoChoices` (4 or 6).
- Sessions: `Topics` as in Problems, plus column Q `States` = `{"IL": [right, asked]}`,
  which the dashboard map needs because `Missed` alone cannot tell "knows it" from "never
  asked". A miss is `{q, correct, given, timeout, topic, st}`.
- Wrong answers are plausible on purpose: nearby states, or other cities in the same
  state. No decoy city may be that state's own capital (some share a name with another
  state's capital, e.g. Charleston SC; the choices are deduplicated).
- **Two cards since v1.17**, US States and US Capitals (`GEO_CATS`), because Brian said
  mixing them is harder. Quiz-side only, like `PROB_CATS`: rows, settings and the script
  are unchanged. History keys are `<kid>#geography-<states|capitals>[-regions]`.
- Each question type deals from a shuffled deck, so no repeats until it runs out, and
  never the same state twice running (one question can answer the next). Not adaptive.
- One tap answers; taps in the first 250ms are ignored as leftovers from the last question.
- States too small to see get a closer view (`US_GEO.viewFor`).
- Same version-skew rule: no `geoTopics` in the settings = older script = card hidden.
- Pays x1 coins, because guessing earns something. Tap-the-state-on-the-map, typed answers
  and world geography were discussed as later options, not built.
- Testing note: a Playwright screenshot of the whole (very tall) settings card shifts the
  page, so a click straight after it can miss Save. Not an app bug.

## Division and Add & Subtract (v1.12)

Brian asked for division "not mixed with multiplication for now, but we can later",
and addition/subtraction of larger numbers with a choice of 1- to 3-digit sizes.
Both are separate timed drills with their own start-screen button, off by default.

- A session's kind is the `Quiz` column: `''` multiplication, `division`, `addsub`,
  `problems` (`QUIZ_KINDS` in `Code.gs`, `QUIZ_ORDER` on the dashboard, `S.kind` in the
  quiz, where multiplication is `'facts'`).
- Settings columns L–P: `Division` (`on`/`off`), `AddSubOps` (`add,sub` / `none`),
  `AddSubDigits` (`2,3`), `AddSubCount`, `AddSubSeconds`. Blank = off. Division
  reuses the multiplication count and timer, and ignores `Focus`.
- v1.13 difficulty columns Q–T (Brian: "define the settings for how hard each quiz
  is", and "some numbers like 164+46 … adding up to ten"): `AddSubDigits2` — sizes of
  the **second** number, `AddSubDigits` being the first (blank = same as the first);
  `AddSubTens` (`on`/`off`) — about half the problems are "make ten" (`makeTen()` in
  `index.html`: ones digits sum to ten for `+`, round number minus a non-round one for
  `−`; still random, not adaptive); `DivMin` / `DivMax` — division's own range (blank
  = the multiplication range; pinned once any save is made from the dashboard).
  Absent `addTens` in the settings reply = a v1.12 script, and the dashboard falls back
  to the single sizes row.
- An arithmetic problem is `{a, b, op}` with `op` `'/'`, `'+'` or `'-'`; no `op` means
  multiplication, so the old miss shape is unchanged. Division stores `a` = dividend,
  `b` = divisor. `cleanArithMiss_` recomputes `correct` server-side like `cleanMiss_`.
- `arithAnswer()` / `arithText()` in `index.html` are the only places that know the
  operators. To mix division into multiplication later, generate mixed `{a, b, op}`
  problems in one round — the play, score and miss code already handle any `op` — and
  decide then how the dashboard's trouble-facts list (multiplication-only, keyed on
  `a×b`) should treat them.
- Same version-skew rule as Problems: an older script returns no `division` key, so
  the buttons stay hidden and the dashboard omits the switches.
- All of these sessions earn Chore Bank coins by the unchanged per-session rule. A kid
  with 1-digit addition switched on could earn coins cheaply; that is the parent's
  call when ticking the boxes, and Chore Bank's daily cap bounds it.

## Notifications, and how they fail

`NOTIFY_VIA` picks the path: `'ntfy'` (push, email on failure), `'email'` (never
touches ntfy), `'both'`. `NOTIFY_EMAIL` is the address for the latter two and the
fallback for the first.

Hard-won detail, all of it seen in one evening:

- **The root cause of the flakiness is ntfy's free-tier quota, not the network.**
  It comes back as `HTTP 429: daily message quota reached`. ntfy.sh rations per IP,
  and Apps Script sends from Google's shared egress, so the quota is shared with
  every other Apps Script user hitting ntfy and runs out at unpredictable times.
  `NTFY_TOKEN` (free ntfy account → Account → Access tokens) attributes the traffic
  to the account instead of that shared IP, which is the only way to keep real push.
- **It can also fail as `Address unavailable` after a ~50 second connection
  timeout.** `UrlFetchApp` has no timeout setting, so never add retries — that
  multiplies the hang. `doPost` cannot answer until the push returns and the quiz
  gives up at 12s, so that flavour of failure makes a perfectly stored session show
  "could not send". A 429 at least fails instantly.
- **`muteHttpExceptions: true` hides a rejected push.** The status code is now
  checked and non-2xx throws, and `doPost` returns `pushError`. Do not go back to
  swallowing it — a silent push failure cost hours.
- **Pasting a fresh `Code.gs` wipes `NTFY_TOPIC` back to the placeholder.** That
  happened, and sessions went to `PUT-YOUR-NTFY-TOPIC-HERE`, a world-readable topic
  named in this public repo, until it was spotted. The script now refuses to push to
  the placeholder and the dashboard shows a red banner. Always re-enter the topic
  after pasting.
- **Hand-editing CONFIG deleted `NTFY_SERVER`**, which built `http://undefined/<topic>`
  and failed as a DNS error. `ntfyServer_()` / `ntfyTitle_()` / `notifyEmail_()` now
  supply defaults, and the committed example email counts as unset.
- `testNotification` and `testConnectivity` (run by hand from the editor) are the
  fastest way to tell a config fault from a network one. The Executions panel shows
  the real exception; the quiz screen never will.

**Fixed in v1.8 by the notification queue (above).** The history, for context:
measured about one ntfy failure in three. Brian
runs `'ntfy'` with `NOTIFY_EMAIL` set, so he always gets the result — but each
failure still costs the 50s hang, which outlasts the quiz's 12s timeout, so roughly
one session in three shows the kid "could not send" on a score that stored fine. He
chose to live with that for now. The fix, if it starts to grate: stop notifying
inside `doPost` — store the row, reply immediately, add a `Notified` column, and let
a time-driven trigger (every 5 min, added by hand in the editor) push anything
outstanding. That also retries failures for free, which suits a flaky route.
Alternatives considered: `NOTIFY_VIA: 'email'` (reliable, but not a push), or
swapping ntfy for Telegram / a Discord webhook.

## CORS, the one non-obvious bit

Apps Script web apps cannot answer a CORS preflight. The quiz therefore posts with
`Content-Type: text/plain;charset=utf-8`, which keeps it a "simple" request so no
`OPTIONS` is sent; `doPost` parses `e.postData.contents` itself. **Do not change that
content type to `application/json`** — it will start failing in the browser while
still working from curl.

## Deploying

Same as Palabritas — Pages serves the **gh-pages** branch; push main onto it:

```
git add -A && git commit -m "..."
git push origin main && git push origin main:gh-pages
```

- In Claude Code shells set `$env:GCM_INTERACTIVE = 'auto'` first, or the credential
  helper refuses to prompt.
- **Pushing is non-interactive; creating a repo is not.** Git Credential Manager has a
  GitHub token cached in Windows Credential Manager, so `git push` to an existing repo
  needs no prompt. The `gh` CLI is *not* installed, so a brand-new repo has to be
  created by Brian at github.com/new (that is why `MathFacts` is CamelCase and not the
  `math-facts` the first draft assumed). Note PowerShell wraps git's stderr as a
  scary-looking `NativeCommandError` even on a successful push — check the actual
  output lines, not the exception.
- Pages auto-enabled itself the moment `gh-pages` was first pushed; it took about
  40 seconds to go from 404 to 200.
- Bump `APP_VERSION` in index.html (the `sw.js` CACHE bump is no longer needed).
- Editing the Apps Script requires **Deploy → Manage deployments → New version**, or
  the phones keep running the old code at the same URL.

## Testing

- `node --check` on `sw.js` / `config.js`; inline `<script>` blocks parse-check with
  `new Function(...)`.
- `apps-script/Code.gs` can be run under Node with stubs for `SpreadsheetApp`,
  `LockService`, `UrlFetchApp`, `ContentService` — that is how doPost/doGet/validation
  and the ntfy body format were verified without touching Google. Going further, wrap
  that same sandbox in a tiny `http` server with `Access-Control-Allow-Origin: *` and
  point the pages' `CONFIG.SCRIPT_URL` at it: the quiz and dashboard then run the real
  script logic end to end (session → row → push → dashboard → settings save → quiz
  picks up the change) with no Google account involved. Worth rebuilding if you touch
  the contract.
- Service workers **do not register in the Claude Code browser pane** (any script
  fails with "unknown error when fetching the script"). Test offline behavior in real
  Safari.

## State / history

- v1.0.0 (2026-08-26): initial build — quiz, Apps Script, dashboard. Live on Pages the
  same day. Single kid, settings hard-coded in `config.js`.
- v1.1.0 (2026-08-26, current): Ellie added (1–10 at 12s) via `?student=` links; all
  practice settings moved out of `config.js` into the Sheet and made editable on the
  dashboard; optional `PARENT_PIN`; SW caches navigations by bare path so the
  `?student=` links stay offline-capable.
- v1.1.1 (2026-08-26, current): per-kid manifests + remembered student, because iOS
  was dropping `?student=` at Add to Home Screen. US spelling throughout — Brian
  flagged "practising"; use *practicing*, *normalize*, *behavior*.
- Originally requested as copy-paste code blocks; Brian corrected that mid-build and
  asked for a real app pushed to GitHub like Palabritas.
- Brian still has to do the Google/ntfy setup in README steps 1–4 before scores go
  anywhere; `SCRIPT_URL` in `config.js` is still `''` as of v1.1.0.
- v1.6 (2026-11-06): review fixes — answering-time speed metric, typed-on-timeout,
  "still sending" instead of a false failure, queue no longer blocked by a rejected
  score, config.js cutoff in the SW, wake lock re-acquired after backgrounding,
  settings frozen for the whole round, short-screen keypad, remove/restore a kid on
  the dashboard. Needs the new `Code.gs` pasted and deployed as a new version (the
  quiz and dashboard degrade safely against the old one, except Remove).
- v1.7 (2026-11-06): personal best breaks accuracy ties on speed (history entries
  gain `a`, answering seconds; untimed pre-v1.7 entries never win a speed tie and
  give way to a timed one), "Perfect again!" / "fastest yet" on the score screen;
  dashboard rebuilds after a save and its Practice list follows the range as typed;
  dashboard keeps the last good reply in `localStorage['mathfacts_dash_data_v1']`
  and shows it when offline or the script fails, and registers the SW itself; one
  version number (see sw.js).
- v1.8 (2026-12-03): notifications sent from a timer instead of inside doPost
  (`Notified` column, retries, dashboard banner); README brought up to date.
- v1.9 (2026-12-13): Chore Bank coins (`gwallee/Chore-Tracker`, see its
  `MATHFACTS_INTEGRATION.md`). Apps Script only: `sendPendingCoins_` posts each stored
  session to `POST /api/coins/earn` — from the notify timer, before the ntfy pushes, or
  inline in doPost when no timer is installed. Token and address in **Script Properties**
  (`CHOREBANK_TOKEN`, optional `CHOREBANK_URL`), never in CONFIG or the public pages.
  Amount = `round(10 × accuracy)`; Chore Bank owns the session order, cap and bonuses
  and dedupes on `session_id = mf-<key>-<timestamp>`. Deliberately no mastery weighting
  (the quiz stays non-adaptive). Verified with a Node harness of Code.gs against a local
  Chore Bank (upgrade, inline, timer, 404, retries, day-old skip, duplicates).
  Known: the public /exec URL accepts sessions from anyone, so a fake session could earn
  coins; Chore Bank's daily cap (40) bounds it.
  Later the same day: doPost now sends the session's coins **inline, timer or not** (after
  releasing the lock), and returns Chore Bank's reply as `coins: {coins, balance, streak,
  counted, message}` (null when not sent), which the score screen shows ("🪙 +16 coins!").
  If Chore Bank can't be reached the cell says `retry 1` and the timer finishes the job; a
  double send is harmless. `APP_VERSION` v1.9.
- v1.10 (2026-12-13): embedded mode for Chore Bank's **Math Facts** tab (an iframe of
  `?student=<kid>`). `EMBEDDED` (`self !== top`) hides the Switch button (no earning coins as
  a sibling), skips service-worker registration, and after a stored score posts
  `{type:'mathfacts:sent'}` to the parent so Chore Bank refreshes its balance. Storage in the
  iframe is partitioned, so history/bests there are separate from the home-screen app's.
- v1.11 (2026-12-22): the Problems quiz and built-in calculator (section above).
  Built on a stale v1.5 checkout and merged onto v1.10 — **pull before starting work
  in this folder**. Needs the new `Code.gs` pasted and deployed before the Problems
  button appears. A Problems session earns Chore Bank coins exactly like a facts
  round (`round(10 × accuracy)`); nobody decided that on purpose, it is just the
  existing per-session rule.
- v1.12 (2026-12-22): Division and Add & Subtract drills (section above). Needs the new
  `Code.gs` deployed; off for every kid until ticked on the dashboard.
- v1.13 (2026-12-23): difficulty settings — first/second number sizes and make-ten
  problems for Add & Subtract, division's own range. Problems-quiz difficulty levels
  were not part of this.
- 2026-12-23, Apps Script only: `COIN_MULTIPLIER` — Brian asked that harder quizzes
  pay "not a lot more, but a small amount that is enough to entice them to try".
  Division x1.2, Problems x1.3, multiplication and add & subtract x1 (the row does not
  record the number sizes, so add & subtract cannot be graded by difficulty).
- v1.14 (2026-12-23): start screen redone as equal cards with descriptions and coin
  tags, Problems split into Algebra / Geometry, greeting no longer pushed under the
  status bar, decimal answers accept extra places (section above). The coin tags need
  the new `Code.gs` deployed; everything else is pages only.
- v1.16 (2026-12-28): Geography quiz (section above). Needs the new `Code.gs` deployed
  before the card appears.
- v1.17 (2026-12-29): Geography split into US States and US Capitals cards. Pages only.
- Known, not fixed (from the v1.6 review): `SCRIPT_URL` is public in config.js, so
  with `PARENT_PIN` empty anyone can read all sessions and edit settings. Not requested, do not add unless asked: adaptive/weighted problem
  selection, more Problems topics or difficulty levels, login, per-kid notification topics.
