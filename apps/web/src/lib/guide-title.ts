/**
 * The new task's title while the guide waits for the first task (X6hx668Y): EmptyGuide's examples
 * and the date words (there or in the bubble, GuideBubble) write into it as if typed.
 */
const NEW_TITLE =
  '[data-testid=new-task-sheet] textarea[data-detail-title], [data-testid=new-task-panel] textarea[data-detail-title], [data-testid=new-task-card] textarea[data-detail-title]';

/** The open new task's title field (not a hidden warm copy) */
export const titleField = () =>
  [...document.querySelectorAll<HTMLTextAreaElement>(NEW_TITLE)].find(
    (f) => f.getClientRects().length > 0,
  ) ?? null;

/** Written into the title as if typed (the field owns its draft; a value set from outside wouldn't show) */
export function writeTitle(f: HTMLTextAreaElement, title: string) {
  f.focus({ preventScroll: true });
  f.value = title;
  f.setSelectionRange(title.length, title.length);
  f.dispatchEvent(new Event('input', { bubbles: true }));
}

/** A date word added to what's typed ("Pay rent" → "Pay rent tomorrow") */
export function addToTitle(word: string) {
  const f = titleField();
  if (f) writeTitle(f, `${f.value.trimEnd()} ${word}`);
}

/** Taps on the guide's buttons keep the focus in the title, so a phone's keyboard stays up */
export function keepTitleFocus(e: PointerEvent) {
  if (titleField()) e.preventDefault();
}
