import type { Attachment } from 'svelte/attachments';
import { drawnUntilAway, whenNear } from './near.js';
import { rowNotDrawn } from './rows-window.svelte.js';
import { lineCount } from './title-clamp.js';
import { recordFlip } from './details-flips.js';

/**
 * Where a row's details go (eWoQgqwy): right after
 * the title's last line when they fit there with room to spare; after a cut title's … (cut only as
 * much as they need); else on a line of their own, below the title and its description. Once half
 * of a section's rows need their own line, all of them get one, so a section doesn't zigzag. A
 * section is the nearest `data-details-group` (a list's section, a board's column); its rows may
 * come in several chunks (WindowedRows), and only the rows drawn count. The rules: `placing`.
 *
 * The paragraph (title, details, description) gets `data-details-below` (layout.css stacks it).
 * Measured whenever a paragraph changes size or content, in a microtask, so before it's painted.
 */
export const placeDetails: Attachment<HTMLElement> = (paragraph) => {
  resize ??= new ResizeObserver((entries) => {
    for (const e of entries) mark(e.target as HTMLElement, 'resize');
  });
  mutation ??= new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target instanceof Element ? r.target : r.target.parentElement;
      // (Not the cut line this draws: no change to the title.)
      if (el?.closest('[data-cut-line]')) continue;
      const p = el?.closest<HTMLElement>('[data-details-place]');
      if (p) mark(p, `content ${el?.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}`);
    }
  });
  watchFonts();
  paragraph.setAttribute('data-details-place', '');
  resize.observe(paragraph);
  // (And its title cut or not, lib/title-clamp.ts: a cut row keeps its height when the view's
  // line limit changes, so no resize says so.)
  mutation.observe(paragraph, {
    childList: true,
    subtree: true,
    characterData: true,
    attributeFilter: ['data-clamped', 'data-details-own-line'],
  });
  join(paragraph);
  mark(paragraph, 'attach');
  return () => {
    resize?.unobserve(paragraph);
    deferred.get(paragraph)?.();
    deferred.delete(paragraph);
    fits.delete(paragraph);
    cutRoom.delete(paragraph);
    iconsOnly.delete(paragraph);
    dirty.delete(paragraph);
    for (const v of CUT_VARS) paragraph.style.removeProperty(v);
    paragraph.removeAttribute('data-details-place');
    paragraph.removeAttribute('data-details-below');
    paragraph.removeAttribute('data-details-row');
    paragraph.removeAttribute('data-details-cut');
    paragraph.removeAttribute('data-cut-text');
    // The others in its section may decide differently without it: decided again once, after
    // all that go now are gone (a whole list leaving looked up each section's rows once per row
    // that left it, ~40 ms for a phone's board, rSjV8LNi).
    const group = leave(paragraph);
    if (group) {
      regroup.add(group);
      schedule();
    }
  };
};

/**
 * The rules (the defaults are the app's; /dev/row-wrap tries others on its stage, `tunePlacing`):
 * - `mode`: `below` beside a one-line title, else below it; `last-line` after a wrapped title's
 *   last line too, when there's room there (the app's rows and cards); `truncate` the title cut to one line (…) with
 *   the details at its end; `side` at the end of the first line, the title wrapping beside them.
 * - `spare`: details beside the title keep at least this much of the line free (px).
 * - `maxBeside`: more details than this always go on their own line.
 * - `share`: once this share of a section's rows needs its own line, all of them get one (null:
 *   each row for itself). `below` and `last-line` only.
 * - `cutInline`: a cut title (the view's line limit) keeps its details right after its … on its
 *   last line, cut only as much earlier as they need (`data-details-cut`, below), unless they're
 *   wider than `cutMax` px; else below. `below` and `last-line` only.
 * - `cutNarrow`: details at most this wide (px) never take a line of their own after a title whose
 *   last line is full: they go there without the spare room if they fit, else the title is cut at
 *   its lines (…) to make room, as `cutInline` does (0: off). `last-line` only. A one-line title
 *   is not cut (it would show less than a two-line one beside it): its details go below it.
 * - `gap`: the room between the title and details beside it (px; layout.css draws it; null: the
 *   space before them, and 8 px when measuring whether they fit). /dev/list-look tries others.
 * - `iconsBeside`: details that are only icons (marks, a tag's icon, an avatar: no words or
 *   numbers) stay beside the title whenever they fit, after its last line too, whatever
 *   `maxBeside`, `mode` and the section's `share` say (/dev/list-look tries it).
 *
 * The defaults come from /dev/row-wrap (eWoQgqwy).
 */
