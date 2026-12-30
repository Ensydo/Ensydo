import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * dev/android-smoke.sh's verdict after a shard's rerun alone: the release gate's quarantine rule
 * (dev/gate.sh), so a quarantined test red alone on the phone doesn't gate (xwDCAq4O: release
 * 0.662.0 stopped on path-phone-one, quarantined since IkdPATd9). The logs are shaped like a real run's.
 */
const script = new URL('../../../dev/android-smoke.sh', import.meta.url).pathname;
const one = 'e2e-motion/card-frames.spec.ts:124:3 › frames path-phone-one';
const other = 'e2e-motion/card-frames.spec.ts:124:3 › frames phone-menus';
const line = (t: string) => `    ${t} ${'─'.repeat(30)}`;
// The first pass after the emulator crashed: what's left on a fresh one.
const first = (...t: string[]) =>
  `Running 4 tests using 1 worker\n\n  ✘  1 ${t[0]} (1.2m)\n\n  ${t.length} failed\n${t.map(line).join('\n')}\n  3 passed (4.5m)\n--- the phone's link during the pass (watch-1.log):\n`;
// The rerun alone: nothing passed, so no `passed` line.
const rerun = (...t: string[]) =>
  `Running ${t.length} test using 1 worker\n\n  ✘  1 ${t[0]} (1.9m)\n\n  ${t.length} failed\n${t.map(line).join('\n')}\n--- the phone's link during the pass (rewatch-1.log):\n`;

function verdict(rc: number, full: string, again: string, quarantined: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'android-smoke-'));
  writeFileSync(join(dir, 'run-1.log'), full);
  writeFileSync(join(dir, 'rerun-1.log'), again);
  const list = quarantined.map((test) => ({
    test,
    task: 'IkdPATd9',
    since: '2026-11-16',
    runs: [1, 2],
  }));
  writeFileSync(join(dir, 'quarantine.json'), JSON.stringify(list));
  const r = spawnSync(
    'bash',
    [
      '-c',
      `source "$1" && cd "$2" && QUARANTINED=0 && verdict ${rc} run-1.log rerun-1.log && echo "VERDICT=$VERDICT QUARANTINED=$QUARANTINED VFLAKY=$VFLAKY"`,
      'test',
      script,
      dir,
    ],
    { encoding: 'utf8', env: { ...process.env, GATE_QUARANTINE: join(dir, 'quarantine.json') } },
  );
  expect(r.stderr).toBe('');
  return r.stdout.trim().split('\n');
}

const id = (t: string) => t.replace(/:\d+:\d+ › /, ' › ');

describe('android-smoke.sh verdict', () => {
  it("a quarantined test red alone doesn't gate, and is counted", () => {
    const out = verdict(1, first(one), rerun(one), [id(one)]);
    expect(out.at(-1)).toBe('VERDICT=0 QUARANTINED=1 VFLAKY=0');
    expect(out[0]).toBe(`QUARANTINED (red, but doesn't gate; task IkdPATd9): ${id(one)}`);
  });

  it('counts what passed alone as flaky when the rest is quarantined', () => {
    expect(verdict(1, first(one, other), rerun(one), [id(one)]).at(-1)).toBe(
      'VERDICT=0 QUARANTINED=1 VFLAKY=1',
    );
  });

  it('a test red alone outside the quarantine stays red', () => {
    expect(verdict(1, first(one, other), rerun(one, other), [id(one)]).at(-1)).toBe(
      'VERDICT=1 QUARANTINED=1 VFLAKY=0',
    );
    expect(verdict(1, first(one), rerun(one), []).at(-1)).toBe('VERDICT=1 QUARANTINED=0 VFLAKY=0');
  });

  it('a rerun without a summary (it broke off) stays red', () => {
    const out = verdict(1, first(one), 'no way to the app after 10 tries:\n', [id(one)]);
    expect(out.at(-1)).toBe('VERDICT=1 QUARANTINED=0 VFLAKY=0');
  });
});

/**
 * boot() on a phone whose launcher stopped responding during the boot: its dialog stays until the
 * launcher is stopped, and what's up when the snapshot is saved is in every boot from it (Et2q7WQj).
 */
