/**
 * The web app's coverage by unit tests and e2e side by side (YAwGJYyg): which lines of src/ only
 * the unit tests run, only the e2e suite, both or neither, per module.
 *
 *   node dev/coverage-report.ts <e2e dir> <unit coverage-final.json> [out dir]
 *
 * <e2e dir>: an E2E_COVERAGE run's worker files (e2e/coverage.ts; dev-check's `e2e-coverage`
 * check puts them in its artifact as e2e-coverage-raw/). The unit report:
 * `pnpm test:coverage --coverage.reporter=json` (coverage/coverage-final.json). Writes
 * coverage-report.md and coverage-report.json to [out dir] (default .).
 *
 * Lines, not statements: a line of a .ts module counts when the unit report has a statement
 * starting on it (istanbul's own line count); a .svelte file has no unit report, its lines are
 * those the e2e build's source maps point at. An e2e line is covered when any generated code
 * mapped to it ran.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** A source map's `mappings`: per generated line, segments [column, source, original line]. */
export function decodeMappings(mappings: string): [number, number, number][][] {
  const lines: [number, number, number][][] = [];
  let src = 0;
  let line = 0;
  for (const text of mappings.split(';')) {
    const segs: [number, number, number][] = [];
    let col = 0;
    for (const seg of text.split(',')) {
      if (!seg) continue;
      const v: number[] = [];
      let n = 0;
      let shift = 0;
      for (const ch of seg) {
        const d = B64.indexOf(ch);
        n += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          v.push(n & 1 ? -(n >>> 1) : n >>> 1);
          n = 0;
          shift = 0;
        }
      }
      col += v[0]!;
      if (v.length < 4) continue;
      src += v[1]!;
      line += v[2]!;
      segs.push([col, src, line]);
    }
    lines.push(segs);
  }
  return lines;
}

/** A map's source as a path of apps/web (src/lib/x.ts), or undefined for anything else. */
export function sourcePath(
  scriptPath: string,
  source: string,
  sourceRoot = '',
): string | undefined {
  if (source.includes('node_modules') || source.startsWith('\0')) return undefined;
  const p = posix.resolve(posix.dirname(scriptPath), sourceRoot, source.replace(/\?.*$/, ''));
  return p.startsWith('/src/') ? p.slice(1) : undefined;
}

export type Raw = { path: string; source: string; map?: string; covered: [number, number][] };

/** Per source file, its mapped lines (1-based) and those that ran. */
export type Lines = Map<string, { all: Set<number>; hit: Set<number> }>;

/** The e2e workers' files, merged through the source maps to lines of src/. */
export function e2eLines(raws: Raw[]): Lines {
  const out: Lines = new Map();
  for (const r of raws) {
    if (!r.map) continue;
    const map = JSON.parse(r.map) as { sources: string[]; sourceRoot?: string; mappings: string };
    const files = map.sources.map((s) => sourcePath(r.path, s, map.sourceRoot));
    const covered = new Uint8Array(r.source.length);
    for (const [a, b] of r.covered) covered.fill(1, a, b);
    let offset = 0;
    const gen = r.source.split('\n');
    decodeMappings(map.mappings).forEach((segs, i) => {
      for (const [col, src, line] of segs) {
        const f = files[src];
        if (!f) continue;
        let e = out.get(f);
        if (!e) out.set(f, (e = { all: new Set(), hit: new Set() }));
        e.all.add(line + 1);
        if (covered[offset + col]) e.hit.add(line + 1);
      }
      offset += (gen[i]?.length ?? 0) + 1;
    });
  }
  return out;
}

type Istanbul = Record<
  string,
  {
    path: string;
    statementMap: Record<string, { start: { line: number } }>;
    s: Record<string, number>;
  }
>;

/** The unit report's lines per file of src/: a statement starts there, and whether one ran. */
export function unitLines(report: Istanbul, root: string): Lines {
  const out: Lines = new Map();
  for (const f of Object.values(report)) {
    const path = relative(root, f.path).split('\\').join('/');
    if (!path.startsWith('src/')) continue;
    const e = { all: new Set<number>(), hit: new Set<number>() };
    for (const [id, st] of Object.entries(f.statementMap)) {
      e.all.add(st.start.line);
      if (f.s[id]! > 0) e.hit.add(st.start.line);
    }
    out.set(path, e);
  }
  return out;
}

export type Row = {
  file: string;
  lines: number;
  unit: number;
  e2e: number;
  both: number;
  unitOnly: number;
  e2eOnly: number;
  neither: number;
  loaded: boolean;
};

/**
 * One row per file: .ts files count the unit report's lines (an e2e hit elsewhere on a line
 * without a statement doesn't count), .svelte files the e2e map's lines. `files`: every file of
 * src/ to report, so one neither loaded nor unit-tested still shows.
 */
