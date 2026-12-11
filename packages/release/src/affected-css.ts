/**
 * What a change to the web app's CSS can reach (CSSsel), for dev/affected-specs (affected.ts):
 * each stylesheet is read as rules on both sides of the diff, and every rule that changed (a
 * declaration, a selector, a rule added, removed or moved) counts for what its selector can
 * match. The specs are those whose pages ran a file naming what the selector needs (a class, a
 * data- attribute or its value, an id); a custom property counts where it's used (var(), Tailwind's
 * `bg-(--x)`, other rules, transitively; Tailwind theme values through their utilities), a
 * @keyframes where an `animation` names it. What can't be placed (a selector on html, body or
 * a bare element; @font-face, @theme, @import and other directives; a parse failure) is the
 * whole suite. Text matches are generous on purpose: selecting too much costs minutes, too
 * little a red main.
 */

/** Spec indexes (the coverage map's), or every spec: can't tell. */
export type Reach = Set<number> | 'all';

const union = (a: Reach, b: Reach): Reach =>
  a === 'all' || b === 'all' ? 'all' : new Set([...a, ...b]);
const intersect = (a: Reach, b: Reach): Reach =>
  a === 'all' ? b : b === 'all' ? a : new Set([...a].filter((x) => b.has(x)));

// --- Parsing ------------------------------------------------------------------------------------

export type CssItem = {
  /**
   * decl: a declaration in a style rule (in @theme: on :root); block: an at-rule taken whole
   * (@keyframes, @font-face, @property, @custom-variant, …); statement: one without a block
   * (@import, `@layer a;`, @source, @apply in a rule, …)
   */
  kind: 'decl' | 'block' | 'statement';
  /** The at-rules around it (`@media (…)`, `@layer base`, `@theme inline`, `@utility x`), outermost first */
  context: string[];
  /** The style rule's selector list, nesting resolved ('' outside one) */
  selector: string;
  /** decl: the property; block and statement: the at-rule (`@keyframes`) */
  name: string;
  /** block and statement: the at-rule's prelude (the keyframes' name, the property) */
  prelude: string;
  /** decl: the value; block: its body; statement: its prelude (all whitespace-normalised) */
  value: string;
};

export class CssParseError extends Error {}

/** At-rules whose block holds rules: their rules count, under them. */
const GROUP = new Set([
  'media',
  'supports',
  'container',
  'layer',
  'starting-style',
  'scope',
  'document',
]);

