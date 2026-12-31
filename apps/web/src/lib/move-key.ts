/**
 * Moving things with the keyboard, where a mouse drags them: Alt and ↑ or ↓ (and Alt, Shift and ←
 * or → between a board's columns; Alt and ← alone is the browser's Back).
 */
export type MoveDir = 'up' | 'down' | 'left' | 'right';

/** For `aria-keyshortcuts` on what `onMoveKey` moves */
export const MOVE_KEYS = 'Alt+ArrowUp Alt+ArrowDown';
/** …and on a board's cards */
export const CARD_MOVE_KEYS = `${MOVE_KEYS} Alt+Shift+ArrowLeft Alt+Shift+ArrowRight`;

type Key = Pick<KeyboardEvent, 'key' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>;

/** Which way a key moves something, null: it isn't such a key */
export function moveDir(e: Key): MoveDir | null {
  if (!e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === 'ArrowUp' && !e.shiftKey) return 'up';
  if (e.key === 'ArrowDown' && !e.shiftKey) return 'down';
  if (e.key === 'ArrowLeft' && e.shiftKey) return 'left';
  if (e.key === 'ArrowRight' && e.shiftKey) return 'right';
  return null;
}

/** A keydown handler for something with a place in one list; true when the key was one of these */
export const onMoveKey = (move: (step: 1 | -1) => void) => (e: KeyboardEvent) => {
  const dir = moveDir(e);
  if (dir !== 'up' && dir !== 'down') return false;
  e.preventDefault();
  move(dir === 'up' ? -1 : 1);
  return true;
};

/**
 * What was moved is put elsewhere in the page, and loses the focus as it is: it gets it back, for a
 * second, unless something else is pressed meanwhile. Returns what ends it (nothing moved).
 */
export function refocusMoved(selector: string): () => void {
  const until = performance.now() + 1000;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const options = { capture: true, signal: controller.signal };
  document.addEventListener('pointerdown', stop, options);
  // (The same keys again: another move, or nothing.)
  document.addEventListener('keydown', (e) => moveDir(e) || e.key === 'Alt' || stop(), options);
  // At once when it's moved, not a frame later: the next press (the key held) would go nowhere.
  const moved = new MutationObserver(() => {
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>(selector)?.focus();
  });
  moved.observe(document.body, { childList: true, subtree: true });
  controller.signal.addEventListener('abort', () => moved.disconnect());
  const look = () => {
    if (controller.signal.aborted) return;
    const el = document.querySelector<HTMLElement>(selector);
    if (document.activeElement === document.body) el?.focus();
    else if (document.activeElement !== el) return stop();
    if (performance.now() < until) requestAnimationFrame(look);
    else stop();
  };
  requestAnimationFrame(look);
  return stop;
}
