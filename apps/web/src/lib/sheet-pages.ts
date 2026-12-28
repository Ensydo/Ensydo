/**
 * A sheet's (or menu's) pages taking each other's place: the old one fades out where it was, as a
 * copy of itself, while the new one slides in from the side it comes from, and `clipResize` moves
 * the sheet's edge from one height to the other (the date menu's panels, a routine's rows). See
 * `morphPages`.
 */
import { tick } from 'svelte';
import { clipResize, measureGlide } from '#lib/chrome-motion.svelte.js';
import { EASE, MOTION, reducedMotion } from '#lib/motion.svelte.js';
import { CURVES, REST } from '#lib/motion/runtime/plan.js';
import { ownerOf, play, type Playing } from '#lib/motion/runtime/play.js';

/** The new page slides in from the side it comes from (`key`: its animations' name) */
export function slideIn(box: HTMLElement, back: boolean, key: string) {
  const dx = back ? -24 : 24;
  for (const child of box.children) {
    // (A page kept hidden meanwhile, as a sheet's form with what's typed in it, stays as it is.)
    if ((child as HTMLElement).hidden) continue;
    play(child as HTMLElement, {
      key: `${key}-in`,
      kind: 'enter',
      from: { ...REST, opacity: 0, tx: dx },
      to: REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    });
  }
}

/**
 * A picture of what the sheet (or menu) shows now, to fade out over the next panel: the old panel went at
 * once and the new one rose from nothing, so for a frame or two the sheet was empty, which read
 * as a flicker on phones (aZ8gNxiF). A copy of its nodes, inert, without IDs or data
 * attributes (nothing finds it).
 */
export function ghostOf(box: HTMLElement) {
  const ghost = box.cloneNode(true) as HTMLElement;
  const from = [box, ...box.querySelectorAll('*')];
  const to = [ghost, ...ghost.querySelectorAll('*')];
  // Where its scrollers are scrolled (the time wheel): a copy starts at the top.
  const scrolled: [Element, number, number][] = [];
  from.forEach((el, i) => {
    if (el.scrollTop || el.scrollLeft) scrolled.push([to[i]!, el.scrollTop, el.scrollLeft]);
  });
  for (const el of to) {
    el.removeAttribute('id');
    for (const a of [...el.attributes]) if (a.name.startsWith('data-')) el.removeAttribute(a.name);
  }
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  return { ghost, scrolled };
}

/**
 * The old page fades out where it was (`up`: at the box's bottom, where clipResize keeps the
 * content while the height changes), the new one slides in over it.
 */
export function fadeGhost(
  box: HTMLElement,
  key: string,
  { ghost, scrolled }: ReturnType<typeof ghostOf>,
  height: number,
  up: boolean,
  back: boolean,
) {
  Object.assign(ghost.style, {
    position: 'absolute',
    left: '0',
    right: '0',
    [up ? 'bottom' : 'top']: '0',
    height: `${height}px`,
    minHeight: '0',
    overflow: 'hidden',
    // (Not what a resize under way holds on the box: its clip, its content at an end.)
    clipPath: '',
    translate: '',
    justifyContent: '',
    alignContent: '',
    pointerEvents: 'none',
  });
  const position = box.style.position;
  box.style.position = 'relative';
  box.append(ghost);
  for (const [el, top, left] of scrolled) el.scrollTo({ top, left, behavior: 'instant' });
  const dx = back ? 24 : -24;
  const out = play(ghost, {
    key: `${key}-ghost-out`,
    kind: 'leave',
    from: REST,
    to: { ...REST, opacity: 0, tx: dx },
    duration: MOTION.fade,
    delay: 0,
    curve: CURVES.out,
  });
  const gone = () => {
    ghost.remove();
    box.style.position = position;
  };
  out.finished.then(gone, gone);
}

/**
 * A phone sheet's pages: `change` shows the other page in `box` (the sheet's content, its pages
 * its children), the sheet's top edge moves with the height (its handle along), the new page
 * slides in and the old fades out. `back`: to the page it came from (it comes from the left).
 */
export async function morphPages(
  sheet: HTMLElement | null,
  box: HTMLElement | null,
  change: () => void,
  { back = false, key }: { back?: boolean; key: string },
) {
  const before = box?.offsetHeight ?? 0;
  const old = box && !reducedMotion() ? ghostOf(box) : null;
  change();
  await tick();
  if (!box || reducedMotion()) return;
  if (sheet)
    clipResize(sheet, box, before, {
      up: true,
      round: '8px',
      slide: true,
      options: { duration: MOTION.move, easing: EASE.out },
    });
  slideIn(box, back, key);
  if (old) fadeGhost(box, key, old, before, true, back);
}

/** What `resizeSheet` moves: rows marked to glide, and a panel's parts and their rows */
const GLIDES = '[data-glide], [data-sheet-panel] > *, [data-sheet-panel] > * > *';

/**
 * A phone sheet whose page changes its height in place (a row comes or goes, Custom… opens):
 * `change` changes it; the sheet's top edge moves with the height (`clipResize`, the handle
 * along), what stays glides from where it was to where it is now (FLIP), what comes fades in and
 * what goes fades out where it was, as a copy of itself. Of nested parts only the outermost that
 * comes or goes is faded; only the innermost glide (a part and its rows don't both move).
 * `down`: a dialog whose top stays where it is, its bottom edge moves instead.
 */
