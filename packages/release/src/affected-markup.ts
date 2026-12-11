/**
 * Markup-only changes in .svelte files (iycdHf3G), for dev/affected-specs (affected.ts): whether a
 * hunk of a component's markup changes code at all, and if not, what its literals can alter.
 *
 * A Svelte template runs every attribute and text of a component each time it renders, so the
 * coverage map says a class tweak in a shared component "ran" in every spec that rendered it. What
 * the tweak can actually alter is that element: how it looks (paint), where it and what follows it
 * lie (layout), or, for a few properties, whether it and what's under it can be seen or clicked at
 * all (risky). The coverage map records which specs touched each element, and which had it on the
 * page while looking at pixels or at layout (apps/web e2e/sites.ts); affected.ts picks by those
 * for `paint` and `layout`, and as before (every spec that ran the line) for `risky` and for code.
 *
 * A hunk changes no code when, with string literals' contents and static text and attribute
 * values left out, its code is the same on both sides: the `{…}` expressions, block tags, event
 * handlers, bindings and directives, component tags and their props other than `class`. Literals
 * inside a block tag (`{#if x === 'a'}`) or a handler are code. `m.key()` messages count as text.
 */

/** What a literal change can alter: 0 paint, 1 layout, 2 risky (whether it shows, where clicks land). */
export type Tier = 0 | 1 | 2;
export const TIER_NAMES = ['paint', 'layout', 'risky'] as const;

// --- Scanning ---------------------------------------------------------------------------------

/** Character classes of a scanned .svelte file. */
const C = {
  /** Script, style, comments, whitespace and punctuation of tags: nothing counts */
  none: 0,
  /** Static text between tags */
  text: 1,
  /** An element's tag name (an opening tag) */
  tag: 2,
  /** Code: expressions, block tags, directives, component tag names */
  code: 3,
  /** A static attribute's name */
  attrName: 4,
  /** A static attribute's value (`class="a b"`'s `a b`) */
  attrValue: 5,
  /** A string literal's contents inside an attribute's or a text's expression */
  literal: 6,
} as const;

type Attr = { name: string; tag: string; component: boolean };

export type Scan = {
  src: string;
  cls: Uint8Array;
  /** Per character: the attribute (index into `attrs`) it belongs to, or -1 */
  attr: Int32Array;
  attrs: Attr[];
  lineStart: number[];
};

const isComponent = (tag: string) =>
  /^[A-Z]/.test(tag) || tag.includes('.') || /^svelte:(component|self)$/.test(tag);
/** Attributes whose expression is behaviour, not a value: their literals are code. */
const BEHAVIOUR = /^(on|bind:|use:|transition:|in:|out:|animate:|class:|style:|let:|attach)/;

/**
 * Classifies every character of a .svelte file (script and style blocks at the top level are
 * `none`). Tolerant: markup it can't follow is code, which only ever makes a change count as code.
 */
