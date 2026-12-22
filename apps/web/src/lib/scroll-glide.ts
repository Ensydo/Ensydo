/**
 * A scroller let go while a finger moved it by script: it glides on at `v` px/ms and slows down
 * (`slowing`: what's left of its speed after 1 ms), as the browser's own scrollers do. Returns what
 * stops it. (A scroll position, not one of the runtime's animations; and not a motion reduced
 * motion leaves out: every scroller's throw glides.)
 */
export function scrollGlide(
  el: HTMLElement,
  v: number,
  { slowing, longest }: { slowing: number; longest: number },
): () => void {
  const max = el.scrollHeight - el.clientHeight;
  let at = el.scrollTop;
  let last = performance.now();
  let frame = 0;
  const step = (now: number) => {
    // A frame's time is when it began: on a busy phone that's before the finger lifted, and a step
    // back in time scrolled the text back for a frame (Crm7Wu2r).
    const dt = Math.min(longest, Math.max(0, now - last));
    last = Math.max(last, now);
    at = Math.max(0, Math.min(max, at + v * dt));
    el.scrollTop = at;
    v *= slowing ** dt;
    if (Math.abs(v) >= 0.02 && (v > 0 ? at < max : at > 0)) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}
