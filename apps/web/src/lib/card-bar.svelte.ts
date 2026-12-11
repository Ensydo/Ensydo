/**
 * Phones: a task open in place (or a new task's card) holds all its buttons itself, like the
 * desktop's card in place, with a round ✓ at the end that saves and closes it; the bottom bar
 * steps aside while it's open (MobileNav) and comes back as it closes (iDcuiHdM). The card says it's open here;
 * the bar steps aside while the card's task is the one selected, so it comes back as soon as the
 * card starts to close. A new task's card: while it's the new card (it's never selected).
 */
export interface CardBar {
  /** The task whose card it is */
  id: string;
  /** A new task's card */
  draft: boolean;
}

export const cardBar = $state<{ current: CardBar | null }>({ current: null });
