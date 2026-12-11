// The TEST_INSTANCE lease (dev/test-lease.ts, GY6USuFI): two runs on one instance can't happen,
// `auto` hands parallel runs distinct instances. Each run here is its own process, as the lease
// is per process; they lock in a folder of their own, not the box's.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'ensydo-lease-'));
let lockDir = dir;
const tsx = join(import.meta.dirname, '../node_modules/.bin/tsx');
const lease = join(import.meta.dirname, '../dev/test-instance.ts');

// Leases, prints `leased <n> pid <pid>`, then holds the lease until its stdin closes. With `spawn`, also
// starts a child of its own (as Playwright starts its workers and the e2e server) that prints
// `child <n>` from the inherited lease.
const HOLD = `
const { TEST_INSTANCE } = await import(${JSON.stringify(lease)});
console.log('leased ' + TEST_INSTANCE + ' pid ' + process.pid);
if (process.argv.includes('spawn')) {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(${JSON.stringify(tsx)}, ['-e',
    "import(" + JSON.stringify(${JSON.stringify(lease)}) + ").then(m => console.log('child ' + m.TEST_INSTANCE))"]);
  process.stdout.write(out);
}
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
`;

type Done = { code: number | null; stdout: string; stderr: string };
type Run = {
  proc: ChildProcess;
  stdout: string;
  stderr: string;
  exited: boolean;
  out: Promise<Done>;
};
const runs: Run[] = [];

function run(instance: string, ...args: string[]): Run {
  return runWith(instance, {}, ...args);
}

function runWith(instance: string, extra: NodeJS.ProcessEnv, ...args: string[]): Run {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TEST_INSTANCE: instance,
    ENSYDO_TEST_LOCK_DIR: lockDir,
  };
  delete env.ENSYDO_TEST_LEASE; // this vitest run's own lease
  Object.assign(env, extra);
  const proc = spawn(tsx, ['--input-type=module', '-e', HOLD, '--', ...args], {
    env,
    cwd: tmpdir(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const r: Run = { proc, stdout: '', stderr: '', exited: false, out: undefined! };
  proc.stdout!.on('data', (d) => (r.stdout += d));
  proc.stderr!.on('data', (d) => (r.stderr += d));
  r.out = new Promise<Done>((resolve) =>
    proc.on('close', (code) => {
      r.exited = true;
      resolve({ code, stdout: r.stdout, stderr: r.stderr });
    }),
  );
  runs.push(r);
  return r;
}

/** The instance the run printed (`leased <n>` by default) once it holds it; null if it exited. */
async function leased(r: Run, line = /leased (\d+)/) {
  for (;;) {
    const got = r.stdout.match(line);
    if (got) return Number(got[1]);
    if (r.exited) return null;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const pidOf = (r: Run) => Number(r.stdout.match(/pid (\d+)/)![1]);

const end = (r: Run) => {
  r.proc.stdin!.end();
  return r.out;
};

afterEach(async () => {
  lockDir = dir;
  await Promise.all(runs.splice(0).map(end));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('TEST_INSTANCE lease', () => {
  it('stops a second run on a leased instance at once, naming the holder', async () => {
    const first = run('41');
    expect(await leased(first)).toBe(41);

    const started = Date.now();
    const second = await run('41').out;
    expect(second.code).not.toBe(0);
    expect(second.stdout).not.toContain('leased');
    expect(second.stderr).toContain(
      `TEST_INSTANCE=41 is in use by another run (PID ${pidOf(first)}, cwd ${tmpdir()})`,
    );
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('frees the instance when its holder exits', async () => {
    const first = run('42');
    expect(await leased(first)).toBe(42);
    // The node process that holds the lock, not tsx's wrapper around it.
    process.kill(pidOf(first), 'SIGKILL');
    await first.out;
    expect(await leased(run('42'))).toBe(42);
  });

  it('hands parallel auto runs distinct free instances from 11, past dev/land’s 20–29', async () => {
    const taken = run('11');
    expect(await leased(taken)).toBe(11);
    const autos = Array.from({ length: 10 }, () => run('auto'));
    const got = await Promise.all(autos.map((r) => leased(r)));
    expect(new Set(got).size).toBe(10);
    expect(got.every((n) => n !== null && n >= 12 && !(n >= 20 && n <= 29))).toBe(true);
    expect([...got].sort((a, b) => a! - b!)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 30, 31]);
  });

  it("lets the holder's children use its instance", async () => {
    const r = run('auto', 'spawn');
    const n = await leased(r);
    expect(n).toBeGreaterThanOrEqual(11);
    expect(await leased(r, /child (\d+)/)).toBe(n);
  });

  it('refuses a value that is no instance', async () => {
    const r = await run('x1').out;
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain('TEST_INSTANCE=x1: a whole number ≥ 0, or auto');
  });

  it('runs unleased where it cannot lock, as in a CI container', async () => {
    lockDir = join(lease, 'locks'); // a folder inside a file: can't be made
    const r = run('43');
    expect(await leased(r)).toBe(43);
    expect(r.stderr).toContain('TEST_INSTANCE 43 not leased');
  });

  it('leases again when the lease it was handed is stale or for another instance', async () => {
    const holder = run('44');
    expect(await leased(holder)).toBe(44);
    const dead = runWith('44', { ENSYDO_TEST_LEASE: '44:999999999' });
    expect((await dead.out).stderr).toContain('TEST_INSTANCE=44 is in use by another run');
    const other = runWith('44', { ENSYDO_TEST_LEASE: `45:${pidOf(holder)}` });
    expect((await other.out).stderr).toContain('TEST_INSTANCE=44 is in use by another run');
  });

  it('takes no lease where the config is only read (knip)', async () => {
    const holder = run('47');
    expect(await leased(holder)).toBe(47);
    const reader = runWith('47', { ENSYDO_TEST_LEASE: 'none' });
    expect(await leased(reader)).toBe(47);
  });

  it("stops a child once its lease's holder is gone", async () => {
    const holder = run('46');
    expect(await leased(holder)).toBe(46);
    const child = runWith('46', { ENSYDO_TEST_LEASE: `46:${pidOf(holder)}` });
    expect(await leased(child)).toBe(46);
    process.kill(pidOf(holder), 'SIGKILL');
    const done = await child.out;
    expect(done.code).toBe(1);
    expect(done.stderr).toContain('the run holding its lease');
  });
});
