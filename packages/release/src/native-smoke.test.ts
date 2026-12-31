import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The emulator's download in apps/android/native/smoke/lib.sh, with an sdkmanager that breaks
// off, and its adb, with an emulator that goes offline.
const lib = join(import.meta.dirname, '../../../apps/android/native/smoke/lib.sh');
let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'native-smoke-'))));
afterEach(() => rmSync(dir, { recursive: true }));

/** Runs install_emulator as smoke.sh does, with an sdkmanager whose first `failures` calls fail. */
function install(failures: number) {
  const bin = join(dir, 'cmdline-tools/latest/bin');
  mkdirSync(bin, { recursive: true });
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  writeFileSync(
    join(bin, 'sdkmanager'),
    `#!/bin/sh\necho "$*" >> "${calls}"\n[ "$(wc -l < "${calls}")" -gt ${failures} ] || { echo "Premature EOF"; exit 1; }\n`,
  );
  chmodSync(join(bin, 'sdkmanager'), 0o755);
  const run = spawnSync(
    'bash',
    ['-c', 'set -euo pipefail; . "$1"; install_emulator; echo installed', 'bash', lib],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ANDROID_HOME: dir,
        TMPDIR: dir,
        OUT: dir,
        SMOKE_CLI: 'true',
        SMOKE_HOST_SERVER: 'http://127.0.0.1:1',
        SMOKE_APP_SERVER: 'http://127.0.0.1:1',
        SMOKE_SDK_PAUSE: '0',
      },
    },
  );
  return { ...run, calls: readFileSync(calls, 'utf8').trim().split('\n') };
}

describe("the native smoke's emulator download", () => {
  it('is asked once when it works', () => {
    const { status, stdout, calls } = install(0);
    expect(status).toBe(0);
    expect(stdout).toBe('installed\n');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('system-images;');
  });

  it('is tried again when it breaks off, and says why', () => {
    const { status, stdout, stderr, calls } = install(2);
    expect(status).toBe(0);
    expect(stdout).toBe('installed\n');
    expect(stderr).toContain('try 2 of 3');
    expect(stderr).toContain('Premature EOF');
    expect(calls).toHaveLength(3);
  });

  it('fails the run after three tries', () => {
    const { status, stdout, calls } = install(9);
    expect(status).not.toBe(0);
    expect(stdout).toBe('');
    expect(calls).toHaveLength(3);
  });

  // Two sdkmanagers at once break each other's packages.
  it('waits for the one install-ahead.sh started', () => {
    const bin = join(dir, 'cmdline-tools/latest/bin');
    mkdirSync(bin, { recursive: true });
    const calls = join(dir, 'calls');
    writeFileSync(
      join(bin, 'sdkmanager'),
      `#!/bin/sh\necho start >> "${calls}"\nsleep 0.5\necho end >> "${calls}"\n`,
    );
    chmodSync(join(bin, 'sdkmanager'), 0o755);
    const both =
      'set -euo pipefail; "$(dirname "$1")/install-ahead.sh" "$OUT/ahead" & . "$1"; install_emulator; wait';
    const run = spawnSync('bash', ['-c', both, 'bash', lib], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ANDROID_HOME: dir,
        TMPDIR: dir,
        OUT: dir,
        SMOKE_CLI: 'true',
        SMOKE_HOST_SERVER: 'http://127.0.0.1:1',
        SMOKE_APP_SERVER: 'http://127.0.0.1:1',
      },
    });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(readFileSync(calls, 'utf8').trim().split('\n')).toEqual([
      'start',
      'end',
      'start',
      'end',
    ]);
  });
});

/**
 * Runs one adb call (a tap) as the smoke does, with an adb whose first `failures` calls (but for
 * wait-for-device and the tunnel's) print `error` and exit `code`, after `cut`, the part of the
 * answer that still came. Then the device runs what it's asked: `ran` stands for its command. A
 * tap really goes through its shell (`taps` has those it did), with `begun` in the failing calls too;
 * with `hangup` those lose their connection in the middle of it, and the device hangs up on the shell.
 */
