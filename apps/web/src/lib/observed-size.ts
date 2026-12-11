import type { Attachment } from 'svelte/attachments';

/**
 * `bind:offsetHeight` without its read as the element is built (`{@attach offsetHeight((h) => …)}`):
 * Svelte's binding reads `offsetHeight` right away, which made the browser restyle and lay out
 * the page in the middle of the tap that built it (a task's card: ~130 and ~90 elements restyled
 * before its first frame, y8zXnYox). Here the first value, as every later one, comes from a
 * ResizeObserver: after the frame's layout and before it's painted, so that frame shows it all
 * the same.
 */
export const offsetHeight =
  (set: (height: number) => void): Attachment<HTMLElement> =>
  (el) => {
    const observer = new ResizeObserver(() => set(el.offsetHeight));
    // (Its border box, as offsetHeight: a padding change alone resizes that, not the content's.)
    observer.observe(el, { box: 'border-box' });
    return () => observer.disconnect();
  };

/**
 * `bind:clientWidth` the same way (`{@attach clientWidth((w) => …)}`): Svelte's binding reads
 * `clientWidth` as the element is built, which laid out the page in the tap that opened a habit's
 * sheet (its year grid: ~800 elements restyled before the sheet moved, gKHkGl2Q).
 */
export const clientWidth =
  (set: (width: number) => void): Attachment<HTMLElement> =>
  (el) => {
    const observer = new ResizeObserver(() => set(el.clientWidth));
    observer.observe(el, { box: 'border-box' });
    return () => observer.disconnect();
  };
