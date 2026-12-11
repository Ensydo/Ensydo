/**
 * Typing in a card open in place (or a new task's): `<html data-typing-card>`, for the CSS that
 * moves the round buttons and Undo out of the way (routes/layout.css). Was a
 * `body:has(… :focus)` rule: Chrome checked it against the whole page on every restyle that
 * touched them, several times per task opened (A1iihzSy). Counted: a closing card and a new one
 * may both say so for a moment.
 */
let typing = 0;

export function typingInCard(): () => void {
  if (typing++ === 0) document.documentElement.dataset.typingCard = '';
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--typing === 0) delete document.documentElement.dataset.typingCard;
  };
}
