/**
 * The new task's card's motion state: its marks (folding).
 * Split out of motion.svelte.ts, which re-exports what the app uses.
 */
import { checking, closingFirst } from './rows.svelte';

/** A row its card animates (FLIP leaves it to that) */
export const cardBusy = (id: string) => folding.has(id);
/** …or that's being checked off where it is (it doesn't glide meanwhile) */
export const rowHeld = (id: string) => cardBusy(id) || checking.has(id) || closingFirst.has(id);

// Not reactive, like `moving`.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
export const folding = new Set<string>();
export function markFolding(id: string, from = 0, onCome?: () => void) {
  folding.add(id);
  if (from) growFrom.set(id, from);
  if (onCome) comes.set(id, onCome);
  // Only for the update about to happen (a list built anew a moment later has nothing to fold).
  setTimeout(() => {
    folding.delete(id);
    growFrom.delete(id);
    cardCame(id);
  }, 40);
}
/** The room (px, margins included) a card grows from instead of nothing: the + dropped there */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
export const growFrom = new Map<string, number>();
/**
 * What goes as the card comes (the + room's margin and outline): in the task that puts the card
 * in, before it's drawn. A frame later, the rows below stood the room's height too low for a frame.
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const comes = new Map<string, () => void>();
export function cardCame(id: string) {
  const done = comes.get(id);
  comes.delete(id);
  done?.();
}