function tap(
  failures: number,
  error: string,
  call = 'shell input tap 1 2',
  cut = '',
  { code = 1, answers = 0, appServer = 'http://10.0.2.2:1', begun = false, hangup = false } = {},
) {
  const bin = join(dir, 'platform-tools');
  mkdirSync(bin, { recursive: true });
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  rmSync(`${calls}.tunnel`, { force: true });
  const taps = join(dir, 'taps');
  writeFileSync(taps, '');
  writeFileSync(
    join(bin, 'adb'),
    `#!/bin/sh
[ "$1" != wait-for-device ] || exit 0
[ "$1" != reverse ] || { echo "$*" >> "${calls}.tunnel"; exit 0; }
echo "$*" >> "${calls}"
input() { echo "$*" >> "${taps}"; echo "ran shell input $*"; return ${answers}; }
device() { eval "$(echo "$2" | sed 's|/data/local/tmp|${dir}|')"; }
# In a process group of its own, which gets the hangup while the tap is on its way.
lost_midway() {
  setsid sh -c 'input() { touch "${dir}/on-its-way"; sleep 0.5; echo "$*" >> "${taps}"; }; eval "$1"' sh \
    "$(echo "$2" | sed 's|/data/local/tmp|${dir}|')" > /dev/null 2>&1 &
  until [ -e "${dir}/on-its-way" ]; do sleep 0.02; done
  kill -HUP "-$!"
}
[ "$(wc -l < "${calls}")" -gt ${failures} ] || {
  ${begun ? 'device "$@" > /dev/null' : ':'}
  ${hangup ? 'lost_midway "$@"' : ':'}
  printf '%s' '${cut}'; printf '%s' '${error}' >&2; exit ${code}
}
case "$*" in
  *"input "[tks]*) device "$@" ;;
  *"; printf "*) echo "ran \${*%%; printf *}"; sh -c "exit ${answers}; $2" || c=$?; printf 'smoke-exit:%s' "\${c:-0}" ;;
  *) echo "ran $*" ;;
esac
`,
  );
  chmodSync(join(bin, 'adb'), 0o755);
  const run = spawnSync(
    'bash',
    [
      '-c',
      'set -euo pipefail; . "$1"; shift; adb "$@"; echo done',
      'bash',
      lib,
      ...call.split(' '),
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ANDROID_HOME: dir,
        OUT: dir,
        SMOKE_CLI: 'true',
        SMOKE_HOST_SERVER: 'http://127.0.0.1:1',
        SMOKE_APP_SERVER: appServer,
      },
    },
  );
  const tunnel = existsSync(`${calls}.tunnel`) ? readFileSync(`${calls}.tunnel`, 'utf8') : '';
  const lines = (file: string) => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
  return { ...run, calls: lines(calls), taps: lines(taps), tunnel };
}