export function scanMarkup(src: string): Scan {
  const n = src.length;
  const cls = new Uint8Array(n);
  const attr = new Int32Array(n).fill(-1);
  const attrs: Attr[] = [];
  const lineStart = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) lineStart.push(i + 1);
  const mark = (a: number, b: number, c: number, at = -1) => {
    for (let k = a; k < b && k < n; k++) {
      cls[k] = c;
      attr[k] = at;
    }
  };

  /**
   * An expression from `i` (just after its `{`) to its closing `}`: code, string contents
   * `literal` when `literals`. Returns the index after the `}`.
   */
  const expression = (i: number, literals: boolean, at: number): number => {
    let depth = 1;
    while (i < n) {
      const c = src[i]!;
      if (c === '"' || c === "'" || c === '`') {
        cls[i] = C.code;
        attr[i] = at;
        const q = c;
        i++;
        while (i < n && src[i] !== q) {
          if (src[i] === '\\') {
            mark(i, i + 2, literals ? C.literal : C.code, at);
            i += 2;
            continue;
          }
          if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
            mark(i, i + 2, C.code, at);
            i = expression(i + 2, literals, at);
            continue;
          }
          cls[i] = literals ? C.literal : C.code;
          attr[i] = at;
          i++;
        }
        if (i < n) {
          cls[i] = C.code;
          attr[i] = at;
        }
        i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '/') {
        const e = src.indexOf('\n', i);
        i = e < 0 ? n : e;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        const e = src.indexOf('*/', i + 2);
        i = e < 0 ? n : e + 2;
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        cls[i] = C.code;
        attr[i] = at;
        return i + 1;
      }
      cls[i] = /\s/.test(c) ? C.none : C.code;
      attr[i] = at;
      i++;
    }
    return n;
  };

  let i = 0;
  while (i < n) {
    // Top-level <script> and <style>: their own sections (affected.ts reads them as code and CSS).
    const block = /^<(script|style)\b/.exec(src.slice(i, i + 8));
    if (block) {
      const end = src.indexOf(`</${block[1]}>`, i);
      i = end < 0 ? n : end + block[1]!.length + 3;
      continue;
    }
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      i = e < 0 ? n : e + 3;
      continue;
    }
    const c = src[i]!;
    if (c === '{') {
      cls[i] = C.code;
      // {#if …}, {:else}, {/if}, {@html …}, {@render …}: code throughout; {x} in text: a value.
      const literals = !/[#:/@]/.test(src[i + 1] ?? '');
      i = expression(i + 1, literals, -1);
      continue;
    }
    if (c === '<' && src[i + 1] === '/') {
      const e = src.indexOf('>', i);
      i = e < 0 ? n : e + 1;
      continue;
    }
    if (c === '<' && /[A-Za-z]/.test(src[i + 1] ?? '')) {
      const m = /^<([A-Za-z][\w.:-]*)/.exec(src.slice(i, i + 200))!;
      const tag = m[1]!;
      const component = isComponent(tag) || tag.startsWith('svelte:');
      mark(i + 1, i + 1 + tag.length, component ? C.code : C.tag);
      i += 1 + tag.length;
      // Attributes up to the tag's `>`.
      while (i < n && src[i] !== '>') {
        const ch = src[i]!;
        if (/\s|\//.test(ch)) {
          i++;
          continue;
        }
        if (ch === '{') {
          // {...spread}, {shorthand}, {@attach …}: code.
          cls[i] = C.code;
          i = expression(i + 1, false, -1);
          continue;
        }
        const nm = /^[^\s=/>{"']+/.exec(src.slice(i, i + 200));
        if (!nm) {
          i++;
          continue;
        }
        const name = nm[0];
        const at = attrs.push({ name, tag, component }) - 1;
        const behaviour = BEHAVIOUR.test(name);
        // A component's props other than class are its inputs: code.
        const asCode = behaviour || (component && name !== 'class');
        mark(i, i + name.length, asCode ? C.code : C.attrName, at);
        i += name.length;
        let j = i;
        while (j < n && /\s/.test(src[j]!)) j++;
        if (src[j] !== '=') continue;
        j++;
        while (j < n && /\s/.test(src[j]!)) j++;
        const q = src[j];
        if (q === '"' || q === "'") {
          const e = src.indexOf(q, j + 1);
          const end = e < 0 ? n : e;
          // A quoted value may hold {expressions}: `class="a {b}"`.
          let k = j + 1;
          while (k < end) {
            if (src[k] === '{') {
              cls[k] = C.code;
              attr[k] = at;
              k = expression(k + 1, !asCode, at);
              continue;
            }
            cls[k] = asCode ? C.code : C.attrValue;
            attr[k] = at;
            k++;
          }
          i = end + 1;
        } else if (q === '{') {
          cls[j] = C.code;
          attr[j] = at;
          i = expression(j + 1, !asCode, at);
        } else {
          const v = /^[^\s>]+/.exec(src.slice(j, j + 200));
          const len = v ? v[0].length : 0;
          mark(j, j + len, asCode ? C.code : C.attrValue, at);
          i = j + len;
        }
      }
      i++;
      continue;
    }
    cls[i] = /\s/.test(c) ? C.none : C.text;
    i++;
  }
  return { src, cls, attr, attrs, lineStart };
}

/** The character range [a, b) of 1-based lines `lines` (sorted, any). */
function spans(s: Scan, lines: number[]): [number, number][] {
  return lines.map((l) => [s.lineStart[l - 1] ?? s.src.length, s.lineStart[l] ?? s.src.length]);
}

type Parts = {
  code: string;
  tags: string[];
  classes: string[];
  /** Static attribute names and literal values, as `name` and `name=value` */
  attrs: string[];
  styles: boolean;
  text: string;
  /** The messages (m.name) its expressions render, in order */
  messages: string[];
};

/** What lines of a scanned file hold, by kind. */
function parts(s: Scan, lines: number[]): Parts {
  const out: Parts = {
    code: '',
    tags: [],
    classes: [],
    attrs: [],
    styles: false,
    text: '',
    messages: [],
  };
  const values = new Map<number, string>();
  for (const [a, b] of spans(s, lines)) {
    let tag = '';
    for (let k = a; k < b; k++) {
      const c = s.cls[k]!;
      const ch = s.src[k]!;
      if (c !== C.tag && tag) {
        out.tags.push(tag);
        tag = '';
      }
      if (c === C.code) out.code += ch;
      else if (c === C.tag) tag += ch;
      else if (c === C.text) out.text += ch;
      else if (c === C.attrName || c === C.attrValue || c === C.literal) {
        const at = s.attr[k]!;
        const a2 = s.attrs[at];
        if (c === C.attrName) {
          if (s.attr[k - 1] !== at || s.cls[k - 1] !== C.attrName) out.attrs.push(a2?.name ?? '');
          continue;
        }
        if (at < 0) {
          // A literal in a text's expression: text.
          out.text += ch;
          continue;
        }
        values.set(at, (values.get(at) ?? '') + ch);
        // Values of separate string literals stay apart.
        if (s.cls[k + 1] !== c) values.set(at, `${values.get(at)} `);
      } else if (tag) {
        out.tags.push(tag);
        tag = '';
      }
    }
    if (tag) out.tags.push(tag);
  }
  for (const [at, v] of values) {
    const a = s.attrs[at]!;
    if (a.name === 'class') out.classes.push(...v.split(/\s+/).filter(Boolean));
    else if (a.name === 'style') out.styles = true;
    else out.attrs.push(`${a.name}=${v.trim()}`);
  }
  // Code without whitespace, messages as text: a re-wrapped line or another message isn't code.
  out.code = out.code.replace(/\s+/g, '');
  out.messages = [...out.code.matchAll(/\bm\.[A-Za-z_$][\w$]*/g)].map((x) => x[0]);
  out.code = out.code.replace(/\bm\.[A-Za-z_$][\w$]*/g, 'm.*');
  return out;
}

/** Elements whose kind is behaviour: a change of tag to or from one is risky. */
const INTERACTIVE = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'form',
  'label',
  'details',
  'summary',
  'dialog',
  'iframe',
  'video',
  'audio',
  'img',
  'picture',
  'canvas',
  'option',
  'fieldset',
  'slot',
  'template',
]);
/**
 * Static attributes that only render (text a page shows or names it by; test IDs are the text
 * rule's). Any other one can change behaviour: focus, state variants, form validity, what roles
 * a spec finds, what the app's code looks up.
 */