export const placing = {
  mode: 'last-line' as 'below' | 'last-line' | 'truncate' | 'side',
  spare: 40,
  maxBeside: 3,
  share: (1 / 2) as number | null,
  cutInline: true,
  cutMax: 160,
  cutNarrow: 80,
  iconsBeside: false,
  gap: 8 as number | null,
};

/**
 * A board's cards keep their own rules (ZweX02Pa): details after the title's last line, a wrapped
 * one's too, when they fit there with room to spare, else below it; icon-only details stay beside
 * whenever they fit, without counting toward the column's third (AwJ6voj3); a cut title stays cut
 * at its lines with the details below, so a long title's card is taller than a one-liner's. The
 * rules above are for list rows.
 */
const CARD: typeof placing = {
  mode: 'last-line',
  spare: 40,
  maxBeside: 3,
  share: 1 / 3,
  cutInline: false,
  cutMax: 0,
  cutNarrow: 0,
  iconsBeside: true,
  gap: 8,
};
const rulesOf = (p: HTMLElement) => (isCard(p) ? CARD : placing);
const isCard = (p: HTMLElement) => !!p.closest('[data-board-card]');

/** Other rules on every row at once (a lab's) */
export function tunePlacing(next: Partial<typeof placing>) {
  Object.assign(placing, next);
  for (const p of document.querySelectorAll<HTMLElement>('[data-details-place]')) {
    fits.delete(p);
    dirty.add(p);
  }
  schedule();
}
/** The space between the title and its details */
const GAP = 8;

let resize: ResizeObserver | undefined;
let mutation: MutationObserver | undefined;
/** Whether a paragraph's details fit beside its title (null: it has none) */
const fits = new Map<HTMLElement, boolean | null>();
/** A cut title's details' width (px) and the lines it keeps (`cutInline`, `cutNarrow`) */
const cutRoom = new Map<HTMLElement, { width: number; lines: number }>();
/** Paragraphs whose details are only icons (`iconsBeside`) */
const iconsOnly = new Set<HTMLElement>();
const CUT_VARS = ['--cut-lines', '--cut-x', '--cut-y', '--cut-left'];
const dirty = new Set<HTMLElement>();
/** Sections a paragraph left: decided again (their others measured already, unless never) */
const regroup = new Set<Element>();
let queued = false;

/** What had each dirty paragraph measured again, and what it measured (details-flips.ts) */
const reasons = new Map<HTMLElement, string>();
const measured = new WeakMap<
  HTMLElement,
  { w: number; free?: number; need?: number; lines?: number; width: number }
>();
/** Paragraphs placed once: a move after that is recorded (details-flips.ts) */
const placed = new WeakSet<HTMLElement>();
/** When each paragraph's details moved after they were placed (performance.now()), within `LOOP_MS` (`below`) */
const moves = new WeakMap<HTMLElement, number[]>();
/** Moves there and back within this long (ms) are a loop, not a change */
const LOOP_MS = 1000;
/** Paragraphs whose details a loop keeps below (`below`), with the width they were held at */
const held = new WeakMap<HTMLElement, number>();
/** Paragraphs the section's rule put below in this flush, with its count */
const bySection = new Map<HTMLElement, { misfits: number; of: number }>();

/** Paragraphs waiting for their row to be drawn (`rowNotDrawn`), and how to stop waiting */
const deferred = new Map<HTMLElement, () => void>();

