/**
 * The e2e coverage map (xjH8XCEM): which spec files run which source lines, for
 * dev/affected-specs (packages/release src/affected.ts) to pick the specs a diff touches.
 *
 *   node dev/coverage-map.ts <e2e dir> <commit> <out.json.gz>
 *
 * <e2e dir>: an E2E_COVERAGE run of the whole suite (e2e/coverage.ts writes worker-*.json and
 * requests-*.json; dev-check's `e2e-coverage` check builds this map from them, and
 * .gitea/workflows/coverage-map.yaml publishes main's nightly). Paths are the repo's
 * (apps/web/src/…, packages/core/src/…, apps/web/e2e/x.spec.ts), lines 1-based. The format is
 * `CoverageMap` below; packages/release src/affected.ts reads it (its own copy of the type: the
 * two packages don't depend on each other, src/affected.test.ts reads a map built here).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { decodeMappings } from './coverage-report.ts';
import { elementSites } from './sites.ts';

type Raw = {
  path: string;
  source: string;
  map?: string;
  top?: [number, number][];
  fns?: [number, number][];
  specs?: Record<string, [number, number][]>;
};

/** Inclusive line runs [from, to]. */
type Runs = [number, number][];

export type CoverageMap = {
  version: 1;
  commit: string;
  built: string;
  specs: string[];
  sets: number[][];
  files: Record<
    string,
    { loaded: number; code: Runs; top: Runs; hit: [number, number, number][]; els?: El[] }
  >;
  /** Per i18n message key (messages/en.json): the specs whose pages rendered it (a set) */
  messages: Record<string, number>;
  requests: Record<string, string[]>;
};

/**
 * An element or component tag of a .svelte file (dev/sites.ts, iycdHf3G): its lines (start, the
 * start tag's `>`, end), whether it's a component tag (1: its site reaches the DOM only through
 * the component's rest props), and the spec sets (indexes into `sets`) that rendered it, touched
 * it, had it on the page when looking at pixels or styles, and when looking at layout
 * (e2e/sites.ts).
 */
export type El = [
  start: number,
  tagEnd: number,
  end: number,
  component: 0 | 1,
  seen: number,
  touched: number,
  pixels: number,
  geometry: number,
];

/** Per spec (relative to the e2e dir): its sites (e2e/sites.ts `SiteRecord`). */
type SiteRecords = Record<
  string,
  { seen: string[]; touched: string[]; pixels: string[]; geometry: string[] }
>;

/** Paraglide compiles each message into a module of its own (src/lib/paraglide, generated). */
const MESSAGE = /^apps\/web\/src\/lib\/paraglide\/messages\/(\w+)\.js$/;

/**
 * A map's source as a path of the repo, or undefined (dependencies, generated code). The maps
 * are written next to the scripts in apps/web/build, so their sources are relative to the
 * script's folder there.
 */
export function repoPath(script: string, source: string, sourceRoot = ''): string | undefined {
  if (source.startsWith('\0')) return undefined;
  const p = posix.normalize(
    posix.join('apps/web/build', posix.dirname(script), sourceRoot, source.replace(/\?.*$/, '')),
  );
  if (p.includes('node_modules') || p.includes('/.svelte-kit/')) return undefined;
  return /^(apps|packages)\/[^/]+\/src\//.test(p) ? p : undefined;
}

/**
 * Sets each segment's depth: how many of the script's functions ([start, end) byte ranges, in
 * any order, repeats allowed) hold its offset.
 */
export function depths(segs: { at: number; depth: number }[], fns: [number, number][]): void {
  const opens = [...new Set(fns.map(([a, b]) => `${a}:${b}`))]
    .map((k) => k.split(':').map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const order = segs.map((_, i) => i).sort((a, b) => segs[a]!.at - segs[b]!.at);
  const stack: number[] = [];
  let next = 0;
  for (const i of order) {
    const at = segs[i]!.at;
    while (next < opens.length && opens[next]![0] <= at) {
      while (stack.length && stack.at(-1)! <= opens[next]![0]) stack.pop();
      stack.push(opens[next]![1]);
      next++;
    }
    while (stack.length && stack.at(-1)! <= at) stack.pop();
    segs[i]!.depth = stack.length;
  }
}

/** Sorted numbers as inclusive runs. */
export function runs(lines: Iterable<number>): Runs {
  const out: Runs = [];
  for (const l of [...new Set(lines)].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && last[1] === l - 1) last[1] = l;
    else out.push([l, l]);
  }
  return out;
}

