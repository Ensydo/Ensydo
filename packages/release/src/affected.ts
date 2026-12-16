/**
 * dev/affected-specs: the e2e spec files a diff can break (xjH8XCEM), so a change runs those
 * instead of the whole suite (a pull request's CI runs them, pr-gates.ts). Rules, in order:
 *
 * - **Changed specs** run.
 * - **Coverage map:** the web app's source lines each spec's pages ran (apps/web/e2e/coverage.ts,
 *   built from a whole-suite run by apps/web/dev/coverage-map.ts, nightly in ci.yml's
 *   `coverage-map` job). A changed line selects the specs that ran it inside a function;
 *   a module's top-level code, and in a .svelte file markup and style without code of their own,
 *   select every spec that loaded the file. The diff's lines are first moved to the map's commit
 *   (`git diff <map> <base>`); a line written since then counts as its nearest older neighbours.
 *   Comments, blank lines, imports of names, types and new top-level declarations change nothing
 *   that runs (their uses are in the diff too). A file newer than the map counts as what its
 *   importers load, or where the diff changes those; one only unit tests import, as nothing.
 * - **Text and locators:** specs (and the e2e helpers they use) holding a string the diff adds or
 *   removes: user-visible text, aria-labels, data-testids, i18n messages (by key through
 *   messages/en.json, and the specs whose pages rendered the message).
 * - **e2e helpers:** a changed declaration of apps/web/e2e/*.ts selects the specs using it (and
 *   the helpers using it, transitively); a change outside one, every spec importing the file.
 * - **Imports:** a spec (or helper) importing a changed file directly or through other non-app
 *   files (agents.spec drives apps/cli's source).
 * - **The server:** the routes a change is in (a route module: the route declared last before the
 *   line) or reaches (another module: the route modules importing it), then the specs whose pages
 *   called one (the map records each spec's API requests) or that use an e2e helper calling one.
 * - **Global CSS** (CSSsel, affected-css.ts): each stylesheet read as rules, base and head; a
 *   rule that changed (a declaration, its selector, added, removed or moved) selects the specs
 *   that ran a file naming what its selector needs (a class, a data- attribute or its value, an
 *   id: a .svelte file's specs are those that rendered it); a custom property the specs of its
 *   users (var(), `bg-(--x)`, rules declaring others from it, Tailwind theme values through their
 *   utilities); @keyframes the rules and files naming them; a sheet only some module imports (the
 *   drawing's, the viewer's) no more than that module's specs. A change that only paints
 *   (colours, backgrounds, shadows, outlines: no layout, hit testing, stacking or timing, so no
 *   click or wait can tell) runs only those of them that look at pixels or styles (LOOKS, in the
 *   spec or a helper it uses). Plus the specs and helpers naming a changed class, value or
 *   property, and two cheap, broad layout checks (CSS_BROAD). The whole
 *   suite when a rule can't be placed: a selector on html, :root, body, `*` or a bare element
 *   with more than custom properties, @font-face, @theme, @import, @custom-variant and Tailwind's
 *   other directives, a sheet that doesn't parse, or rules reaching over 80 % of the specs.
 *   Safety net: ci.yml runs the whole suite every night on main, and every release runs it too.
 * - **The whole suite** for what the map can't place: dependencies and build or test setup
 *   (lockfile, package.json, vite/tsconfig, the page shell app.html, i18n setup, the e2e stack,
 *   the server's migrations and dev setup), server code no route module imports, service-worker
 *   code, and new routes.
 *
 * Everything else (docs, unit tests, other apps, the release tooling) selects nothing.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { cssSelect, escapeRe, parseCss, type Reach } from './affected-css.ts';
import { literalChange, scanMarkup, TIER_NAMES, utility, type Scan } from './affected-markup.ts';
import { SHIPPED_CRATES } from './unseen.ts';

/** The map apps/web/dev/coverage-map.ts writes (its `CoverageMap`; the packages don't share code). */
export type CoverageMap = {
  version: 1;
  commit: string;
  built: string;
  specs: string[];
  sets: number[][];
  files: Record<
    string,
    {
      loaded: number;
      code: [number, number][];
      top: [number, number][];
      hit: [number, number, number][];
      /** A .svelte file's elements (apps/web dev/coverage-map.ts `El`; older maps have none) */
      els?: MapEl[];
    }
  >;
  messages: Record<string, number>;
  requests: Record<string, string[]>;
};

/**
 * An element or component tag of a .svelte file in the map (iycdHf3G): its lines (start, the start
 * tag's `>`, end), 1 for a component tag, and the spec sets that rendered it, touched it, had it on
 * the page looking at pixels or styles, and looking at layout (apps/web e2e/sites.ts).
 */
export type MapEl = [
  start: number,
  tagEnd: number,
  end: number,
  component: 0 | 1,
  seen: number,
  touched: number,
  pixels: number,
  geometry: number,
];

// --- Diffs -----------------------------------------------------------------------------------

export type Hunk = {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  removed: string[];
  added: string[];
};
export type FileChange = {
  status: 'A' | 'M' | 'D' | 'R';
  oldPath: string;
  path: string;
  hunks: Hunk[];
  binary: boolean;
};

/** `git diff -U0 -M` output, file by file. */
export function parseDiff(text: string): FileChange[] {
  const out: FileChange[] = [];
  let f: FileChange | undefined;
  let h: Hunk | undefined;
  for (const line of text.split('\n')) {
    if (h && (h.removed.length < h.oldLines || h.added.length < h.newLines)) {
      if (line.startsWith('-')) {
        h.removed.push(line.slice(1));
        continue;
      }
      if (line.startsWith('+')) {
        h.added.push(line.slice(1));
        continue;
      }
      if (line.startsWith('\\')) continue;
    }
    const git = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
    if (git) {
      f = { status: 'M', oldPath: git[1]!, path: git[2]!, hunks: [], binary: false };
      h = undefined;
      out.push(f);
      continue;
    }
    if (!f) continue;
    const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (at) {
      h = {
        oldStart: Number(at[1]),
        oldLines: at[2] === undefined ? 1 : Number(at[2]),
        newStart: Number(at[3]),
        newLines: at[4] === undefined ? 1 : Number(at[4]),
        removed: [],
        added: [],
      };
      f.hunks.push(h);
    } else if (line.startsWith('new file mode')) {
      f.status = 'A';
      f.oldPath = '';
    } else if (line.startsWith('deleted file mode')) f.status = 'D';
    else if (line.startsWith('rename from ')) {
      f.status = 'R';
      f.oldPath = line.slice('rename from '.length);
    } else if (line.startsWith('rename to ')) f.path = line.slice('rename to '.length);
    else if (/^Binary files .* differ$/.test(line)) f.binary = true;
  }
  return out;
}

/**
 * A line of a diff's new side on its old side: the same line moved by the hunks before it, or
 * null when the diff wrote it.
 */
export function backward(hunks: Hunk[], line: number): number | null {
  let offset = 0;
  for (const h of [...hunks].sort((a, b) => a.newStart - b.newStart)) {
    if (h.newLines > 0) {
      if (line < h.newStart) break;
      if (line < h.newStart + h.newLines) return null;
    } else if (line <= h.newStart) break;
    offset += h.oldLines - h.newLines;
  }
  return line + offset;
}

// --- Strings ---------------------------------------------------------------------------------