const ws = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Comments out (newlines kept), strings left as they are. */
function stripComments(src: string): string {
  let out = '';
  for (let i = 0; i < src.length;) {
    const c = src[i]!;
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new CssParseError('a comment never ends');
      out += src.slice(i, end + 2).replace(/[^\n]/g, ' ');
      i = end + 2;
    } else if (c === '"' || c === "'") {
      const start = i++;
      while (i < src.length && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      if (src[i] !== c) throw new CssParseError('a string never ends');
      out += src.slice(start, ++i);
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * A stylesheet's declarations and at-rules (Tailwind's too), nesting resolved. Throws
 * CssParseError on what it can't read (unbalanced braces, a declaration outside a rule).
 */
export function parseCss(src: string): CssItem[] {
  const text = stripComments(src);
  const out: CssItem[] = [];
  let i = 0;

  /** Up to `;`, `{` (both taken) or `}` (left) outside brackets and strings. */
  const prelude = (): { text: string; end: ';' | '{' | '}' | '' } => {
    const start = i;
    let depth = 0;
    while (i < text.length) {
      const c = text[i]!;
      if (c === '"' || c === "'") {
        i++;
        while (i < text.length && text[i] !== c) i += text[i] === '\\' ? 2 : 1;
      } else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (depth === 0 && (c === ';' || c === '{'))
        return { text: text.slice(start, i++), end: c };
      else if (depth === 0 && c === '}') return { text: text.slice(start, i), end: '}' };
      if (depth < 0) throw new CssParseError('a bracket closes that never opened');
      i++;
    }
    if (depth) throw new CssParseError('a bracket never closes');
    return { text: text.slice(start), end: '' };
  };

  /** Past the block just opened, its text. */
  const skip = (): string => {
    const start = i;
    for (let depth = 1; depth;) {
      const p = prelude();
      if (p.end === '{') depth++;
      else if (p.end === '}') {
        depth--;
        i++;
      } else if (p.end === '') throw new CssParseError('a block never closes');
    }
    return text.slice(start, i - 1);
  };

  const block = (context: string[], selector: string, depth: number): void => {
    for (;;) {
      const p = prelude();
      const t = p.text.trim();
      if (t) {
        const at = /^@([\w-]+)\s*([\s\S]*)$/.exec(t);
        if (p.end === '{') {
          if (!at) block(context, nest(t, selector), depth + 1);
          else {
            const [, name, rest] = at as unknown as [string, string, string];
            const pre = ws(rest);
            const here = [...context, ws(`@${name} ${pre}`)];
            if (GROUP.has(name)) block(here, selector, depth + 1);
            else if (name === 'theme') block(here, ':root', depth + 1);
            else if (name === 'utility') block(here, `.${pre}`, depth + 1);
            else
              out.push({
                kind: 'block',
                context,
                selector,
                name: `@${name}`,
                prelude: pre,
                value: ws(skip()),
              });
          }
        } else if (at) {
          out.push({
            kind: 'statement',
            context,
            selector,
            name: `@${at[1]}`,
            prelude: ws(at[2]!),
            value: ws(at[2]!),
          });
        } else {
          const colon = t.indexOf(':');
          const prop = colon > 0 ? t.slice(0, colon).trim() : '';
          if (!selector || !/^(--[\w-]+|-?[a-zA-Z][\w-]*)$/.test(prop))
            throw new CssParseError(`not a declaration: ${ws(t).slice(0, 60)}`);
          out.push({
            kind: 'decl',
            context,
            selector,
            name: prop.startsWith('--') ? prop : prop.toLowerCase(),
            prelude: '',
            value: ws(t.slice(colon + 1)),
          });
        }
      }
      if (p.end === '}') {
        if (!depth) throw new CssParseError('a block closes that never opened');
        i++;
        return;
      }
      if (p.end === '') {
        if (depth) throw new CssParseError('a block never closes');
        return;
      }
    }
  };
  block([], '', 0);
  return out;
}

/** Splits at commas (or the given characters) outside brackets and strings. */
function splitTop(s: string, at = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"' || c === "'") {
      i++;
      while (i < s.length && s[i] !== c) i += s[i] === '\\' ? 2 : 1;
    } else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth && at.includes(c)) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

/** A nested rule's selector with its parent's put in (`&`, or as its ancestor). */
export function nest(child: string, parent: string): string {
  const list = splitTop(child).map(ws).filter(Boolean);
  if (!parent) return list.map((s) => s.replace(/&/g, ':root')).join(', ');
  // One compound can stand in for `&` as it is; anything else goes in :is().
  const p = /^[^\s,>+~]+$/.test(parent) ? parent : `:is(${parent})`;
  return list.map((s) => (s.includes('&') ? s.replace(/&/g, p) : `${p} ${s}`)).join(', ');
}

// --- What a selector needs ----------------------------------------------------------------------

export type Token =
  { kind: 'class' | 'id'; name: string } | { kind: 'attr'; name: string; value?: string };

/** What an element must have (all of `and`, one of `or`) for a selector to match; 'any': nothing we can name. */
export type Need = { tok: Token } | { and: Need[] } | { or: Need[] } | 'any';

const and = (xs: Need[]): Need => {
  const named = xs.filter((x) => x !== 'any');
  return !named.length ? 'any' : named.length === 1 ? named[0]! : { and: named };
};
const or = (xs: Need[]): Need =>
  xs.some((x) => x === 'any') ? 'any' : xs.length === 1 ? xs[0]! : { or: xs };

const unescape = (s: string) => s.replace(/\\(.)/g, '$1');

/** A selector list's needs: one of its selectors; each needs every compound in it (`:not` names nothing). */
export function needs(list: string): Need {
  return or(
    splitTop(list)
      .map(ws)
      .filter(Boolean)
      .map((s) => and(splitTop(s.replace(/^[>+~]\s*/, ''), ' >+~').map(compound))),
  );
}

function compound(s: string): Need {
  const parts: Need[] = [];
  let i = 0;
  const ident = () => {
    const m = /^(?:\\.|[\w-])+\*?/.exec(s.slice(i));
    i += m ? m[0].length : 0;
    return m ? unescape(m[0]) : '';
  };
  /** From an opening bracket to its partner, the text inside. */
  const inside = (open: string, close: string) => {
    let depth = 0;
    const start = i;
    for (; i < s.length; i++) {
      if (s[i] === '"' || s[i] === "'") {
        const q = s[i++];
        while (i < s.length && s[i] !== q) i += s[i] === '\\' ? 2 : 1;
      } else if (s[i] === open) depth++;
      else if (s[i] === close && !--depth) return s.slice(start + 1, i++);
    }
    return s.slice(start + 1);
  };
  while (i < s.length) {
    const c = s[i]!;
    if (c === '.' || c === '#') {
      i++;
      const name = ident();
      if (name) parts.push({ tok: { kind: c === '.' ? 'class' : 'id', name } });
    } else if (c === '[') {
      const m =
        /^\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*[iIsS]?)?\s*$/.exec(
          inside('[', ']'),
        );
      if (!m) parts.push('any');
      else {
        const value = m[3] ?? m[4] ?? m[5];
        // Only a whole value (= or ~=) is a value an element is given.
        const whole = m[2] === '=' || m[2] === '~=';
        parts.push({
          tok: { kind: 'attr', name: m[1]!.toLowerCase(), ...(whole && value ? { value } : {}) },
        });
      }
    } else if (c === ':') {
      i += s[i + 1] === ':' ? 2 : 1;
      const name = ident().toLowerCase();
      const args = s[i] === '(' ? inside('(', ')') : null;
      if (args !== null && /^(is|where|matches|-webkit-any|-moz-any|has)$/.test(name))
        parts.push(needs(args));
      else parts.push('any');
    } else if (c === '*' || c === '|' || c === '&' || /[\w-]/.test(c)) {
      i++;
      ident();
      parts.push('any');
    } else i++;
  }
  return and(parts);
}

