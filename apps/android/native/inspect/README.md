# Looking at the real native app

`native-inspect.yml` ("Native app inspection") boots an Android 15 emulator (Pixel 6, 411 dp wide,
gesture navigation), signs the native app in to a seeded account, runs a list of steps and gives
you screenshots, video and UI trees. Use it to see a change in the real app before you call it done.
It isn't a gate, and it's no test: a main path belongs in `../smoke/smoke.sh`.

## Run it

From the repo root, on a pushed branch (it inspects that branch's app):

```sh
apps/android/native/inspect/run --script card                 # a file of steps/
apps/android/native/inspect/run --steps 'tap nav-browse ;; wait 800 ;; shot browse'
apps/android/native/inspect/run --script tour --theme dark --font 1.5 --language de
apps/android/native/inspect/run --script back --run <run ID>  # with the app that run built
```

`run` starts the workflow, waits, and unpacks what it saw into a folder (`--out`, else a new one in
`$TMPDIR`), which it prints. Start it in the background: the first round builds the app, the next
ones take that APK (and server) with `--run`, for 14 days, whatever the branch holds by then. Or press Run workflow
in GitHub's Actions.

For every main screen and sheet at once, light and dark side by side (what another platform's look is
built from): `apps/android/native/inspect/looks --ref next --out <folder>`, then open its `index.html`.

`--run` takes the app from that run, but the steps and the seed from the branch: so a round that only
changes steps needs no build.

## What you get

- `NN-<name>.png`: each `shot`, in order. `NN-<name>.txt`: what was on the screen as text, with
  each node's place and size in dp, its testTag, its words, and `under-48dp` on small touch targets
  (Compose may give one more room than its node shows). `NN-<name>.xml`: the raw tree.
- `<name>.mp4`, and `<name>-frames-NN.png`: a recording, and its frames, ten a second in rows of eight,
  without those where nothing moved.
- `log.txt`: each step, whether it worked and how long it took. A missed step leaves
  `failed-N.png` and the run goes on; the third ends it. The run is red if any step failed.
- `logcat.txt`, `seed.log`, `emulator.log`, `config.txt` (the phone as Android describes it: size, keys, …).

**The emulator draws on a shared runner's CPU:** its video shows where things are and in what order
they move, not how smooth it is. Don't judge frame rates, jank or durations from it.

## Steps

One per line (or separated by `;;`, with its spaces), `#` starts a comment, quotes keep words
together: a target with a space needs them. The list is checked before the emulator boots.

| Step                                                 | What it does                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `tap <where> [times]`, `hold <where> [ms]`           | a tap (or several, quickly), a long press                                                     |
| `aim <where>`                                        | finds it without touching: then `tap +0%,+0%` taps it at once, `finger move aimed` goes there |
| `reach <where>`                                      | scrolls down until it's on the screen (a small phone, large text)                             |
| `swipe <from> <to> [ms]`                             | a flick (250 ms)                                                                              |
| `finger down <where>`                                | puts a finger down and leaves it there: `shot` and `wait` work meanwhile                      |
| `finger move <where> [ms]`, `finger up`              | moves it slowly (400 ms), lifts it                                                            |
| `back-start [left\|right] [percent]`                 | Back's gesture from that edge, held after this much of the width (40)                         |
| `back-end release\|cancel`                           | lets it go, or takes it back to the edge first                                                |
| `pinch <where> <from> <to> [ms]`                     | two fingers, from so much of the height apart to so much (percent; 600 ms)                    |
| `actions <name>`                                     | every action the app offers TalkBack, by node, into `actions-<name>.txt`                      |
| `act "<label>"`                                      | runs the first one with this label (`"~Free"`: containing it)                                 |
| `talkback on\|off\|next\|previous\|up\|down`         | TalkBack itself, and its flicks (see "TalkBack")                                              |
| `talkback activate\|menu`                            | its double tap; its menu (up, then right)                                                     |
| `talkback find <where>`                              | a finger there: fails unless its frame is around it, and not the page behind                  |
| `talkback to <where>`                                | flicks on until its green frame is around it                                                  |
| `tasks <name>`                                       | the open tasks as the other device has them, into `tasks-<name>.json`                         |
| `back`, `key <NAME>`                                 | the Back button; a key (`ENTER`, `DEL`, `SHIFT_LEFT+ENTER`, …)                                |
| `type "<text>"`, `fill <tag> "<text>"`               | types where the focus is; empties a field and fills it. Plain ASCII only                      |
| `see "<text>" [s]`, `wait <ms>`                      | waits for a text; waits                                                                       |
| `back <where>`                                       | Back until that's on the screen, 3 times at most; not once if it's there already              |
| `hidden <where>`                                     | fails when that's on the screen, or the screen can't be read                                  |
| `shot <name>`                                        | a screenshot, with the UI tree unless a finger is down or a recording runs                    |
| `record start <name>`, `record stop`                 | a video, 3 minutes at most                                                                    |
| `theme light\|dark`, `font <scale>`, `language <xx>` | changes them while the app runs                                                               |
| `screen <width>x<height>`, `screen phone`            | another screen, in dp (`915x411` on its side, `1280x800` a tablet); back                      |
| `turn side\|upright`                                 | the phone turned; a camera hole and three buttons at its sides from then on                   |
| `keys none`                                          | takes away the hardware keyboard the emulator has, for the rest of the run                    |
| `app start\|stop\|home`                              | opens it, kills it (the next start is cold), goes to the home screen                          |
| `app leave`                                          | Home, then waits until Android has stopped the app and prints its state; fails after 30 s     |
| `app kill`                                           | ends it in the background, as Android does: `app start` brings back its place                 |
| `app compile`                                        | compiles its baseline profile's code, as after a night on a phone                             |
| `frames start <name>`, `frames stop`                 | what this stretch costs the app's threads (see "Smoothness")                                  |
| `profile start <name>`, `profile stop`               | which functions its busiest threads run meanwhile                                             |
| `starts <name> [n]`                                  | that many cold starts (5), timed: `start.md` has a column for each name                       |
| `seed <tasks> [lists]`                               | the account's other device adds that many tasks, in 40 lists                                  |
| `include <script> <word>`                            | another file's steps, with `{}` in them standing for the word                                 |
| `other <CLI command>`                                | the account's other device: `other add "Käse" --list Groceries` (see below)                   |
| `seed heavy`                                         | an account of years: see "The seeded account"                                                 |
| `memory <name>`                                      | what the app holds in memory then, a line in `memory.txt`                                     |
| `guest busy`, `guest idle`                           | that person adds to both shared lists on and on, and stops                                    |
| `guest <CLI command>`                                | the person `account invited` made, on their own device: `guest edit …`                        |
| `guest released`                                     | before `account …`: that person has the newest release's CLI, not this one                    |
| `offline on\|off`                                    | the phone without any network, and back                                                       |
| `files`                                              | `hall.png`, `paint.txt` and `plan.excalidraw` on the phone, for the pickers                   |
| `model on\|slow\|fail`                               | a model for Ask at `http://10.0.2.2:8099/v1`; from then on slow, or busy                      |
| `outside new\|speak\|inbox\|today`                   | what each of the launcher icon's shortcuts starts                                             |
| `outside text\|share`                                | another app's selected text, or a link it shares, given to quick add                          |
| `outside panel\|tile`                                | quick settings with Ensydo's tile; a tap on that tile                                         |
| `outside shortcuts`                                  | the shortcuts as Android has them, into `shortcuts.txt`                                       |
| `outside lock\|unlock`                               | locks the phone with a PIN, its screen on; unlocks it and takes the PIN away                  |
| `outside pin\|no-pin`                                | gives the phone the PIN 1234, or takes it away, without locking it                            |
| `outside enroll`                                     | Android's page to add a fingerprint (after `outside pin`; `app-lock.steps`)                   |
| `outside finger\|wrong-finger`                       | a finger on the sensor, the one that was added or another                                     |
| `outside notices`                                    | the notifications with their words, into `notices.txt`                                        |
| `outside widgets`                                    | the widgets on the home screen, into `widgets.txt`                                            |
| `outside killed`                                     | ends the app's process as Android does in the background                                      |
| `outside reboot`                                     | restarts the phone, back to its home screen, the app not opened                               |
| `account invited`, `account new`                     | someone shares a list with it; signed out, signs in to an empty account                       |
| `account demo en\|de`                                | signed out, signs in to the store pictures' account, on its day (see below)                   |
| `account guest`                                      | another person, with nothing shared yet                                                       |

A short `swipe` can reach the app without any speed: on a slow emulator its finger may lift over 40 ms
after its last move, which Android's apps read as a finger that stopped (XGaGiSrD).

`<where>` is a testTag, a text or a content description in full (`nav-browse`), a part of one
(`~Website`), a task by its title (`"row:Call the dentist"`, `"check:Call the dentist"` for its box), a
place on the screen (`50%,80%`), or a way from where the finger was last (`+0%,-20%`). `[2]` after a
target takes the second match, `@10%,50%` a place inside it. `aimed` is where `aim` last found something: for
a held finger, since reading the tree takes seconds and holding + opens its menu. A tap waits up to 15 s for its target.

`other` and `guest` take the CLI's commands for tasks, lists and sharing (`CLI` in `words.py`; `ensydo --help`), what
they print is in the run's log. `"task:<title>"` stands for a task's ID: `other done "task:Call the dentist"`,
`soon:3` for the time in three minutes: `other add "Pills" --start soon:3 --remind 0`, `me:` and `guest:` for the
two people's addresses (in `type` and `fill` too), `invite:` for the newest invitation and `file:` for a small file:
`guest accept invite:`, `guest comment "task:Pills" "Here" --attach file:`.

Animations take their real time: `wait` for one to end before you `shot`.

## TalkBack

`actions` and `act` read and run the actions as TalkBack does, but don't say whether a finger can reach
them: TalkBack stops only at a node it can focus. For that, `talkback on`, then `talkback next` goes from
one to the next, its frame shows in `shot`. Its gestures are real touches (`fingers.py`): `tap` and
`swipe` go past it, straight to the app. `uiautomator` switches TalkBack off while it reads the tree, so
with it on, `shot` leaves the tree out, and steps point at places (`60%,15%`), not at names.

`tasks` before and after a gesture shows what it wrote: `calendar-touch.steps` checks that way that a
task held without moving changes nothing.

## The seeded account

`seed.sh`, written by the CLI as another device: an Inbox with every kind of row, two areas with
four lists (sections, a list long enough to scroll, an empty one, German names), a task with notes,
subtasks and a comment. No routines or calendar events yet. Add what a screen needs there, and a
script worth keeping to `steps/`.

`account demo` makes another one: the made-up week of the website's and Google Play's pictures
(`apps/web/e2e-marketing/demo.ts`, written by `apps/cli/dev/demo.ts`), with the phone's clock on its
day, 10 Nov 2026, 9:41, and a tidy status bar. `play-pictures.steps` takes Google Play's screens
from it; `pnpm pictures --shots` in `apps/android` runs that ([pictures.md](../../store/pictures.md)).

`--tasks 18000` adds that many (`apps/cli/dev/seed.ts`): half in one long list, "Load 18000", the
rest in 39 more, in 12 areas; a quarter have a date around today.
`seed heavy` (the script `heavy`) is the account of somebody who has used Ensydo for years: 5,000 tasks in 60
lists with sections, long notes, 12 routines with 300 check-ins, 300 files and two lists another person shares.
`../move/move.sh`'s case `heavy` (`--what move --steps heavy`) times the released Capacitor app and then this one on
it, on the same emulator: recordings, read by `ruler.py` the same way for both (`times.txt`). `--android 26` runs a
script on the oldest Android the app supports.
More than 18,000 don't go: the server takes 20,000 writes an hour from an account.

## Smoothness

```sh
apps/android/native/inspect/run --script smooth --tasks 18000
```

`large` measures one account twice in one run, small and then with 10,000 tasks and 100 lists more:
the runner's own slowness is in both, so what differs is what the account's size costs.

`typing` does the same for a key: in a new task's title, a task's title and its notes, on a small account,
with 2,000 tasks more, and with the guide's bubble showing.

`frames.txt` has a line for each `frames start <name>` … `frames stop`: how long the **main thread** took
for each frame (input to handing it over: composing, layout, recording), and the processor time of the
busiest threads, the work between frames too. The drawing itself isn't in it: the emulator does it on
the processor. The runner is slower or faster than a phone and differs from run to run, so read which
stretch costs most and how it grows with the tasks, and compare a change with its own run before.

- `app compile` first: a fresh install runs uncompiled, which costs several times as much.
- `aim` at a target before `frames start`, then `tap +0%,+0%`: finding it reads the UI tree, which the
  app's main thread pays for. No `shot` in between either.
- `profile` slows the app: measure `frames` without it, then profile the same stretch again. The
  APK's own classes have R8's short names there; `mapping.txt` beside the APK in the run's artifact
  `ensydo-native-apk` has the real ones (`names.py`).

## Cold starts

`inspect/run --what start` times the app's cold starts on the emulator, step by step (`start.sh`):
activity made, library loaded, store open, first list published, composed, painted. Emulators differ a lot from
run to run, so compare two builds **in one run**: `--compare <run ID>` takes the APK of another run (its
artifact) as "before", and the two take turns, several starts each. `start.md` is the table;
`threads-*`, `stack-*` and `waits-*` say which threads work meanwhile and what the main one waits
for. A start that hangs leaves every thread's stack (`hung-java.txt`). Each APK is timed twice: `fresh`, as right after an
install, and `compiled`, with the code of the baseline profile compiled ahead.

`inspect/run --what record` records which code a start and the first taps run (`baseline-prof.txt`).
The release build's profile, `app/src/main/baseline-prof.txt`, names whole packages: record again when
the start goes through another one, and add it there.
