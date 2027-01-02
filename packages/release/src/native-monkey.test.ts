import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The random user of the native app (apps/android/native/monkey), with a phone made up here.
const monkey = join(import.meta.dirname, '../../../apps/android/native/monkey');

/** The last line the script prints: the user says what it does too. */
function python(script: string, ...args: unknown[]) {
  const run = spawnSync('python3', ['-c', script, monkey, JSON.stringify(args)], {
    encoding: 'utf8',
    env: { ...process.env, MONKEY_APP: 'app', MONKEY_OUT: monkey, PYTHONDONTWRITEBYTECODE: '1' },
  });
  expect(run.stderr).toBe('');
  return run.stdout.trim().split('\n').at(-1);
}

/**
 * "Undo" with a menu that has just closed over a focused field. Android gives the field its input
 * back `asked` seconds later (null: never had to), and the keyboard is up `up` seconds after the
 * start (null: it stays away). The message stays for 6 s, as the app's. Says what the finger hit.
 */
function undo(asked: number | null, up: number | null) {
  return python(
    `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import phone, user
asked, up = json.loads(sys.argv[2])
now, hidden, left = 0.0, False, 6.0

def sleep(seconds):
    global now, left
    # (The message's time waits under the keyboard.)
    left -= 0 if keyboard() else seconds
    now += seconds
clock = types.SimpleNamespace(monotonic=lambda: now, sleep=sleep)
phone.time = user.time = clock

def keyboard():
    return up is not None and now >= up and not hidden

def shell(command, **more):
    assert command == "dumpsys input_method --dump-priority CRITICAL", command
    sleep(0.1)
    back = asked is None or now >= asked
    shown = back and up is not None and not hidden
    kinds = ["0x28001", "0x0"] + (["0x28001"] if back else [])
    starts = "".join(f"    StartInput #{n}:\\n      inputType={kind} imeOptions=0x0 fieldId=0x1\\n" for n, kind in enumerate(kinds))
    return f"  mInputShown={'true' if shown else 'false'}\\n  mStartInputHistory:\\n{starts}  mSoftInputShowHideHistory:\\n  mInputEditorInfo:\\n    inputType=0x0\\n"
phone.shell = shell

class Fake(phone.Phone):
    def __init__(self):
        self.last = None
    def ask(self, line):
        global hidden
        # (It draws slowly.)
        sleep(0.4)
        if line.startswith("tap"):
            print("a key" if keyboard() else "Undo" if left > 0 else "nothing")
        elif line.startswith("key"):
            assert keyboard(), "Back went to the screen"
            hidden = True
        else:
            seen = "" if keyboard() else "v"
            return (["w\\t2\\tkeys\\t400"] if keyboard() else []) + ["w\\t1\\tapp\\t0", "n\\t0\\t0,0,900,100\\tvef\\tcard-title\\tTask\\t",
                *([f"n\\t0\\t700,600,900,700\\t{seen}c\\tundo-toast-undo\\t\\t"] if left > 0 else [])]
        return []

who = user.User(Fake(), 1)
who.before = {"was": 1}
try:
    who.undo()
    assert who.tasks == {"was": 1}
except phone.Broken as why:
    print("broken:", why)
except phone.Missed as why:
    print("missed:", why)
`,
    asked,
    up,
  );
}

describe("the random user's tap on Undo", () => {
  it.each([
    ['at once', 0, 0.5],
    ['just when 2.5 s are over', 2.2, 3],
    ['seconds later', 3, 4.5],
  ])('waits for the keyboard that comes back %s', (_when, asked, up) => {
    expect(undo(asked, up)).toBe('Undo');
  });

  it('goes ahead when the keyboard stays away', () => {
    expect(undo(1, null)).toBe('Undo');
    expect(undo(null, null)).toBe('Undo');
  });

  it('is missed when the message is gone before the keyboard comes', () => {
    expect(undo(6, 8)).toBe('missed: the undo');
  });

  it('is never made when the keyboard is to come and never does', () => {
    const never = 'broken: Android was to bring the keyboard back over Undo, and it never came';
    expect(undo(99, null)).toBe(never);
    expect(undo(1, 99)).toBe(never);
  });
});