describe('android-smoke.sh boot', () => {
  /** `busy`: for how many 5 s the phone is still at work after the install */
  function boot(dialog: string, busy = 0) {
    const dir = mkdtempSync(join(tmpdir(), 'android-smoke-'));
    writeFileSync(join(dir, 'dialog'), dialog);
    // A phone that writes down what it's asked; `am force-stop` closes the app's dialog.
    const phone = `
      adb() {
        shift 2
        echo "$*" >> calls
        case "$*" in
          'shell dumpsys window windows') cat dialog ;;
          'shell am force-stop '*) grep -q ": $4}" dialog && : > dialog ;;
          'shell cat /proc/stat') echo "cpu  $((100 + WORK)) 0 0 $((100 + REST)) 0 0 0 0 0 0" ;;
          'emu avd snapshot save ready') cp dialog saved; echo OK ;;
        esac
        return 0
      }
      boot_once() { LOADED=; }
      # 5 s on four cores, all at work or one.
      sleep() {
        [ "$1" = 5 ] || return 0
        echo >> slept
        if [ "$(wc -l < slept)" -le ${busy} ]; then WORK=$((WORK + 2000)); else WORK=$((WORK + 500)) REST=$((REST + 1500)); fi
      }
      WORK=0 REST=0`;
    const r = spawnSync(
      'bash',
      [
        '-c',
        `source "$1" && cd "$2" && ${phone}
BROWSER=com.brave.browser APK=x.apk; boot`,
        'test',
        script,
        dir,
      ],
      { encoding: 'utf8' },
    );
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const read = (f: string) => readFileSync(join(dir, f), 'utf8');
    return {
      out: r.stdout,
      saved: read('saved'),
      calls: read('calls').trim().split('\n'),
      slept: read('slept').length,
    };
  }
  const anr =
    '  Window #3 Window{5e5022c u0 Application Not Responding: com.google.android.apps.nexuslauncher}:\n';

  it('saves no system dialog with the snapshot', () => {
    const { out, saved } = boot(anr);
    expect(saved).toBe('');
    expect(out).toContain('a system dialog about com.google.android.apps.nexuslauncher was up');
  });

  it('turns the dialogs off before the install, and stops no app without one', () => {
    const { calls } = boot('  Window #3 Window{9468a76 u0 com.brave.browser/Main}:\n');
    const at = (c: string) => calls.findIndex((l) => l.startsWith(c));
    expect(at('shell settings put global hide_error_dialogs 1')).toBeGreaterThanOrEqual(0);
    expect(at('shell settings put global hide_error_dialogs 1')).toBeLessThan(at('install'));
    expect(at('shell am force-stop')).toBe(-1);
  });

  // Booted, but still starting up for 25-45 s more: the first page load ran into its time limit.
  it('saves the snapshot only once the phone has come to rest', () => {
    const { out, calls, slept } = boot('', 7);
    expect(out).toMatch(/the phone came to rest in \d+ s \(idle %:( 0){7} 75 75\)/);
    expect(slept).toBe(9);
    expect(calls.lastIndexOf('shell cat /proc/stat')).toBeLessThan(
      calls.indexOf('emu avd snapshot save ready'),
    );
  });

  it('goes on with a phone that never comes to rest, and says so', () => {
    const { out, slept } = boot('', 1000);
    expect(out).toContain("the phone didn't come to rest");
    expect(out).toContain('saved the snapshot ready');
    expect(slept).toBe(36);
  });
});

/** The rerun empties Playwright's folder, and with it went what a flaky test had left (AGvzrtMO). */
describe('android-smoke.sh keep', () => {
  function keep(phone: string) {
    const dir = mkdtempSync(join(tmpdir(), 'android-smoke-'));
    mkdirSync(join(dir, 'motion-results/.playwright/one'), { recursive: true });
    const context = join(dir, 'motion-results/.playwright/one/error-context.md');
    writeFileSync(context, 'first');
    const adb = `adb() { case "$*" in *get-state) echo ${phone} ;; *logcat*) echo the log ;; esac; }
      timeout() { shift; "$@"; }`;
    const again = `rm -r motion-results/.playwright/one; mkdir motion-results/.playwright/one; echo second > motion-results/.playwright/one/error-context.md`;
    const r = spawnSync(
      'bash',
      [
        '-c',
        `source "$1" && cd "$2" && ${adb}; keep watch-4; ${again}; keep watch-4`,
        'test',
        script,
        dir,
      ],
      { encoding: 'utf8' },
    );
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    return join(dir, 'motion-results/failed');
  }

  it("keeps each failed run's results and the phone's log", () => {
    const kept = keep('device');
    const read = (f: string) => readFileSync(join(kept, f), 'utf8').trim();
    expect(read('watch-4/playwright/one/error-context.md')).toBe('first');
    expect(read('watch-4-2/playwright/one/error-context.md')).toBe('second');
    expect(read('watch-4/logcat.txt')).toBe('the log');
  });

  it("doesn't ask a phone that's gone for its log", () => {
    const kept = keep('offline');
    expect(existsSync(join(kept, 'watch-4/playwright/one/error-context.md'))).toBe(true);
    expect(existsSync(join(kept, 'watch-4/logcat.txt'))).toBe(false);
  });
});
