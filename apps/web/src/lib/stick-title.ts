import { readThenWrite } from '#lib/frame-batch.js';

/** How many of its lines show once stuck */
const LINES = 1;
/** How much of the end of its last line shown fades out while there's more of it, in its type's
 * em: a hint of the rest, as an ellipsis would be */
const END = 2.5;
/** What scrolls under it, stuck, fades in over this many px below what shows of it (its own fade,
 * not the scroller's top one) */
const FADE = 32;

/**
 * A task open in place (phones and desktop), the side panel and the phone's sheet: the title
 * itself sticks at the top of the scroller (CSS `position: sticky`) once it's scrolled (fIfRS3I6).
 * Its layout never changes while scrolling (that made the scroll jump): what scrolls up under it
 * covers its lines from the bottom, by the cut's place (`--stick-vis`: a mask on the text, a
 * transform on its backdrop), down to its first line, cut clean at that line's end (no sliver of
 * the next, no fade down into it), the end of that line fading out while there's more. All from
 * one scroll read a frame, the sizes measured only when they change. Never while it's being
 * written in: it's what's being looked at, whole and as it is.
 */
export function stickTitle() {
  let scroller: HTMLElement | null = null;
  let title: HTMLElement | null = null;
  let writing = false;
  /** Takes its queued look off (frame-batch.ts `readThenWrite`) */
  let frame: (() => void) | null = null;
  /** Its sizes (layout px, untouched by transforms): its box, its field's top and height in it,
   * a line, where it sticks (its `top`) and its type's size */
  let box = 0;
  let fieldTop = 0;
  let fieldH = 0;
  let line = 0;
  let stickAt = 0;
  let em = 16;
  /** What was last written: unchanged, not written again */
  const last: Record<string, string> = {};
  const put = (el: HTMLElement, prop: string, value: string) => {
    if (last[prop] === value) return;
    last[prop] = value;
    el.style.setProperty(prop, value);
  };

  const measure = () => {
    if (!title) return;
    box = title.offsetHeight;
    const field = title.querySelector<HTMLElement>('[data-detail-title]');
    if (field) {
      // (Its offsets, up to the title's box: a transform moves neither.)
      let top = 0;
      for (
        let at: HTMLElement | null = field;
        at && at !== title;
        at = at.offsetParent as HTMLElement | null
      )
        top += at.offsetTop;
      fieldTop = top;
      fieldH = field.offsetHeight;
      const cs = getComputedStyle(field);
      const size = parseFloat(cs.fontSize) || 16;
      em = size;
      line = parseFloat(cs.lineHeight) || size * 1.4;
    }
    stickAt = parseFloat(getComputedStyle(title).top) || 0;
    queue();
  };

  /** Reads the scroll, and returns what it writes from that (frame-batch.ts) */
  const look = () => {
    frame = null;
    // (Not before it's measured: nothing it would write is known.)
    if (!scroller || !title || !box) return;
    const sc = scroller;
    const t = title;
    const s = Math.max(0, sc.scrollTop);
    return () => {
      // (Being written in, it's stuck too, whole and as it is: only its backdrop.)
      const scrolled = s > 0.5;
      const stuck = scrolled && !writing;
      // Its first lines' bottom: cut there, at a line's end (nothing of the next one shows). A
      // title no longer than that keeps the room below it.
      const shown = fieldH > LINES * line + 1 ? fieldTop + LINES * line : box;
      // What scrolls covers it from its bottom up as it comes (it sits right under it): never
      // more than down to its first lines.
      const vis = stuck ? Math.min(box, Math.max(shown, box - s)) : box;
      // The same on the title's field: the mask's there.
      const at = Math.min(fieldH, vis - fieldTop);
      const hidden = fieldH - at;
      put(t, '--stick-vis', `${vis.toFixed(2)}px`);
      put(t, '--stick-cut', `${(box - vis).toFixed(2)}px`);
      put(t, '--stick-at', `${at.toFixed(2)}px`);
      put(t, '--stick-above', `${Math.max(0, at - line).toFixed(2)}px`);
      put(t, '--stick-line', `${Math.min(line, at).toFixed(2)}px`);
      // (Comes in as a line's worth of it goes: not at once.)
      put(t, '--stick-end', `${(Math.min(1, Math.max(0, hidden) / line) * END * em).toFixed(2)}px`);
      if (t.hasAttribute('data-stuck') !== stuck) t.toggleAttribute('data-stuck', stuck);
      if (t.hasAttribute('data-scrolled') !== scrolled)
        t.toggleAttribute('data-scrolled', scrolled);
      // The scroller's own top fade starts under what shows of it, then fades in (at one line a
      // sliver of what scrolls showed right under its cut).
      put(sc, '--fade-top-stick', `${Math.max(0, vis + stickAt).toFixed(2)}px`);
      put(sc, '--fade-top-len', `${FADE}px`);
    };
  };
  // (Read with the page's other measurers, the scroll fades among them, then written: each reading
  // after another had written restyled what that write changed.)
  const queue = () => {
    frame ??= readThenWrite(look);
  };

  return {
    /** On the card's scroller */
    scroller(el: HTMLElement) {
      scroller = el;
      el.addEventListener('scroll', queue, { passive: true });
      queue();
      return () => {
        el.removeEventListener('scroll', queue);
        for (const k of ['--fade-top-stick', '--fade-top-len']) {
          el.style.removeProperty(k);
          delete last[k];
        }
        if (scroller === el) scroller = null;
      };
    },
    /** Written in where it is, not scrolled back up to: the cursor at its end,
     * and it shows whole while it's written in. (A tap on its text itself puts the cursor there:
     * the field takes taps, stuck, where it shows.) */
    focus() {
      const field = title?.querySelector<HTMLElement>('[data-detail-title]');
      if (!field) return;
      field.focus({ preventScroll: true });
      if (field instanceof HTMLTextAreaElement) {
        field.setSelectionRange(field.value.length, field.value.length);
      } else {
        getSelection()?.selectAllChildren(field);
        getSelection()?.collapseToEnd();
      }
    },
    /** On what holds the title (it sticks) */
    title(el: HTMLElement) {
      title = el;
      const focus = () => {
        const now = el.contains(document.activeElement);
        if (now !== writing) {
          writing = now;
          queue();
        }
      };
      const blur = () => queueMicrotask(focus);
      el.addEventListener('focusin', focus);
      el.addEventListener('focusout', blur);
      // (Measured in its first callback, once it's laid out: read in the tap that builds it, it
      // restyled all the tap had changed.)
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => {
        ro.disconnect();
        el.removeEventListener('focusin', focus);
        el.removeEventListener('focusout', blur);
        frame?.();
        frame = null;
        for (const k of Object.keys(last)) {
          if (!k.startsWith('--fade-top')) el.style.removeProperty(k);
          delete last[k];
        }
        el.removeAttribute('data-stuck');
        el.removeAttribute('data-scrolled');
        if (title === el) title = null;
        writing = false;
      };
    },
  };
}
