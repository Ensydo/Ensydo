import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The emulator's download in apps/android/native/smoke/lib.sh, with an sdkmanager that breaks off.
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