function mark(p: HTMLElement, why: string) {
  if (!reasons.has(p)) reasons.set(p, why);
  if (deferred.has(p)) return;
  const row = rowNotDrawn(p);
  if (row) {
    deferred.set(
      p,
      whenNear(row, () => {
        deferred.delete(p);
        mark(p, why);
      }),
    );
    return;
  }
  dirty.add(p);
  schedule();
}
function schedule() {
  if (queued) return;
  queued = true;
  queueMicrotask(flush);
}

const groupOf = (p: HTMLElement) => p.closest('[data-details-group]');
/**
 * Each section's paragraphs, kept as they come and go: looked up in the page on each flush (one per
 * row that comes near as a list scrolls), a section of hundreds of rows was walked whole for every
 * one of them (TvcCSzE8).
 */
const sections = new WeakMap<Element, Set<HTMLElement>>();
/** The section each paragraph is kept under */
const sectionOf = new WeakMap<HTMLElement, Element>();
/** Whether each section's rule put all its details below, as last decided */
const allBelow = new WeakMap<Element, boolean>();
const members = (group: Element) => [...(sections.get(group) ?? [])].filter((p) => p.isConnected);
/** Keeps `p` under the section it's in now, and returns that */
function join(p: HTMLElement): Element | null {
  const group = groupOf(p);
  if (group === (sectionOf.get(p) ?? null)) return group;
  leave(p);
  if (!group) return null;
  let ps = sections.get(group);
  if (!ps) sections.set(group, (ps = new Set()));
  ps.add(p);
  sectionOf.set(p, group);
  return group;
}
/** Takes `p` out of its section, and returns that */
function leave(p: HTMLElement): Element | undefined {
  const group = sectionOf.get(p);
  if (group) sections.get(group)?.delete(p);
  sectionOf.delete(p);
  return group;
}

function flush() {
  queued = false;
  const groups = new Set<Element>();
  const alone: HTMLElement[] = [];
  for (const g of regroup) {
    if (!g.isConnected) continue;
    groups.add(g);
    for (const p of members(g))
      if (!fits.has(p) && !deferred.has(p)) {
        dirty.add(p);
        if (!reasons.has(p)) reasons.set(p, 'group');
      }
  }
  regroup.clear();
  // A title cut for its details is measured whole: its own lines decide whether it's cut.
  if (cutRoom.size) for (const p of dirty) p.removeAttribute('data-details-cut');
  // Rows the browser hasn't drawn yet (a list's first screen, just mounted, still
  // `content-visibility: auto`) are drawn in full first: read while skipped, each row's size
  // brought its own style and layout up to date, 28-42 of them opening a list (~100 ms at 4× CPU,
  // Vdj17aCJ). Drawn, one layout serves them all; they're skipped again once out of sight.
  for (const p of dirty) {
    const row = p.isConnected ? undrawn(p) : null;
    if (row) drawnUntilAway(row);
  }
  // Measure everything first, then write: one layout for all of them.
  /** Measured now, or cut by below() now: their cut titles' ends are worked out (the others'
   * stay as they were: anything that moves them makes them dirty) */
  const redo = new Set<HTMLElement>();
  for (const p of dirty) {
    if (!p.isConnected) continue;
    const kept = cutRoom.get(p);
    cutRoom.delete(p);
    const fit = measure(p);
    if (fit === undefined && kept !== undefined) cutRoom.set(p, kept);
    if (fit !== undefined) fits.set(p, fit);
    redo.add(p);
    const g = join(p);
    if (g) groups.add(g);
    else alone.push(p);
  }
  dirty.clear();
  const place = (p: HTMLElement, on: boolean) => {
    if (below(p, on)) redo.add(p);
  };
  for (const p of alone) place(p, fits.get(p) === false);
  for (const g of groups) {
    const ps = members(g);
    // (Icons beside the title stay there: they neither count nor follow the others below)
    const stays = (p: HTMLElement) => iconsOnly.has(p) && fits.get(p) === true;
    const withDetails = ps.filter((p) => fits.get(p) != null && !stays(p));
    const misfits = withDetails.filter((p) => fits.get(p) === false).length;
    const rules = ps[0] ? rulesOf(ps[0]) : placing;
    const { share } = rules;
    const all =
      share != null && !inRow(rules) && misfits > 0 && misfits >= withDetails.length * share;
    if (all)
      for (const p of ps)
        if (fits.get(p) === true) bySection.set(p, { misfits, of: withDetails.length });
    // The others stay as they are while the section's rule says the same.
    const same = allBelow.get(g) === all;
    allBelow.set(g, all);
    for (const p of ps)
      if (!same || redo.has(p))
        place(p, all ? fits.get(p) != null && !stays(p) : fits.get(p) === false);
  }
  reasons.clear();
  bySection.clear();
  // The cut titles' ends (read all, then write all: one more layout). Only those measured or cut
  // now: all of them on each flush read every cut title's lines again as each row came near
  // (0oEBKe3X).
  if (!cutRoom.size) return;
  const cut = [...redo].filter((p) => p.isConnected && p.hasAttribute('data-details-cut'));
  const at = cut.map(cutAt);
  cut.forEach((p, i) => {
    const c = at[i];
    if (!c) return;
    setVar(p, '--cut-x', `${c.x}px`);
    setVar(p, '--cut-y', `${c.y}px`);
    setVar(p, '--cut-left', `${c.left}px`);
    if (p.getAttribute('data-cut-text') !== c.text) p.setAttribute('data-cut-text', c.text);
    drawCutLine(p, c.parts);
  });
}