/** The string literals of TS/JS source ('…', "…", `…` without the ${} parts), comments skipped. */
export function literals(src: string): { value: string; at: number }[] {
  const out: { value: string; at: number }[] = [];
  let i = 0;
  // Whether a `/` here starts a regex (after an operator or a bracket) rather than dividing.
  let regexOk = true;
  while (i < src.length) {
    const c = src[i]!;
    if (c === '/' && src[i + 1] === '/') {
      i = src.indexOf('\n', i);
      if (i < 0) break;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const start = i;
      let part = '';
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\') {
          part += src[i + 1] ?? '';
          i += 2;
          continue;
        }
        if (c !== '`' && src[i] === '\n') break;
        if (c === '`' && src[i] === '$' && src[i + 1] === '{') {
          // The template's static parts each count as a string.
          if (part) out.push({ value: part, at: start });
          part = '';
          let depth = 1;
          i += 2;
          while (i < src.length && depth) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') depth--;
            i++;
          }
          continue;
        }
        part += src[i];
        i++;
      }
      if (src[i] === c) out.push({ value: part, at: start });
      i++;
      regexOk = false;
      continue;
    }
    if (c === '/' && regexOk) {
      // A regex literal: skipped to its end (classes may hold a slash).
      let cls = false;
      i++;
      while (i < src.length && src[i] !== '\n') {
        if (src[i] === '\\') i++;
        else if (src[i] === '[') cls = true;
        else if (src[i] === ']') cls = false;
        else if (src[i] === '/' && !cls) break;
        i++;
      }
      i++;
      regexOk = false;
      continue;
    }
    if (!/\s/.test(c)) regexOk = /[(,=:[!&|?{};+\-*%<>~^]/.test(c);
    i++;
  }
  return out;
}

