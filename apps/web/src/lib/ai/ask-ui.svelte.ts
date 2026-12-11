/**
 * Whether Ask's sheet is open, and the question it opens with (search's "Ask …" row hands its
 * text over). Apart from the sheet so its entry points (search, ⌘K, the sidebar, hold +) load
 * nothing else (cNWkU9Bm).
 */
export const askUi = $state({ open: false, question: '' });

export function openAsk(question = '') {
  askUi.question = question;
  askUi.open = true;
}