export async function resizeSheet(
  sheet: HTMLElement | null,
  box: HTMLElement | null,
  change: () => void,
  { key, down = false }: { key: string; down?: boolean },
) {
  if (!box || !sheet || reducedMotion()) {
    change();
    return;
  }
  const before = box.offsetHeight;
  const was = [...box.querySelectorAll<HTMLElement>(GLIDES)].filter(
    (el) => el.getClientRects().length > 0,
  );
  const rects = new Map(was.map((el) => [el, el.getBoundingClientRect()]));
  const copies = new Map(was.map((el) => [el, ghostOf(el)]));
  const leaves = (els: HTMLElement[]) =>
    els.filter((el) => !els.some((p) => p !== el && el.contains(p)));
  const glide = measureGlide(leaves(was));
  change();
  await tick();
  const now = [...box.querySelectorAll<HTMLElement>(GLIDES)].filter(
    (el) => el.getClientRects().length > 0,
  );
  const options = { duration: MOTION.move, easing: EASE.out };
  if (down) clipResize(sheet, box, before, { options });
  else clipResize(sheet, box, before, { up: true, round: '8px', slide: true, options });
  const letGo = reachUp(rects, box);
  glide(options);
  if (letGo) void glided([...rects.keys()]).then(letGo);
  const outermost = (els: HTMLElement[]) =>
    els.filter((el) => !els.some((p) => p !== el && p.contains(el)));
  for (const el of outermost(now.filter((el) => !rects.has(el))))
    play(el, {
      key: `${key}-in`,
      kind: 'enter',
      from: { ...REST, opacity: 0 },
      to: REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    });
  const gone = outermost(was.filter((el) => !el.isConnected));
  if (!gone.length) return;
  // Where they were, against the box as it's drawn now (clipResize keeps what's in it in place).
  const at = box.getBoundingClientRect();
  const position = box.style.position;
  box.style.position = 'relative';
  let left = gone.length;
  for (const el of gone) {
    const r = rects.get(el)!;
    const { ghost, scrolled } = copies.get(el)!;
    Object.assign(ghost.style, {
      position: 'absolute',
      margin: '0',
      top: `${r.top - at.top}px`,
      left: `${r.left - at.left}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      pointerEvents: 'none',
    });
    box.append(ghost);
    for (const [s, top, l] of scrolled) s.scrollTo({ top, left: l, behavior: 'instant' });
    const out = play(ghost, {
      key: `${key}-out`,
      kind: 'leave',
      from: REST,
      to: { ...REST, opacity: 0 },
      duration: MOTION.fade,
      delay: 0,
      curve: CURVES.out,
    });
    const done = () => {
      ghost.remove();
      if (--left === 0) box.style.position = position;
    };
    out.finished.then(done, done);
  }
}

/**
 * Per scroller, the resize that let it reach up last (an earlier one's end leaves it to that one)
 * and its own top margin and padding before
 */
const reaching = new WeakMap<HTMLElement, { token: object; was: [string, string] }>();

/**
 * The scrollers in `box` around rows that glide from above them reach up as far, until the
 * returned function is called (null: none does), by as much top padding as a negative top margin, so where what's in them is laid out stays. Getting
 * shorter, the box keeps its content at its bottom (clipResize), so a scroller's top went down at
 * once while its first rows glided down from where they were, above it: cut off by it, New
 * routine's title was gone for half the glide and then came in cut (x4sgm7GV). (Not by drawing it
 * unclipped meanwhile: no longer a scroller, it lost its layer and Chrome gave a row one of its
 * own for the glide, a layer that went as it ended: card-frames phone-routine-resize.)
 */
function reachUp(was: Map<HTMLElement, DOMRect>, box: HTMLElement) {
  const need = new Map<HTMLElement, number>();
  for (const [el, r] of was) {
    if (!el.isConnected) continue;
    for (let p = el.parentElement; p && p !== box && box.contains(p); p = p.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
      const by = p.getBoundingClientRect().top - r.top;
      if (by > 0.5) need.set(p, Math.max(need.get(p) ?? 0, Math.ceil(by)));
    }
  }
  if (!need.size) return null;
  const token = {};
  const all = [...need].map(([el, by]) => {
    const own = reaching.get(el)?.was ?? ([el.style.marginTop, el.style.paddingTop] as const);
    reaching.delete(el);
    el.style.marginTop = el.style.paddingTop = '';
    const cs = getComputedStyle(el);
    return {
      el,
      by,
      own,
      margin: parseFloat(cs.marginTop) || 0,
      pad: parseFloat(cs.paddingTop) || 0,
    };
  });
  for (const { el, by, own, margin, pad } of all) {
    el.style.marginTop = `${margin - by}px`;
    el.style.paddingTop = `${pad + by}px`;
    reaching.set(el, { token, was: [own[0], own[1]] });
  }
  return () => {
    for (const { el } of all) {
      const r = reaching.get(el);
      if (r?.token !== token) continue;
      [el.style.marginTop, el.style.paddingTop] = r.was;
      reaching.delete(el);
    }
  };
}

/**
 * Once none of `rows` glides any more, a glide that took over from the first included. (By their
 * animations, not by a timer: they start with the next frame, which a busy phone draws late, and
 * the scrollers' reach ended before them, the title cut off for its last frames; xDzlhfj8.)
 */
async function glided(rows: HTMLElement[]) {
  const waited = new Set<Playing>();
  for (;;) {
    const on = rows
      .map((el) => ownerOf(el)?.playing)
      .filter((p) => p !== undefined && !waited.has(p)) as Playing[];
    if (!on.length) return;
    for (const p of on) waited.add(p);
    await Promise.all(on.map((p) => p.finished));
  }
}