describe("the random user's open task", () => {
  /** The card of "Qufax", which repeats, with its box as Hand.java's flags have it (null: scrolled away). */
  const opened = (box: string | null) =>
    python(
      `
import datetime, json, sys, types
sys.path.insert(0, sys.argv[1])
import phone, user
box, = json.loads(sys.argv[2])
lines = ["w\\t1\\tapp\\t0", "n\\t0\\t255,185,2343,311\\tvce\\tcard-title\\tQufax\\t"]
if box:
    lines.append(f"n\\t0\\t153,185,255,311\\t{box}\\tcard-check\\t\\t")
who = user.User(types.SimpleNamespace(last=phone.Screen(lines)), 1)
who.tasks["Qufax"] = task = user.Task("Qufax")
task.start = datetime.date(2026, 12, 31)
try:
    print("it" if who.opened(repeating=True) is task else "another")
except phone.Missed as why:
    print("no", why)
`,
      box,
    );

  it('is a repeating one, not a finished date of it with the same title', () => {
    expect(opened('cv')).toBe('it');
    expect(opened('cxv')).toBe('no an open task');
    expect(opened(null)).toBe('no an open task');
  });
});

describe("the random user's tick", () => {
  /**
   * A tap on the box of "Qufax" after `pluses` taps of + on `page`. `shows`: + glides into the list
   * and back after the third (from 0.7 s on, for 2.1 s; in the tree only the room it opens comes and
   * goes), and a tap meanwhile only ends that, as in the app.
   */
  const tick = (
    pluses: number,
    shows: boolean,
    { lost = false, page = 'Inbox', card = false } = {},
  ) =>
    python(
      `
import json, sys
sys.path.insert(0, sys.argv[1])
import phone, user
pluses, shows, lost, page, card = json.loads(sys.argv[2])
now, ticked, opened = -100.0, False, False
# (With a card: it shows itself only once that's closed.)
early, shows = shows, shows and not card

def sleep(seconds):
    global now
    now += seconds
phone.time = type(phone)("clock")
phone.time.monotonic, phone.time.sleep = lambda: now, sleep

class Fake(phone.Phone):
    wide, high = 1080, 2400
    def __init__(self):
        self.last = None
    def ask(self, line):
        global ticked, opened
        sleep(0.4)
        up = shows and 0.7 < now < 2.8
        if line.startswith("tap"):
            if line.startswith("tap 374 "):
                opened = True
            elif not line.startswith("tap 945 "):
                ticked = not up and not lost
            return []
        if opened:
            return ["w\\t1\\tapp\\t0", "n\\t0\\t100,300,900,420\\tv\\tcard-title\\tQufax\\t"]
        room = ["n\\t0\\t21,963,1059,1100\\tv\\tplus-drop\\t\\t"] if up else []
        return ["w\\t1\\tapp\\t0", "n\\t0\\t21,847,1059,963\\tvc\\ttask-1\\t\\t", "n\\t1\\t249,870,500,940\\tv\\t\\tQufax\\t",
            f"n\\t1\\t19,847,145,963\\tvc{'x' if ticked else ''}\\tcheck-1\\t\\t", "n\\t0\\t860,2150,1030,2320\\tvc\\tnew-task\\t\\t",
            f"n\\t0\\t100,200,500,280\\tv\\tlist-title\\t{page}\\t", *room]

who = user.User(Fake(), 1)
who.random.random = lambda: 1
who.tasks["Qufax"] = task = user.Task("Qufax")
for _ in range(pluses):
    who.plus(who.phone.look().find("new-task"))
now = 0.0
who.phone.look()
times = 0
while who.pluses >= 3 and times < 9:
    times += 1
    who.watch_plus()
if card:
    who.open_task()
    opened, shows, now = False, early, 0.0
    who.phone.look()
who.tick()
print("ticked" if ticked else "not ticked", "counted" if task.done else "", f"watched {who.watched}")
`,
      pluses,
      shows,
      lost,
      page,
      card,
    );

  it('waits for + to show that it can be dragged, which a tap would only end', () => {
    expect(tick(3, true)).toBe('ticked counted watched 1');
  });

  it('waits only after the third tap, and not for ever', () => {
    expect(tick(2, false)).toBe('ticked counted watched 0');
    expect(tick(3, false)).toBe('ticked counted watched 3');
  });

  it('waits once more after a card was open: it shows itself then', () => {
    expect(tick(3, true, { card: true })).toBe('ticked counted watched 3');
  });

  it("doesn't count + where the app doesn't: it makes a routine there", () => {
    expect(tick(3, false, { page: 'Routines' })).toBe('ticked counted watched 0');
  });

  it('counts one the app lost, so it is found', () => {
    expect(tick(3, true, { lost: true })).toBe('not ticked counted watched 1');
  });
});

