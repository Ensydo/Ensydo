import type { Attachment } from 'svelte/attachments';
import { MOTION, reducedMotion } from '#lib/motion/tokens.js';
import { CURVES, REST } from '#lib/motion/runtime/plan.js';
import { play, type Playing } from '#lib/motion/runtime/play.js';

/**
 * A segmented control's raised choice glides to the one picked instead of jumping there (the sidebar's Tasks · Habits · Calendar and the app's other switchers). Put
 * `{@attach segmentGlide}` on the control; its choices are its children, the picked one marked by
 * `aria-current`, `aria-checked` or `aria-selected`, drawing its own fill and shadow as before.
 *
 * When the choice moves, a thumb with the new choice's fill, border and shadow is laid out where
 * the new choice is, behind the choices' text, and played back from the old one by transform only
 * (compositor; docs/motion.md), while the new choice's own fill is hidden. At its end the thumb
 * stands exactly on the new choice and goes, the choice drawing itself again: the handoff is at
 * identical geometry, and at rest nothing is added. A pick during a glide starts from where the
 * thumb is. With reduced motion the choice just changes.
 */
export const segmentGlide: Attachment<HTMLElement> = (el) => {
  const ON = ':scope > :is([aria-current="page"], [aria-checked="true"], [aria-selected="true"])';
  // The thumb is painted under every choice (z-index -1 in a stacking context of the control's
  // own): no change to the layout
  el.style.isolation = 'isolate';
  /**
   * …and positioned in the control, which is made a positioned box for it when the first glide
   * starts: read as the control was attached, its style restyled the page while a new view was
   * being built (~40 ms at 4× CPU as Calendar or Updates opened).
   */
  let placed = false;
  const place = () => {
    if (placed) return;
    placed = true;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  };

  let current = el.querySelector<HTMLElement>(ON);
  let thumb: HTMLElement | null = null;
  let under: HTMLElement | null = null;
  let anim: Playing | null = null;

  const HIDE = { background: 'transparent', 'box-shadow': 'none', 'border-color': 'transparent' };
  // The old choice's own fade (the tabs' `transition-all`) would show a second fill: held off
  let still: HTMLElement | null = null;
  const release = () => {
    if (under) {
      // Its fill comes back at once, not by a fade of its own over the thumb's last frame
      for (const p in HIDE) under.style.removeProperty(p);
      void getComputedStyle(under).backgroundColor;
      under.style.removeProperty('transition');
    }
    still?.style.removeProperty('transition');
    under = still = null;
  };
  const end = () => {
    anim?.cancel();
    anim = null;
    thumb?.remove();
    thumb = null;
    release();
  };

  const moved = () => {
    const next = el.querySelector<HTMLElement>(ON);
    if (next === current) return;
    const prev = current;
    current = next;
    if (!next || !prev?.isConnected || reducedMotion()) return end();

    place();
    // Where the thumb starts: where it's seen now (mid-glide), else the old choice
    const from = (thumb ?? prev).getBoundingClientRect();
    const to = next.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (!to.width || !from.width) return end();

    anim?.cancel();
    release();
    // The new choice's look, at its end (no colour transition of its own half-way)
    next.style.setProperty('transition', 'none', 'important');
    const s = getComputedStyle(next);
    const look = {
      background: s.backgroundColor,
      boxShadow: s.boxShadow,
      borderRadius: s.borderRadius,
      borderStyle: s.borderStyle,
      borderWidth: s.borderWidth,
      borderColor: s.borderColor,
    };
    // …held off until it takes over again (release), so hiding its fill doesn't fade either
    thumb ??= document.createElement('span');
    thumb.dataset.segmentThumb = '';
    thumb.setAttribute('aria-hidden', 'true');
    Object.assign(thumb.style, look, {
      position: 'absolute',
      zIndex: '-1',
      boxSizing: 'border-box',
      pointerEvents: 'none',
      transformOrigin: '0 0',
      left: `${to.left - box.left - el.clientLeft + el.scrollLeft}px`,
      top: `${to.top - box.top - el.clientTop + el.scrollTop}px`,
      width: `${to.width}px`,
      height: `${to.height}px`,
    });
    if (!thumb.isConnected) el.prepend(thumb);
    under = next;
    still = prev;
    prev.style.setProperty('transition', 'none', 'important');
    for (const [p, v] of Object.entries(HIDE)) next.style.setProperty(p, v, 'important');

    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    // (From the old choice's box to the new one's: a scale about the thumb's own top left corner.)
    const a = play(thumb, {
      key: 'segment-thumb',
      kind: 'move',
      from: { ...REST, tx: dx, ty: dy, sx, sy },
      to: REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    });
    anim = a;
    void a.finished.then((finished) => {
      if (finished && anim === a) end();
    });
  };

  const watch = new MutationObserver(moved);
  watch.observe(el, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-current', 'aria-checked', 'aria-selected'],
  });
  return () => {
    watch.disconnect();
    end();
  };
};