/**
 * Draws a cut title's last line (`[data-cut-line]`, TaskRow): its text, with the parts that are
 * links styled as the title's links, so a link wrapping onto it keeps its look (9nnzFzh1). Only
 * colour and underline: a task link's chip (padding, icon) would no longer fit the measured line.
 */
function drawCutLine(p: HTMLElement, parts: CutPart[]) {
  const line = p.querySelector<HTMLElement>(':scope > [data-cut-line]');
  if (!line) return;
  const looks = parts.map((part) => (part.link ? linkLook(part.link) : null));
  const key = parts
    .map((part, i) => `${looks[i]?.join(' ') ?? ''}\u0000${part.text}`)
    .join('\u0001');
  if (drawn.get(line) === key) return;
  drawn.set(line, key);
  line.replaceChildren(
    ...parts.map((part, i) => {
      const look = looks[i];
      if (!look) return document.createTextNode(part.text);
      const span = document.createElement('span');
      if (look[0] === 'chip') span.setAttribute('data-cut-chip', look[1]!);
      else span.className = look[1]!;
      span.textContent = part.text;
      return span;
    }),
  );
}
const drawn = new WeakMap<Element, string>();

/** How a link on the cut line looks: a task's chip (its state) or the link's own classes */
function linkLook(a: HTMLAnchorElement): ['chip' | 'link', string] {
  const chip = a.querySelector<HTMLElement>('.task-link');
  return chip ? ['chip', chip.dataset.state ?? ''] : ['link', a.className];
}

/** A run of a cut line's text, and the link it's in (null: none) */
type CutPart = { text: string; link: HTMLAnchorElement | null };

/** The row of `p` the browser may skip and hasn't drawn yet (lib/near.ts), unless its column is */
function undrawn(p: HTMLElement): HTMLElement | null {
  const row = p.closest<HTMLElement>('main [data-testid=task]');
  if (!row || 'near' in row.dataset || row.style.contentVisibility) return null;
  // (A board column out of sight is skipped as a whole: drawing its rows wouldn't draw them.)
  const column = row.closest<HTMLElement>('[data-column-scroll]');
  if (column && !('near' in column.dataset) && !column.style.contentVisibility) return null;
  return row;
}

function setVar(p: HTMLElement, name: string, value: string) {
  if (p.style.getPropertyValue(name) === value) return;
  if (value) p.style.setProperty(name, value);
  else p.style.removeProperty(name);
}

