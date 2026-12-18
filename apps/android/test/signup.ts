/**
 * `ensydo signup` against the e2e server, for the device tests (app-link-back.ts, reliability.ts).
 * A server with email asks for the address's code first (nLGOWYoo): the e2e server sends its
 * emails to its Mailpit (dev/e2e-server.sh), and the code from there goes in on stdin.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The newest sign-up code the e2e server on `port` mailed to `to`, if any: from its Mailpit
 * (dev/e2e-server.sh: the web API on 8025 + 10·n, the app on 8790 + 10·n), or E2E_MAILPIT_URL.
 */
export async function mailedCode(port: number, to: string): Promise<string | undefined> {
  const mailpit = process.env.E2E_MAILPIT_URL ?? `http://127.0.0.1:${port - 765}`;
  try {
    const res = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const list = (await res.json()) as { messages: { Subject: string }[] };
    // Newest first.
    for (const m of list.messages) {
      const code = /^(\d{6}) /.exec(m.Subject)?.[1];
      if (code) return code;
    }
  } catch {
    // Mailpit not up yet
  }
  return undefined;
}

export async function signup(o: {
  repo: string;
  port: number;
  /** The CLI's ENSYDO_HOME for this user */
  home: string;
  password: string;
  email: string;
  env?: NodeJS.ProcessEnv;
}) {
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
    code = await mailedCode(o.port, o.email);
  }
  if (!code) {
    child.kill();
    throw new Error(`no sign-up code mailed to ${o.email}`);
  }
  child.stdin!.end(code + '\n');
  if ((await exited) !== 0) throw new Error(`ensydo signup ${o.email} failed`);
}