const RENDER_ATTR =
  /^(class|title|alt|placeholder|aria-label|aria-description|aria-roledescription|data-testid|data-tip)$/;

const multisetDiff = (a: string[], b: string[]): string[] => {
  const count = new Map<string, number>();
  for (const x of a) count.set(x, (count.get(x) ?? 0) + 1);
  for (const x of b) count.set(x, (count.get(x) ?? 0) - 1);
  return [...count].flatMap(([x, c]) => Array.from({ length: Math.abs(c) }, () => x));
};

/**
 * A markup hunk (`baseLines` of `base` replaced by `headLines` of `head`): null when it changes
 * code, else the tier of what its literals can alter, with why.
 */
export function literalChange(
  base: Scan,
  baseLines: number[],
  head: Scan,
  headLines: number[],
  cssClass: (name: string) => string[] | undefined,
): { tier: Tier; why: string; tokens: string[] } | null {
  const b = parts(base, baseLines);
  const h = parts(head, headLines);
  if (b.code !== h.code) return null;
  const tokens = multisetDiff(b.classes, h.classes);
  if (b.styles || h.styles) return { tier: 2, why: 'style=', tokens };
  let tier: Tier = 0;
  let why = '';
  const raise = (t: Tier, w: string) => {
    if (t > tier || !why) {
      tier = Math.max(tier, t) as Tier;
      why = w;
    }
  };
  const tags = multisetDiff(b.tags, h.tags);
  for (const t of tags) raise(INTERACTIVE.has(t.toLowerCase()) ? 2 : 1, `<${t}>`);
  for (const a of multisetDiff(b.attrs, h.attrs)) {
    const name = a.split('=')[0]!;
    raise(RENDER_ATTR.test(name) ? 1 : 2, a.length > 40 ? `${a.slice(0, 40)}…` : a);
  }
  for (const t of tokens) raise(tokenTier(t, cssClass), t);
  // Another message in the same place: its text.
  if (b.messages.join() !== h.messages.join()) raise(1, 'message');
  if (b.text.replace(/\s+/g, ' ').trim() !== h.text.replace(/\s+/g, ' ').trim()) raise(1, 'text');
  if (!why) return { tier: 0, why: 'nothing that renders', tokens };
  return { tier, why, tokens };
}