/**
 * Where a cut title is cut (layout.css `[data-details-cut]`). Its lines wrap as they would whole;
 * the ones before the last kept line show as they are, and that line is drawn on its own
 * (`data-cut-text`), unbroken: its text from where it starts, cut at the last letter that leaves
 * room for a "…", a space and the details before the paragraph's end, so the title is cut as late
 * as can be. (The browser's line clamp, with a float keeping the details' room, broke that line
 * before a word that didn't fit beside the float and left ~60 px empty after the details, and a
 * line that wraps before a long word would too.) Its links keep their look (`drawCutLine`).
 * `text`: that line, with its "…" (`parts`: by link); `x`, `y`: where it starts, `left`: the details', from the
 * paragraph's left. Its colour comes from the stylesheet (layout.css), not from here: a colour read
 * now stays when the theme changes (Etv81Hjz: black on dark after a switch from light).
 */
function cutAt(p: HTMLElement) {
  const title = p.querySelector<HTMLElement>(':scope > [data-testid=task-title]');
  const c = cutRoom.get(p);
  if (!title || !c) return;
  const style = getComputedStyle(title);
  const box = title.getBoundingClientRect();
  const lh = parseFloat(style.lineHeight) || box.height / c.lines;
  const top = box.top + (c.lines - 1) * lh;
  const { rest, links } = lineText(title, lineStart(title, top, lh));
  const { measure, space: natural } = fontOf(style.font);
  const space = rulesOf(p).gap ?? natural;
  const room = box.width - c.width - space;
  // The longest start of the line that fits with its "…" (a binary search over its letters)
  let lo = 0;
  let hi = rest.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(rest.slice(0, mid).trimEnd() + '\u2026') <= room) lo = mid;
    else hi = mid - 1;
  }
  // Not after a space or a comma: "to …" reads as a word missing.
  const kept = rest.slice(0, lo).replace(/[\s,;:]+$/, '');
  const text = kept + '\u2026';
  // Its runs by link, the "…" with the last letter's
  const parts: CutPart[] = [];
  for (let i = 0; i < text.length; i++) {
    const link = links[Math.min(i, kept.length - 1)] ?? null;
    const last = parts.at(-1);
    if (last && last.link === link) last.text += text[i];
    else parts.push({ text: text[i]!, link });
  }
  const outer = p.getBoundingClientRect();
  const x = box.left - outer.left;
  return {
    text,
    x: Math.round(x),
    left: Math.ceil(x + measure(text) + space),
    y: Math.round(top - outer.top),
    parts,
  };
}

/**
 * A title's text from `start` (an offset in its `textContent`), its spaces collapsed as drawn, and
 * the link each letter is in (null: none).
 */
function lineText(title: HTMLElement, start: number) {
  let rest = '';
  const links: (HTMLAnchorElement | null)[] = [];
  let at = 0;
  const walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    const from = Math.max(0, start - at);
    at += node.data.length;
    if (from >= node.data.length) continue;
    const a = node.parentElement?.closest('a');
    const link = a && title.contains(a) ? a : null;
    for (const ch of node.data.slice(from)) {
      const space = /\s/.test(ch);
      if (space && rest.endsWith(' ')) continue;
      rest += space ? ' ' : ch;
      // (One per UTF-16 unit, as `rest` is indexed: an emoji takes two.)
      for (let k = 0; k < ch.length; k++) links.push(link);
    }
  }
  return { rest, links };
}

/**
 * Where the line at `top` starts in the title's text (its offset in `textContent`): a binary
 * search over its letters, in reading order.
 */
function lineStart(title: HTMLElement, top: number, lh: number) {
  const nodes: Text[] = [];
  const walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) nodes.push(walk.currentNode as Text);
  const starts: number[] = [];
  let total = 0;
  for (const n of nodes) {
    starts.push(total);
    total += n.data.length;
  }
  const range = document.createRange();
  const before = (i: number) => {
    let k = nodes.length - 1;
    while (k > 0 && starts[k]! > i) k--;
    const node = nodes[k]!;
    const at = i - starts[k]!;
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    const r = [...range.getClientRects()].find((r) => r.width > 0);
    // A space the line broke at has no box: with the line before.
    return !r || r.top < top - lh / 2;
  };
  let lo = 0;
  let hi = total;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before(mid)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Text widths in a font (px), and a space's; not kept before the fonts are in */
