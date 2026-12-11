import { touchOnly } from './pointer.js';

/** Where the browser's own menu stays: fields, where it's how you paste. */
const FIELDS = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** The selection covers `el`: a long press on text selected it, so its Copy/Share bar shows. */
function selectedAt(el: Element): boolean {
  const sel = getSelection();
  return !!sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.getRangeAt(0).intersectsNode(el);
}

/**
 * On touch screens a long press is ours (a task's menu, dragging), so the browser's menu (copy
 * link, open image, …) doesn't pop up over it; except in fields and on text the press selected
 * (Android's Copy/Share bar is that menu: blocking it left a selection with no way to copy).
 * Runs after the app's own handlers (bits-ui's ContextMenu), as it listens on the window.
 *
 * Also keeps a long press from selecting text it didn't land on: when ours opens something
 * mid-press (a checkbox's Done/Won't do sheet), Android's long press lands on what's there now
 * and selects the nearest text, e.g. a section heading; so does a press on the page behind an
 * open sheet. Returns a stop function.
 */
export function blockTouchContextMenu(): () => void {
  const block = (e: MouseEvent) => {
    if (!touchOnly()) return;
    const el = e.target as Element | null;
    if (el?.closest?.(FIELDS)) return;
    if (el instanceof Element && selectedAt(el)) return;
    e.preventDefault();
  };
  let pressed: Element | null = null;
  const down = (e: PointerEvent) => {
    pressed = e.pointerType === 'touch' && e.target instanceof Element ? e.target : null;
  };
  const up = () => (pressed = null);
  const select = (e: Event) => {
    const t = e.target as Node;
    const el = t.nodeType === Node.TEXT_NODE ? t.parentElement : (t as Element);
    if (!pressed || !el || el.closest(FIELDS)) return;
    // <html>: the press missed everything (a modal sheet makes the page behind it inert).
    if (pressed === document.documentElement || !pressed.contains(el)) e.preventDefault();
  };
  window.addEventListener('contextmenu', block);
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  document.addEventListener('selectstart', select);
  return () => {
    window.removeEventListener('contextmenu', block);
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    document.removeEventListener('selectstart', select);
  };
}