export function rows(unit: Lines, e2e: Lines, files: string[]): Row[] {
  return files.map((file) => {
    const u = unit.get(file);
    const e = e2e.get(file);
    const all = u?.all ?? e?.all ?? new Set<number>();
    const r: Row = {
      file,
      lines: all.size,
      unit: 0,
      e2e: 0,
      both: 0,
      unitOnly: 0,
      e2eOnly: 0,
      neither: 0,
      loaded: !!e,
    };
    for (const l of all) {
      const a = !!u?.hit.has(l);
      const b = !!e?.hit.has(l);
      if (a) r.unit++;
      if (b) r.e2e++;
      if (a && b) r.both++;
      else if (a) r.unitOnly++;
      else if (b) r.e2eOnly++;
      else r.neither++;
    }
    return r;
  });
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)} %` : '–');

/** The area of a file, for the summary: src/lib/motion/x.ts → lib/motion, routes → routes. */
const area = (f: string) => {
  const p = f.split('/');
  return p[1] === 'lib' && p.length > 3 ? `lib/${p[2]}` : p[1] === 'lib' ? 'lib' : p[1]!;
};

export function markdown(all: Row[]): string {
  const sum = (rs: Row[], k: keyof Row) => rs.reduce((n, r) => n + (r[k] as number), 0);
  const line = (name: string, rs: Row[]) => {
    const n = sum(rs, 'lines');
    return `| ${name} | ${rs.length} | ${n} | ${pct(sum(rs, 'unit'), n)} | ${pct(sum(rs, 'e2e'), n)} | ${pct(n - sum(rs, 'neither'), n)} | ${sum(rs, 'unitOnly')} | ${sum(rs, 'e2eOnly')} | ${sum(rs, 'both')} | ${sum(rs, 'neither')} |`;
  };
  const head =
    '| | files | lines | unit | e2e | either | unit only | e2e only | both | neither |\n| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: |';
  const ts = all.filter((r) => r.file.endsWith('.ts'));
  const svelte = all.filter((r) => r.file.endsWith('.svelte'));
  const areas = [...new Set(all.map((r) => area(r.file)))].sort();
  const out = [
    '# apps/web coverage: unit tests and e2e',
    '',
    head,
    line('.ts modules', ts),
    line('.svelte components', svelte),
    line('all', all),
    '',
    '## By area',
    '',
    head,
    ...areas.map((a) =>
      line(
        a,
        all.filter((r) => area(r.file) === a),
      ),
    ),
    '',
    '## Modules with the most lines neither covers',
    '',
    '| file | lines | unit | e2e | either | neither | loaded in e2e |',
    '| --- | --: | --: | --: | --: | --: | --- |',
    ...[...all]
      .sort((a, b) => b.neither - a.neither)
      .filter((r) => r.neither >= 20)
      .map(
        (r) =>
          `| ${r.file} | ${r.lines} | ${pct(r.unit, r.lines)} | ${pct(r.e2e, r.lines)} | ${pct(r.lines - r.neither, r.lines)} | ${r.neither} | ${r.loaded ? 'yes' : 'no'} |`,
      ),
    '',
  ];
  return out.join('\n');
}

function walk(dir: string, root: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return d.name === 'paraglide' ? [] : walk(p, root);
    return /\.(ts|svelte)$/.test(d.name) && !/\.(test|d)\.ts$/.test(d.name)
      ? [relative(root, p).split('\\').join('/')]
      : [];
  });
}

if (import.meta.main) {
  const [e2eDir, unitFile, outDir = '.'] = process.argv.slice(2);
  if (!e2eDir || !unitFile) {
    console.error('node dev/coverage-report.ts <e2e dir> <unit coverage-final.json> [out dir]');
    process.exit(2);
  }
  const root = resolve(import.meta.dirname, '..');
  const raws = readdirSync(e2eDir)
    .filter((f) => f.startsWith('worker-') && f.endsWith('.json'))
    .flatMap((f) => JSON.parse(readFileSync(join(e2eDir, f), 'utf8')) as Raw[]);
  const e2e = e2eLines(raws);
  const unit = unitLines(JSON.parse(readFileSync(unitFile, 'utf8')) as Istanbul, root);
  const files = walk(join(root, 'src'), root).filter((f) => existsSync(join(root, f)));
  const all = rows(unit, e2e, files).filter((r) => r.lines > 0 || r.file.endsWith('.svelte'));
  writeFileSync(join(outDir, 'coverage-report.md'), markdown(all));
  writeFileSync(join(outDir, 'coverage-report.json'), JSON.stringify(all, null, 1));
  console.log(markdown(all).split('\n').slice(0, 8).join('\n'));
}