function fontOf(font: string) {
  let f = fonts.get(font);
  if (f) return f;
  const ctx = (canvas ??= document.createElement('canvas')).getContext('2d');
  if (!ctx) return { measure: () => 0, space: 0 };
  const measure = (text: string) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  f = { measure, space: measure(' ') };
  if (document.fonts.check(font)) fonts.set(font, f);
  return f;
}
const fonts = new Map<string, { measure: (text: string) => number; space: number }>();
let canvas: HTMLCanvasElement | undefined;

/** Fonts that came in after rows were measured: measured again (a cut is in px of the font). */
function watchFonts() {
  if (fontsWatched || typeof document === 'undefined' || !document.fonts) return;
  fontsWatched = true;
  document.fonts.addEventListener('loadingdone', () => {
    fonts.clear();
    // (Rows not drawn wait till they come near, as when they came: drawing every row of a long
    // list for it was a second long frame after the first task opened, jdiErjNs.)
    for (const p of document.querySelectorAll<HTMLElement>('[data-details-place]')) {
      fits.delete(p);
      const row = deferred.has(p) ? null : undrawn(p);
      if (!row) {
        mark(p, 'fonts');
        continue;
      }
      if (!reasons.has(p)) reasons.set(p, 'fonts');
      deferred.set(
        p,
        whenNear(row, () => {
          deferred.delete(p);
          mark(p, 'fonts');
        }),
      );
    }
  });
}
let fontsWatched = false;

/** Modes where the details stay in the title's row, which gives way to them */
const inRow = (rules = placing) => rules.mode === 'truncate' || rules.mode === 'side';

/** Whether the details fit beside the title; null without details, undefined when hidden. */
function measure(p: HTMLElement): boolean | null | undefined {
  measured.delete(p);
  const rules = rulesOf(p);
  const details = p.querySelector<HTMLElement>(':scope > [data-testid=task-meta]');
  if (!details?.childElementCount) return null;
  const width = p.clientWidth;
  if (!width) return undefined;
  const title = p.querySelector<HTMLElement>(':scope > [data-testid=task-title]');
  // (Parts a stylesheet hides don't count: /dev/list-look hides some, only under its own flag.
  // Asked of every row, getComputedStyle brought each one's styles up to date on its own: 42
  // style recalcs opening a list, MGrNUS0B.)
  const looked = document.documentElement.hasAttribute('data-list-look');
  const shown = [...details.children].filter(
    (c) =>
      c.getAttribute('aria-hidden') !== 'true' &&
      (!looked || getComputedStyle(c).display !== 'none'),
  );
  const count = shown.length;
  if (!count) return null;
  // (A notebook's and the Notes view's rows: always on a line of their own, xeHwMxDC.)
  if (p.hasAttribute('data-details-own-line')) return false;
  // (An avatar's letters are its picture; anything else with text on screen is words or numbers)
  const icons =
    rules.iconsBeside &&
    shown.every(
      (c) =>
        c.getAttribute('data-testid') === 'task-assignee' || !(c as HTMLElement).innerText?.trim(),
    );
  if (icons) iconsOnly.add(p);
  else iconsOnly.delete(p);
  if (!title || (count > rules.maxBeside && !icons)) return false;
  if (inRow(rules)) return true;
  const w = details.getBoundingClientRect().width;
  const gap = rules.gap ?? GAP;
  const need = gap + w + rules.spare;
  // Typed into: where they were, so the row keeps its height (cut, they hide meanwhile: the field
  // scrolls inside its lines, layout.css).
  if (title.isContentEditable && fits.has(p)) return undefined;
  const typing = title.isContentEditable;
  if (p.hasAttribute('data-clamped')) {
    if (typing || !rules.cutInline || w > rules.cutMax) return false;
    cutRoom.set(p, { width: w, lines: clampLines(p) });
    return true;
  }
  const lines = lineCount(title);
  measured.set(p, { w, need, lines, width });
  if (lines > 1 && rules.mode !== 'last-line' && !icons) return false;
  const free =
    lines > 1
      ? p.getBoundingClientRect().right - lastLineEnd(title)
      : width - title.getBoundingClientRect().width;
  measured.set(p, { w, free, need, lines, width });
  if (free >= need) return true;
  if (!rules.cutNarrow || w > rules.cutNarrow) return false;
  if (free >= gap + w) return true;
  // A one-line title is never cut for them (a title that fits whole read as shorter than a
  // two-line one beside it, A21): the details take the line below it, like a wider block's.
  if (lines < 2) return false;
  if (typing) return false;
  cutRoom.set(p, { width: w, lines });
  return true;
}