// --- Where it reaches ---------------------------------------------------------------------------

/** What affected.ts knows about the repo and the map. */
export interface CssWorld {
  /** The web app's stylesheets, base and head text (null: not on that side) */
  css: Map<string, { base: string | null; head: string | null }>;
  /** The app's source files (.svelte, .ts, .js, app.html), base and head text */
  sources: Map<string, { base: string | null; head: string | null }>;
  /** The specs whose pages ran a file's mention: at these base lines, or (headOnly) only on the head side */
  ran(path: string, baseLines: number[], headOnly: boolean): Reach;
  /** The specs whose pages loaded a file (a stylesheet's importer) */
  loaded(path: string): Reach;
  /** How many specs the map has */
  total: number;
  /**
   * The specs that look at pixels or styles (screenshots, getComputedStyle, toHaveCSS, or a
   * helper that does): the only ones a paint-only change can break.
   */
  looks: Set<number>;
}

export type CssChange = { path: string; oldPath: string; status: 'A' | 'M' | 'D' | 'R' };

export type CssSelection = {
  /** Why the whole suite runs (empty: it doesn't) */
  all: string[];
  /** Spec index → why */
  specs: Map<number, string>;
  /** How many items of the sheets changed (0: comments, formatting) */
  changed: number;
  /** Names the changed rules hold (classes, data- values, custom properties, keyframes) → why: specs and helpers naming one run too */
  names: Map<string, string>;
};

/** Above this share of the specs, the whole suite runs: listing nearly all saves nothing. */
export const CSS_MOST = 0.8;

/**
 * Classes and attributes the app's libraries put on elements (bits-ui, dnd-kit, PhotoSwipe,
 * Excalidraw, ProseMirror, Mermaid), or the browser's own: an app file naming one says nothing
 * about where it shows.
 */
const LIBRARY_CLASS =
  /^(pswp|excalidraw|ProseMirror|tiptap|mermaid|cm-|katex|hljs|tippy|sonner|Excalidraw)/;