// --- Tailwind tokens --------------------------------------------------------------------------

/** The utility of a class token: its variants (`md:`, `data-[x]:`, `[&_svg]:`) and `!` off. */
export function utility(token: string): string {
  let depth = 0;
  let last = -1;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) last = i;
  }
  return token
    .slice(last + 1)
    .replace(/^!|!$/g, '')
    .replace(/^-(?=[a-z])/, '');
}

/** CSS properties (in an arbitrary `[prop:value]` or a class's rules) by tier. */
const PAINT_PROP =
  /^(color|background(-color|-image|-position(-[xy])?|-size|-repeat|-origin|-clip|-attachment|-blend-mode)?|box-shadow|text-shadow|outline(-color|-style|-width|-offset)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?-(color|style)|border(-[a-z-]+)?-radius|caret-color|accent-color|fill|fill-opacity|stroke|stroke-opacity|stroke-width|text-decoration(-color|-line|-style|-thickness)?|text-underline-offset|cursor|mix-blend-mode|color-scheme|-webkit-tap-highlight-color|stop-color|forced-color-adjust)$/;
const RISKY_PROP =
  /^(display|visibility|position|z-index|pointer-events|overflow(-[xy]|-clip-margin)?|opacity|transition.*|animation.*|content|contain|content-visibility|inset.*|transform|translate|scale|rotate|isolation|will-change|touch-action|clip-path|mask.*|backdrop-filter|filter|order|appearance|user-select|scroll-.*|overscroll-.*)$/;

export function propTier(prop: string): Tier {
  if (prop.startsWith('--')) return 1;
  if (PAINT_PROP.test(prop)) return 0;
  if (RISKY_PROP.test(prop)) return 2;
  return 1;
}

