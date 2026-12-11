/**
 * Work built ahead between inputs (ASzexEQa). Its own module, loaded later (MainApp imports it
 * once the data shows): every start would load it otherwise (apps/web/start-budget.json).
 */
import { INPUT_EVENTS } from './input-events';

/**
 * Runs `fn` after a frame has been drawn, at a moment no input is waiting for its first frame:
 * work built ahead that walks every task (rule 2, docs/development.md#a-tap-does-only-its-first-frame)
 * mustn't land between a tap or a key and what it shows. An input since the last try waits out its
 * frame first (ASzexEQa: the link codes, built a frame after the data first shows, ran inside a key
 * typed right then). Any input since the last try counts, not only one between the frame and the
 * timer: an input before our frame registers its own frame callback after ours, so its window
 * would close only after our timer had run. Returns a cancel.
 */
export function betweenInputs(fn: () => void): () => void {
  let input = false;
  let frame = 0;
  let later = 0;
  const opts = { capture: true, passive: true };
  const onInput = () => (input = true);
  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(later);
    for (const t of INPUT_EVENTS) removeEventListener(t, onInput, opts);
  };
  const wait = () => {
    frame = requestAnimationFrame(() => (later = window.setTimeout(attempt)));
  };
  const attempt = () => {
    if (!input) {
      stop();
      fn();
      return;
    }
    input = false;
    wait();
  };
  for (const t of INPUT_EVENTS) addEventListener(t, onInput, opts);
  wait();
  return stop;
}