describe("the native smoke's adb", () => {
  it('asks again when the device was offline for a moment, and says so', () => {
    const { status, stdout, stderr, calls } = tap(1, 'error: device offline');
    expect(status).toBe(0);
    expect(stdout).toBe('ran shell input tap 1 2\ndone\n');
    expect(stderr).toContain('offline for a moment');
    expect(calls).toHaveLength(2);
  });

  // For a moment after a drop adb lists no device at all: nothing reached it either.
  it.each(['adb: no devices/emulators found', "error: device 'emulator-5554' not found"])(
    'taps again after "%s"',
    (said) => {
      const { status, stdout, calls } = tap(1, said);
      expect(status).toBe(0);
      expect(stdout).toBe('ran shell input tap 1 2\ndone\n');
      expect(calls).toHaveLength(2);
    },
  );

  it('fails the run when the device stays offline', () => {
    const { status, stdout, stderr, calls } = tap(9, 'error: device offline');
    expect(status).not.toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('error: device offline');
    expect(calls).toHaveLength(3);
  });

  it("asks once when what isn't safe to repeat fails", () => {
    const { status, stderr, calls } = tap(1, 'error: closed', 'shell am start app');
    expect(status).not.toBe(0);
    expect(stderr).toContain('error: closed');
    expect(calls).toHaveLength(1);
  });

  // The connection drops while the device answers: adb ends without a word.
  it('asks a question again when its answer was cut off, and gives only the whole one', () => {
    const { status, stdout, stderr, calls } = tap(1, '', 'shell dumpsys input_method', 'mInputSh');
    expect(status).toBe(0);
    expect(stdout).toBe('ran shell dumpsys input_method\ndone\n');
    expect(stderr).toContain('cut off');
    expect(calls).toHaveLength(2);
  });

  it('fails the run when a question gets no whole answer in three tries', () => {
    const { status, stderr, calls } = tap(9, '', 'shell dumpsys input_method', 'mInputSh');
    expect(status).not.toBe(0);
    expect(stderr).toContain('giving up (adb shell dumpsys input_method)');
    expect(calls).toHaveLength(3);
  });

  // Red runs 51923704436 and 51923580116: the drop came while the smoke read something else.
  it.each(['shell ps -A', 'shell cat /sdcard/ui.xml', 'shell pidof app', 'exec-out screencap -p'])(
    'asks again when the answer to %s was cut off',
    (call) => {
      const { status, stdout, calls } = tap(1, '', call, 'half', { code: 255 });
      expect(status).toBe(0);
      expect(stdout).toBe(`ran ${call}\ndone\n`);
      expect(calls).toHaveLength(2);
    },
  );

  it('knows half an answer even when adb says it went well', () => {
    const { status, stdout, calls } = tap(1, '', 'shell cat /sdcard/ui.xml', 'half', { code: 0 });
    expect(status).toBe(0);
    expect(stdout).toBe('ran shell cat /sdcard/ui.xml\ndone\n');
    expect(calls).toHaveLength(2);
  });

  it("takes the device's no for an answer", () => {
    const { status, stdout, stderr, calls } = tap(0, '', 'shell pidof app', '', { answers: 1 });
    expect(status).toBe(1);
    expect(stdout).toBe('ran shell pidof app\n');
    expect(stderr).toBe('');
    expect(calls).toHaveLength(1);
  });

  // Red run 51988245939: the drop took the tunnel with it, and the app was offline from there on.
  it("sets adb's tunnel to the server again after a drop, when the app goes through it", () => {
    const through = { appServer: 'http://127.0.0.1:8080' };
    expect(tap(1, 'error: device offline', undefined, '', through).tunnel).toBe(
      'reverse tcp:8080 tcp:1\n',
    );
    expect(readFileSync(join(dir, 'tunnel-lost'), 'utf8')).toBe('lost\n');
    rmSync(join(dir, 'tunnel-lost'));
    // Without it there's nothing to lose: the app has no reason to say it's offline.
    expect(tap(1, 'error: device offline').tunnel).toBe('');
    expect(existsSync(join(dir, 'tunnel-lost'))).toBe(false);
  });

  // Red run 52913432035: the drop came with a Back, and nobody knew whether it had gone through.
  it.each([
    { what: 'had gone through', begun: true },
    { what: "hadn't reached the device", begun: false },
  ])('taps once when the answer was cut off and the tap $what', ({ begun }) => {
    for (const call of ['shell input tap 1 2', 'shell input keyevent KEYCODE_BACK']) {
      const { status, calls, taps } = tap(2, '', call, '', { begun, code: 255 });
      expect(status).toBe(0);
      expect(calls).toHaveLength(3);
      expect(taps).toEqual([call.replace('shell input ', '')]);
    }
  });

  it('taps once when the connection is lost in the middle of the tap', () => {
    const { status, calls, taps } = tap(1, '', undefined, '', { hangup: true, code: 255 });
    expect(status).toBe(0);
    expect(calls).toHaveLength(2);
    expect(taps).toEqual(['tap 1 2']);
  });

  it('gives the exit code of a tap that failed, also when asked again', () => {
    for (const failures of [0, 1]) {
      const { status, taps } = tap(failures, '', undefined, '', { answers: 7, begun: true });
      expect(status).toBe(7);
      expect(taps).toHaveLength(1);
    }
  });
});

/** Runs as_root as the smoke does, on a device that is root only once adb was asked for it. */
function asRoot(appServer: string) {
  const bin = join(dir, 'platform-tools');
  mkdirSync(bin, { recursive: true });
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  writeFileSync(
    join(bin, 'adb'),
    `#!/bin/sh
echo "$*" >> "${calls}"
case "$*" in
  "shell id -u"*) grep -q '^root$' "${calls}" && echo 0 || echo 2000; printf 'smoke-exit:0' ;;
esac
`,
  );
  chmodSync(join(bin, 'adb'), 0o755);
  const run = spawnSync('bash', ['-c', 'set -euo pipefail; . "$1"; as_root', 'bash', lib], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ANDROID_HOME: dir,
      OUT: dir,
      SMOKE_CLI: 'true',
      SMOKE_HOST_SERVER: 'http://127.0.0.1:18080',
      SMOKE_APP_SERVER: appServer,
    },
  });
  return { ...run, calls: readFileSync(calls, 'utf8').trim().split('\n') };
}

describe("the native smoke's root", () => {
  // adb's side of the device starts again for it, and the app was offline from there on.
  it("sets adb's tunnel to the server again when the app goes through it", () => {
    const { status, calls } = asRoot('http://127.0.0.1:8080');
    expect(status).toBe(0);
    expect(calls.indexOf('reverse tcp:8080 tcp:18080')).toBeGreaterThan(calls.indexOf('root'));
  });

  it('sets no tunnel when the app reaches the server itself', () => {
    const { status, calls } = asRoot('http://10.0.2.2:8080');
    expect(status).toBe(0);
    expect(calls).toContain('root');
    expect(calls.join('\n')).not.toContain('reverse');
  });
});

