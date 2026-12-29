import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// dev/mem-limit.sh inside its limit, with a made-up cgroup: what it says and the code it ends with
// (xDzlhfj8). The limit itself is the kernel's.

const SCRIPT = fileURLToPath(new URL('../../../dev/mem-limit.sh', import.meta.url));

function inside(command: string[], killed: number) {
  const dir = mkdtempSync(join(tmpdir(), 'mem-limit-'));
  writeFileSync(join(dir, 'memory.events'), `low 0\nmax 9\noom ${killed}\noom_kill ${killed}\n`);
  writeFileSync(join(dir, 'memory.stat'), `anon ${300 * 1048576}\nfile 5\n`);
  // Its processes are killed once something was: never this test's own then.
  writeFileSync(join(dir, 'cgroup.procs'), killed ? '' : `${process.pid}\n`);
  const r = spawnSync(SCRIPT, command, {
    encoding: 'utf8',
    env: { ...process.env, MEM_LIMIT_INSIDE: '1', MEM_LIMIT_MB: '1000', MEM_LIMIT_CGROUP: dir },
  });
  return { code: r.status, out: r.stdout };
}

describe('dev/mem-limit.sh', () => {
  it("passes the command's code and arguments on, and says what it used", () => {
    const ok = inside(['sh', '-c', 'echo "$1"; sleep 2.5', 'x', 'two words'], 0);
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/^two words$/m);
    expect(ok.out).toMatch(/^mem-limit: at most 300 MB \(.+ \d+\) of 1000 MB$/m);
    expect(ok.out).not.toContain('::error::');
    expect(inside(['sh', '-c', 'exit 3'], 0).code).toBe(3);
  });

  it('names a kill as the cause, and is red even when the command passed', () => {
    const red = inside(['sh', '-c', 'exit 1'], 2);
    expect(red.code).toBe(1);
    expect(red.out).toMatch(
      /^::error::Out of memory: 2 process\(es\) killed at the limit of 1000/m,
    );
    expect(inside(['true'], 1).code).toBe(137);
  });

  it('ends the rest once something was killed, and says it once', () => {
    const wait = 'echo $$ >"$MEM_LIMIT_CGROUP/cgroup.procs"; exec sleep 60';
    const started = Date.now();
    const red = inside(['sh', '-c', wait], 1);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(red.code).toBe(137);
    expect(red.out.match(/::error::/g)).toHaveLength(1);
  });

  it('keeps the environment although sudo drops it, as on GitHub (sudo-rs)', () => {
    const bin = mkdtempSync(join(tmpdir(), 'mem-limit-bin-'));
    const stub = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    stub('sudo', `shift; exec env -i PATH="$PATH" SUDO_USER=x "$@"`);
    stub(
      'systemd-run',
      `echo "$*" >> ${bin}/calls; while [[ $1 == -* ]]; do [[ $1 == -p ]] && shift; shift; done; exec "$@"`,
    );
    const show = 'echo "[$JAVA_HOME] [$ODD] [$SUDO_USER] [$MEM_LIMIT_ENV]"; exit 4';
    const r = spawnSync(SCRIPT, ['sh', '-c', show], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        JAVA_HOME: '/opt/java 21',
        ODD: `a "quoted" $HOME 'line'\nand another`,
      },
    });
    expect(r.stdout).toContain(`[/opt/java 21] [a "quoted" $HOME 'line'\nand another] [] []`);
    expect(r.stdout).not.toContain('without a limit');
    expect(r.status).toBe(4);
    // Without it systemd stops the script too, before it says why.
    expect(readFileSync(join(bin, 'calls'), 'utf8')).toContain('-p OOMPolicy=continue ');
  });
});