/** An offset's 1-based line in `src`. */
function lineStarts(src: string): (offset: number) => number {
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** The map from the workers' raw files. */
export function buildMap(
  raws: Raw[],
  requests: Record<string, string[]>[],
  commit: string,
  built = new Date().toISOString(),
  sites: SiteRecords[] = [],
  /** A source file of the repo at `commit` (apps/web/src/….svelte), for its element sites */
  read: (path: string) => string | undefined = () => undefined,
): CoverageMap {
  const specName = (s: string) => `apps/web/e2e/${s}`;
  const specList = [
    ...new Set([
      ...raws.flatMap((r) => Object.keys(r.specs ?? {})),
      ...requests.flatMap((r) => Object.keys(r)),
    ]),
  ]
    .filter(Boolean)
    .sort();
  const index = new Map(specList.map((s, i) => [s, i]));

  // Per source file: its code lines, its lines of only top-level code, the specs that loaded
  // it, per line the specs that ran its deepest code.
  type File = {
    code: Set<number>;
    top: Set<number>;
    loaded: Set<number>;
    hit: Map<number, Set<number>>;
  };
  const files = new Map<string, File>();
  const file = (f: string) => {
    let e = files.get(f);
    if (!e)
      files.set(f, (e = { code: new Set(), top: new Set(), loaded: new Set(), hit: new Map() }));
    return e;
  };

  // The same script from every worker: one source and map, the specs' ranges together.
  const byPath = new Map<string, Raw[]>();
  for (const r of raws) byPath.set(r.path, [...(byPath.get(r.path) ?? []), r]);
  for (const [path, same] of byPath) {
    const r = same.find((x) => x.map) ?? same[0]!;
    if (!r.map) continue;
    const map = JSON.parse(r.map) as { sources: string[]; sourceRoot?: string; mappings: string };
    const sources = map.sources.map((s) => repoPath(path, s, map.sourceRoot));
    if (!sources.some(Boolean)) continue;
    // Generated offsets of each segment, with its source file and line, and how deep in
    // functions it is (0: the module's top level).
    const segs: { at: number; f: string; line: number; depth: number }[] = [];
    const gen = r.source.split('\n');
    let offset = 0;
    decodeMappings(map.mappings).forEach((line, i) => {
      for (const [col, src, orig] of line) {
        const f = sources[src];
        if (f) segs.push({ at: offset + col, f, line: orig + 1, depth: 0 });
      }
      offset += (gen[i]?.length ?? 0) + 1;
    });
    depths(
      segs,
      same.flatMap((w) => w.fns ?? []),
    );
    // Per line of this script (file + line): its segments, deepest first.
    const lines = new Map<string, typeof segs>();
    for (const sg of segs) {
      const key = `${sg.f}\n${sg.line}`;
      lines.set(key, [...(lines.get(key) ?? []), sg]);
    }
    const mapped = new Set<string>();
    for (const [key, list] of lines) {
      const [f, l] = key.split('\n') as [string, string];
      const e = file(f);
      e.code.add(Number(l));
      // Only top-level code (a statement run as the module loads): every spec loading it.
      if (list.every((sg) => sg.depth === 0)) e.top.add(Number(l));
      list.sort((a, b) => b.depth - a.depth);
      mapped.add(f);
    }
    // Each spec's bytes, from all the workers that ran some of its tests.
    const specs = new Map<number, [number, number][]>();
    for (const w of same)
      for (const [spec, ranges] of Object.entries(w.specs ?? {})) {
        const i = index.get(spec);
        if (i !== undefined) specs.set(i, [...(specs.get(i) ?? []), ...ranges]);
      }
    // Per line, per spec: the deepest of its segments the spec ran.
    const n = r.source.length;
    const ran = new Uint8Array(n);
    const deepest = new Map<string, Map<number, number>>();
    for (const [i, ranges] of specs) {
      for (const f of mapped) file(f).loaded.add(i);
      ran.fill(0);
      for (const [a, b] of ranges) ran.fill(1, a, b);
      for (const [key, list] of lines) {
        const sg = list.find((x) => x.depth > 0 && ran[x.at]);
        if (!sg) continue;
        let d = deepest.get(key);
        if (!d) deepest.set(key, (d = new Map()));
        d.set(i, sg.depth);
      }
    }
    // A line's specs: those that ran its deepest code anyone ran (a $derived's or a handler's,
    // not only the component's mount around it).
    for (const [key, d] of deepest) {
      const [f, l] = key.split('\n') as [string, string];
      const max = Math.max(...d.values());
      const hit = file(f).hit;
      let set = hit.get(Number(l));
      if (!set) hit.set(Number(l), (set = new Set()));
      for (const [i, depth] of d) if (depth === max) set.add(i);
    }
  }

  const sets: number[][] = [];
  const setIndex = new Map<string, number>();
  const intern = (s: Iterable<number>) => {
    const list = [...s].sort((a, b) => a - b);
    const key = list.join(',');
    let i = setIndex.get(key);
    if (i === undefined) {
      setIndex.set(key, (i = sets.length));
      sets.push(list);
    }
    return i;
  };
  // Per site, per kind: the specs (e2e/sites.ts records them per spec).
  const KINDS = ['seen', 'touched', 'pixels', 'geometry'] as const;
  const siteSpecs = new Map<string, Set<number>[]>();
  for (const w of sites)
    for (const [spec, rec] of Object.entries(w)) {
      const i = index.get(spec);
      if (i === undefined) continue;
      KINDS.forEach((k, ki) => {
        for (const id of rec[k] ?? []) {
          let per = siteSpecs.get(id);
          if (!per) siteSpecs.set(id, (per = KINDS.map(() => new Set())));
          per[ki]!.add(i);
        }
      });
    }
  const none: Set<number>[] = KINDS.map(() => new Set());
  const elements = (f: string): El[] => {
    const src = read(f);
    if (src === undefined) return [];
    const lineAt = lineStarts(src);
    return elementSites(src, f.replace(/^apps\/web\//, '')).map((s) => {
      const per = siteSpecs.get(s.id) ?? none;
      return [
        lineAt(s.start),
        lineAt(s.tagEnd),
        lineAt(Math.max(s.start, s.end - 1)),
        s.kind === 'comp' ? 1 : 0,
        intern(per[0]!),
        intern(per[1]!),
        intern(per[2]!),
        intern(per[3]!),
      ];
    });
  };
  const out: CoverageMap['files'] = {};
  const messages: CoverageMap['messages'] = {};
  for (const [f, e] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const key = MESSAGE.exec(f)?.[1];
    if (key) {
      messages[key] = intern(new Set([...e.hit.values()].flatMap((s) => [...s])));
      continue;
    }
    if (f.startsWith('apps/web/src/lib/paraglide/')) continue;
    const hit: [number, number, number][] = [];
    for (const l of [...e.hit.keys()].sort((a, b) => a - b)) {
      const set = intern(e.hit.get(l)!);
      const last = hit.at(-1);
      if (last && last[1] === l - 1 && last[2] === set) last[1] = l;
      else hit.push([l, l, set]);
    }
    out[f] = { loaded: intern(e.loaded), code: runs(e.code), top: runs(e.top), hit };
    const els = f.endsWith('.svelte') && siteSpecs.size ? elements(f) : undefined;
    if (els?.length) out[f].els = els;
  }
  const asked: Record<string, string[]> = {};
  for (const r of requests)
    for (const [spec, list] of Object.entries(r))
      if (spec)
        asked[specName(spec)] = [...new Set([...(asked[specName(spec)] ?? []), ...list])].sort();
  return {
    version: 1,
    commit,
    built,
    specs: specList.map(specName),
    sets,
    files: out,
    messages,
    requests: asked,
  };
}

if (import.meta.main) {
  const [dir, commit, out] = process.argv.slice(2);
  if (!dir || !commit || !out) {
    console.error('node dev/coverage-map.ts <e2e dir> <commit> <out.json.gz>');
    process.exit(2);
  }
  const read = (prefix: string) =>
    readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown);
  const repo = join(import.meta.dirname, '../../..');
  const workers = read('worker-');
  let sites = read('sites-') as SiteRecords[];
  // Every worker's sites or none: a worker without them (its recorder broken) would make the
  // elements it rendered read as seen by no spec.
  if (sites.length && sites.length !== workers.length) {
    console.error(
      `coverage-map: ${sites.length} site records for ${workers.length} workers: the map gets no elements`,
    );
    sites = [];
  }
  const map = buildMap(
    workers.flat() as Raw[],
    read('requests-') as Record<string, string[]>[],
    commit,
    undefined,
    sites,
    (path) => {
      try {
        return readFileSync(join(repo, path), 'utf8');
      } catch {
        return undefined;
      }
    },
  );
  const json = JSON.stringify(map);
  writeFileSync(out, gzipSync(json, { level: 9 }));
  const lines = Object.values(map.files).reduce(
    (n, f) => n + f.code.reduce((m, [a, b]) => m + b - a + 1, 0),
    0,
  );
  console.log(
    `coverage map of ${commit.slice(0, 8)}: ${map.specs.length} specs, ${Object.keys(map.files).length} files, ${lines} code lines, ${map.sets.length} spec sets, ${(json.length / 1e6).toFixed(1)} MB (${out})`,
  );
}
