import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * dev/android-smoke.sh's verdict after a shard's rerun alone: the release gate's quarantine rule
 * (dev/gate.sh), so a quarantined test red alone on the phone doesn't gate (xwDCAq4O: release
 * 0.662.0 stopped on path-phone-one, quarantined since IkdPATd9). The logs are as run 8238's.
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
    expect(out[0]).toBe(
      `QUARANTINED (red, but doesn't gate; https://app.ensydo.com/t/IkdPATd9): ${id(one)}`,
    );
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