const LIBRARY_DATA =
  /^data-(state|disabled|checked|highlighted|selected|orientation|side|align|placeholder|value|open|closed|active|pressed|focused|invalid|readonly|required|motion|type|status|position|label|group|segment|today|unavailable|indeterminate|inactive|nested|nested-open|starting-style|ending-style|bounded|min|max|heading-level|range-\w+|selection-\w+|outside-\w+|delay-duration|dnd-.*|bits-.*|sonner-.*|vaul-.*|melt-.*|(dialog|alert-dialog|dropdown-menu|context-menu|menubar|menu|popover|select|tooltip|tabs|accordion|collapsible|combobox|command|slider|switch|checkbox|radio-group|toggle|toggle-group|scroll-area|calendar|range-calendar|date-field|pin-input|link-preview|navigation-menu|pagination|progress|avatar|label|separator|meter|rating-group|time-field)-.*)$/;

/**
 * Custom properties CSS we don't read uses (Tailwind's own and its theme namespaces,
 * tw-animate-css, bits-ui, PhotoSwipe): their users can't be listed.
 */
const EXTERNAL_PROP =
  /^--(tw|bits|radix|kb|reka|ngp|pswp|color|font|default|spacing|radius|text|leading|tracking|shadow|inset-shadow|drop-shadow|ease|animate|breakpoint|container|blur|perspective|aspect|excalidraw)(-|$)/;
/** Tailwind theme namespaces whose values are utilities named `<utility>-<name>` */
const THEME_NS =
  /^--(color|font|text|radius|shadow|inset-shadow|drop-shadow|ease|animate|spacing|leading|tracking|blur|perspective|aspect|container)-([\w-]+)$/;

/**
 * Properties that only change how things are painted: no layout, hit testing, stacking context,
 * containing block or timing (not opacity, filter, backdrop-filter, mask, clip-path, transform,
 * transition: those make a stacking context or move things). A test that doesn't look at pixels
 * or styles can't tell them apart (Playwright's visible, stable and hit checks don't see them).
 */
const PAINT =
  /^(color|background(-color|-image|-position(-[xy])?|-size|-repeat|-origin|-clip|-attachment|-blend-mode)?|box-shadow|text-shadow|outline(-color|-style|-width|-offset)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?-color|caret-color|accent-color|fill|fill-opacity|stroke|stroke-opacity|text-decoration(-color|-line|-style|-thickness)?|text-underline-offset|column-rule-color|-webkit-tap-highlight-color|stop-color|flood-color|lighting-color)$/;
/** Tailwind utilities whose arbitrary value (`bg-(--x)`, `shadow-[var(--x)]`) is a colour or a shadow. */
const PAINT_UTILITY =
  'bg|shadow|inset-shadow|ring|ring-offset|outline|border|border-[trblxyse]|divide|fill|stroke|from|via|to|decoration|caret|accent|placeholder|text-shadow';
