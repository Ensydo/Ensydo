/**
 * `ensydo signup` against the e2e server, for the device tests (app-link-back.ts, reliability.ts).
 * A server with email asks for the address's code first (nLGOWYoo): the e2e server writes its
 * emails to a file (apps/server/dev/e2e-server.ts), and the code from there goes in on stdin.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function signup(o: {
  repo: string;
  port: number;
  /** The CLI's ENSYDO_HOME for this user */
  home: string;
  password: string;
  email: string;
  env?: NodeJS.ProcessEnv;
}) {
  const mailFile = join(tmpdir(), `ensydo-e2e-mail-${o.port}.jsonl`);
  const child = spawn(
    'pnpm',
    [
      '--silent',
      '-C',
      join(o.repo, 'apps/cli'),
      'exec',
      'tsx',
      'src/main.ts',
      'signup',
      `http://127.0.0.1:${o.port}`,
      o.email,
    ],
    {
      env: { ...process.env, ...o.env, ENSYDO_HOME: o.home, ENSYDO_PASSWORD: o.password },
      stdio: ['pipe', 'inherit', 'inherit'],
    },
  );
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
  let code: string | undefined;
  for (let i = 0; i < 60 && !code; i++) {
    await sleep(500);
    const mails = existsSync(mailFile) ? readFileSync(mailFile, 'utf8').trim().split('\n') : [];
    for (const line of mails) {
      let m: { to: string; subject: string } | null = null;
      try {
        m = JSON.parse(line) as { to: string; subject: string };
      } catch {
        // empty, or still being written
      }
      if (m?.to === o.email) code = /^(\d{6}) /.exec(m.subject)?.[1] ?? code;
    }
  }
  if (!code) {
    child.kill();
    throw new Error(`no sign-up code mailed to ${o.email}`);
  }
  child.stdin!.end(code + '\n');
  if ((await exited) !== 0) throw new Error(`ensydo signup ${o.email} failed`);
}