describe('what the random user of the native app taps on a page', () => {
  /** What it taps of what shows, over many turns. */
  const taps = (...tags: string[]) =>
    python(
      `
import json, sys
sys.path.insert(0, sys.argv[1])
import phone, user

class Fake(phone.Phone):
    wide, high = 1080, 2400
    def __init__(self):
        self.last, self.tapped = None, set()
    def ask(self, line):
        return ["w\\t1\\tapp\\t0", *(f"n\\t0\\t0,{i * 100},900,{i * 100 + 90}\\tvc\\t{tag}\\t\\t" for i, tag in enumerate(json.loads(sys.argv[2])))]
    def tap(self, node, *_):
        self.tapped.add(node.tag)

who = user.User(Fake(), 1)
who.maybe_left = lambda: None
for _ in range(100):
    who.anything()
print(*sorted(who.phone.tapped))
`,
      ...tags,
    );

  it('never makes a list a notebook, where + adds a note', () => {
    expect(taps('view-layout-list', 'view-layout-board', 'view-layout-notebook')).toBe(
      'view-layout-board view-layout-list',
    );
  });
});

describe("the random user's typing in a card that closes", () => {
  /**
   * Typing in the notes of "Qufax", whose card is gone `after` seconds from now: over its subtask
   * "Qugax" in the list, which a finger opens where the notes were. `undo`: it goes because the
   * move of the task was undone just before. Says what the finger hit, and what came of it.
   */
  const typing = (after: number | null, undo = false) =>
    python(
      `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import phone, user
after, undo = json.loads(sys.argv[2])
now, goes, card, typed, hit = 0.0, None if undo else after, "Qufax", None, []

def sleep(seconds):
    global now, card, goes
    now += seconds
    if goes is not None and now >= goes and card == "Qufax":
        card = None
phone.time = user.time = types.SimpleNamespace(monotonic=lambda: now, sleep=sleep)

class Fake(phone.Phone):
    wide, high = 1080, 2400
    def __init__(self):
        self.last = None
    def keyboard_to_come(self):
        return False
    def ask(self, line):
        global goes, card, typed
        sleep(0.2)
        if line.startswith("tap"):
            x, y = map(int, line.split()[1:])
            if undo and goes is None and y > 2000:
                hit.append("Undo")
                goes = now + after
            elif card:
                hit.append("notes of " + card)
                typed = typed or ""
            else:
                hit.append("the row of Qugax")
                card = "Qugax"
        elif line.startswith("text"):
            typed += line[5:]
        elif line.startswith("tree"):
            if not card:
                return ["w\\t1\\tapp\\t0", "n\\t0\\t21,1338,1059,1464\\tvc\\ttask-2\\t\\t", "n\\t1\\t184,1372,446,1430\\tv\\t\\tQugax\\t"]
            lines = ["n\\t0\\t0,300,1080,2400\\tv\\tcard-surface\\t\\t", f"n\\t0\\t100,320,900,420\\tv\\tcard-title\\t{card}\\t",
                f"n\\t0\\t53,1350,1023,1450\\tcev{'f' if typed is not None else ''}\\tnotes-row-0\\t{typed or ''}\\t"]
            if undo and goes is None:
                lines.append("n\\t0\\t700,2100,900,2200\\tvc\\tundo-toast-undo\\t\\t")
            return (["w\\t2\\tkeys\\t1600"] if typed is not None else []) + ["w\\t1\\tapp\\t0", *lines]
        return []

who = user.User(Fake(), 1)
who.tasks["Qufax"] = task = user.Task("Qufax")
if undo:
    before = user.Task("Qufax")
    task.list = "Quiet corner"
    who.before = {"Qufax": before}
who.phone.look()
try:
    if undo:
        who.undo()
        who.phone.look()
    who.write_notes()
    print(", ".join(hit), "typed")
except phone.Missed as why:
    print(", ".join(hit), "missed:", why)
`,
      after,
      undo,
    );

  it('types in one that stays', () => {
    expect(typing(null)).toBe('notes of Qufax typed');
  });

  it("doesn't tap where the notes were when it went", () => {
    expect(typing(0.3)).toBe('missed: notes-row-0, the card went away');
  });

  it('waits until it has gone when the move of its task is undone', () => {
    expect(typing(1.5, true)).toBe('Undo missed: an open task');
  });
});