/** Runs `script` with lib.sh sourced, for the app com.example.ours. */
function sourced(script: string) {
  return spawnSync('bash', ['-c', `set -euo pipefail; . "$1"; ${script}`, 'bash', lib], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ANDROID_HOME: dir,
      OUT: dir,
      SMOKE_APP_ID: 'com.example.ours',
      SMOKE_CLI: 'true',
      SMOKE_HOST_SERVER: 'http://127.0.0.1:1',
      SMOKE_APP_SERVER: 'http://127.0.0.1:1',
    },
  });
}

describe("the native smoke's keyboard", () => {
  // Red run 52913432035: at the whole dump the emulator's connection dropped, three times running.
  it('is asked for in one line, and Back goes only to one that is up', () => {
    const { status, stderr } = sourced(
      `sleep() { :; }
      adb() {
        echo "$*" >&2
        [ "$2" != input ] || touch "$OUT/closed"
        [ -e "$OUT/closed" ] && echo mInputShown=false || echo mInputShown=true
      }
      hide_keyboard`,
    );
    const ask = 'shell set -o pipefail; dumpsys input_method | { grep mInputShown= || true; }';
    expect(status).toBe(0);
    expect(stderr.trim().split('\n')).toEqual([ask, 'shell input keyevent KEYCODE_BACK', ask]);
  });

  /** hide_keyboard against an adb whose device runs `dumpsys` as `phone` says (or goes away) */
  const hide = (phone: string) => {
    const bin = join(dir, 'platform-tools');
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, 'adb'),
      `#!/bin/bash
[ "$1" = shell ] || exit 0
echo asked >> "${join(dir, 'asked')}"
dumpsys() { ${phone}; }
eval "$2"
`,
    );
    chmodSync(join(bin, 'adb'), 0o755);
    const run = sourced('hide_keyboard; echo hidden');
    return { ...run, asked: readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n').length };
  };

  it('is down when the phone says so, or has no such line', () => {
    expect(hide('echo "  mInputShown=false"').stdout).toBe('hidden\n');
    expect(hide('echo "another line"').stdout).toBe('hidden\n');
  });

  it("isn't taken for down when the answer never came whole, or the dump failed", () => {
    const cut = hide('kill -9 $$');
    expect(cut.status).not.toBe(0);
    expect(cut.stdout).toBe('');
    expect(cut.asked).toBe(3);
    expect(cut.stderr).toContain('giving up');
    const failed = hide('return 5');
    expect(failed.status).not.toBe(0);
    expect(failed.stdout).toBe('');
  });
});

describe("the native smoke's hangs and crashes", () => {
  // "Messages isn't responding" lay over the sign-in, and the smoke didn't find its field.
  it('turns the dialogs of hung apps off before our app is on the phone', () => {
    expect(held('', 'hide_dialogs').join('\n')).toContain(
      'shell settings put global hide_error_dialogs 1',
    );
    const smoke = readFileSync(join(lib, '../smoke.sh'), 'utf8').split('\n');
    const at = (line: string) => smoke.indexOf(line);
    expect(at('hide_dialogs')).toBeGreaterThan(at('boot_emulator'));
    expect(at('hide_dialogs')).toBeLessThan(at('install_app "$APK"'));
  });

  // Without the dialogs only the log tells of them.
  it.each([
    ['our app', 'com.example.ours', 0],
    ['a process of our app', 'com.example.ours:sync', 0],
    ['another app', 'com.google.android.apps.messaging', 1],
    ['an app whose name starts like ours', 'com.example.oursother', 1],
    ['an app whose name goes on from ours', 'com.example.ours.other', 1],
  ])('reads from the log that %s hung or crashed', (_, app, status) => {
    const log = join(dir, 'logcat.txt');
    for (const line of [
      `E ActivityManager: ANR in ${app}`,
      `E ActivityManager: ANR in ${app} (${app}/.MainActivity)`,
      `F DEBUG   : pid: 4711, tid: 4720, name: tokio-worker  >>> ${app} <<<`,
    ]) {
      writeFileSync(log, `12-31 01:32:46.100  4711  4720 ${line}\n`);
      const run = sourced(`app_died "${log}"`);
      expect([line, run.status]).toEqual([line, status]);
      expect(run.stdout.includes(line)).toBe(status === 0);
    }
  });
});

