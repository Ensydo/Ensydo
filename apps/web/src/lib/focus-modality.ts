/**
 * How the user last moved around: `<html data-modality="keyboard|pointer">`. Focus marks show only
 * after Tab or the arrow keys (layout.css redefines `focus-visible:` on it), not after a click,
 * a tap, a shortcut, Escape or typing: the browser's own `:focus-visible` also lights up when one
 * of those moves focus in code (a menu closed with Escape hands it back to its sidebar trigger).
 * Text fields keep theirs: there it says where the typing goes.
 *
 * A page starts at `pointer` (src/app.html), and the attribute is written only when it changes: every
 * element under :root[data-modality] is restyled when it does, and a tap flipping it from unset
 * restyled the whole page in the frame its card was to start moving (ABX7CmlI: first-frame.spec's
 * phone opens went from ~330 to ~800 elements restyled). Only Tab or an arrow pays for it now.
 * So before any input too, marks show only once Tab or an arrow has been pressed.
 */

const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

/** Arrows and Home/End in a text field move the caret, not focus */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement &&
      !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type)));

/** Starts tracking; returns the stop */
export function trackModality(root = document.documentElement): () => void {
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!MOVES.has(e.key)) return;
    if (e.key !== 'Tab' && typing(e.target)) return;
    set('keyboard');
  };
  const set = (m: 'keyboard' | 'pointer') => {
    if (root.dataset.modality !== m) root.dataset.modality = m;
  };
  const pointer = () => set('pointer');
  set('pointer');
  addEventListener('keydown', key, true);
  addEventListener('pointerdown', pointer, true);
  return () => {
    removeEventListener('keydown', key, true);
    removeEventListener('pointerdown', pointer, true);
    delete root.dataset.modality;
  };
}

/** `:focus-visible` as the app shows it: not after the pointer */
export const keyboardFocus = (el: Element) =>
  el.matches(':focus-visible') &&
  globalThis.document?.documentElement.dataset.modality !== 'pointer';