describe("the random user's list of touches", () => {
  /** What is written down when a card that has just opened still moves sideways, and is then tapped. */
  const touches = () =>
    JSON.parse(
      python(`
import json, sys, tempfile, types
sys.path.insert(0, sys.argv[1])
import phone
asked, lefts, out = [], [16, 16, 90], tempfile.TemporaryDirectory()

class Hand:
    stdin = None
    def poll(self):
        return None

class Fake(phone.Phone):
    def __init__(self):
        self.last, self.hand = None, Hand()
        self.hand.stdin = self
        self._list_touches(out.name)
    def write(self, line):
        asked.append(line.strip())
    def flush(self):
        pass
    def _answer(self):
        if not asked[-1].startswith("tree"):
            # (The connection goes in the last one.)
            return [], None if asked[-1] == "key 4" else "ok"
        left = lefts.pop(0)
        return ["w\\t1\\tapp\\t0", f"n\\t0\\t{left},300,{left + 900},900\\tv\\tcard-surface\\t\\t",
            f"n\\t1\\t{left + 100},700,{left + 200},800\\tvc\\tsubtask-add\\t\\tAdd a subtask",
            "n\\t1\\t0,0,1080,2400\\tc\\tundo-toast-undo\\t\\tUndo"], "ok"
    def let_go(self):
        phone.subprocess = types.SimpleNamespace(run=lambda *_, **__: None)

on = Fake()
for _ in range(3):
    on.look()
on.tap(on.last.find("subtask-add"))
on.drag((240, 750), (240, 200))
on.hold(on.last.find("subtask-add"))
on.type("Quxal")
on.key(phone.BACK)
print(json.dumps([asked, [line.strip().split(" | ") for line in open(out.name + "/touches.txt")]]))
`) ?? '',
    ) as [string[], string[][]];

  it('has the point, what lay under it and where the card stood, and the card moving sideways', () => {
    const [asked, lines] = touches();
    for (const [time] of lines) expect(time).toMatch(/^\d\d:\d\d:\d\d\.\d{3}$/);
    expect(lines.map(([, ...said]) => said)).toEqual([
      ['seen', 'card card-surface 16,300,916,900'],
      ['seen', 'card card-surface 90,300,990,900'],
      [
        'tap 240 750',
        'on card-surface 90,300,990,900, subtask-add 190,700,290,800, undo-toast-undo 0,0,1080,2400 (unseen)',
        'card card-surface 90,300,990,900',
      ],
      [
        'drag 20 300 240,750 240,200',
        'on card-surface 90,300,990,900, subtask-add 190,700,290,800, undo-toast-undo 0,0,1080,2400 (unseen)',
        'card card-surface 90,300,990,900',
      ],
      [
        'hold 240 750 700',
        'on card-surface 90,300,990,900, subtask-add 190,700,290,800, undo-toast-undo 0,0,1080,2400 (unseen)',
        'card card-surface 90,300,990,900',
      ],
      ['text'],
      ['key 4', 'on -', 'card card-surface 90,300,990,900'],
      ['the connection went: the touch above may not have arrived'],
    ]);
    // Writing it down asks the phone for nothing more.
    expect(asked).toEqual([
      'tree 150',
      'tree 150',
      'tree 150',
      'tap 240 750',
      'drag 20 300 240,750 240,200',
      'hold 240 750 700',
      'text Quxal',
      'key 4',
    ]);
  });
});

