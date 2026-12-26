import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
});

/**
 * Runs one adb call (a tap) as the smoke does, with an adb whose first `failures` calls (but for
 * wait-for-device) print `error` and exit 1, after `cut`, the part of the answer that still came.
 */
function tap(failures: number, error: string, call = 'shell input tap 1 2', cut = '') {
  const bin = join(dir, 'platform-tools');
  mkdirSync(bin, { recursive: true });
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  writeFileSync(
    join(bin, 'adb'),
    `#!/bin/sh\n[ "$1" != wait-for-device ] || exit 0\necho "$*" >> "${calls}"\n[ "$(wc -l < "${calls}")" -gt ${failures} ] || { printf '%s' '${cut}'; printf '%s' '${error}' >&2; exit 1; }\necho "ran $*"\n`,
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
        SMOKE_APP_SERVER: 'http://127.0.0.1:1',
      },
    },
  );
  return { ...run, calls: readFileSync(calls, 'utf8').trim().split('\n') };
}

describe("the native smoke's adb", () => {
  it('asks again when the device was offline for a moment, and says so', () => {
    const { status, stdout, stderr, calls } = tap(1, 'error: device offline');
    expect(status).toBe(0);
    expect(stdout).toBe('ran shell input tap 1 2\ndone\n');
    expect(stderr).toContain('offline for a moment');
    expect(calls).toHaveLength(2);
  });

  it('fails the run when the device stays offline', () => {
    const { status, stdout, stderr, calls } = tap(9, 'error: device offline');
    expect(status).not.toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain('error: device offline');
    expect(calls).toHaveLength(3);
  });

  it('asks once when anything else fails: a tap may have gone through', () => {
    const { status, stderr, calls } = tap(1, 'error: closed');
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
    const { status, calls } = tap(9, '', 'shell dumpsys input_method', 'mInputSh');
    expect(status).not.toBe(0);
    expect(calls).toHaveLength(3);
  });

  it('never repeats a tap that was cut off', () => {
    const { status, calls } = tap(1, '');
    expect(status).not.toBe(0);
    expect(calls).toHaveLength(1);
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
    `#!/bin/sh\necho "$*" >> "${calls}"\n[ "$*" != "shell id -u" ] || { grep -q '^root$' "${calls}" && echo 0 || echo 2000; }\n`,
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
