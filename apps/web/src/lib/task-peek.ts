/**
 * A task shown for the mouse resting on a link to it (TaskLinkPeek, Q0MjQaym): the floating card
 * beside the link, without opening the task.
 */
/** The press that closed a peek: it does nothing else (the card open below stays) */
let closingPress: Event | null = null;
export const notePeekPress = (e: Event) => (closingPress = e);
export const closedAPeek = (e: Event) => e === closingPress;

export type TaskPeek = {
  /** The box it's shown beside: the link's height, the width of what holds the link */
  at: () => DOMRect;
  /** It goes (a swipe on it; a card has no ✕) */
  close: () => void;
  /** Its ⤢: the task opens, as a click on the link does */
  open: () => void;
};
