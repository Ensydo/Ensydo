import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The random user of the native app (apps/android/native/monkey), with a phone made up here.
const monkey = join(import.meta.dirname, '../../../apps/android/native/monkey');

/**
 * "Undo" with a menu that has just closed over a focused field. Android gives the field its input
 * back `asked` seconds later (null: never had to), and the keyboard is up `up` seconds after the
 * start (null: it stays away). Says what the finger hit.
 */
function undo(asked: number | null, up: number | null) {
  const run = spawnSync(
    'python3',
    [
      '-c',
      `
import json, sys, types
sys.path.insert(0, sys.argv[1])
import phone, user
asked, up = json.loads(sys.argv[2])
now, hidden = 0.0, False

def sleep(seconds):
    global now
    now += seconds
clock = types.SimpleNamespace(monotonic=lambda: now, sleep=sleep)
phone.time = user.time = clock

def keyboard():
    return up is not None and now >= up and not hidden

def shell(command, **more):
    assert command == "dumpsys input_method", command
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
            print("tapped", "a key" if keyboard() else "Undo")
        elif line.startswith("key"):
            assert keyboard(), "Back went to the screen"
            hidden = True
        else:
            seen = "" if keyboard() else "v"
            return (["w\\t2\\tkeys\\t400"] if keyboard() else []) + ["w\\t1\\tapp\\t0", "n\\t0\\t0,0,900,100\\tvef\\tcard-title\\tTask\\t",
                f"n\\t0\\t700,600,900,700\\t{seen}c\\tundo-toast-undo\\t\\t"]
        return []

who = user.User(Fake(), 1)
who.before = {"was": 1}
who.undo()
assert who.tasks == {"was": 1}
`,
      monkey,
      JSON.stringify([asked, up]),
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        MONKEY_APP: 'app',
        MONKEY_OUT: monkey,
        PYTHONDONTWRITEBYTECODE: '1',
      },
    },
  );
  expect(run.stderr).toBe('');
  return run.stdout.match(/^tapped (.*)$/m)?.[1];
}

describe("the random user's tap on Undo", () => {
  it.each([
    ['at once', 0, 0.5],
    ['just when 2.5 s are over', 2.2, 3],
    ['seconds later', 6, 7],
  ])('waits for the keyboard that comes back %s', (_when, asked, up) => {
    expect(undo(asked, up)).toBe('Undo');
  });

  it('goes ahead when the keyboard stays away', () => {
    expect(undo(1, null)).toBe('Undo');
    expect(undo(null, null)).toBe('Undo');
  });
});
