/**
 * Shows this worktree's web app as a lab: builds it and publishes the build with the `lab`
 * command on PATH (a static HTTPS host for previews, not part of this repo; a vite dev server on
 * a LAN address is no secure context).
 *
 *   pnpm lab <name> [--api <port|url>] [--accounts kai,mara] [--no-build]
 *
 * Publish again to update: open pages pick the new version up within seconds and reload (built
 * with VITE_LAB, lib/update.ts). Without --api, /api/* answers 404, so the app has no account:
 * labs under /dev/ that run on their own data work as they are. With --api, /api/* goes to a local server, e.g. an
 * e2e-server (`TEST_INSTANCE=<n>`, password signup; start it with
 * `E2E_ORIGINS=<the lab's origin>`, or it refuses the lab's writes). `lab ls` lists
 * labs, `lab rm <name>` removes one. --accounts: the e2e server's test accounts
 * (`<name>@example.test`, e2e/helpers.ts PASSWORD) get a one-tap login on the login screen, and
 * `?as=<name>` on any of the lab's links signs in as that one (components/app/auth/LabLogins.svelte).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { contentSecurityPolicy } from '../../server/src/static.ts';

const web = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const noBuild = args.includes('--no-build') && !!args.splice(args.indexOf('--no-build'), 1);
const api = flag('--api');
const accounts = flag('--accounts');
const name = args[0];
if (!name || args.length > 1 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name)) {
  console.error(
    'usage: pnpm lab <name> [--api <port|url>] [--accounts a,b] [--no-build]   (name: a-z, 0-9, -)',
  );
  process.exit(2);
}

const run = (cmd: string, cmdArgs: string[], env?: Record<string, string>) => {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: web,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};

if (!noBuild)
  run('pnpm', ['build'], { VITE_LAB: name, ...(accounts && { VITE_LAB_ACCOUNTS: accounts }) });

const build = join(web, 'build');
const indexHtml = readFileSync(join(build, 'index.html'), 'utf8');
// Like apps/server/src/static.ts, but framing by the lab itself is fine everywhere (the motion
// playground frames its stage).
const config = {
  // The service worker brings a new publish (VITE_LAB above), not the lab server's reload script.
  live_reload: false,
  headers: { 'X-Frame-Options': 'SAMEORIGIN' },
  html_headers: { 'Content-Security-Policy': contentSecurityPolicy(indexHtml, "'self'") },
  ...(api && { api: /^\d+$/.test(api) ? `http://127.0.0.1:${api}` : api }),
};
const dir = mkdtempSync(join(tmpdir(), 'lab-'));
try {
  writeFileSync(join(dir, 'lab.json'), JSON.stringify(config));
  run('lab', ['publish', name, build, '--config', join(dir, 'lab.json')]);
  if (accounts)
    console.log(
      `Signed in at once: the address above + ?as=${accounts.split(',').join(' / ?as=')}`,
    );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
