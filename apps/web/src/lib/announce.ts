/**
 * Says something to a screen reader that the screen shows without words (a task moved with the
 * keyboard). What the undo note says is read out on its own (MainApp, feedback-status).
 */
let region: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

export function announce(text: string) {
  // (In a modal, what's outside it is hidden from screen readers.)
  const home = document.activeElement?.closest('[aria-modal=true]') ?? document.body;
  if (!region?.isConnected || region.parentElement !== home) {
    region?.remove();
    region = document.createElement('div');
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    region.dataset.testid = 'announcer';
    home.append(region);
  }
  const el = region;
  // Emptied first, and filled a moment later: a region just made, or the same words again, are
  // read out only when the text changes while it's there.
  el.textContent = '';
  clearTimeout(timer);
  timer = setTimeout(() => (el.textContent = text), 100);
}
