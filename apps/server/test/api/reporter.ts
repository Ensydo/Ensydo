/**
 * The API suite's summary: its pass share, and which of the server's routes it called (the
 * routes are the TS server's, the API every server must serve). Printed, and written to the job
 * summary on GitHub (GITHUB_STEP_SUMMARY).
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Reporter, TestModule } from 'vitest/node';
import { createApp } from '../../src/app';
import type { Config } from '../../src/config';
import { parseDataKey } from '../../src/data-key';
import { connect } from '../../src/db';

/** A config with every optional part on, so that each part's routes are there */
const routesConfig: Config = {
  databaseUrl: 'postgres://none@127.0.0.1:1/none',
  dataKey: parseDataKey(Buffer.alloc(32, 7).toString('base64')),
  appUrl: new URL('http://app.test'),
  vapidSubject: 'mailto:ensydo@app.test',
  passwordSignup: 'open',
  host: '127.0.0.1',
  port: 0,
  staticDir: undefined,
  mail: { transport: 'smtp://mail.test', from: 'ensydo <ensydo@app.test>' },
  emailsVerified: false,
  userDiscovery: 'on',
  migrateOnStart: false,
  operator: {},
  telemetry: undefined,
  usageStats: true,
  calendarAllowHosts: [],
  androidCertFingerprints: [],
  appLinkLogin: false,
  androidPlay: false,
  androidReleases: undefined,
  passkeyOrigins: [],
  fcm: undefined,
  billing: undefined,
  donate: undefined,
  feedback: true,
  models: {},
  files: { dir: '/nonexistent', maxFileBytes: 1, quotaBytes: 1 },
};

/** Every route of the TS server, as `METHOD /path/:param` */
export function serverRoutes(): string[] {
  // Never connects: nothing here queries.
  const sql = connect('postgres://none@127.0.0.1:1/none');
  const app = createApp({ config: routesConfig, sql });
  const routes = new Set<string>();
  for (const r of app.routes) if (r.method !== 'ALL') routes.add(`${r.method} ${r.path}`);
  return [...routes];
}

/** A Hono path pattern as a RegExp (`:id`, `:file{re}`) */
export function routeRegExp(path: string): RegExp {
  let re = '';
  for (let i = 0; i < path.length;) {
    const param = /^:\w+(\{)?/.exec(path.slice(i));
    if (!param) {
      re += path[i]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i++;
      continue;
    }
    i += param[0].length;
    if (!param[1]) {
      re += '[^/]+';
      continue;
    }
    // A custom pattern runs to its matching brace.
    let depth = 1;
    let inner = '';
    for (; i < path.length && depth; i++) {
      const ch = path[i]!;
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      if (depth) inner += ch;
    }
    re += `(?:${inner})`;
  }
  return new RegExp(`^${re}$`);
}

/** The routes `hits` (`METHOD /path` lines) reached, and the ones they didn't */
export function coverage(routes: string[], hits: Iterable<string>) {
  const matchers = routes.map((r) => {
    const [method, path] = r.split(' ') as [string, string];
    return { route: r, method, re: routeRegExp(path) };
  });
  const covered = new Set<string>();
  for (const hit of hits) {
    const [method, path] = hit.split(' ') as [string, string];
    // HEAD is served by GET.
    const m = method === 'HEAD' ? 'GET' : method;
    for (const r of matchers) if (r.method === m && r.re.test(path)) covered.add(r.route);
  }
  return { covered, missing: routes.filter((r) => !covered.has(r)) };
}

export default class ApiReporter implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>) {
    const counts = { passed: 0, failed: 0, skipped: 0 };
    for (const m of modules)
      for (const t of m.children.allTests()) {
        const state = t.result().state;
        if (state === 'passed') counts.passed++;
        else if (state === 'failed') counts.failed++;
        else counts.skipped++;
      }
    const run = counts.passed + counts.failed;
    const share = run ? (100 * counts.passed) / run : 0;

    const dir = process.env.API_HITS_DIR;
    const hits = new Set<string>();
    if (dir && existsSync(dir)) {
      for (const f of readdirSync(dir))
        for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) if (line) hits.add(line);
      rmSync(dir, { recursive: true, force: true });
    }
    const routes = serverRoutes();
    const { covered, missing } = coverage(routes, hits);

    const lines = [
      // API_SERVER: which server ran (api.yml runs the TS and the Rust one side by side).
      `## API suite${process.env.API_SERVER ? `: ${process.env.API_SERVER}` : ''}`,
      '',
      `Passed ${counts.passed} of ${run} tests (${share.toFixed(1)} %)` +
        (counts.skipped ? `, ${counts.skipped} skipped` : '') +
        `, against ${process.env.API_BASE_URL ?? '?'}.`,
      '',
      `Routes called: ${covered.size} of ${routes.length}.`,
      '',
      '<details><summary>Routes no test calls</summary>',
      '',
      ...missing.map((r) => `- \`${r}\``),
      '',
      '</details>',
      '',
    ];
    console.log(`\n${lines.join('\n')}`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) appendFileSync(summary, `${lines.join('\n')}\n`);
  }
}
