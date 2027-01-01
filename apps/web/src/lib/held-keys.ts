import { heldInputs } from './input-events';

/**
 * Keys pressed while a dialog the user just asked for is still loading (a lazy part,
 * lib/lazy.svelte.ts; oLwhlMyZ). They're meant for that dialog, so they don't reach the page's
 * own shortcuts: ⌘K and typing at once ran the typed letters as shortcuts (T opened a new task,
 * S dated the open one) and the search came up empty; Escape right after opening Settings went
 * nowhere and Settings came up anyway.
 *
 * - Escape calls the open off (`cancel`).
 * - Typed text goes into the dialog's field (`text`), Backspace takes it back.
 * - Enter is kept and pressed again once the dialog is there (`release`), unless `enter` is false.
 * - Everything else is dropped.
 */
export interface HoldKeys {
  cancel?: () => void;
  text?: { get(): string; set(value: string): void };
  /** false: a question that must be seen before it's answered; an Enter pressed before is dropped */
  enter?: false;
  /**
   * A view instead of a dialog (the calendar and the other views of the main pane;
   * agiJHkae): the keys pressed while it loads are its own (P for Plan right after picking
   * the calendar went nowhere, T made a task in the list), so they're kept and pressed again
   * once it's there (`stop().keys`). Keys with ⌘/Ctrl/Alt, typing in a field and what the
   * focused control takes itself (`forControl`) pass.
   */
  replay?: boolean;
}

/** A key kept for when its view is there */
export type HeldKey = Pick<KeyboardEventInit, 'key' | 'code' | 'shiftKey'>;

export interface Held {
  /**
   * Stops holding; whether Enter was pressed meanwhile (and not taken back by Escape), and with
   * `replay` the keys pressed meanwhile
   */
  stop(): { enter: boolean; keys: HeldKey[] };
}

const typing = (t: EventTarget | null) =>
  !!(t as Element | null)?.closest?.('input, textarea, select, [contenteditable=true]');

const CONTROL =
  'button, a[href], summary, [role=button], [role=tab], [role=checkbox], [role=switch]';
/** Controls that take the arrows, too: tabs, choices, a button whose menu they open */
const ARROWED = '[role=tab], [role=radio], [role=slider], [aria-haspopup]';
/** Open over the page: every key in it is its own */
const OVER =
  '[role=menu], [role=dialog], [role=alertdialog], [role=listbox], [data-slot=popover-content]';

/**
 * A key for what has the focus, not for the view still loading beside it: Tab, Enter and Space on
 * a button or link, anything in an open menu. Held, Enter on the account button right after
 * opening Completed did nothing, and Tab didn't move on (xDzlhfj8, app-menu.spec's flake).
 */
function forControl(key: string, target: EventTarget | null): boolean {
  if (key === 'Tab') return true;
  const at = target as Element | null;
  if (!at?.closest) return false;
  if (at.closest(OVER)) return true;
  if (key === 'Enter' || key === ' ') return !!at.closest(CONTROL);
  return key.startsWith('Arrow') && !!at.closest(ARROWED);
}

export function holdKeys(target: EventTarget, keys: HoldKeys): Held {
  let enter = false;
  const kept: HeldKey[] = [];
  const onkey = (ev: Event) => {
    const e = ev as KeyboardEvent;
    if (e.isComposing) return;
    if (keys.replay) {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      if (forControl(e.key, e.target)) return;
      heldInputs.count++;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) kept.push({ key: e.key, code: e.code, shiftKey: e.shiftKey });
      return;
    }
    heldInputs.count++;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat && e.key !== 'Backspace') return;
    if (e.key === 'Escape') {
      enter = false;
      keys.cancel?.();
    } else if (e.key === 'Enter') enter = keys.enter !== false;
    else if (!keys.text || e.ctrlKey || e.metaKey || e.altKey) return;
    else if (e.key === 'Backspace') keys.text.set(keys.text.get().slice(0, -1));
    else if ([...e.key].length === 1) keys.text.set(keys.text.get() + e.key);
  };
  // Capturing on the window: before any shortcut handler, wherever the focus is.
  target.addEventListener('keydown', onkey, { capture: true });
  return {
    stop() {
      target.removeEventListener('keydown', onkey, { capture: true });
      return { enter, keys: kept };
    },
  };
}

/** Presses a key on what has the focus (one held while its dialog or view loaded) */
export function pressKey(doc: Document, key: HeldKey = { key: 'Enter', code: 'Enter' }) {
  const el = doc.activeElement ?? doc.body;
  el.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }));
}

/**
 * Presses the keys kept for a view (`replay`) now that it's there. Not one that what has the focus
 * by now would take: a menu opened with Enter meanwhile ran its first item on the Enter held
 * before it (xDzlhfj8).
 */
export function pressKept(doc: Document, keys: HeldKey[]) {
  for (const key of keys)
    if (!typing(doc.activeElement) && !forControl(key.key ?? '', doc.activeElement))
      pressKey(doc, key);
}