/** A paragraph's details moved after they had been placed: what and why, for telemetry */
function flipped(p: HTMLElement, on: boolean) {
  const details = p.querySelector(':scope > [data-testid=task-meta]');
  recordFlip({
    at: performance.now(),
    to: on ? 'below' : 'beside',
    why: reasons.get(p) ?? '',
    section: bySection.get(p),
    // (Its numbers only when it was measured in this flush: one moved by its section's rule alone
    // was measured earlier.)
    ...(reasons.has(p) ? measured.get(p) : undefined),
    parts: [...(details?.children ?? [])]
      .map((c) => c.getAttribute('data-testid') ?? c.tagName.toLowerCase())
      .join(' '),
  });
}

/** The view's line limit a clamped title is cut at */
function clampLines(p: HTMLElement) {
  return parseInt(getComputedStyle(p).getPropertyValue('--title-lines')) || 1;
}

/** Where a wrapped title's last line ends (px from the viewport's left), whether it flows or not */
function lastLineEnd(title: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return Math.max(...rects.filter((r) => bottom - r.bottom < 2).map((r) => r.right));
}

/** Places a paragraph's details; true when its title is cut now and wasn't, or at other lines */
function below(p: HTMLElement, on: boolean): boolean {
  const rules = rulesOf(p);
  if (on !== p.hasAttribute('data-details-below')) {
    const now = performance.now();
    const recent = (moves.get(p) ?? []).filter((at) => now - at < LOOP_MS);
    // Beside, then below, and beside again right after: each place measured for the other (on
    // an Android phone, every frame: the row and all below it jumped, QDlAsd7F). They stay below,
    // where they fit either way, as long as only their own move's resize asks again: a new width,
    // content, fonts or the section's rule let them go.
    if (!on) {
      const why = reasons.get(p) ?? '';
      const at = held.get(p);
      const own = why === 'resize' || why === '';
      if (at !== undefined && own && p.clientWidth === at) on = true;
      else if (at === undefined && recent.length >= 2) {
        held.set(p, p.clientWidth);
        on = true;
        recordFlip({ at: now, to: 'below', why: `held ${why}`, ...measured.get(p) });
      } else held.delete(p);
    }
    if (on !== p.hasAttribute('data-details-below')) {
      p.toggleAttribute('data-details-below', on);
      if (placed.has(p)) {
        flipped(p, on);
        recent.push(now);
        moves.set(p, recent);
      }
    }
  }
  placed.add(p);
  const row = !on && inRow(rules) && fits.get(p) ? rules.mode : null;
  if (row !== p.getAttribute('data-details-row')) {
    if (row) p.setAttribute('data-details-row', row);
    else p.removeAttribute('data-details-row');
  }
  const cut = on ? undefined : cutRoom.get(p);
  const changed =
    !!cut &&
    (!p.hasAttribute('data-details-cut') ||
      p.style.getPropertyValue('--cut-lines') !== `${cut.lines}`);
  if (!!cut !== p.hasAttribute('data-details-cut')) p.toggleAttribute('data-details-cut', !!cut);
  setVar(p, '--cut-lines', cut ? `${cut.lines}` : '');
  if (!cut) {
    for (const v of CUT_VARS) setVar(p, v, '');
    p.removeAttribute('data-cut-text');
  }
  return changed;
}
