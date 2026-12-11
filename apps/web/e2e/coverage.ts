/**
 * E2E_COVERAGE=<dir>: the e2e run's Chromium V8 coverage of the app's own scripts (YAwGJYyg), for
 * measuring what the suite exercises beside the unit tests (dev/coverage-report.ts merges both)
 * and for the map of which spec runs which source lines (dev/coverage-map.ts, read by
 * dev/affected-specs; xjH8XCEM).
 * Opt-in only, never in the release gates: it needs a build with source maps (Dockerfile
 * `--build-arg SOURCEMAP=1`, dev-check's `e2e-coverage` check) and slows the pages a little.
 *
 * Every page of a context the helpers' `test` makes records block coverage until it or its context
 * closes; each worker ORs the covered bytes per script (by path, so both app origins count) and
 * writes them, with the script and its source map, to <dir> when it ends. Per spec file it also
 * keeps the bytes that ran inside a function (`specs`: a module's top-level code runs for every
 * page that loads it, so it says nothing about the spec; `top` marks it once per script) and the
 * API requests its pages made (requests-*.json, for the server's routes). A context counts for the
 * spec of the test that opened it (tests run one at a time in a worker). Service and web workers
 * aren't recorded (Playwright's coverage is per page).
 */
import { test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { drainSites, recordSites, siteRecords } from './sites';

export const COVERAGE_DIR = process.env.E2E_COVERAGE || '';

type Range = { startOffset: number; endOffset: number; count: number };
type Fn = { ranges: Range[] };
type Entry = { url: string; source?: string; functions: Fn[] };

/**
 * A script's covered bytes so far, with what's needed to map them to the sources, and its
 * functions' ranges ("start:end"; every page's report adds those V8 hadn't compiled before).
 */
type Script = {
  source: string;
  covered: Uint8Array;
  map?: string;
  top?: Uint8Array;
  fns: Set<string>;
};

/**
 * The bytes of `source` that ran: V8's ranges nest (a function, its blocks), the innermost
 * range's count holds, so they're painted outermost first.
 */
export function coveredBytes(length: number, functions: Fn[]): Uint8Array {
  const ranges = functions
    .flatMap((f) => f.ranges)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const out = new Uint8Array(length);
  for (const r of ranges)
    out.fill(r.count > 0 ? 1 : 0, r.startOffset, Math.min(r.endOffset, length));
  return out;
}

/** The script's own top-level function: its first range spans the whole source. */
const isTop = (f: Fn, length: number) =>
  f.ranges[0]?.startOffset === 0 && f.ranges[0].endOffset >= length - 1;

/** The bytes that ran inside a function, not in the module's top-level code. */
export function functionBytes(length: number, functions: Fn[]): Uint8Array {
  return coveredBytes(
    length,
    functions.filter((f) => !isTop(f, length)),
  );
}

/** The module's top-level code: every byte outside the functions it declares. */
export function topBytes(length: number, functions: Fn[]): Uint8Array {
  const out = new Uint8Array(length).fill(1);
  for (const f of functions) {
    const r = f.ranges[0];
    if (r && !isTop(f, length)) out.fill(0, r.startOffset, Math.min(r.endOffset, length));
  }
  return out;
}

/** Run-length pairs [start, end) of the set bytes: the worker's file stays small. */
export function intervals(bytes: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= bytes.length; i++) {
    const set = i < bytes.length && bytes[i] === 1;
    if (set && start < 0) start = i;
    else if (!set && start >= 0) {
      out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

/** One bit per byte: a worker keeps a script's bytes for each spec it ran. */
const bits = (length: number) => new Uint8Array((length + 7) >> 3);
const orInto = (dst: Uint8Array, bytes: Uint8Array) => {
  for (let i = 0; i < bytes.length; i++) if (bytes[i]) dst[i >> 3]! |= 1 << (i & 7);
};
export const unpack = (b: Uint8Array, length: number) => {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = (b[i >> 3]! >> (i & 7)) & 1;
  return out;
};

/**
 * An API request as `METHOD /api/path`, its IDs and other non-word segments as `:x` (the
 * routes' parameters), so a spec's list stays short.
 */
export function apiRequest(method: string, url: string): string | undefined {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return undefined;
  }
  if (!path.startsWith('/api/')) return undefined;
  const parts = path.split('/').map((p, i) => (i < 2 || /^[a-z][a-z-]*$/.test(p) ? p : ':x'));
  return `${method} ${parts.join('/')}`;
}

const scripts = new Map<string, Script>();
/** Per spec (relative to the test dir): per script path, the bytes that ran in a function. */
const specs = new Map<string, Map<string, Uint8Array>>();
const requests = new Map<string, Set<string>>();
const pending = new Set<Promise<unknown>>();

/** The app's own bundled scripts only: /_app/… on any origin, no extensions or data: URLs. */
const own = (url: string) => /^https?:\/\/[^/]+\/_app\/.+\.js$/.test(url);

/** The running test's spec file, relative to the test dir; '' outside a test. */
function currentSpec(): string {
  try {
    const info = test.info();
    return relative(info.project.testDir, info.file).split('\\').join('/');
  } catch {
    return '';
  }
}

async function add(entries: Entry[], spec: string): Promise<void> {
  let mine = specs.get(spec);
  if (!mine) specs.set(spec, (mine = new Map()));
  for (const e of entries) {
    if (!own(e.url) || e.source === undefined) continue;
    const path = new URL(e.url).pathname;
    let s = scripts.get(path);
    if (!s) {
      s = { source: e.source, covered: new Uint8Array(e.source.length), fns: new Set() };
      scripts.set(path, s);
      const map = await fetch(`${e.url}.map`)
        .then((r) => (r.ok ? r.text() : undefined))
        .catch(() => undefined);
      s.map = map;
    }
    const n = s.source.length;
    const c = coveredBytes(n, e.functions);
    for (let i = 0; i < c.length; i++) if (c[i]) s.covered[i] = 1;
    s.top ??= topBytes(n, e.functions);
    for (const f of e.functions) {
      const r = f.ranges[0];
      if (r && !isTop(f, n)) s.fns.add(`${r.startOffset}:${r.endOffset}`);
    }
    let b = mine.get(path);
    if (!b) mine.set(path, (b = bits(n)));
    orInto(b, functionBytes(n, e.functions));
  }
}

function track<T>(p: Promise<T>): Promise<T> {
  pending.add(p);
  p.finally(() => pending.delete(p)).catch(() => {});
  return p;
}

const recording = new WeakMap<Page, string>();

function startPage(page: Page, spec: string): void {
  recording.set(page, spec);
  track(page.coverage.startJSCoverage({ resetOnNavigation: false }).catch(() => {}));
}

async function stopPage(page: Page): Promise<void> {
  const spec = recording.get(page);
  if (spec === undefined || page.isClosed()) return;
  recording.delete(page);
  await drainSites(page);
  const entries = await page.coverage.stopJSCoverage().catch(() => [] as Entry[]);
  await track(add(entries, spec));
}

/**
 * Records every page of `ctx` (one opened later too) until it or the context closes, and the
 * element sites they render and the spec looks at (e2e/sites.ts).
 */
export async function recordCoverage(ctx: BrowserContext): Promise<void> {
  if (!COVERAGE_DIR) return;
  const spec = currentSpec();
  await recordSites(ctx, spec);
  let asked = requests.get(spec);
  if (!asked) requests.set(spec, (asked = new Set()));
  ctx.on('request', (r) => {
    const a = apiRequest(r.method(), r.url());
    if (a) asked.add(a);
  });
  for (const p of ctx.pages()) startPage(p, spec);
  ctx.on('page', (p) => startPage(p, spec));
  const closeContext = ctx.close.bind(ctx);
  ctx.close = async (...args) => {
    await Promise.all(ctx.pages().map(stopPage));
    return closeContext(...args);
  };
  ctx.on('page', (page) => {
    const closePage = page.close.bind(page);
    page.close = async (...args) => {
      await stopPage(page);
      return closePage(...args);
    };
  });
}

/**
 * The worker's coverage to <dir>/worker-<worker>-<pid>.json when the worker ends: per script its
 * path, source, map, `covered` (all specs together), `top` and `specs` ([start, end) byte ranges);
 * `fns` (its functions' ranges); the API requests per spec to requests-<worker>-<pid>.json, the
 * element sites per spec (e2e/sites.ts) to sites-<worker>-<pid>.json.
 */
export async function writeCoverage(worker: number): Promise<void> {
  if (!COVERAGE_DIR) return;
  await Promise.all(pending);
  mkdirSync(COVERAGE_DIR, { recursive: true });
  const out = [...scripts].map(([path, s]) => ({
    path,
    source: s.source,
    map: s.map,
    covered: intervals(s.covered),
    top: s.top ? intervals(s.top) : [],
    fns: [...s.fns].map((r) => r.split(':').map(Number)),
    specs: Object.fromEntries(
      [...specs].flatMap(([spec, m]) => {
        const b = m.get(path);
        return b ? [[spec, intervals(unpack(b, s.source.length))]] : [];
      }),
    ),
  }));
  const id = `${worker}-${process.pid}`;
  writeFileSync(join(COVERAGE_DIR, `worker-${id}.json`), JSON.stringify(out));
  const sites = await siteRecords();
  if (sites) writeFileSync(join(COVERAGE_DIR, `sites-${id}.json`), JSON.stringify(sites));
  writeFileSync(
    join(COVERAGE_DIR, `requests-${id}.json`),
    JSON.stringify(Object.fromEntries([...requests].map(([spec, r]) => [spec, [...r].sort()]))),
  );
}