const RISKY_UTILITY =
  /^(top|left|right|bottom|inset(-[xy])?|start|end|translate(-[xyz])?|rotate(-[xyz])?|scale(-[xyz])?|skew(-[xy])?)-.+$|^(hidden|invisible|visible|collapse|sr-only|not-sr-only|contents|absolute|fixed|sticky|static|relative|isolate|isolation-auto|group(\/.*)?|peer(\/.*)?|z-.+|pointer-events-.+|overflow(-[xy])?-.+|overscroll-.+|opacity-0|transition(-.+)?|duration-.+|ease-.+|delay-.+|animate-.+|will-change-.+|touch-.+|content-\[.+|content-\(.+|order-.+|(w|h|size|max-w|max-h)-0|scale-0|scale-[xy]-0|appearance-.+|resize(-.+)?|snap-.+|scroll-.+|inert|starting|outline-hidden|backdrop-.+|blur(-.+)?|filter|filter-none|mask-.+|clip-.+|perspective-.+|transform-(gpu|cpu|3d|flat|none)|backface-.+)$/;
const PAINT_UTILITY =
  /^(bg|from|via|to|shadow|inset-shadow|ring|inset-ring|ring-offset|outline|outline-offset|decoration|caret|accent|fill|stroke|text-shadow|placeholder|rounded|cursor|mix-blend|bg-blend|scheme|forced-color-adjust|selection)(-.*)?$|^(underline|overline|line-through|no-underline|antialiased|subpixel-antialiased|bg-none|shadow-none|ring-0|outline-none|border-(solid|dashed|dotted|double))$/;
const LAYOUT_UTILITY =
  /^(-?m[trblxyse]?|p[trblxyse]?|gap(-[xy])?|space-[xy]|w|h|size|min-w|min-h|max-w|max-h|inline-size|block-size|flex|grow|shrink|basis|grid-cols|grid-rows|grid-flow|auto-cols|auto-rows|col|col-span|col-start|col-end|row|row-span|row-start|row-end|items|justify|justify-items|justify-self|content|self|place-content|place-items|place-self|font|leading|tracking|line-clamp|whitespace|break|wrap|hyphens|origin|aspect|object|columns|float|clear|box|align|indent|list|table|border-spacing|caption|tab|field-sizing|divide-[xy]|divide-[xy]-reverse|stroke|underline-offset|text-box|leading-trim|container|@container|@[a-z0-9-]+|columns|zoom)(-.*)?$|^(block|inline|inline-block|inline-flex|inline-grid|inline-table|flex|grid|table|table-row|table-cell|flow-root|list-item|truncate|uppercase|lowercase|capitalize|normal-case|italic|not-italic|tabular-nums|normal-nums|ordinal|slashed-zero|lining-nums|oldstyle-nums|proportional-nums|diagonal-fractions|stacked-fractions|text-ellipsis|text-clip|grow|shrink|transform|container|select-none|select-text|select-all|select-auto|mx-auto|my-auto)$/;
const TEXT_LAYOUT =
  /^text-(xs|sm|base|lg|[0-9]*xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|\[[0-9.]+(px|rem|em|%|vw|vh|ch|ex|lh)\]|\(length:.*\)|\(--text-.*\))$/;

/**
 * A class token's tier: a Tailwind utility by its root, an arbitrary `[prop:value]` by its
 * property, another class by the properties of the global CSS rules naming it (`cssClass`).
 * A class no rule names (a marker for code or tests to find) is risky: code may look for it.
 */
export function tokenTier(token: string, cssClass: (name: string) => string[] | undefined): Tier {
  const u = utility(token);
  const arbitrary = /^\[([a-z-]+):.+\]$/.exec(u);
  if (arbitrary) return propTier(arbitrary[1]!);
  if (RISKY_UTILITY.test(u)) return 2;
  if (/^text-/.test(u)) return TEXT_LAYOUT.test(u) ? 1 : 0;
  if (
    /^border(-[trblxyse])?(-[0-9]+|-\[[0-9.]+px\])?$/.test(u) ||
    u === 'border-none' ||
    u === 'border-hidden'
  )
    return 1;
  if (/^border-/.test(u)) return 0;
  if (/^divide-/.test(u)) return /^divide-[xy]/.test(u) ? 1 : 0;
  if (/^opacity-/.test(u)) return /^opacity-(\[0*\.?0*%?\])$/.test(u) ? 2 : 1;
  if (PAINT_UTILITY.test(u)) return 0;
  if (LAYOUT_UTILITY.test(u)) return 1;
  const props = cssClass(token) ?? cssClass(u);
  if (props?.length) return Math.max(...props.map(propTier)) as Tier;
  return 2;
}
