# Math Facts

Timed multiplication practice for Caleb, Ellie and Daniel, plus a parent dashboard.

- **Caleb's quiz:** https://gwallee.github.io/MathFacts/?student=caleb
- **Ellie's quiz:** https://gwallee.github.io/MathFacts/?student=ellie
- **Daniel's quiz:** https://gwallee.github.io/MathFacts/?student=daniel
- **Dashboard (your phone):** https://gwallee.github.io/MathFacts/dashboard.html

Kids are added and removed on the dashboard; each one's link is shown there.

Each kid gets their own link with their own range and timer. Opening the plain
address instead shows a "who's practicing?" picker.

No accounts and no login anywhere. Results go to one private Google Sheet through a
Google Apps Script web app, which also pushes a notification to your phone via
[ntfy.sh](https://ntfy.sh). Neither of you ever has to open the Sheet.

```
kid's phone  --POST-->  Apps Script  --append-->  Google Sheet
                                                       |
             timer, every minute: Apps Script  --push-->  ntfy.sh  -->  your phone

your phone   --GET--->  Apps Script  --read---->  Google Sheet  -->  dashboard
             --POST-->  Apps Script  --write--->  practice settings
```

**Where settings live:** the range, problem count and seconds-per-problem for each kid
live in the Sheet and are edited at the bottom of the dashboard, on your phone. You do
not edit code to retune the timer. The only thing in `config.js` is the Apps Script
address.

---

## Setup — do these once, in order

Steps 1–3 take about ten minutes. Only step 2 really wants a computer.

### 1. Pick an ntfy topic

A topic is just a name, and **anyone who knows it can read your notifications**. So
invent one nobody would guess — a word plus a dozen random characters, e.g. the shape
`mathfacts-<12 random letters and digits>`.

Do not use any topic printed in this repo, including examples: this repo is public, so
a topic named here is a topic anyone can subscribe to. Make one up, write it down, and
keep it out of `config.js` and both HTML files. It belongs **only** in the Apps Script,
which is private to your Google account.

> **Every time you paste a fresh `Code.gs` into the editor, re-enter your topic.** The
> committed copy carries a placeholder, and pasting replaces your real topic with it.
> The script now refuses to push while the placeholder is in place, and the dashboard
> shows a warning, so it fails loudly instead of silently going nowhere.

### 2. Create the Sheet and the Apps Script

1. Go to [sheets.new](https://sheets.new) and name the spreadsheet **`Math Facts`**
   (one Sheet covers both kids). Do not add any headers — the script creates its own
   `Sessions` and `Settings` tabs the first time it runs.
2. In that sheet: **Extensions → Apps Script**. Delete whatever is in `Code.gs`.
3. Copy the entire contents of [`apps-script/Code.gs`](apps-script/Code.gs) from this
   repo and paste it in.
4. At the top, replace `PUT-YOUR-NTFY-TOPIC-HERE` with the topic from step 1.
   Save (the disk icon).
5. Test the push before deploying: in the function dropdown at the top pick
   **`testNotification`**, click **Run**, and approve the permission prompts. Google
   will warn that the app is unverified — click **Advanced → Go to (project name)**,
   then **Allow**. This is your own script; the warning is expected.
   (Your phone will not buzz yet — set up ntfy in step 3, then run it again.)
6. Start the notification timer: in the function dropdown pick
   **`installNotifyTrigger`**, click **Run**, and approve the new permission it asks
   for. This sends notifications from a once-a-minute timer instead of during the
   upload, so a slow ntfy never keeps a kid waiting. Run it once; it is safe to run
   again.
7. Deploy: **Deploy → New deployment → gear icon → Web app**.
   - Description: anything
   - **Execute as: Me**
   - **Who has access: Anyone**  ← required, or the phones cannot reach it
   - Click **Deploy**, then copy the **Web app URL**. It ends in `/exec`.
8. Sanity check: paste that URL into a browser with `?ping=1` on the end. You should
   see `{"ok":true,"pong":true,...}`.

> **Whenever you edit the Apps Script later**, you must deploy a *new version* or the
> phones keep running the old code: **Deploy → Manage deployments → pencil icon →
> Version: New version → Deploy**. The URL stays the same.
>
> **Updating to a new `Code.gs`, in this order:** paste it → re-enter your
> `NTFY_TOPIC` (and `NTFY_TOKEN` / `NOTIFY_VIA` / `NOTIFY_EMAIL` / `PARENT_PIN` if you
> set them) → Save → run **`installNotifyTrigger`** and approve any permission prompt
> → *then* deploy the new version. A version that needs a permission you have not
> approved yet can fail every upload until you do, so approve first, deploy second.

### 3. Subscribe to the topic on your phone

1. Install **ntfy** from the App Store (or Play Store).
2. Open it, tap **+**, and enter your topic name exactly. Leave the server as the
   default `ntfy.sh`.
3. Allow notifications when iOS asks.
4. Back in the Apps Script editor, run **`testNotification`** again. Your phone should
   buzz with `Finished: 18/20 in 2:41` and the missed facts.

### 4. Put the URL into the app

1. Open [`config.js`](config.js) here on GitHub and click the pencil icon.
2. Paste your `/exec` URL between the quotes on the `SCRIPT_URL` line.
3. Commit. GitHub Pages redeploys in 30–60 seconds.

That is the only code edit this project ever needs.

### 5. Add each kid's quiz to their phone

On the kid's phone, in **Safari** (not Chrome — only Safari can install to the home
screen):

1. Go to their link — `…/MathFacts/?student=caleb` or `…/MathFacts/?student=ellie`.
   The dashboard shows each kid's link at the bottom of their settings card, so you
   can just text it to them.
2. Tap the **Share** button (square with an up arrow).
3. **Add to Home Screen** → name it `Math Facts` → **Add**.

Launch it from that icon, not from Safari. It then runs full-screen with no address
bar, and works offline.

The icon is labelled with the kid's name, and it always opens as the right kid. Two
things make that true: each kid has their own manifest file (`caleb.webmanifest`,
`ellie.webmanifest`) whose start address carries their key, and the app also
remembers the last kid chosen on that phone. So even if iOS drops the `?student=`
tag at install time — which it does on iOS 16.4 and later — the app puts it back.

### 6. Bookmark the dashboard on your phone

Open https://gwallee.github.io/MathFacts/dashboard.html and add it to your home screen
the same way, or just bookmark it. There is no login — the URL is the only thing
protecting it, which is fine for multiplication scores.

---

## Day-to-day

### Changing a kid's settings

Open the dashboard, tap that kid's tab, scroll to the bottom. You can change:

| Setting | Notes |
|---|---|
| Name | what the quiz greets them with |
| Seconds per problem | how long before it counts as a miss |
| Smallest number | e.g. 3 skips every ×2 fact |
| Largest number | |
| Problems per session | |
| Division | adds a Division button: the same facts backwards (56 ÷ 7), same range, count and timer |
| Addition / Subtraction | adds an Add & Subtract button; pick 1-, 2- and/or 3-digit numbers, its own problem count and timer |
| Problems quiz topics | tick any to give that kid the Problems quiz (see below) |
| Problems per quiz / seconds per problem | for the Problems quiz only |
| Geography | question types, regions, 4 or 6 choices, questions per round and seconds (see below) |

Tap **Save**. The change is stored in the Sheet, and the kid's phone picks it up the
next time the app opens.

> **The dashboard is the only place this works.** Editing the numbers in `config.js`
> does nothing for a kid who already exists in the Sheet — that block is just a
> fallback for a phone that has never reached the network.

### Division, and adding and subtracting

Both are their own timed drills with their own button on the kid's start screen. They
are never mixed into a multiplication round, and both are off until you tick them.

- **Division** asks multiplication facts backwards, so a range of 3–12 gives `56 ÷ 7`
  and `132 ÷ 12`. It has its own smallest and largest number (it starts out equal to
  the multiplication range) and uses the multiplication problem count and timer.
- **Add & Subtract**: tick Addition, Subtraction or both, then the sizes (1, 2 or 3
  digits) for the **first number** and for the **second number**. First 3 and second 2
  gives `164 + 46`; tick more than one size for a mix. A subtraction never goes
  negative: the bigger number always goes first. Defaults are 10 problems at 30
  seconds each.
- **Make-ten problems** (a tick box): about half the problems have ones digits that
  make ten, `164 + 46`, or take away from a round number, `230 − 47`.
- Each drill has its own section on the dashboard and its own "last time / best" on
  the phone, and the notification names the drill.
- Coins: a round sends Chore Bank `10 × accuracy × that quiz's multiplier`. Harder
  quizzes pay a little more — Division ×1.2 (12 for a perfect round), Problems ×1.3
  (13), Multiplication and Add & Subtract ×1. Change them in `COIN_MULTIPLIER` in the
  Apps Script. Chore Bank's daily cap and bonuses still apply on top. The start
  screen tags a quiz that pays more ("+20% coins"); the figure comes from the script,
  so it appears once this `Code.gs` is deployed and Chore Bank is set up.

### The Problems quiz

A second, slower quiz for harder material. A kid who has at least one topic ticked
on the dashboard gets a card for each subject on their start screen: **Algebra**
(solve for x, squares & roots) and **Geometry** (right triangles). A round asks only
that subject's topics.

| Topic | What it asks |
|---|---|
| Squares & roots | `13²`, `√144`, and roots like `√50` rounded to 1 decimal place |
| Right triangles | a labeled triangle: find the hypotenuse, or a missing leg |
| Solve for x | `3x + 4 = 19`, `x/4 − 3 = 2`, `3(x + 2) = 21`, `7x − 5 = 3x + 11`; some answers are negative |

- There is a **calculator built into the quiz screen** (four functions, square and
  square root). Use that one or a real one on the table. Switching to the phone's
  own calculator app puts the quiz in the background and the problem is lost.
- The calculator works left to right as keys are pressed. A hypotenuse for legs 5
  and 7 is `5 x² + 7 x² = √`. Going back to the answer leaves the result on screen
  ("Calculator: 8.602325267"), but it still has to be rounded and typed in.
- Answers that do not come out whole are rounded to 1 decimal place. Extra places
  are fine: for `√150 = 12.2474…`, `12.2`, `12.25` and `12.247` all count; `12.3`
  and `12` do not.
- The timer defaults to 90 seconds a problem and 8 problems. A timeout is a miss.
- Problems are picked at random from the ticked topics, and misses are not re-asked.
- Scores are kept apart from Math Facts: the notification says "Problems quiz", and
  the dashboard has its own **Problems quiz** section with right answers by topic.
- It needs the current `apps-script/Code.gs` deployed. Until then the Algebra and
  Geometry cards stay hidden and the dashboard says so.

### Geography

US states and capitals, multiple choice, as two cards that are never mixed: **US
States** (find the state) and **US Capitals** (both capital questions). On for Caleb, Daniel and
Ellie as soon as the current `Code.gs` is deployed; off for a kid added later until
you tick it.

| Question type | What it asks |
|---|---|
| Find the state | one state is highlighted on the map; pick its name |
| State → capital | "The capital of Illinois"; the wrong answers are mostly other cities in that state |
| Capital → state | "Boise is the capital of which state?" |

- Pick any of the four regions (Northeast, South, Midwest, West). One region is a good
  way to start; a smaller set of regions keeps its own "last time / best".
- 4 or 6 answers to choose from. Defaults are 4 answers, 15 questions, and 10 seconds
  each (20 for Ellie).
- Small northeastern states are shown on a closer map so they can be seen.
- Random like everything else: misses are not re-asked, and a timeout is a miss.
- The dashboard's **Geography** section has right answers by question type and a map
  colored by how well that kid knows each state.
- Coins: the normal rate (×1), since a guess is sometimes right.

### Adding a kid

On the dashboard, scroll to the bottom of any kid's tab to **Add a kid**. Fill in the
name, timer and range, tap Add. That is the whole job — it writes straight to the
Sheet, no code edit and no redeploy.

They appear on their phone the next time the app opens, and the dashboard shows their
`?student=` link to text them.

Two optional extras, neither of which blocks anything:

- **A home-screen icon labelled with their name.** Copy `ellie.webmanifest` to
  `<key>.webmanifest`, change the name, short name and `start_url` to match, and add the
  filename to `PRECACHE` in `sw.js`. Without it their icon still
  opens as them — the app remembers who it is — the label is just generic.
- **Working before the phone has ever been online.** Add them to `STUDENTS` in
  `config.js` too. Only matters for a brand-new phone with no signal.

### Removing a kid

On their tab, open their settings and tap **Remove**. They disappear from the quiz
picker, and a phone set up for them shows the "who's practicing?" picker next time it
opens. Their past sessions stay — in the Sheet and on the dashboard, where their tab is
kept (outlined) with an **Add back** button. You cannot remove the last kid.

Deleting a kid's row in the Sheet's `Settings` tab works too and now sticks; the script
no longer puts the original kids back.

### Chore Bank coins

Each finished session also earns coins in Chore Bank, the family chore app, which keeps
the balances and applies the daily cap and bonuses. A session is worth 10 × accuracy (18/20
→ 9); Chore Bank then pays the first session of the day in full, the second at half and
later ones at most 2, and adds the daily and streak bonuses. Only Caleb and Daniel are in
Chore Bank; Ellie's sessions are marked "not sent" and nothing else changes for her.

The score screen shows what the round earned ("🪙 +16 coins! ⚡ 3-day streak — you have 51
coins in Chore Bank"), or why it earned nothing (too short, daily cap reached). The kid also
gets a Chore Bank notification, and tapping their coin line in Chore Bank explains the rules.

To turn it on (once):

1. In the Apps Script editor: **Project Settings** (gear) → **Script properties** →
   **Add script property**: `CHOREBANK_TOKEN` = the `MATHFACTS_TOKEN=` value from
   `secrets.local.txt` in the Chore Bank folder on the PC. (A Script property, not CONFIG,
   so pasting a fresh `Code.gs` doesn't wipe it.)
2. Paste the new `Code.gs`, re-enter your ntfy topic, **Deploy → Manage deployments → New
   version**.
3. Run `testChoreBank` from the editor: the log should show HTTP 200 for Caleb and Daniel.

The Sheet's `Coins` column records each session: `+16 coins: …` when paid, `not sent: …`
when Chore Bank refused it (never retried), `retry N` / `gave up` if Chore Bank couldn't
be reached, `skipped: older than a day`. Sessions from before coins say `n/a`.
`testAppendRow` rows earn nothing.

### Locking the settings editor (optional)

The dashboard URL is unlisted but not secret. If you want the settings editor locked,
set `PARENT_PIN` to a short code near the top of the Apps Script and redeploy a new
version. The dashboard will then ask for it once and remember it. Because the PIN is
checked inside the Apps Script and never appears in the public page source, it is a
real lock.

---

## How the pieces behave

**Quiz.** Random multiplication problems within that kid's range. Each problem gets a
countdown ring; running out counts as a miss exactly like a wrong answer. Selection is
purely random — a missed fact is *not* re-asked, only logged. The end screen shows the
score, total time, and every fact missed along with the answer that was typed —
including on a timeout ("had 56 but did not press ✓"). Times count only the seconds
spent answering, not the pause after each answer. A perfect round, or a best score
beaten on speed, gets its own message.

**Offline.** The app is cached on the phone, so it opens and runs with no signal, using
the last settings it synced. If a score cannot be uploaded, the screen says so in plain
words and asks them to show a parent, and the session is kept on the phone and sent
automatically the next time the app opens with a connection. Nothing is lost. The
dashboard also works offline, showing the last data it loaded.

**Notification.** One push per finished session, naming the kid, sent by the timer
within about a minute:

```
Math facts - Ellie 18/20
Finished: 18/20 in 3:40
Missed: 6x6=36 (said 37), 7x7=49 (ran out of time)
```

Below 80% it is sent at higher priority so it breaks through.

The Sheet's `Notified` column records each one: a time when sent, `retry N: …` while
ntfy is failing (it tries again on later runs, five times in all), or `gave up: …`.
With `NOTIFY_EMAIL` set, a failed push falls back to email and counts as sent. The
dashboard shows a red banner if a result was never delivered, and a note if the timer
is not installed (results then go out during the upload, as before).

**Dashboard.** One tab per kid. Sessions per week, accuracy trend, seconds-per-problem
trend, the recent session list, and a **trouble facts** ranking: facts missed in at
least 2 of the last 10 sessions, so a single bad guess stays noise and only real
patterns surface. `7×9` and `9×7` count as the same fact. It also shows the wrong
answers that were given, which is usually the interesting part.

---

## Notes for future changes

- **On a deploy, bump `APP_VERSION` in `index.html`** — it shows small on the start
  screen, so you can see a phone is running the new code. That is the only version
  number. Pages and `config.js` are network-first, so phones get a deploy on the next
  open. `CACHE` in `sw.js` is not a release number: change it only when `sw.js`'s own
  caching changes.
- The Apps Script web app is deployed as "Anyone", so anyone who learns the `/exec` URL
  could post junk sessions or change the practice settings. Sessions are only accepted
  for a known student and every field is range-checked; `PARENT_PIN` closes the
  settings side if you want it. A secret inside the quiz page itself would be pointless
  — that source is public.
- The copy of `Code.gs` in this repo carries a placeholder topic on purpose. The real
  topic exists only in the Apps Script editor.
- Local testing: `node dev-server.mjs`, then http://localhost:8318. Service workers do
  not register in embedded browsers — test the offline behavior in real Safari.