/** Runs `script` with an adb whose tunnels are `list`; the calls it got. */
function held(list: string, script = 'hold_tunnel') {
  const bin = join(dir, 'platform-tools');
  mkdirSync(bin, { recursive: true });
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  writeFileSync(
    join(bin, 'adb'),
    `#!/bin/sh\necho "$*" >> "${calls}"\n[ "$*" != "reverse --list" ] || echo "${list}"\n`,
  );
  chmodSync(join(bin, 'adb'), 0o755);
  const run = spawnSync('bash', ['-c', `set -euo pipefail; . "$1"; ${script}`, 'bash', lib], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ANDROID_HOME: dir,
      OUT: dir,
      SMOKE_CLI: 'true',
      SMOKE_HOST_SERVER: 'http://127.0.0.1:18080',
      SMOKE_APP_SERVER: 'http://127.0.0.1:8080',
    },
  });
  expect(run.status).toBe(0);
  return readFileSync(calls, 'utf8').trim().split('\n');
}

describe("the native smoke's tunnel", () => {
  it('is set again when it went while nothing was asked', () => {
    expect(held('')).toEqual(['reverse --list', 'reverse tcp:8080 tcp:18080']);
  });

  it('is left alone while it stands', () => {
    expect(held('host-12 tcp:8080 tcp:18080')).toEqual(['reverse --list']);
  });

  // The audio player says "offline" when it went: Play is tapped again for that, and only for that.
  it('has its losses counted', () => {
    const counted = 'a=$(tunnel_losses); hold_tunnel; b=$(tunnel_losses); [ "$a $b" =';
    held('', `${counted} "0 1" ]`);
    held('host-12 tcp:8080 tcp:18080', `rm "$OUT/tunnel-lost"; ${counted} "0 0" ]`);
  });

  it('stays away while a run keeps the app offline', () => {
    expect(held('', 'tunnel_off=1; hold_tunnel; tunnel_again')).toEqual(['']);
  });
});

// Search by meaning's measurement (meaning-measure.sh, rOhEQvBu): what it reads off the emulator,
// on fixtures (dumpsys meminfo, /proc, the UI's status, iptables, /proc/net, the logcat).
describe('meaning.py', () => {
  it('reads its fixtures', () => {
    const run = spawnSync('python3', ['-I', join(lib, '../meaning.py'), '--self-test'], {
      encoding: 'utf8',
    });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });
});

// What sync_job_run makes of the app's log; each look at it (adb logcat) shows the next of `logs`.
function syncRun(...logs: string[][]) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-run-'));
  logs.forEach((lines, i) =>
    writeFileSync(join(dir, `log${i}`), lines.map((l) => `${l}\r\n`).join('')),
  );
  const script = `set -euo pipefail; . "$1"
    sync_jobs() { echo ":7"; }
    clock_to() { :; }
    sleep() { :; }
    adb() {
      case "$*" in
        logcat*)
          n=$(cat "$DIR/n" 2> /dev/null || echo 0)
          [ ! -e "$DIR/log$((n + 1))" ] || echo $((n + 1)) > "$DIR/n"
          cat "$DIR/log$n" ;;
        *date*) echo 1000 ;;
      esac
    }
    sync_job_run`;
  const run = spawnSync('bash', ['-c', script, 'bash', lib], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DIR: dir,
      ANDROID_HOME: dir,
      OUT: dir,
      SMOKE_CLI: 'true',
      SMOKE_HOST_SERVER: 'http://127.0.0.1:1',
      SMOKE_APP_SERVER: 'http://127.0.0.1:1',
    },
  });
  rmSync(dir, { recursive: true, force: true });
  return run;
}

describe("the background sync's run", () => {
  const line = (how: string) => `12-26 22:08:14.267  6330  6362 I EnsydoSync: run periodic: ${how}`;
  const old = line('Live');

  it('is the one after a run WorkManager stopped, which it starts again itself', () => {
    const run = syncRun(
      [old],
      [old, line('Skipped, stopped')],
      [old, line('Skipped, stopped'), line('Synced')],
    );
    expect(run.stdout).toBe('Synced\n');
    expect(run.status).toBe(0);
  });

  it('is told as it ended when nothing stopped it', () => {
    expect(syncRun([old], [old, line('Skipped')]).stdout).toBe('Skipped\n');
  });

  it('fails when only a stopped one ever came', () => {
    const run = syncRun([old], [old, line('Skipped, stopped')]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('never ran to its end');
  });
});
