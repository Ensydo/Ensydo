import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ANDROID_INDEX, checkCsp, withCsp } from './csp';

// The shape of a built index.html (apps/web/build): charset first, the theme script and
// SvelteKit's boot script inline, the app's own files by src.
const INDEX = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Ensydo</title>
    <link rel="modulepreload" href="/_app/immutable/entry/start.js" />
    <script>
      (() => { document.documentElement.dataset.motion = 'full'; })();
    </script>
  </head>
  <body>
    <div style="display: contents">
      <script>
        {
          __sveltekit_x = { base: '' };
          Promise.all([import('/_app/immutable/entry/start.js')]).then(([kit]) => kit.start());
        }
      </script>
    </div>
    <script type="module" src="/_app/immutable/entry/app.js"></script>
  </body>
</html>
`;

/** The policy in a page's CSP meta, read without the code under test. */
function metaPolicy(html: string): string {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html);
  if (!m) throw new Error('no CSP meta');
  return m[1]!;
}

/** The hash sources the page's policy lets run. */
function policyHashes(html: string): string[] {
  return metaPolicy(html)
    .split('; ')
    .find((d) => d.startsWith('script-src '))!
    .split(' ')
    .filter((s) => s.startsWith("'sha256-"));
}

/** The sha256 sources of a page's inline scripts, split by hand. */
function inlineHashes(html: string): string[] {
  return html
    .split('<script>')
    .slice(1)
    .map((part) => part.slice(0, part.indexOf('</script>')))
    .map((text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);
}

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'csp-test-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the Android bundle’s CSP', () => {
  it('is the first element of <head>', () => {
    const html = withCsp(INDEX);
    const head = html.slice(html.indexOf('<head>') + '<head>'.length).trimStart();
    expect(head.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    // The charset still comes within the first 1024 bytes, where browsers look for it.
    expect(Buffer.from(html).indexOf('<meta charset')).toBeLessThan(1024);
  });

  it('lets exactly the page’s inline scripts run, by hash', () => {
    const html = withCsp(INDEX);
    const scriptSrc = metaPolicy(html)
      .split('; ')
      .find((d) => d.startsWith('script-src '))!;
    expect(policyHashes(html)).toHaveLength(2);
    expect(policyHashes(html)).toEqual(inlineHashes(html));
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it('is the desktop app’s policy without what a meta ignores', () => {
    const policy = metaPolicy(withCsp(INDEX));
    expect(policy).not.toContain('frame-ancestors');
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'none'");
    // A meta applies form-action, unlike frame-ancestors.
    expect(policy).toContain("form-action 'self'");
    // The user picks the server.
    expect(policy).toContain("connect-src 'self' https: http:");
  });

  it('refuses a page that has a CSP already or no <head>', () => {
    expect(() => withCsp(withCsp(INDEX))).toThrow();
    expect(() => withCsp('<!doctype html><title>x</title>')).toThrow();
  });

  it('is checked against the page’s scripts', () => {
    const html = withCsp(INDEX);
    expect(() => checkCsp(html)).not.toThrow();
    expect(() => checkCsp(INDEX)).toThrow(/no Content-Security-Policy/);
    expect(() => checkCsp(html.replace("'full'", "'reduced'"))).toThrow(/doesn’t match/);
  });

  // Three Node processes: Node itself, not npx (~0.3 s each, seconds on a busy runner: past
  // vitest's 5 s, ubNAW92x), and room for a busy host.
  it('is put into the APK’s copy after every cap copy and cap sync', { timeout: 30_000 }, () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.scripts['capacitor:copy:after']).toBe(`tsx scripts/csp.ts ${ANDROID_INDEX}`);
    // cap sync only logs a failed copy: its own hook fails the sync then.
    expect(pkg.scripts['capacitor:sync:after']).toBe(`tsx scripts/csp.ts --check ${ANDROID_INDEX}`);
    // What the hook runs, on a copy like the one cap copy leaves.
    const root = tmp();
    const index = join(root, 'index.html');
    writeFileSync(index, INDEX);
    // The hook's script under tsx, from apps/android (where tsx resolves), whatever vitest's cwd.
    const csp = new URL('./csp.ts', import.meta.url).pathname;
    const hook = (args: string[], o: { env?: NodeJS.ProcessEnv; stdio?: 'pipe' } = {}) =>
      execFileSync(process.execPath, ['--import', 'tsx', csp, ...args], {
        cwd: new URL('..', import.meta.url).pathname,
        ...o,
      });
    hook([index], { env: { ...process.env, CAPACITOR_PLATFORM_NAME: 'android' } });
    const html = readFileSync(index, 'utf8');
    expect(policyHashes(html)).toHaveLength(2);
    expect(policyHashes(html)).toEqual(inlineHashes(html));
    hook(['--check', index]);
    writeFileSync(index, INDEX);
    expect(() => hook(['--check', index], { stdio: 'pipe' })).toThrow();
  });
});