/** What comes before a custom property used for paint only: in Tailwind, or a <style>'s declaration. */
const PAINT_USE = new RegExp(
  [
    `(?<![\\w-])(${PAINT_UTILITY})-\\(\\s*(color:\\s*)?$`,
    `(?<![\\w-])(${PAINT_UTILITY})-\\[[^\\]\\s]*var\\(\\s*$`,
    `\\[(${PAINT.source.slice(2, -2)}):[^\\]\\s]*var\\(\\s*$`,
    `(^|[;{\\s"'])(${PAINT.source.slice(2, -2)})\\s*:[^;{}]*var\\(\\s*$`,
  ].join('|'),
);

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const word = (s: string) => new RegExp(`(?<![\\w-])${escapeRe(s)}(?![\\w-])`, 'g');
/** Before a value in a selector: `[data-x='` (a query, not where the value is set) */
const QUERY_VALUE = /\[\s*[\w-]+\s*[~|^$*]?=\s*['"]?$/;

/**
 * Where an app file sets a data- attribute: markup (`data-x=…`, `data-x` alone), a name in quotes
 * (`setAttribute('data-x', …)`, a props object; not get/has/removeAttribute), a dataset write.
 * Not `[data-x]` in a selector string.
 */
function setters(name: string): RegExp[] {
  const rest = camel(name.slice(5));
  return [
    new RegExp(`(?<![\\w[-])(?<!\\[\\s+)${escapeRe(name)}(?=\\s*[=/>]|\\s+[\\w{/>]|\\s*$)`, 'gm'),
    new RegExp(`(?<!(?:get|has|remove)Attribute\\(\\s*)['"]${escapeRe(name)}['"]`, 'g'),
    new RegExp(`dataset\\s*(?:\\.\\s*${rest}|\\[\\s*['"]${rest}['"]\\s*\\])\\s*=(?!=)`, 'g'),
  ];
}

const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** An identifier-like name (has -, _ or a digit): worth looking for in a spec. */
const named = (s: string) => /^-*[a-zA-Z][\w-]*$/.test(s) && /[-_\d]/.test(s.replace(/^-+/, ''));

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);

export function cssSelect(changes: CssChange[], world: CssWorld): CssSelection {
  const sel: CssSelection = { all: [], specs: new Map(), names: new Map(), changed: 0 };
  const everything = (why: string) => {
    if (!sel.all.includes(why)) sel.all.push(why);
  };

  // Every stylesheet's rules, both sides (for a custom property's or keyframes' users).
  const parsed = new Map<string, { base: CssItem[]; head: CssItem[] }>();
  const broken = new Map<string, string>();
  for (const [path, t] of world.css) {
    try {
      parsed.set(path, { base: parseCss(t.base ?? ''), head: parseCss(t.head ?? '') });
    } catch (e) {
      broken.set(path, e instanceof Error ? e.message : String(e));
    }
  }
  const allItems = [...parsed].flatMap(([path, p]) =>
    [...p.base, ...p.head].map((item) => ({ path, item })),
  );

  /**
   * Where in the app's files a pattern shows (and `keep` agrees: a setter, not a query): per
   * file, the base lines, or that it's on the head side only.
   */
  const found = (literal: string, patterns: RegExp[], keep = (_t: string, _i: number) => true) => {
    const out: { path: string; lines: number[]; headOnly: boolean }[] = [];
    for (const [path, t] of world.sources) {
      const lines = (text: string | null) => {
        if (!text?.includes(literal)) return [];
        const at = new Set<number>();
        for (const re of patterns)
          for (const m of text.matchAll(re))
            if (keep(text, m.index)) at.add(text.slice(0, m.index).split('\n').length);
        return [...at];
      };
      const base = lines(t.base);
      if (base.length) out.push({ path, lines: base, headOnly: false });
      else if (lines(t.head).length) out.push({ path, lines: [], headOnly: true });
    }
    return out;
  };
  const ranAll = (hits: ReturnType<typeof found>): Reach =>
    hits.reduce<Reach>((r, h) => union(r, world.ran(h.path, h.lines, h.headOnly)), new Set());

  /**
   * The specs an element with this class, id or data- attribute can show in ('all': can't
   * tell): those that ran a file giving it to an element. A file that only looks for it
   * (`closest('.x')`, `querySelector('[data-x]')`, a `data-[x]:` variant, a <style> rule)
   * gives it to nothing. Named nowhere (a library's, one put together at runtime): 'all'.
   */
  const tokens = new Map<string, Reach>();
  const token = (t: Token): Reach => {
    const key = JSON.stringify(t);
    let r = tokens.get(key);
    if (r) return r;
    let hits: ReturnType<typeof found> = [];
    if (t.kind !== 'attr') {
      if (!LIBRARY_CLASS.test(t.name)) {
        const prefix = t.name.endsWith('-*') ? t.name.slice(0, -1) : null;
        const lit = prefix ?? t.name;
        const sign = t.kind === 'class' ? '.' : '#';
        hits = found(
          lit,
          [prefix ? new RegExp(`(?<![\\w-])${escapeRe(prefix)}`, 'g') : word(lit)],
          (text, i) => text[i - 1] !== sign,
        );
      }
    } else if (t.name.startsWith('data-') && !LIBRARY_DATA.test(t.name)) {
      // A whole value names the element better (`[data-slot='dropdown-menu-item']`), where it's set.
      if (t.value && named(t.value))
        hits = found(
          t.value,
          [word(t.value)],
          (text, i) => !QUERY_VALUE.test(text.slice(Math.max(0, i - 80), i)),
        );
      if (!hits.length) hits = found('data', setters(t.name));
    }
    r = hits.length ? ranAll(hits) : 'all';
    tokens.set(key, r);
    return r;
  };

  const reach = (n: Need): Reach => {
    if (n === 'any') return 'all';
    if ('tok' in n) return token(n.tok);
    if ('or' in n) return n.or.reduce<Reach>((r, x) => union(r, reach(x)), new Set());
    return n.and.reduce<Reach>((r, x) => intersect(r, reach(x)), 'all');
  };
  const selectorReach = (s: string): Reach => reach(needs(s));

  /** A stylesheet's own reach: the specs whose pages loaded what imports it. */
  const scopes = new Map<string, Reach>();
  const scope = (path: string, seen = new Set<string>()): Reach => {
    let r = scopes.get(path);
    if (r) return r;
    if (seen.has(path)) return new Set();
    seen.add(path);
    const name = path.split('/').at(-1)!;
    const imports = new RegExp(`['"](?:[^'"]*/)?${escapeRe(name)}['"]`);
    r = new Set();
    let any = false;
    for (const [p, t] of world.sources)
      if ((t.base && imports.test(t.base)) || (t.head && imports.test(t.head))) {
        any = true;
        r = union(r, world.loaded(p));
      }
    for (const [p, items] of parsed)
      if (
        [...items.base, ...items.head].some((x) => x.name === '@import' && imports.test(x.prelude))
      ) {
        any = true;
        r = union(r, scope(p, seen));
      }
    if (!any) r = 'all';
    scopes.set(path, r);
    return r;
  };

  /** Where a rule's declaration of a custom property, or one naming keyframes, takes effect. */
  const users = new Map<string, Reach>();
  const usersOf = (key: string, literal: string, inSources: RegExp, inValue: RegExp): Reach => {
    let r = users.get(key);
    if (r) return r;
    users.set(key, new Set()); // a cycle adds nothing
    r = ranAll(found(literal, [inSources]));
    for (const { path, item } of allItems) {
      if (r === 'all') break;
      if (!inValue.test(item.value)) continue;
      r = union(r, intersect(effect(item), scope(path)));
    }
    users.set(key, r);
    return r;
  };
  /** A custom property's users: var(--x) anywhere, Tailwind's `bg-(--x)`, code reading it. */
  const propUsers = (prop: string): Reach =>
    EXTERNAL_PROP.test(prop)
      ? 'all'
      : usersOf(prop, prop, word(prop), new RegExp(`var\\(\\s*${escapeRe(prop)}(?![\\w-])`));
  const keyframesUsers = (name: string): Reach =>
    usersOf(
      `@keyframes ${name}`,
      name,
      word(name),
      new RegExp(`(?<![\\w-])${escapeRe(name)}(?![\\w-])`),
    );
  /** A Tailwind theme value: its utilities (`bg-x`, `rounded-x`) and var() users. */
  const themeUsers = (prop: string): Reach => {
    const m = THEME_NS.exec(prop);
    if (!m) return 'all';
    const name = m[2]!;
    const utility = new RegExp(`[a-z0-9\\]]-${escapeRe(name)}(?![\\w-])`, 'g');
    return union(
      ranAll(found(name, [utility])),
      usersOf(prop, prop, word(prop), new RegExp(`var\\(\\s*${escapeRe(prop)}(?![\\w-])`)),
    );
  };

  /**
   * Whether a custom property is used for paint only wherever it's used: in rules (PAINT
   * properties, or other properties used so), Tailwind colour or shadow utilities, a <style>'s
   * paint declaration. Setting it (`--x:`, `style:--x`, setProperty, a tuner's list of names)
   * isn't a use; code reading it (getPropertyValue) or a size is.
   */
  const paints = new Map<string, boolean>();
  const propPaints = (prop: string): boolean => {
    const known = paints.get(prop);
    if (known !== undefined) return known;
    // Tailwind's colour values only make colour utilities; its other values, and libraries', no.
    if (EXTERNAL_PROP.test(prop) && !prop.startsWith('--color-')) return false;
    paints.set(prop, true); // a cycle adds nothing
    let p = true;
    const re = word(prop);
    for (const t of world.sources.values()) {
      for (const text of [t.base, t.head]) {
        if (!p || !text?.includes(prop)) continue;
        for (const m of text.matchAll(re)) {
          const before = text.slice(Math.max(0, m.index - 120), m.index);
          // A use: var(--x) in a <style> or an arbitrary value, Tailwind's `bg-(--x)`, code
          // reading it. Anything else sets it (`--x:`, `style:--x`, setProperty, a list of names).
          if (/getPropertyValue\(\s*['"`]$/.test(before)) p = false;
          else if (/(var\(|[\w\]]-\(\s*(\w+:\s*)?)\s*$/.test(before)) p = PAINT_USE.test(before);
          if (!p) break;
        }
      }
      if (!p) break;
    }
    const uses = new RegExp(`var\\(\\s*${escapeRe(prop)}(?![\\w-])`);
    for (const { item } of allItems) {
      if (!p) break;
      if (!uses.test(item.value)) continue;
      const theme = item.context.some((c) => c.startsWith('@theme'));
      p =
        item.kind === 'decl' &&
        (!item.name.startsWith('--')
          ? !theme && PAINT.test(item.name)
          : (!theme || item.name.startsWith('--color-')) && propPaints(item.name));
    }
    paints.set(prop, p);
    return p;
  };
  /** Whether a changed item only changes how things are painted. */
  const paintOnly = (item: CssItem) =>
    item.kind === 'decl' &&
    !item.context.some((c) => c.startsWith('@theme')) &&
    (item.name.startsWith('--') ? propPaints(item.name) : PAINT.test(item.name));

  /** Where an item of a stylesheet takes effect ('all': anywhere, or can't tell). */
  function effect(item: CssItem): Reach {
    if (item.kind === 'block') {
      if (item.name === '@keyframes' || item.name === '@-webkit-keyframes')
        return keyframesUsers(item.prelude);
      if (item.name === '@property') return propUsers(item.prelude);
      return 'all';
    }
    if (item.kind === 'statement')
      return item.name === '@apply' && item.selector ? selectorReach(item.selector) : 'all';
    if (item.context.some((c) => c.startsWith('@theme'))) return themeUsers(item.name);
    if (item.name.startsWith('--'))
      return intersect(selectorReach(item.selector), propUsers(item.name));
    return selectorReach(item.selector);
  }

  /** Why an item can't be placed, for the reason line. */
  const label = (item: CssItem) =>
    item.kind === 'decl'
      ? `${short(item.selector)} { ${item.name} }`
      : `${item.name}${item.prelude ? ` ${short(item.prelude)}` : ''}${item.selector ? ` in ${short(item.selector)}` : ''}`;
  const unplaced = (item: CssItem) =>
    item.kind === 'block' && /^@(-webkit-)?keyframes|^@property/.test(item.name)
      ? 'its users reach every page, or can’t be named'
      : item.kind !== 'decl' || item.context.some((c) => c.startsWith('@theme'))
        ? 'a directive that reaches every page'
        : item.name.startsWith('--')
          ? 'its users reach every page, or can’t be named'
          : 'its selector reaches every page (or names nothing the app sets)';

  const hit = new Set<number>();
  for (const c of changes) {
    const path = c.status === 'D' ? c.oldPath : c.path;
    const t = world.css.get(path) ?? world.css.get(c.oldPath);
    const err = broken.get(path) ?? broken.get(c.oldPath);
    if (err !== undefined || !t) {
      everything(`global CSS: ${path}: can’t read its rules (${err ?? 'not found'})`);
      continue;
    }
    const before = c.status === 'A' ? [] : (parsed.get(c.oldPath) ?? parsed.get(path))!.base;
    const after = c.status === 'D' ? [] : parsed.get(path)!.head;
    const own = scope(path);
    const file = path.split('/').at(-1)!;
    for (const item of changedItems(before, after)) {
      sel.changed++;
      // A theme value changes utilities too (or drops a namespace): the whole suite.
      const theme = item.kind === 'decl' && item.context.some((x) => x.startsWith('@theme'));
      const e = theme ? 'all' : effect(item);
      let r: Set<number>;
      let paint = false;
      if (e === 'all') {
        // Can't be placed: the whole suite, unless only some module's pages load the sheet.
        if (theme || own === 'all' || own.size > CSS_MOST * world.total) {
          everything(`global CSS: ${path}: ${label(item)}: ${unplaced(item)}`);
          continue;
        }
        r = own;
      } else {
        r = intersect(e, own) as Set<number>;
        // Paint only: the specs that look (CSSsel).
        paint = paintOnly(item);
        if (paint) r = intersect(r, world.looks) as Set<number>;
      }
      for (const i of r) {
        hit.add(i);
        if (!sel.specs.has(i))
          sel.specs.set(
            i,
            `CSS ${file}: ${label(item)}${paint ? ' (paint only: a spec that looks)' : ''}`,
          );
      }
      for (const n of itemNames(item))
        if (named(n) && !sel.names.has(n)) sel.names.set(n, `CSS ${file}`);
    }
  }
  if (!sel.all.length && hit.size > CSS_MOST * world.total)
    everything(`global CSS: its changed rules reach ${hit.size} of ${world.total} specs`);
  return sel;
}

/**
 * The names a changed item is about: its selectors' subjects (classes, ids, data- attributes or
 * their values; not the ancestors, `html[data-islands]` would name every islands test), the
 * custom property it sets, the keyframes or property it defines.
 */
function itemNames(item: CssItem): string[] {
  const out: string[] = [];
  const walk = (n: Need) => {
    if (n === 'any') return;
    if ('tok' in n) {
      if (n.tok.kind !== 'attr') out.push(n.tok.name.replace(/-\*$/, ''));
      else if (n.tok.value) out.push(n.tok.value);
      else out.push(n.tok.name);
    } else for (const x of 'or' in n ? n.or : n.and) walk(x);
  };
  if (item.selector)
    for (const s of splitTop(item.selector)) walk(needs(splitTop(ws(s), ' >+~').at(-1) ?? ''));
  if (item.name.startsWith('--')) out.push(item.name);
  if (item.kind === 'block' && /keyframes|property/.test(item.name)) out.push(item.prelude);
  return out;
}

/** An item's identity in its sheet: where it is and what it sets (not the value). */
const key = (x: CssItem) =>
  [x.kind, x.context.join(' ¦ '), x.selector, x.name, x.kind === 'decl' ? '' : x.prelude].join(
    ' ¦ ',
  );

/**
 * The items that differ between two versions of a sheet: changed values, added or removed ones,
 * and those whose order among the rest changed (the cascade: a rule moved below another).
 */
export function changedItems(before: CssItem[], after: CssItem[]): CssItem[] {
  const keyed = (items: CssItem[]) => {
    const seen = new Map<string, number>();
    return items.map((item) => {
      const k = key(item);
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      return { k: `${k} #${n}`, item };
    });
  };
  const a = keyed(before);
  const b = keyed(after);
  const inA = new Map(a.map((x) => [x.k, x.item]));
  const inB = new Map(b.map((x) => [x.k, x.item]));
  const out: CssItem[] = [];
  for (const x of a) {
    const y = inB.get(x.k);
    if (!y) out.push(x.item);
    else if (y.value !== x.item.value) out.push(y);
  }
  for (const y of b) if (!inA.has(y.k)) out.push(y.item);
  // Order: those in both, outside their longest common sequence, moved.
  const ka = a.filter((x) => inB.has(x.k)).map((x) => x.k);
  const kb = b.filter((x) => inA.has(x.k)).map((x) => x.k);
  if (ka.join('\n') !== kb.join('\n')) {
    const keep = lcs(ka, kb);
    for (const y of b)
      if (inA.has(y.k) && !keep.has(y.k) && !out.includes(y.item)) out.push(y.item);
  }
  return out;
}

/** The keys of a longest common subsequence (both lists hold each key once). */
function lcs(a: string[], b: string[]): Set<string> {
  // The longest increasing run of b's positions in a's order: O(n log n).
  const pos = new Map(b.map((k, i) => [k, i]));
  const seq = a.map((k) => pos.get(k)!);
  const tails: number[] = [];
  const prev: number[] = [];
  seq.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]!]! < v) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const keep = new Set<string>();
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) keep.add(a[i]!);
  return keep;
}
