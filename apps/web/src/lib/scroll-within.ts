import { glideScroll } from './scroll-motion.svelte.js';

/** Where the search for a scroller ends: a task's details, wherever they're shown */
const BOX = '[data-float-card],[data-testid=new-task-card],[data-testid=task-detail],[role=dialog]';

/** The nearest element around `el`, up to its details' box, that scrolls vertically */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (/auto|scroll/.test(overflowY) && p.scrollHeight > p.clientHeight) return p;
    if (p.matches(BOX)) return null;
  }
  return null;
}

/**
 * Like `scrollIntoView`, but only scrolls the box `el` is in (a card's details), not the page or
 * the list around it. `center`: in the box's middle, or at its top if it's taller than the box.
 * False when `el` isn't in a box that scrolls.
 */
export function scrollWithin(el: HTMLElement, block: 'start' | 'end' | 'center' = 'start') {
  const box = scrollerOf(el);
  if (!box) return false;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const delta =
    block === 'end'
      ? r.bottom - (b.bottom - footReach(box))
      : block === 'center' && r.height < b.height
        ? r.top + r.height / 2 - (b.top + b.height / 2)
        : r.top - b.top;
  // (Ours.)
  void glideScroll(box, { top: box.scrollTop + delta });
  return true;
}

/** How far what scrolls runs on under a task's bottom row (TaskDetail `--foot-reach`): its end
 * is that row's line */
const footReach = (box: HTMLElement) =>
  parseFloat(getComputedStyle(box).getPropertyValue('--foot-reach')) || 0;

/** Whether `el` is in full view inside what scrolls around it (or the window) */
export function inViewWithin(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const box = scrollerOf(el);
  const b = box?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  return r.top >= b.top && r.bottom <= b.bottom - (box ? footReach(box) : 0);
}

/** A length a fade's custom property gives (`3rem`, `12px`) in px */
function lengthOf(el: Element, prop: string) {
  const v = getComputedStyle(el).getPropertyValue(prop).trim();
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return 0;
  return v.endsWith('rem')
    ? n * parseFloat(getComputedStyle(document.documentElement).fontSize)
    : n;
}

/**
 * Scrolls the box `el` is in (at once) so it's out of the box's bottom fade (scrollFade): what's
 * being typed at the end of a long card isn't left half hidden under it.
 */
export function clearOfFade(el: HTMLElement) {
  const box = scrollerOf(el);
  if (!box?.hasAttribute('data-fade')) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const clear =
    b.bottom - box.clientTop - lengthOf(box, '--fade') - lengthOf(box, '--fade-bottom-at');
  // (Taller than the room there is: its top stays where it is.)
  const over = Math.min(r.bottom - clear, r.top - b.top);
  if (over > 0.5) box.scrollTop += over;
}

/**
 * Keeps the field focused in `el` out of its box's bottom fade as it's focused and as `el` grows
 * (a line added above it, its text wrapping onto another line).
 */
export function fieldsClearOfFade(el: HTMLElement) {
  let frame = 0;
  const check = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const f = document.activeElement;
      if (f instanceof HTMLElement && el.contains(f) && f.matches('input, textarea'))
        clearOfFade(f);
    });
  };
  const ro = new ResizeObserver(check);
  ro.observe(el);
  el.addEventListener('focusin', check);
  return () => {
    cancelAnimationFrame(frame);
    ro.disconnect();
    el.removeEventListener('focusin', check);
  };
}
