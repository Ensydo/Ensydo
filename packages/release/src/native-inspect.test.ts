import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The steps of native-inspect.yml (apps/android/native/inspect): read and checked before the emulator boots.
const inspect = join(import.meta.dirname, '../../../apps/android/native/inspect');
const dir = mkdtempSync(join(tmpdir(), 'native-inspect-'));
afterAll(() => rmSync(dir, { recursive: true }));

const python = (script: string, ...args: string[]) =>
  spawnSync('python3', [join(inspect, script), ...args], { encoding: 'utf8' });
const file = (text: string) => {
  const path = join(dir, 'input');
  writeFileSync(path, text);
  return path;
};

describe('the inspection steps', () => {
  it.each(readdirSync(join(inspect, 'steps')))('%s holds steps that exist', (name) => {
    // As the run reads it: with what it includes; one that is included itself has {} for a word.
    const text = readFileSync(join(inspect, 'steps', name), 'utf8').replaceAll('{}', '1');
    const all = python('words.py', file(text), 'expand');
    expect(all.status, all.stdout).toBe(0);
    const { status, stdout } = python('words.py', file(all.stdout));
    expect(stdout).toBe('');
    expect(status).toBe(0);
  });

  it('puts an included script in its place, its {} the word', () => {
    const { status, stdout } = python(
      'words.py',
      file('back\ninclude large-part 200\nwait 5\n'),
      'expand',
    );
    expect(status).toBe(0);
    expect(stdout).toMatch(/^back\n#.*\nstarts 200\n/);
    expect(stdout).toMatch(/\nwait 5\n$/);
    expect(stdout).not.toContain('{}');
    const missing = python('words.py', file('include nothing 1'), 'expand');
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain('nothing.steps to include');
  });

  it.each([
    'tap',
    'tap row:Call the dentist',
    'tap about-version 20',
    'see Nope 5s',
    "see zzz 'cli[$(id)]'",
    'finger move 6%,6% 0800',
    'back-start 45',
    'fill card-title "Milk & eggs"',
    'type "$(id)"',
    'other login',
    'guest login',
    'offline',
    'model',
    'model off',
    'account old',
    'seed heavy 60',
    'guest asleep',
    'guest logout',
    'account somebody',
    'memory',
    'frames start',
    'profile stop now',
    "tap ~Don't",
    'pinch 50%,50% 20',
    'pinch 50%,50% 20 200',
    'talkback loud',
    "act ''",
    'keys',
    'keys some',
    'hidden',
    'back signed-in twice',
    'fly',
  ])('refuses %s', (step) => {
    expect(python('words.py', file(step)).status).toBe(1);
  });

  it('splits quotes, keeps an empty word and expands nothing', () => {
    const steps = file(
      '# a comment\nfill card-title ""\nother add "Käse $HOME" --list Groceries\n',
    );
    expect(python('words.py', steps, '1').stdout).toBe('');
    expect(python('words.py', steps, '2').stdout).toBe('fill\0card-title\0\0');
    expect(python('words.py', steps, '3').stdout).toBe(
      'other\0add\0Käse $HOME\0--list\0Groceries\0',
    );
  });
});

describe('where a step points', () => {
  const row = (id: string, top: number) =>
    `<node resource-id="task-${id}" bounds="[0,${top}][100,${top + 20}]"><node text="Milk &amp; eggs" bounds="[10,${top}][50,${top + 20}]" /></node>`;
  const at = (where: string) =>
    python(
      'at.py',
      file(row('a', 0) + row('b', 40)),
      '100',
      '200',
      '50',
      '50',
      where,
    ).stdout.trim();

  it.each([
    ['row:Milk & eggs', '50 10'],
    ['row:Milk & eggs[2]', '50 50'],
    ['row:Milk & eggs[3]', ''],
    ['~& eggs[2]', '30 50'],
    ['row:Milk & eggs@10%,50%', '10 10'],
    ['+10%,-5%', '60 40'],
    ['Eggs||row:Milk & eggs[2]', '50 50'],
    ['Eggs||Milk', ''],
  ])('%s is at "%s"', (where, place) => {
    expect(at(where)).toBe(place);
  });
});

describe('whether Android has stopped the app', () => {
  const record = (activity: string, state: string) =>
    [
      `      * Hist  #0: ActivityRecord{1a2b3c u0 ${activity} t8}`,
      '        packageName=com.ensydo.app processName=com.ensydo.app',
      '        mHaveState=true mIcicle=Bundle[mParcelledData.dataSize=1]',
      `        state=${state} delayedResume=false finishing=false`,
    ].join('\n');
  const stopped = (...records: string[]) => {
    const { status, stdout } = spawnSync(
      'python3',
      [join(inspect, 'stopped.py'), 'com.ensydo.app'],
      {
        input: records.join('\n'),
        encoding: 'utf8',
      },
    );
    return [status, stdout.trim()];
  };
  const app = 'com.ensydo.app/.MainActivity';

  it('says so only when it is, whatever other apps and pages are', () => {
    const other = record('com.android.launcher/.MainActivity', 'STOPPED');
    expect(stopped(other, record(app, 'STOPPED'))).toEqual([0, `${app} state=STOPPED`]);
    expect(stopped(other, record(app, 'STOPPING'))).toEqual([1, `${app} state=STOPPING`]);
    expect(stopped(record(app, 'STOPPED'), record(app, 'PAUSED'))[0]).toBe(1);
    expect(stopped(other)[0]).toBe(1);
    expect(stopped('')[0]).toBe(1);
  });
});

describe('what a stretch cost', () => {
  const text = (name: string, content: string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };

  it('is each frame of every window on the main thread, and the busiest threads', () => {
    const window = (...rows: string[]) => [
      '---PROFILEDATA---',
      'Flags,HandleInputStart,SyncQueued,',
      ...rows,
      '---PROFILEDATA---',
    ];
    const stats = text(
      'stats',
      [
        'Window: a',
        ...window('0,1000000,5000000,', '0,1000000,21000000,'),
        ...window('1,0,3000000,', '0,2000000,4000000,'),
      ].join('\n'),
    );
    const before = text('before', '7 1000000 ydo.nativeapp\n8 0 ensydo-core\n');
    const after = text('after', '7 9000000 ydo.nativeapp\n8 12000000 ensydo-core\n9 0 idle\n');
    expect(python('frames.py', 'today', stats, before, after).stdout).toBe(
      'today: 3 frames, main thread p50 4.0 p90 20.0 max 20.0 ms, 1 over 16.7; processor: ensydo-core 12 ms, ydo.nativeapp 8 ms\n',
    );
  });

  it("has the source's names in its profile", () => {
    const mapping = text(
      'mapping',
      '# compiler: R8\ncom.ensydo.ui.TaskRowKt -> a.b:\n    int size -> a\n    1:3:void Row(int,java.lang.String):12:14 -> a\n    4:4:void Check():20 -> c\n',
    );
    const profile = text(
      'profile',
      '12.0%  3.0%  a.b.a\n 4.0%  4.0%  a.b.c\n 1.0%  1.0%  libc.so[+12]\n',
    );
    python('names.py', mapping, profile);
    expect(readFileSync(profile, 'utf8')).toBe(
      '12.0%  3.0%  com.ensydo.ui.TaskRowKt.Row\n 4.0%  4.0%  com.ensydo.ui.TaskRowKt.Check\n 1.0%  1.0%  libc.so[+12]\n',
    );
  });
});

describe("TalkBack's frame in a picture", () => {
  // A 60 by 60 picture, white but for the frame's lines, 3 px wide.
  const framed = (x: number, y: number, [left, top, right, bottom]: number[]) => {
    const raw = Buffer.alloc(16 + 60 * 60 * 4, 255);
    raw.writeUInt32LE(60, 0);
    raw.writeUInt32LE(60, 4);
    for (let row = top!; row <= bottom!; row++)
      for (let column = left!; column <= right!; column++)
        if (Math.min(row - top!, bottom! - row, column - left!, right! - column) < 3)
          raw.set([107, 200, 64], 16 + (row * 60 + column) * 4);
    return spawnSync('python3', [join(inspect, 'framed.py'), String(x), String(y)], {
      input: raw,
      encoding: 'utf8',
    });
  };

  it('says whether it is around a place', () => {
    expect(framed(20, 20, [5, 10, 54, 40])).toMatchObject({ status: 0, stdout: '5 10 54 40\n' });
    expect(framed(20, 50, [5, 10, 54, 40])).toMatchObject({ status: 1, stdout: '5 10 54 40\n' });
    expect(framed(20, 20, [0, 0, 5, 5])).toMatchObject({ status: 1, stdout: 'no frame\n' });
  });

  it("doesn't take the page behind a card or a sheet for something under the finger", () => {
    expect(framed(20, 20, [0, 0, 59, 59])).toMatchObject({ status: 1, stdout: '0 0 59 59\n' });
    expect(framed(20, 20, [0, 0, 59, 40])).toMatchObject({ status: 1, stdout: '0 0 59 40\n' });
    // A row as wide as the screen, and something tall but narrower, are what the finger is on.
    expect(framed(20, 20, [0, 10, 59, 30])).toMatchObject({ status: 0 });
    expect(framed(20, 20, [5, 0, 54, 59])).toMatchObject({ status: 0 });
  });
});

describe('fingers on the touch screen', () => {
  const run = (code: string) => {
    const { status, stdout, stderr } = spawnSync(
      'python3',
      ['-c', `import fingers, struct, sys\n${code}`, file('')],
      { encoding: 'utf8', cwd: inspect, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } },
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    return stdout.trim();
  };

  it('finds the first screen that takes several', () => {
    const axis = (code: string, max: number) =>
      `    ${code}  : value 0, min 0, max ${max}, fuzz 0, flat 0, resolution 0\n`;
    const listing =
      `add device 1: /dev/input/event0\n  name: "keys"\n    ABS (0003): 0000  : value 0, min 0, max 9, fuzz 0\n` +
      `add device 2: /dev/input/event3\n  name: "touch"\n${axis('002f', 9)}${axis('0035', 32767)}${axis('0036', 16383)}`;
    expect(run(`print(fingers.screen("""${listing}"""))`)).toBe(
      "('/dev/input/event3', 32767, 16383, None)",
    );
    expect(run('print(fingers.screen(""))')).toBe('None');
  });

  it('puts all down together, moves them, and lifts them', () => {
    const events = run(
      [
        'path = [((0, 0), (0, 10)), ((5, 50), (5, 40))]',
        'for f in fingers.frames(path, 2, lambda x, y: (round(x), round(y)), None):',
        "  print(*(':'.join(map(str, e[2:])) for e in struct.iter_unpack('<qqHHi', f)))",
      ].join('\n'),
    ).split('\n');
    // type:code:value; 47 the finger, 57 its id (-1: up), 53 and 54 where, 330 the touch itself.
    expect(events).toEqual([
      '3:47:0 3:57:100 3:53:0 3:54:0 3:47:1 3:57:101 3:53:5 3:54:50 1:330:1 0:0:0',
      '3:47:0 3:53:0 3:54:5 3:47:1 3:53:5 3:54:45 0:0:0',
      '3:47:0 3:53:0 3:54:10 3:47:1 3:53:5 3:54:40 0:0:0',
      '3:47:0 3:57:-1 3:47:1 3:57:-1 1:330:0 0:0:0',
    ]);
  });

  it('goes on from place to place, as long on each leg', () => {
    const code = 'print([fingers.along([(0, 0), (0, 10), (20, 10)], n / 4) for n in range(5)])';
    expect(run(code)).toBe('[(0.0, 0.0), (0.0, 5.0), (0.0, 10.0), (10.0, 10.0), (20.0, 10.0)]');
  });

  it('does the whole gesture once more after `again`, for a double tap', () => {
    const code = [
      'import types',
      'sent = []',
      'pipe = types.SimpleNamespace(write=sent.append, flush=lambda: None, close=lambda: None)',
      "fingers.screen = lambda listing: ('/dev/input/event3', 99, 199, None)",
      'fingers.subprocess = types.SimpleNamespace(PIPE=None,',
      "  run=lambda *a, **k: types.SimpleNamespace(stdout=''),",
      '  Popen=lambda *a, **k: types.SimpleNamespace(stdin=pipe, wait=lambda: 0))',
      "touch = lambda *more: (sent.clear(), fingers.main('100', '200', '40', '5,5:5,5', *more), len(sent), sent[:])[2:]",
      'once, reports = touch()',
      "twice, both = touch('again')",
      'print(twice == 2 * once, both == reports * 2)',
    ].join('\n');
    expect(run(code)).toBe('True True');
  });
});

describe('how long the screen took', () => {
  const ruler = (code: string) => {
    const { status, stdout, stderr } = spawnSync(
      'python3',
      // Pictures of ten by ten points, all of one brightness but for the first `lit` ones.
      ['-c', `import ruler\npic = lambda lit: bytes([200] * lit + [20] * (100 - lit))\n${code}`],
      { encoding: 'utf8', cwd: inspect, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } },
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    return stdout.trim();
  };
  const shown =
    'at, shown = [0, 100, 150, 900, 2000], [pic(0), pic(5), pic(60), pic(80), pic(80)]\n';

  it('is until it looks as it does in the end', () => {
    expect(ruler(`${shown}print(ruler.there(at, shown, 1))`)).toBe('900');
    expect(ruler(`${shown}print(ruler.there(at, shown, 3))`)).toBe('900');
  });

  it('names the stretches in which it moved', () => {
    expect(ruler(`${shown}print(ruler.runs(at, shown, 1))`)).toBe('0-50 800-800');
  });

  it("finds a small change where the finger is, not the encoder's noise", () => {
    expect(ruler('print(ruler.first_change([pic(0), pic(0), pic(2)], 1, [0, 1]))')).toBe('2');
    expect(ruler('print(ruler.first_change([bytes([20] * 100), bytes([24] * 100)], 1))')).toBe(
      'None',
    );
  });

  it('starts at a few letters or the finger, not only once the whole page changes', () => {
    const typed = '[pic(0), pic(1), pic(4), pic(90)]';
    expect(ruler(`ruler.SAME = 0.1\nprint(ruler.first_change(${typed}, 1, least=0.02))`)).toBe('2');
  });
});

describe('what the app holds in memory', () => {
  it("is its own processes' and its WebView's, once", () => {
    const dump = [
      'Total RSS by process:',
      '    900,000K: com.ensydo.app (pid 1 / activities)',
      '',
      'Total PSS by process:',
      '    204,800K: com.ensydo.app (pid 1 / activities)',
      '    102,400K: com.google.android.webview:sandboxed_process0:org.x (pid 2)',
      '     51,200K: com.android.systemui (pid 3)',
      '     10,240K: webview_zygote (pid 4)',
      '',
      'Total PSS by OOM adjustment:',
      '    204,800K: Foreground',
      '        204,800K: com.ensydo.app (pid 1 / activities)',
    ].join('\n');
    const { stdout } = spawnSync(
      'python3',
      [join(inspect, '../smoke/measure.py'), 'all', file(dump), 'com.ensydo.app'],
      { encoding: 'utf8' },
    );
    expect(stdout).toBe('300 MB (the app 200, its WebView 100)\n');
  });
});