/** A test's or describe block's title: the first argument of test(…), test.describe(…), … */
const TITLE = /\b(?:test|describe|it)(?:\.\w+)*\(\s*$/;

/**
 * An event's name: the first argument of x.on(…), waitForEvent(…), addEventListener(…), … Not
 * text: `ctx.on('close')` in helpers' `test` fixture matched the search dialog's "close" key hint
 * and picked every spec (DmdsSQ29).
 */
const EVENT =
  /\.(?:on|once|off|waitForEvent|addEventListener|removeEventListener|removeListener|addListener)\(\s*$|\bnew\s+\w*Event\(\s*$/;

/**
 * The strings of a spec or helper file worth matching (no test titles), normalised. A single
 * lowercase word gets a leading `~`: a test id or a value ('task'), never a name a locator
 * looks for, so only an equal string matches it.
 */
export function specStrings(src: string): string[] {
  return literals(src)
    .filter((l) => {
      const before = src.slice(Math.max(0, l.at - 60), l.at);
      return !TITLE.test(before) && !EVENT.test(before);
    })
    .map((l) => (/^[a-z][\w-]*$/.test(l.value.trim()) ? `~${norm(l.value)}` : norm(l.value)))
    .filter((s) => useful(s.replace(/^~/, '')));
}

export const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Strings a spec holds that say nothing about the app: ARIA roles, keys, events, Playwright's
 * own words. Without this every spec matches the diff's `button`.
 */
const STOP = new Set(
  (
    'button menuitem menu menuitemradio menuitemcheckbox dialog alertdialog tab tablist tabpanel link ' +
    'textbox checkbox radio switch heading listitem list listbox option region main navigation ' +
    'combobox group img banner status alert tooltip separator slider searchbox article form row cell ' +
    'grid gridcell treeitem toolbar complementary contentinfo progressbar presentation none ' +
    'radiogroup spinbutton scrollbar meter log timer tree treegrid rowgroup columnheader rowheader ' +
    'paragraph figure generic document application feed term definition caption code time mark ' +
    'click dblclick keydown keyup input change focus blur pointerdown pointerup pointermove ' +
    'mousedown mouseup touchstart touchend scroll resize load enter escape tab space backspace ' +
    'delete arrowup arrowdown arrowleft arrowright home end pageup pagedown shift control meta alt ' +
    'visible hidden attached detached true false null undefined chromium networkidle domcontentloaded ' +
    'light dark reduce no-preference value class style title name href src text'
  ).split(' '),
);

const useful = (s: string) => s.length >= 3 && /[a-z]/.test(s) && !STOP.has(s);

/** An identifier-like string (a data-testid, a class name): one token with - or _ or a digit. */
const identifier = (s: string) => /^[a-z][\w-]*$/.test(s) && /[-_\d]/.test(s);

/** A Tailwind class list or a path: not text a test looks for. */
function code(s: string): boolean {
  if (/^[.#@/~]|^[\w.-]+\/[\w./-]+$|^https?:/.test(s)) return true;
  const tokens = s.split(' ');
  return tokens.length >= 2 && tokens.filter((t) => /[-:[\]/]/.test(t)).length * 2 >= tokens.length;
}

/** `s` in `text` as whole words. */
function contains(text: string, s: string): boolean {
  for (let i = text.indexOf(s); i >= 0; i = text.indexOf(s, i + 1)) {
    const before = text[i - 1];
    const after = text[i + s.length];
    if ((!before || !/[a-z0-9]/.test(before)) && (!after || !/[a-z0-9]/.test(after))) return true;
  }
  return false;
}

/**
 * Whether a spec string can find (or now finds a second) element showing the diff's string:
 * the same, a locator's substring (getByRole names and getByText match parts of a name: a phrase
 * anywhere, one word only in a label of up to three), or a selector holding the diff's test id.
 */
export function matches(changed: string, spec: string, label = true): boolean {
  const lower = spec.startsWith('~');
  const s = lower ? spec.slice(1) : spec;
  if (changed === s) return true;
  // A test id is one token: `back` doesn't find `close-back`.
  if (identifier(changed)) return !/^(aria|data)-/.test(changed) && contains(s, changed);
  if (lower) return false;
  // One word finds a label (capitalised, up to three words) holding it; in a sentence it's a word.
  return contains(changed, s) && (s.includes(' ') || (label && changed.split(' ').length <= 3));
} /** i18n message keys a line uses: m.key(…) or m['key']. */
export const messageKeys = (line: string) => [
  ...[...line.matchAll(/\bm\.(\w+)\s*\(/g)].map((x) => x[1]!),
  ...[...line.matchAll(/\bm\[\s*['"](\w+)['"]\s*\]/g)].map((x) => x[1]!),
];

/**
 * Attributes whose values are no text a test looks for (the rest: aria-label, title,
 * placeholder, data-testid, a component's label or text prop, …).
 */
const NOT_TEXT =
  /^(class|style|type|variant|size|role|id|for|href|src|rel|target|method|action|lang|dir|tabindex|autocomplete|inputmode|enterkeyhint|aria-(live|hidden|controls|describedby|labelledby|expanded|haspopup|current|orientation)|side|align|sideOffset|transition|(on|bind:|class:|use:|transition:|in:|out:|animate:)[\w-]*)$/;

/**
 * The text of a markup line: what's between tags and outside {…}, attribute values that can be
 * text, and capitalised or multi-word strings inside {…}. A line without tags is text only when
 * it doesn't look like an attribute or code (a tag's attributes on their own lines, the rest of a
 * multi-line {…}).
 */
export function markupText(line: string): string[] {
  const out: string[] = [];
  for (const e of line.match(/\{[^}]*\}/g) ?? [])
    for (const l of literals(e)) if (/[A-Z\s-]/.test(l.value.trim())) out.push(l.value);
  const bare = line.replace(/\{[^}]*\}/g, ' ');
  for (const m of bare.matchAll(/([\w:@.|-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    if (!NOT_TEXT.test(m[1]!)) out.push((m[2] ?? m[3])!);
  if (/[<>]/.test(bare)) {
    const text = bare
      .replace(/<[^>]*>/g, '\n')
      .replace(/^[^<]*>/, '')
      .replace(/<[^>]*$/, '');
    for (const t of text.split('\n')) if (t.trim()) out.push(t);
  } else if (!/[{}();=]/.test(bare) && !/^\s*[a-z][\w:@|.-]*\s*$/.test(bare)) out.push(bare);
  return out;
}

// --- Selection -------------------------------------------------------------------------------

export const SPEC = /^apps\/web\/e2e\/.*\.spec\.ts$/;
const HELPER = /^apps\/web\/e2e\/.*\.ts$/;

/** Paths that change what every test runs on: the whole suite. */
const EVERYTHING: [RegExp, string][] = [
  [/(^|\/)package\.json$|^pnpm-(lock|workspace)\.yaml$|^patches\//, 'dependencies'],
  [/(^|\/)tsconfig[^/]*\.json$|^apps\/web\/(vite|playwright)\.config\.ts$/, 'build or test setup'],
  [/^apps\/web\/(project\.inlang|static)\//, 'i18n setup or static files'],
  [/^apps\/web\/src\/app\.html$/, 'the page shell'],
  [
    /^apps\/web\/src\/(service-worker|lib\/service-worker)/,
    'service-worker code (the map has pages only)',
  ],
  [
    /^(Dockerfile|\.dockerignore)$|^dev\/(compose\.e2e\.yaml|e2e[.-]|gate\.sh|test-image\.sh)/,
    'the e2e stack',
  ],
  [SHIPPED_CRATES, 'the Rust server or kernel in the image'],
  [
    /^apps\/server\/(dev|migrations)\/|^apps\/server\/src\/.*(?<!\.ts)$/,
    'the server’s setup or schema',
  ],
];

const SERVER = /^apps\/server\/src\/.*\.ts$/;
const ROUTES = /^apps\/server\/src\/routes\/.*\.ts$/;
/** The web app's stylesheets: their rules say what they reach (affected-css.ts). */
const CSS = /^apps\/web\/src\/.*\.css$/;
const SHELL = 'apps/web/src/app.html';

/**
 * Broad, cheap layout checks any CSS change runs too (CSSsel): phone-width (no list screen
 * scrolls sideways on a phone, light and dark: 1 test, ~25 s) and islands (rows never hide under
 * the header, the header pill's states: ~18 s). The materials and layout specs (2–5 min) run when
 * their rules change.
 */
export const CSS_BROAD = ['apps/web/e2e/phone-width.spec.ts', 'apps/web/e2e/islands.spec.ts'];

type Route = { method: string; path: string; line: number };

/** A Hono route module's routes (under /api): `.get('/path', …)`, the line each starts on. */
export function routes(src: string): Route[] {
  const out: Route[] = [];
  for (const m of src.matchAll(/\.(get|post|put|delete|patch|all)\(\s*['"`](\/[^'"`]*)['"`]/g))
    out.push({
      method: m[1]!.toUpperCase(),
      path: `/api${m[2] === '/' ? '' : m[2]}`,
      line: src.slice(0, m.index).split('\n').length,
    });
  return out;
}

/** The routes a line of a route module is part of: the one declared last before it, or all. */
export function routeAt(src: string, line: number): Route[] {
  const all = routes(src);
  const before = all.filter((r) => r.line <= line);
  return before.length ? [before.at(-1)!] : all;
}

/** Whether a recorded request (`GET /api/spaces/:x/members`, its IDs as :x) is the route's. */
export function requestMatches(route: { method: string; path: string }, request: string): boolean {
  const [method, path = ''] = request.split(' ');
  if (route.method !== 'ALL' && route.method !== method) return false;
  const r = route.path.split('/');
  const q = path.replace(/\/$/, '').split('/');
  if (r.at(-1) === '*')
    return (
      q.length >= r.length - 1 &&
      r.slice(0, -1).every((x, i) => x.startsWith(':') || q[i] === ':x' || x === q[i])
    );
  return (
    r.length === q.length && r.every((x, i) => x.startsWith(':') || q[i] === ':x' || x === q[i])
  );
}

/** What the map knows: the web app and the packages it bundles. Tests of them run nothing here. */
const MAPPED = /^(apps\/web\/src|packages\/(core|client)\/src)\//;
const UNIT_TEST = /\.test\.ts$|\/test-fixtures?\//;

export type Selection = {
  /** Why the whole suite runs (empty: it doesn't) */
  all: string[];
  /** Spec → why */
  specs: Map<string, string[]>;
};

export interface Repo {
  /** A file's text at the diff's base or head, null when it isn't there. */
  read(side: 'base' | 'head', path: string): string | null;
  /** The e2e files at head (apps/web/e2e/…), specs and helpers. */
  e2eFiles: string[];
  /** messages/en.json at base and head, by key. */
  messages: { base: Record<string, unknown>; head: Record<string, unknown> };
  /**
   * Where a base line of a file is at the map's commit: its path and line, null when it was
   * written since the map. Undefined: the file isn't there at the map's commit.
   */
  toMap?: (path: string) => (((line: number) => number | null) & { path: string }) | undefined;
  /** The server's modules at head (apps/server/src/…), for the routes a server change reaches. */
  serverFiles?: string[];
  /** The app files at base that import `path` (for a file newer than the map). */
  importers?: (path: string) => string[];
  /**
   * The web app's source files and stylesheets (apps/web/src: .svelte, .ts, .js, .css, app.html;
   * packages/core and client), base and head text, no unit tests: what a CSS change can reach.
   */
  sources?: () => Map<string, { base: string | null; head: string | null }>;
}

/** How far an insertion's nearest code line may be. */
const NEAR = 20;

/** The map's lookups for one file (at the map's commit). */
class MapFile {
  private map: CoverageMap;
  private f: CoverageMap['files'][string];
  constructor(map: CoverageMap, f: CoverageMap['files'][string]) {
    this.map = map;
    this.f = f;
  }
  private inRuns = (runs: [number, number][], l: number) => runs.some(([a, b]) => l >= a && l <= b);
  code = (l: number) => this.inRuns(this.f.code, l);
  top = (l: number) => this.inRuns(this.f.top, l);
  hit(l: number): number[] {
    const r = this.f.hit.find(([a, b]) => l >= a && l <= b);
    return r ? this.map.sets[r[2]]! : [];
  }
  loaded = () => this.map.sets[this.f.loaded]!;
  /** The nearest code line at or before (dir -1) / after (dir 1) `l`, or null. */
  nearest(l: number, dir: 1 | -1): number | null {
    // Within NEAR lines: beyond, a stretch without code (types, comments) is no code's neighbour.
    for (let x = l; x >= 1 && Math.abs(x - l) <= NEAR; x += dir) if (this.code(x)) return x;
    return null;
  }
  /** The nearest line some spec ran, at or before (dir -1) / after (dir 1) `l`, or null. */
  nearestRun(l: number, dir: 1 | -1): number | null {
    const runs = dir === 1 ? this.f.hit : [...this.f.hit].reverse();
    for (const [a, b] of runs) {
      if (dir === 1 && b >= l) return Math.max(a, l);
      if (dir === -1 && a <= l) return Math.min(b, l);
    }
    return null;
  }
  /** Every spec that ran a line of the file, inside a function. */
  anyHit = () => [...new Set(this.f.hit.flatMap(([, , s]) => this.map.sets[s]!))];
  /** The file's elements, when the map has them (a .svelte file; an older map has none). */
  els = () => this.f.els;
  set = (i: number) => this.map.sets[i] ?? [];
}

/** A line that imports or re-exports: its names come from elsewhere, used anywhere in the file. */
/** Files SvelteKit loads without an import: a new one has no importers to go by. */
const ENTRY = /^apps\/web\/src\/(routes\/|service-worker\/|[^/]+$)/;
/**
 * The /dev labs (routes/dev): the app never links them, so a spec can reach one only by its URL.
 * One the map doesn't have yet (new, or newer than the map) was loaded by no spec of the suite:
 * its lines and its strings pick nothing. A spec the same diff adds or changes for it is picked
 * as a changed spec anyway.
 */
const DEV_LAB = /^apps\/web\/src\/routes\/dev\//;
const SIDE_EFFECT_IMPORT = /^\s*import\s+['"]/;
const IMPORT_ONE = /^import\s+(type\s+)?[\w$*{][^;]*\bfrom\s*['"][^'"]+['"];?$/;
const IMPORT_OPEN = /^import\s+(type\s+)?([\w$]+\s*,\s*)?\{[^}]*$/;
// `a, b as c,`: names (`as` is one) split by spaces and commas. Each name is taken whole
// (`(?![\w$])`) and a separator has one shape, so a line that doesn't match fails in linear time;
// `([\w$]+\s*,?\s*)*` could split `longName, // note` exponentially many ways and hang CI.
const IMPORT_NAMES = /^(?:[\w$]+(?![\w$])\s*(?:,\s*)?)*$/;
const IMPORT_CLOSE = /^(?:[\w$]+(?![\w$])\s*(?:,\s*)?)*\}\s*from\s*['"][^'"]+['"];?$/;

/**
 * The lines of a source that change nothing that runs: blank ones, comments that start the line
 * (`//`, a `/* … *\/` or `<!-- … -->` block) and imports of names (in a .svelte file's script
 * only). A removed import that's still used fails `pnpm check`; an added one runs nothing until
 * code uses it, and that code is in the diff too. Imports for side effects (`import './x.css'`)
 * aren't inert.
 */
export function inertLines(src: string, kinds: Map<number, Kind> | null = null): Set<number> {
  const out = new Set<number>();
  let block: string | null = null; // the end of the comment we're in
  let names = false; // inside a multi-line `import { … }`
  let types: { depth: number; alias: boolean } | null = null; // inside a type or interface
  src.split('\n').forEach((raw, i) => {
    const n = i + 1;
    let t = raw.trim();
    if (block) {
      const end = t.indexOf(block);
      if (end >= 0) {
        t = t.slice(end + block.length).trim();
        block = null;
      }
      if (block || !t) out.add(n);
      return;
    }
    if (names) {
      names = IMPORT_NAMES.test(t);
      if (names || IMPORT_CLOSE.test(t)) out.add(n);
      return;
    }
    if (types) {
      out.add(n);
      types.depth += depth(t);
      if (types.depth <= 0 && (!types.alias || t.endsWith(';'))) types = null;
      return;
    }
    if (!t || t.startsWith('//')) return out.add(n);
    for (const [open, close] of [
      ['/*', '*/'],
      ['<!--', '-->'],
    ] as const) {
      if (!t.startsWith(open)) continue;
      const end = t.indexOf(close, open.length);
      if (end < 0) block = close;
      if (end < 0 || !t.slice(end + close.length).trim()) out.add(n);
      return;
    }
    if (kinds && kinds.get(n) !== 'script') return;
    if (IMPORT_ONE.test(t)) out.add(n);
    else if (IMPORT_OPEN.test(t)) {
      out.add(n);
      names = true;
    }
    const type = TYPE_DECL.exec(t);
    if (type) {
      // Types are gone at runtime: a type or interface, to its end.
      out.add(n);
      const d = depth(t);
      const alias = !!type[3];
      if (alias ? d > 0 || !t.endsWith(';') : d > 0) types = { depth: d, alias };
    }
  });
  return out;
}

const TYPE_DECL = /^(export\s+)?(declare\s+)?(?:interface\s+[\w$]|(type)\s+[\w$]+\s*(<.*>)?\s*=)/;
/** How many brackets a line opens, less those it closes. */
const depth = (t: string) => (t.match(/[{[(]/g)?.length ?? 0) - (t.match(/[}\])]/g)?.length ?? 0);

/**
 * Whether inserted lines only declare new things at a file's top level (`indent`: 0 in a .ts
 * file, 2 in a .svelte file's script): functions, constants, classes. Those run where they're
 * used, and their uses are new, so in the diff too.
 */
export function declaresOnly(lines: string[], indent: number): boolean {
  let open = false;
  for (const line of lines) {
    const lead = line.length - line.trimStart().length;
    const t = line.trim();
    if (lead === indent && DECL.test(t)) open = true;
    else if (!open || lead < indent || (lead === indent && !/^[}\])`]/.test(t))) return false;
  }
  return open;
}

/** The specs a diff can break. `changes`: `git diff -U0 -M <base> <head>`. */
export function select(changes: FileChange[], repo: Repo, map: CoverageMap | null): Selection {
  const sel: Selection = { all: [], specs: new Map() };
  const add = (spec: string, why: string) => {
    const w = sel.specs.get(spec) ?? [];
    if (!w.includes(why)) w.push(why);
    sel.specs.set(spec, w);
  };
  const everything = (why: string) => {
    if (!sel.all.includes(why)) sel.all.push(why);
  };
  const specs = repo.e2eFiles.filter((f) => SPEC.test(f));
  const helpers = repo.e2eFiles.filter((f) => HELPER.test(f) && !SPEC.test(f));
  const headText = new Map(repo.e2eFiles.map((f) => [f, repo.read('head', f) ?? '']));
  const fromMap = (set: number[], why: string) => {
    for (const i of set) {
      const s = map!.specs[i]!;
      if (headText.has(s)) add(s, why);
    }
  };
  const mapFile = (path: string) => {
    const toMap = repo.toMap?.(path);
    const f = toMap ? map?.files[toMap.path] : undefined;
    return f && toMap ? { f: new MapFile(map!, f), toMap } : undefined;
  };

  const serverChanges: FileChange[] = [];
  const cssChanges: FileChange[] = [];
  /** Helper declarations changed (name → why), and helper files changed outside one. */
  const changedNames = new Map<string, string>();
  const changedHelperFiles = new Map<string, string>();
  /** Changed strings (normalised) → whether one was a label (starts with a capital) */
  const changedText = new Map<string, boolean>();
  /** i18n keys the diff uses (their texts count as changed strings) and those whose text it changes */
  const keys = new Set<string>();
  const retold = new Set<string>();
  const changedPaths = new Set(changes.map((c) => c.path));
  /** A map with elements: the rules of iycdHf3G apply (an older map keeps the ones before). */
  const withEls = !!map && Object.values(map.files).some((f) => f.els?.length);
  /**
   * Whether a spec or the app's code can look for a class (toHaveClass, `.locator('.x')`,
   * closest, classList): any mention in an e2e file; in the app's scripts (and the .svelte
   * files' script blocks) a selector (`.x`, `[class*=x]`) or a classList call naming it.
   */
  let looks: { e2e: string; app: string } | undefined;
  const lookedFor = (token: string): boolean => {
    if (!looks) {
      const app: string[] = [];
      for (const [p, t] of repo.sources?.() ?? []) {
        if (!t.head || CSS.test(p)) continue;
        if (!p.endsWith('.svelte')) app.push(t.head);
        else
          for (const m of t.head.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) app.push(m[1]!);
      }
      looks = {
        e2e: repo.e2eFiles.map((f) => repo.read('head', f) ?? '').join('\n'),
        app: app.join('\n'),
      };
    }
    return [...new Set([token, utility(token)])].some((t) => {
      const x = t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
      if (new RegExp(`(?<![\\w-])${x}(?![\\w-])`).test(looks!.e2e)) return true;
      return new RegExp(
        `\\.${x}(?![\\w-])|class\\*?=[^\\]]*${x}|classList\\.\\w+\\([^)]*['"\`]${x}['"\`]`,
      ).test(looks!.app);
    });
  };
  /** A class's properties in the app's global CSS at head (its rules and its @utility), read once. */
  let classProps: Map<string, Set<string>> | undefined;
  const cssClass = (cls: string): string[] | undefined => {
    if (!classProps) {
      classProps = new Map();
      for (const [p, t] of repo.sources?.() ?? [])
        if (CSS.test(p) && t.head) {
          let items;
          try {
            items = parseCss(t.head);
          } catch {
            continue;
          }
          for (const it of items) {
            if (it.kind !== 'decl') continue;
            const names = [...it.selector.matchAll(/\.((?:\\.|[\w-])+)/g)].map((m) =>
              m[1]!.replace(/\\(.)/g, '$1'),
            );
            for (const c of it.context) {
              const u = /^@utility\s+([\w-]+?)(-\*)?$/.exec(c);
              if (u) names.push(u[1]!);
            }
            for (const n of names) {
              let set = classProps.get(n);
              if (!set) classProps.set(n, (set = new Set()));
              set.add(it.name);
            }
          }
        }
    }
    const props = classProps.get(cls);
    return props ? [...props] : undefined;
  };

  for (const c of changes) {
    const path = c.status === 'D' ? c.oldPath : c.path;
    if (SPEC.test(path)) {
      if (c.status !== 'D') add(path, 'changed');
      continue;
    }
    if (HELPER.test(path)) {
      const why = `helper ${posix.basename(path)} changed`;
      if (c.status !== 'M') changedHelperFiles.set(path, why);
      else
        for (const h of c.hunks)
          for (const l of h.newLines
            ? range(h.newStart, h.newLines)
            : [h.newStart, h.newStart + 1]) {
            const name = declarationAt(headText.get(path) ?? '', l);
            if (!name) changedHelperFiles.set(path, why);
            else if (!changedNames.has(name)) changedNames.set(name, why);
          }
      continue;
    }
    if (CSS.test(path) || (c.oldPath && CSS.test(c.oldPath))) {
      cssChanges.push(c);
      continue;
    }
    const whole = EVERYTHING.find(([re]) => re.test(path) || (c.oldPath && re.test(c.oldPath)));
    if (whole && !UNIT_TEST.test(path)) {
      everything(`${whole[1]}: ${path}`);
      continue;
    }
    if (SERVER.test(path) && !UNIT_TEST.test(path)) {
      serverChanges.push(c);
      continue;
    }
    if (path === 'apps/web/messages/en.json') {
      for (const h of c.hunks)
        for (const l of [...h.removed, ...h.added]) messageEntry(l, changedText, retold);
      continue;
    }
    if (
      UNIT_TEST.test(path) ||
      c.binary ||
      !/^(apps|packages)\/[^/]+\/src\/.*\.(ts|js|svelte)$/.test(path)
    )
      continue;

    // A lab page only labs use, which the map doesn't have: no spec loaded it, so neither its lines
    // nor its strings (a spec holding the same text tests another screen) say anything.
    if (
      DEV_LAB.test(path) &&
      (c.status === 'A' || !mapFile(c.oldPath)) &&
      (repo.importers?.(path) ?? []).every((u) => UNIT_TEST.test(u) || DEV_LAB.test(u))
    )
      continue;

    // Text from the changed lines, both sides, for the text rule.
    const base = c.status === 'A' ? '' : (repo.read('base', c.oldPath) ?? '');
    const head = c.status === 'D' ? '' : (repo.read('head', c.path) ?? '');
    const svelte = path.endsWith('.svelte');
    const baseKinds = svelte ? sections(base) : null;
    const headKinds = svelte ? sections(head) : null;
    const kind = (side: Map<number, Kind> | null, l: number): Kind =>
      side?.get(l) ?? (side ? 'markup' : 'script');
    // Comments, blank lines and imports change nothing that runs (inertLines); the file tells
    // (a block comment's inner lines), or the line alone when the file doesn't match the diff.
    const inertIn = (src: string, kinds: Map<number, Kind> | null) => {
      const lines = src.split('\n');
      const inert = inertLines(src, kinds);
      return (n: number, text: string) =>
        lines[n - 1]?.trim() === text.trim() ? inert.has(n) : inertLines(text.trim()).has(1);
    };
    const baseInert = inertIn(base, baseKinds);
    const headInert = inertIn(head, headKinds);
    for (const h of c.hunks) {
      h.removed.forEach((l, i) => {
        const n = h.oldStart + i;
        if (!baseInert(n, l)) lineText(l, kind(baseKinds, n) === 'markup', changedText, keys);
      });
      h.added.forEach((l, i) => {
        const n = h.newStart + i;
        if (!headInert(n, l)) lineText(l, kind(headKinds, n) === 'markup', changedText, keys);
      });
    }
    if (!MAPPED.test(path)) continue;

    // The coverage map.
    if (!map) {
      everything('no coverage map yet');
      continue;
    }
    const at = c.status === 'A' ? undefined : mapFile(c.oldPath);
    if (!at) {
      if (c.status !== 'A' && repo.toMap?.(c.oldPath)) continue; // no page of the suite loads it
      // Newer than the map: what its importers' pages load. An importer this diff changes (a new
      // one too) uses it where it changed (the import alone is inert), so those lines' specs are
      // the ones; one nothing but unit tests imports runs in no spec, unless SvelteKit loads it
      // (a route, the hooks, the service worker).
      const importers = repo.importers?.(path) ?? [];
      const users = importers.filter((u) => !UNIT_TEST.test(u));
      if (!users.length && !ENTRY.test(path)) continue;
      const mapped = users.filter((u) => !changedPaths.has(u) && mapFile(u));
      const targetHead = path.endsWith('.svelte') ? '' : (repo.read('head', path) ?? '');
      if (!mapped.length && !users.some((u) => changedPaths.has(u)))
        everything(`${path} is newer than the coverage map, and no file in it imports it`);
      for (const u of mapped) {
        const why = `${posix.basename(u)} imports ${posix.basename(path)} (newer than the map)`;
        // Only with a map that has elements (its rules, iycdHf3G), and only for a module that
        // only declares at its top level: one with side effects runs on every page loading it.
        const at =
          withEls && declaresOnly(targetHead.split('\n'), 0)
            ? usesOf(u, path, repo.read('head', u) ?? '', mapFile(u)!)
            : 'loaded';
        if (at === 'loaded') fromMap(mapFile(u)!.f.loaded(), why);
        else for (const [x, set] of at) fromMap(set, `${why}: uses it on line ${x}`);
      }
      continue;
    }
    const { f, toMap } = at;
    const name = posix.basename(toMap.path);
    if (c.status === 'D') {
      fromMap(f.anyHit(), `deleted ${name}`);
      continue;
    }
    const loaded = (why: string) => fromMap(f.loaded(), `loads ${name} (${why})`);
    const neverRendered = () =>
      svelte && !!els?.length && els.every((e) => !f.set(e[4]).length) && !f.anyHit().length;
    /** The specs that ran the nearest lines anything ran, around map line `m`. */
    const nearRuns = (before: number | null, after: number | null) => {
      const b = before === null ? null : f.nearestRun(before, -1);
      const a = after === null ? null : f.nearestRun(after, 1);
      for (const x of [b, a]) if (x !== null) fromMap(f.hit(x), `near ${name}:${x}`);
      // A template no spec ever rendered (none of its lines ran, none of its elements was on a
      // page): no spec can see its markup. Only with a map that has elements, which proves the
      // recorder ran.
      if (b === null && a === null && !neverRendered()) loaded('nothing near ran');
    };
    /**
     * A line at the map's commit: the specs that ran it, or loaded it for top-level code; for
     * markup without code of its own (static parts of a template) the nearest lines that ran;
     * for style every spec that loaded the component.
     */
    const line = (m: number, text: string | undefined, k: Kind) => {
      const hit = f.hit(m);
      if (hit.length) fromMap(hit, `runs ${name}:${m}`);
      if (f.top(m)) loaded(`top-level code, line ${m}`);
      else if (f.code(m)) return;
      else if (k === 'style') loaded('style');
      else if (k === 'markup') nearRuns(m, m);
      else if (SIDE_EFFECT_IMPORT.test(text ?? '')) loaded(`imports, line ${m}`);
    };
    /** A spot without a line at the map's commit (an insertion, a line newer than the map). */
    const around = (before: number | null, after: number | null, k: Kind) => {
      if (k === 'style') return loaded('style');
      if (k === 'markup') return nearRuns(before, after);
      const b = before === null ? null : f.nearest(before, -1);
      const a = after === null ? null : f.nearest(after, 1);
      for (const x of [b, a]) if (x !== null) line(x, undefined, k);
      if (b === null && a === null) loaded('no code near');
    };
    // Markup-only changes: by the element they're in (elementsOf, iycdHf3G).
    const els = svelte ? f.els() : undefined;
    let scans: { base: Scan; head: Scan } | undefined;
    const markup = (h: Hunk): boolean => {
      if (!els?.length) return false;
      const removed = range(h.oldStart, h.oldLines);
      const added = range(h.newStart, h.newLines);
      if (
        !removed.every((l) => kind(baseKinds, l) === 'markup') ||
        !added.every((l) => kind(headKinds, l) === 'markup')
      )
        return false;
      scans ??= { base: scanMarkup(base), head: scanMarkup(head) };
      const ch = literalChange(scans.base, removed, scans.head, added, cssClass);
      if (!ch || ch.tier === 2) return false;
      // A class token a spec or the app's code looks for (toHaveClass, closest('.x')): behaviour.
      if (ch.tokens.some(lookedFor)) return false;
      // Blank lines, comments: nothing renders, nothing to pick.
      if (ch.why === 'nothing that renders') return true;
      // The map's lines of the change: its removed lines, or around an insertion (and a line
      // written since the map) the lines next to it.
      const spots: (number | [number | null, number | null])[] = [];
      if (!removed.length) {
        const after = h.oldStart + 1;
        spots.push([nearestBack(toMap, after - 1), nearestOn(toMap, after)]);
      }
      for (const l of removed) {
        const m = toMap(l);
        spots.push(m ?? [nearestBack(toMap, l), nearestOn(toMap, l)]);
      }
      const hit = new Set<MapEl>();
      for (const sp of spots) {
        const found = typeof sp === 'number' ? elementsAt(els, sp) : holding(els, sp);
        if (!found.length) return false;
        for (const e of found) hit.add(e);
      }
      const picks: [number[], string][] = [];
      for (const e of hit) {
        // An element no page ever carried (a component that doesn't hand its props to the DOM):
        // the map can't tell who sees it.
        if (!f.set(e[4]).length) return false;
        const at = `${name}:${e[0]}`;
        picks.push([
          f.set(e[6]),
          `markup ${at}, ${TIER_NAMES[ch.tier]} (${ch.why}): on the page while looking at pixels`,
        ]);
        if (ch.tier === 1) {
          picks.push([f.set(e[5]), `markup ${at}, layout (${ch.why}): touches it`]);
          picks.push([
            f.set(e[7]),
            `markup ${at}, layout (${ch.why}): on the page while looking at layout`,
          ]);
        }
      }
      for (const [set, why] of picks) fromMap(set, why);
      if (ch.tier === 1)
        for (const b of CSS_BROAD)
          if (headText.has(b)) add(b, `markup ${name}, layout: a broad layout check`);
      return true;
    };
    for (const h of c.hunks) {
      if (markup(h)) continue;
      // Comments, blank lines and imports change nothing that runs (inertLines).
      const removed = range(h.oldStart, h.oldLines).filter(
        (l) => !baseInert(l, h.removed[l - h.oldStart]!),
      );
      if (!removed.length) {
        const added = range(h.newStart, h.newLines).filter(
          (l) => !headInert(l, h.added[l - h.newStart]!),
        );
        if (!added.length) continue;
        // Inserted after base line oldStart (in place of inert lines): style wins, then markup.
        const ks = added.map((l) => kind(headKinds, l));
        const text = added.map((l) => h.added[l - h.newStart]!);
        if (ks.every((k) => k === 'script') && declaresOnly(text, svelte ? 2 : 0)) continue;
        const k = ks.includes('style') ? 'style' : ks.includes('markup') ? 'markup' : 'script';
        const after = h.oldLines ? h.oldStart + h.oldLines : h.oldStart + 1;
        around(nearestBack(toMap, after - 1), nearestOn(toMap, after), k);
        continue;
      }
      for (const l of removed) {
        const m = toMap(l);
        if (m === null) around(nearestBack(toMap, l), nearestOn(toMap, l), kind(baseKinds, l));
        else line(m, h.removed[l - h.oldStart], kind(baseKinds, l));
      }
    }
  }

  // The server: the routes a change reaches, the specs whose pages (or helpers) call them.
  if (serverChanges.length) {
    if (!map) everything('no coverage map yet (it holds the requests)');
    else {
      const graph = new ImportGraph(repo);
      const server = repo.serverFiles ?? [];
      const modules = server.filter((f) => ROUTES.test(f));
      const hit = new Map<string, string>(); // "METHOD path" → why
      for (const c of serverChanges) {
        const path = c.status === 'D' ? c.oldPath : c.path;
        const name = posix.basename(path);
        if (ROUTES.test(path)) {
          const head = repo.read('head', c.path) ?? '';
          const base = repo.read('base', c.oldPath) ?? '';
          const lines = c.hunks.flatMap((h) => [
            ...(h.oldLines ? range(h.oldStart, h.oldLines).map((l) => ['base', l] as const) : []),
            ...(h.newLines ? range(h.newStart, h.newLines) : [h.newStart]).map(
              (l) => ['head', l] as const,
            ),
          ]);
          for (const [side, l] of lines)
            for (const r of routeAt(side === 'base' ? base : head, l))
              hit.set(`${r.method} ${r.path}`, `changes ${name}`);
          continue;
        }
        const users = modules.filter((m) =>
          graph.reaches(m, path, (p) => SERVER.test(p) && !ROUTES.test(p)),
        );
        if (!users.length) {
          everything(`server code no route module imports: ${path}`);
          continue;
        }
        for (const m of users)
          for (const r of routes(repo.read('head', m) ?? ''))
            hit.set(`${r.method} ${r.path}`, `${posix.basename(m)} uses ${name}`);
      }
      const calls = (route: string, req: string) => {
        const [method, path] = route.split(' ') as [string, string];
        return requestMatches({ method, path }, req);
      };
      for (const [spec, reqs] of Object.entries(map.requests))
        for (const [route, why] of hit) {
          const req = reqs.find((q) => calls(route, q));
          if (req && headText.has(spec)) add(spec, `calls ${req} (${why})`);
        }
      // The helpers' own requests from Node (setUp's sign-up and keys): the specs using them.
      for (const h of helpers)
        for (const [n, body] of declarations(headText.get(h) ?? ''))
          for (const m of body.matchAll(/['"`](\/api\/[^'"`$?]*)/g))
            for (const [route, why] of hit)
              if (
                !changedNames.has(n) &&
                /\.(get|post|put|delete|patch|fetch)\b/.test(body) &&
                calls(route, `${route.split(' ')[0]} ${m[1]}`)
              )
                changedNames.set(n, `calls ${m[1]} (${why})`);
    }
  }

  // Global CSS: what its changed rules reach (affected-css.ts, CSSsel).
  if (cssChanges.length) {
    const sources = map ? repo.sources?.() : undefined;
    if (!map) everything('no coverage map yet (global CSS)');
    else if (!sources)
      everything(`global CSS: ${cssChanges.map((c) => c.path).join(', ')} (no sources to read)`);
    else {
      const css = new Map<string, { base: string | null; head: string | null }>();
      const app = new Map<string, { base: string | null; head: string | null }>();
      for (const [p, t] of sources) (CSS.test(p) ? css : app).set(p, t);
      const r = cssSelect(cssChanges, {
        css,
        sources: app,
        ran: (path, lines, headOnly) => cssRan(path, lines, headOnly, repo, mapFile),
        loaded: (path) => cssLoaded(path, repo, mapFile),
        total: map.specs.length,
        looks: looking(specs, helpers, headText, map),
      });
      for (const w of r.all) everything(w);
      if (!r.all.length) {
        for (const [i, why] of r.specs) {
          const s = map.specs[i]!;
          if (headText.has(s)) add(s, why);
        }
        for (const [n, why] of r.names) {
          const re = new RegExp(`(?<![\\w-])${escapeRe(n)}(?![\\w-])`);
          for (const s of specs) if (re.test(headText.get(s) ?? '')) add(s, `names ${n} (${why})`);
          for (const h of helpers)
            for (const [d, body] of declarations(headText.get(h) ?? ''))
              if (!changedNames.has(d) && re.test(body)) changedNames.set(d, `names ${n} (${why})`);
        }
        if (r.changed)
          for (const b of CSS_BROAD)
            if (headText.has(b)) add(b, 'CSS changed: a broad layout check');
      }
    }
  }

  // Text: the specs and helpers holding a string the diff adds or removes.
  const changed = [...changedText.keys()].filter((s) => useful(s) && !code(s));
  for (const k of keys) {
    for (const side of ['base', 'head'] as const) {
      // Plural or variant messages are objects: their texts are the strings inside.
      for (const v of leaves(repo.messages[side][k]))
        for (const part of fragments(v)) {
          changed.push(part);
          changedText.set(part, true);
        }
    }
  }
  // A message whose text changed: every spec whose pages rendered it sees the new one.
  for (const k of retold) {
    const set = map?.messages[k];
    if (set !== undefined) fromMap(map!.sets[set]!, `renders message ${k}`);
  }
  const unique = [...new Set(changed)];
  for (const file of repo.e2eFiles) {
    const text = headText.get(file) ?? '';
    if (SPEC.test(file)) {
      const list = specStrings(text);
      const hit = pair(unique, list, changedText);
      if (hit) add(file, hit);
    } else
      for (const [n, body] of declarations(text)) {
        const list = specStrings(body);
        const hit = pair(unique, list, changedText);
        if (hit && !changedNames.has(n)) changedNames.set(n, hit);
      }
  }

  // Helpers: the names changed, the helpers using them (transitively), the specs using any.
  for (let grew = true; grew;) {
    grew = false;
    for (const h of helpers)
      for (const [n, body] of declarations(headText.get(h) ?? '')) {
        if (changedNames.has(n)) continue;
        const used = [...changedNames.keys()].find((x) => word(body, x));
        if (used) {
          changedNames.set(n, `uses ${used}: ${changedNames.get(used)}`);
          grew = true;
        }
      }
  }
  for (const s of specs) {
    const text = headText.get(s) ?? '';
    for (const [n, why] of changedNames) if (word(text, n)) add(s, `uses helper ${n} (${why})`);
  }
  // A helper file changed outside its declarations: the specs importing it, through helpers too.
  const graph = new ImportGraph(repo);
  for (const [file, why] of changedHelperFiles)
    for (const s of specs) if (graph.reaches(s, file, (p) => HELPER.test(p))) add(s, why);

  // Imports from outside the app: apps/cli for agents.spec, e2e-marketing's demo data, fixtures.
  for (const c of changes) {
    const path = c.status === 'D' ? c.oldPath : c.path;
    if (HELPER.test(path) || /\.test\.ts$/.test(path)) continue;
    if (MAPPED.test(path) && !/\/test-fixtures?\//.test(path)) continue;
    for (const s of specs)
      if (graph.reaches(s, path, (p) => !MAPPED.test(p))) add(s, `imports ${path}`);
  }
  return sel;
}

const short = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);

/** What a spec does to look at pixels or styles (CSSsel: what a paint-only change can break). */
const LOOKS =
  /getComputedStyle|computedStyleMap|toHaveCSS|\.screenshot\(|toHaveScreenshot|captureScreenshot|startScreencast|getImageData|createImageBitmap|toDataURL|readPixels/;

/**
 * The specs that look at pixels or styles (as map indexes): LOOKS in the spec, or a helper
 * (transitively) that does (clippedEdges, frames, settled, …).
 */
function looking(
  specs: string[],
  helpers: string[],
  text: Map<string, string>,
  map: CoverageMap,
): Set<number> {
  const decls = helpers.flatMap((h) => [...declarations(text.get(h) ?? '')]);
  const names = new Set(decls.filter(([, b]) => LOOKS.test(b)).map(([n]) => n));
  for (let grew = true; grew;) {
    grew = false;
    for (const [n, b] of decls)
      if (!names.has(n) && [...names].some((x) => word(b, x))) {
        names.add(n);
        grew = true;
      }
  }
  const out = new Set<number>();
  for (const s of specs) {
    const t = text.get(s) ?? '';
    const i = map.specs.indexOf(s);
    if (i >= 0 && (LOOKS.test(t) || [...names].some((n) => word(t, n)))) out.add(i);
  }
  return out;
}

type MapAt = (path: string) => { f: MapFile; toMap: (line: number) => number | null } | undefined;

/** Lines of a .svelte file's `<script module>` (run once, when the module loads). */
function moduleScript(src: string): Set<number> {
  const out = new Set<number>();
  let open = false;
  src.split('\n').forEach((line, i) => {
    if (/^\s*<script\b[^>]*\b(module|context=["']module["'])/.test(line)) open = true;
    if (open) out.add(i + 1);
    if (open && line.includes('</script>')) open = false;
  });
  return out;
}

/**
 * The specs whose pages ran a file's mention of a name (CSSsel): a mention on a line of code
 * inside a function, the specs that ran that line; in a .svelte file's static markup (no code of
 * its own), every spec that rendered the component; in its `<script module>`, a .ts file's
 * top-level code, a line the map has no code on or one newer than the map, every spec that
 * loaded the file.
 */
function cssRan(path: string, lines: number[], headOnly: boolean, repo: Repo, at: MapAt): Reach {
  if (path === SHELL) return 'all';
  const m = at(path);
  if (!m) return newerThanMap(path, repo, at, true);
  const { f, toMap } = m;
  const svelte = path.endsWith('.svelte');
  const mod = svelte ? moduleScript(repo.read('base', path) ?? '') : new Set<number>();
  if (headOnly) return new Set(svelte ? f.anyHit() : f.loaded());
  const out = new Set<number>();
  for (const l of lines) {
    const x = toMap(l);
    if (mod.has(l)) return new Set(f.loaded());
    if (x !== null && f.code(x) && !f.top(x)) for (const i of f.hit(x)) out.add(i);
    else if (svelte) for (const i of f.anyHit()) out.add(i);
    else return new Set(f.loaded());
  }
  return out;
}

/** The specs whose pages loaded a file (a stylesheet's importer). */
function cssLoaded(path: string, repo: Repo, at: MapAt): Reach {
  if (path === SHELL) return 'all';
  const m = at(path);
  return m ? new Set(m.f.loaded()) : newerThanMap(path, repo, at, false);
}

/**
 * A file the map doesn't have: none when it's at the map's commit (no spec loaded it), else
 * (newer than the map) where its importers ran (`ran`: rendered) or loaded; can't tell without one.
 */
function newerThanMap(path: string, repo: Repo, at: MapAt, ran: boolean): Reach {
  if (repo.toMap?.(path)) return new Set();
  const users = (repo.importers?.(path) ?? []).filter((u) => !UNIT_TEST.test(u) && at(u));
  if (!users.length) return 'all';
  const out = new Set<number>();
  for (const u of users) {
    const { f } = at(u)!;
    for (const i of ran && u.endsWith('.svelte') ? f.anyHit() : f.loaded()) out.add(i);
  }
  return out;
}

/** The first changed string a spec's strings match, as a reason. */
function pair(changed: string[], spec: string[], label: Map<string, boolean>): string | null {
  for (const c of changed) {
    const s = spec.find((x) => matches(c, x, label.get(c) ?? true));
    if (s !== undefined)
      return c === s ? `text "${short(c)}"` : `text "${short(c)}" ~ "${short(s)}"`;
  }
  return null;
}

type Kind = 'script' | 'markup' | 'style';

/** A .svelte file's <script> and <style> lines (1-based); the rest is markup. */
export function sections(src: string): Map<number, Kind> {
  const out = new Map<number, Kind>();
  let open: 'script' | 'style' | null = null;
  src.split('\n').forEach((line, i) => {
    const start = /^\s*<(script|style)\b/.exec(line);
    if (!open && start) open = start[1] as 'script' | 'style';
    if (open) out.set(i + 1, open);
    if (open && line.includes(`</${open}>`)) open = null;
  });
  return out;
}

/** Relative imports among files at head, read once each. */
class ImportGraph {
  private edges = new Map<string, string[]>();
  private repo: Repo;
  constructor(repo: Repo) {
    this.repo = repo;
  }
  private of(file: string): string[] {
    let e = this.edges.get(file);
    if (e) return e;
    const text = this.repo.read('head', file) ?? '';
    e = [];
    // Static imports (not type-only ones: gone at runtime), dynamic ones, files read by URL.
    const IMPORT =
      /(?:^|[\n;])\s*(?:import|export)\s+(type\s+)?(?:[^'";]*?\bfrom\s*)?['"](\.[^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]|new URL\(\s*[`'"](\.[^`'"$]+)/g;
    for (const m of text.matchAll(IMPORT)) {
      if (m[1]) continue;
      const rel = (m[2] ?? m[3] ?? m[4])!;
      e.push(posix.normalize(posix.join(posix.dirname(file), rel)));
    }
    this.edges.set(file, e);
    return e;
  }
  /** Whether `from` imports `target`, directly or through files `through` allows. */
  reaches(
    from: string,
    target: string,
    through: (p: string) => boolean,
    seen = new Set<string>(),
  ): boolean {
    if (seen.has(from)) return false;
    seen.add(from);
    for (const base of this.of(from)) {
      const candidates = [
        base,
        base.replace(/\.js$/, '.ts'),
        ...['.ts', '.js', '.svelte', '/index.ts'].map((x) => base + x),
      ];
      if (candidates.includes(target) || (base.endsWith('/') && target.startsWith(base)))
        return true;
      for (const p of candidates)
        if (
          /\.(ts|js)$/.test(p) &&
          through(p) &&
          this.repo.read('head', p) !== null &&
          this.reaches(p, target, through, seen)
        )
          return true;
    }
    return false;
  }
}

/** `import … from '<rel>'` statements: their local names and the path they name. */
const IMPORT_FROM = /(?:^|\n)\s*import\s+(?!type\s)([^'";]+?)\s+from\s*['"](\.[^'"]+)['"]/g;

/**
 * Where `user` (a file the map has) uses what it imports from `target` (one newer than the map),
 * as map lines with the specs that ran them, or 'loaded' when that can't be told line by line: a
 * use at the top level, on a line written since the map or without code at the map, an import it
 * can't read (`* as`, a re-export).
 */
export function usesOf(
  user: string,
  target: string,
  src: string,
  m: { f: MapFile; toMap: (line: number) => number | null },
): [number, number[]][] | 'loaded' {
  const names: string[] = [];
  const importLines = new Set<number>();
  for (const im of src.matchAll(IMPORT_FROM)) {
    const p = posix.normalize(posix.join(posix.dirname(user), im[2]!));
    const same = [p, p.replace(/\.js$/, '.ts'), `${p}.ts`, `${p}.svelte`, `${p}/index.ts`].includes(
      target,
    );
    if (!same) continue;
    const start = src.slice(0, im.index + im[0].indexOf('import')).split('\n').length;
    const end = src.slice(0, im.index + im[0].length).split('\n').length;
    for (let l = start; l <= end; l++) importLines.add(l);
    const spec = im[1]!.trim();
    if (spec.includes('*')) return 'loaded';
    const def = /^([\w$]+)\s*(,|$)/.exec(spec);
    if (def) names.push(def[1]!);
    const braces = /\{([^}]*)\}/.exec(spec);
    if (braces)
      for (const part of braces[1]!.split(',')) {
        const local = part
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)
          .at(-1)
          ?.trim();
        if (local && !/^type\s/.test(part.trim())) names.push(local);
      }
  }
  if (!names.length) return 'loaded';
  const out = new Map<number, number[]>();
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (
      importLines.has(i + 1) ||
      !names.some((n) => word(lines[i]!, n) || word(lines[i]!, `$${n}`))
    )
      continue;
    const x = m.toMap(i + 1);
    if (x === null || m.f.top(x) || !m.f.code(x)) return 'loaded';
    out.set(x, m.f.hit(x));
  }
  // A use this can't see (or none): every page that loads the importer, as before.
  return out.size ? [...out] : 'loaded';
}

/**
 * The elements a markup line is in: those starting or ending on it, else the innermost one
 * holding it (a line of its start tag, or of its content).
 */
export function elementsAt(els: MapEl[], line: number): MapEl[] {
  const on = els.filter((e) => e[0] === line || e[2] === line);
  // The innermost other element holding the line: its own text may be on it too.
  let inner: MapEl | undefined;
  for (const e of els)
    if (!on.includes(e) && e[0] <= line && line <= e[2] && (!inner || e[0] >= inner[0])) inner = e;
  return inner ? [...on, inner] : on;
}

/** Where markup was inserted between two map lines (either may be null): the innermost element holding both. */
function holding(els: MapEl[], [before, after]: [number | null, number | null]): MapEl[] {
  const lines = [before, after].filter((x): x is number => x !== null);
  if (!lines.length) return [];
  let inner: MapEl | undefined;
  for (const e of els)
    if (lines.every((l) => e[0] <= l && l <= e[2]) && (!inner || e[0] >= inner[0])) inner = e;
  return inner ? [inner] : [];
}

const range = (start: number, n: number) => Array.from({ length: n }, (_, i) => start + i);

/** The nearest base line at or before `l` that the map has, as its map line. */
function nearestBack(toMap: (l: number) => number | null, l: number): number | null {
  for (let x = l; x >= 1; x--) {
    const m = toMap(x);
    if (m !== null) return m;
  }
  return null;
}
function nearestOn(toMap: (l: number) => number | null, l: number): number | null {
  for (let x = l; x <= l + 2000; x++) {
    const m = toMap(x);
    if (m !== null) return m;
  }
  return null;
}

/** A line of messages/en.json: `"key": "text",`. */
function messageEntry(line: string, into: Map<string, boolean>, keys: Set<string>) {
  const m = /^\s*"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(line);
  if (!m) return;
  keys.add(m[1]!);
  for (const part of fragments(m[2]!)) into.set(part, true);
}

/** The strings in a JSON value (a message's text, or its variants'). */
function leaves(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (v && typeof v === 'object') return Object.values(v).flatMap(leaves);
  return [];
}

/**
 * A message's text between its {params}: whole, or the parts long enough to be looked for (a
 * part like "the key of" isn't).
 */
export function fragments(text: string): string[] {
  const parts = text.split(/\{[^}]*\}/).map(norm);
  if (parts.length === 1) return parts;
  return parts.filter((p) => p.split(' ').length >= 3 && p.length >= 12);
}

/** The strings and message keys of a changed line (a .svelte file's markup: its text too). */
function lineText(line: string, markup: boolean, into: Map<string, boolean>, keys: Set<string>) {
  for (const k of messageKeys(line)) keys.add(k);
  // A comment (a block comment's inner lines too, and HTML's): its words aren't the app's.
  if (/^\s*(\*|\/\/|\/\*|<!--)/.test(line)) return;
  // In code, one lowercase word ('task', 'open') is a value, not text a test looks for.
  const strings = markup
    ? markupText(line)
    : literals(line)
        .map((l) => l.value)
        .filter((v) => /[A-Z\s-]/.test(v.trim()));
  for (const v of strings) {
    const n = norm(v);
    into.set(n, into.get(n) || /^[A-Z]/.test(v.trim()));
  }
}

const word = (text: string, name: string) =>
  new RegExp(`(?<![\\w$.])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`).test(text);

const DECL =
  /^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;

/** A file's top-level declarations: name → its text (up to the next one). */
export function declarations(src: string): Map<string, string> {
  const out = new Map<string, string>();
  let name: string | null = null;
  let body: string[] = [];
  for (const line of src.split('\n')) {
    const d = DECL.exec(line);
    if (d || /^(import|export\s*\{|export\s*\*)/.test(line)) {
      if (name) out.set(name, body.join('\n'));
      name = d ? d[1]! : null;
      body = [];
    }
    if (name) body.push(line);
  }
  if (name) out.set(name, body.join('\n'));
  return out;
}

/** The top-level declaration line `line` (1-based) belongs to, or null (imports, preamble). */
export function declarationAt(src: string, line: number): string | null {
  let name: string | null = null;
  const lines = src.split('\n');
  for (let i = 0; i < Math.min(line, lines.length); i++) {
    const d = DECL.exec(lines[i]!);
    if (d) name = d[1]!;
    else if (/^(import|export\s*\{|export\s*\*)/.test(lines[i]!)) name = null;
  }
  return name;
}

// --- The map's file and the CLI's git work ------------------------------------------------------

export const MAP_ASSET = 'e2e-coverage-map.json.gz';

export const readMap = (gz: Buffer): CoverageMap =>
  JSON.parse(gunzipSync(gz).toString('utf8')) as CoverageMap;

/** A cached copy of the published map, by the ID of the run that made it. */
export function cachedMap(id: number, fetchIt: () => Promise<Buffer>): Promise<CoverageMap> {
  const dir = join(homedir(), '.cache/affected-specs');
  const file = join(dir, `map-${id}.json.gz`);
  if (existsSync(file)) return Promise.resolve(readMap(readFileSync(file)));
  return fetchIt().then((gz) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, gz);
    return readMap(gz);
  });
}

/** The selection on one line: `e2e` for the whole suite, `e2e:<spec>,…`, or '' for none. */
export function checkArg(sel: Selection): string {
  if (sel.all.length) return 'e2e';
  const specs = [...sel.specs.keys()].sort().map((s) => s.replace(/^apps\/web\//, ''));
  return specs.length ? `e2e:${specs.join(',')}` : '';
}

export function summary(sel: Selection, total: number): string {
  if (sel.all.length)
    return `the whole suite (${total} specs): ${sel.all.slice(0, 3).join('; ')}${sel.all.length > 3 ? ` (+${sel.all.length - 3})` : ''}`;
  return `${sel.specs.size} of ${total} specs`;
}