describe("the app's process", () => {
  /** The app opened, then looked at once: what `pidof` says one time after the other (the last one from then on). */
  const process = (opening: string[], later: string[]) =>
    python(
      `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import phone
opening, later = json.loads(sys.argv[2])
phone.time = types.SimpleNamespace(sleep=lambda _: None)
said = opening

def shell(command, **more):
    return (said.pop(0) if len(said) > 1 else said[0]) if command.startswith("pidof") else ""
phone.shell = shell

class Fake(phone.Phone):
    def __init__(self):
        self.trouble, self.pid = [], None

on = Fake()
try:
    on.open()
    said = later
    on.sound()
    print("sound:", on.pid)
except (phone.Broken, RuntimeError) as why:
    print("red:", why)
`,
      opening,
      later,
    );

  it('may have a child beside it for a moment', () => {
    expect(process(['5842'], ['5842 5971'])).toBe('sound: 5842');
    expect(process(['5842'], ['5971 5842'])).toBe('sound: 5842');
  });

  it('is the one that stays when it opens with a child beside it', () => {
    expect(process(['', '5842 5971', '5842'], ['5842'])).toBe('sound: 5842');
    expect(process(['5842 5971'], ['5842'])).toBe("red: the app isn't one process: 5842 5971");
  });

  it('is gone when it is no longer among them', () => {
    const was = "red: the app's process went by itself (it was 5842, now";
    expect(process(['5842'], [''])).toBe(`${was} none)`);
    expect(process(['5842'], ['5971'])).toBe(`${was} 5971)`);
    // (Its number in another one's isn't it.)
    expect(process(['5842'], ['15842 5971'])).toBe(`${was} 15842 5971)`);
  });
});

describe("the case with another device's change", () => {
  /** The task opened with the message about going back again there for `message` seconds more. */
  const begins = (message: number) =>
    python(
      `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import killed, phone, together
message = json.loads(sys.argv[2])[0]
now = 0.0

def sleep(seconds):
    global now
    now += seconds
clock = types.SimpleNamespace(monotonic=lambda: now, sleep=sleep)
phone.time = killed.time = together.time = clock
together.cli = lambda *words: None
together.tasks_there = lambda: [{"id": "1", "title": "a b"}]

class Screen:
    def has(self, *tags):
        return "leave-note" in tags and now < message

class Fake(phone.Phone):
    def __init__(self):
        pass
    def look(self, idle=0):
        sleep(0.4)
        return Screen()
    def tap(self, what):
        pass
    def sound(self):
        pass

class Case(together.Together):
    def __init__(self):
        self.phone, self.words = Fake(), iter("ab")
    def word(self):
        return next(self.words)
    def make(self, title):
        pass
    def go_home(self):
        pass
    def tap_row(self, title):
        pass
    def row_of(self, s, words):
        # (The notes' first line is above the message, the next one under it.)
        return words
try:
    case = Case()
    case.begin("eggs\\n\\nflour")
    print("covered" if case.phone.look().has("leave-note") else "free")
except phone.Broken as why:
    print("red:", why)
`,
      message,
    );

  it('starts once nothing lies over the notes', () => {
    expect(begins(0)).toBe('free');
    expect(begins(3)).toBe('free');
  });

  it('is red when the message stays', () => {
    expect(begins(1000)).toBe('red: the message about going back again stays');
  });
});

describe("a case's field left", () => {
  /** What's open on the page afterwards, and what was done for it; `stuck`: the filter's × does nothing. */
  const left = (open: string[], stuck = false) =>
    python(
      `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import phone, together
on, stuck = json.loads(sys.argv[2])[0]
now, did = 0.0, []

def sleep(seconds):
    global now
    now += seconds
phone.time = together.time = types.SimpleNamespace(monotonic=lambda: now, sleep=sleep)

class Screen:
    def find(self, tag):
        return tag if tag.replace("-close", "-field") in on else None
    def has(self, *tags):
        return any(self.find(tag) for tag in tags)

class Fake(phone.Phone):
    def __init__(self):
        pass
    def look(self, idle=0):
        sleep(0.4)
        return Screen()
    def hide_keyboard(self):
        pass
    def tap(self, what):
        did.append(what)
        if what == "filter-close" and not stuck:
            on.remove("filter-field")
    def key(self, key):
        # (With the filter open a letter is typed into it.)
        if "filter-field" in on:
            did.append("typed")
        else:
            did.append("key")
            on.remove("board")

class Case(together.Together):
    def __init__(self):
        self.phone = Fake()
    def go_home(self):
        pass
try:
    Case().leave_field()
    print("open:", *on, "did:", *did)
except phone.Missed as why:
    print("missed:", why)
`,
      [open, stuck],
    );

  it('leaves no filter open', () => {
    expect(left([])).toBe('open: did:');
    expect(left(['filter-field'])).toBe('open: did: filter-close');
  });

  it('clears the filter before the key that makes the board a list', () => {
    expect(left(['board', 'filter-field'])).toBe('open: did: filter-close key');
  });

  it('says so when the filter stays', () => {
    expect(left(['filter-field'], true)).toBe('missed: the list without its filter');
  });
});
