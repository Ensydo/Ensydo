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
