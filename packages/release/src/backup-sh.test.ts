import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** deploy/backup.sh's start, with a stand-in pg_dump that fails its first `fails` calls. */
const script = new URL('../../../deploy/backup.sh', import.meta.url).pathname;

function start(fails: number, tries: number) {
  const root = mkdtempSync(join(tmpdir(), 'backup-sh-'));
  const bin = join(root, 'bin');
  const dir = join(root, 'backups');
  mkdirSync(bin);
  mkdirSync(dir);
  const calls = join(root, 'calls');
  writeFileSync(calls, '');
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // As right after the backup container was recreated, before the database answers.
  tool(
    'pg_dump',
    `echo x >> '${calls}'
if [ "$(wc -l < '${calls}')" -le ${fails} ]; then
  echo 'pg_dump: error: connection to server at "ensydo-pg" failed: Host is unreachable' >&2; exit 1
fi
for a; do case "$a" in --file=*) echo dump > "\${a#--file=}" ;; esac; done`,
  );
  // The 10 s between tries pass at once; the 5 min of the daily loop don't.
  tool('sleep', `[ "$1" = 10 ] && exit 0; exec /bin/sleep "$@"`);
  const ok = join(root, 'ok');
  const child = spawn('sh', [script], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      ENSYDO_BACKUP_DIR: dir,
      ENSYDO_BACKUP_FILES: join(root, 'no-files'),
      ENSYDO_BACKUP_OK: ok,
      ENSYDO_BACKUP_START_TRIES: String(tries),
    },
    stdio: 'ignore',
  });
  const exited = new Promise<number | null>((res) => child.on('exit', (code) => res(code)));
  return { child, exited, ok, dir };
}

async function until(test: () => boolean, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (test()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

describe('backup.sh at its start', () => {
  it('tries the dump again while the database is unreachable, then turns healthy', async () => {
    const run = start(3, 30);
    try {
      expect(await until(() => existsSync(run.ok))).toBe(true);
      expect(readdirSync(run.dir).filter((f) => f.endsWith('-before-start.dump'))).toHaveLength(1);
    } finally {
      run.child.kill();
    }
  });

  it('exits when the dump keeps failing, so the server never starts without one', async () => {
    const run = start(99, 3);
    expect(await run.exited).toBe(1);
    expect(existsSync(run.ok)).toBe(false);
  });
});
