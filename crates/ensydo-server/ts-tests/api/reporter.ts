/**
 * The API suite's summary: its pass share, and which of the server's routes it called (the
 * routes are the Rust server's, crates/ensydo-server/src). Printed, and written to the job
 * summary on GitHub (GITHUB_STEP_SUMMARY).
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Reporter, TestModule } from 'vitest/node';

/** Every route of the server, as `METHOD /path/:param`: the `.route("METHOD /path", …)` calls in
 * crates/ensydo-server/src. */
export function serverRoutes(): string[] {
  const src = new URL('../../src/', import.meta.url).pathname;
  const routes = new Set<string>();
  for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!f.endsWith('.rs')) continue;
    for (const m of readFileSync(join(src, f), 'utf8').matchAll(/\.route\(\s*"([A-Z]+ \/[^"]*)"/g))
      routes.add(m[1]!);
  }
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
      '## API suite',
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
