import type { SyncEngine } from '../sync/engine';
/**
 * Gives the engine the words shopping lists are sorted by (the text of
 * crates/ensydo-kernel/data/shopping-words.txt) and whether groups made here get German names.
 * Without them nothing is sorted or learned.
 */
export declare function setShoppingWords(engine: SyncEngine, words: string, german: boolean): void;
/**
 * Sorts what came into shopping lists without a section ever set: from an app that doesn't know
 * them, an import, a move from another list. Where a person put something holds on every device.
 * `listId`: only that list. Returns how many it sorted.
 */
export declare function sortShopping(engine: SyncEngine, listId?: string): Promise<number>;
/** What turning a shopping list on did, for `undoShoppingOn`. */
export interface ShoppingOn {
  before: unknown;
  off: string[];
  adopted: string[];
  made: string[];
  sorted: { id: string; to: string; section: string | null; order: string | null }[];
}
/**
 * Turns a list into a shopping list: a section named like a group becomes it, and what's open
 * without a section goes under its group. `null` when it's one already.
 */
export declare function turnOnShopping(
  engine: SyncEngine,
  listId: string,
): Promise<ShoppingOn | null>;
/** Takes `turnOnShopping` back; what was moved since stays where it was put. */
export declare function undoShoppingOn(
  engine: SyncEngine,
  listId: string,
  done: ShoppingOn | null,
  now?: number,
): Promise<void>;
/** What turning it off did, for `undoShoppingOff`. */
export interface ShoppingOff {
  emptied: string[];
}
/**
 * Turns it off: the groups stay as sections with what's in them, and what was learned for the next
 * time; groups with nothing in them go. `null` when it's none.
 */
export declare function turnOffShopping(
  engine: SyncEngine,
  listId: string,
  now?: number,
): Promise<ShoppingOff | null>;
/** Takes `turnOffShopping` back. */
export declare function undoShoppingOff(
  engine: SyncEngine,
  listId: string,
  done: ShoppingOff | null,
): Promise<void>;
/** What this list's people buy often and isn't on it now, the most often bought first. */
export declare function oftenBought(engine: SyncEngine, listId: string): Promise<string[]>;
/**
 * Puts something often bought on the list again, under its group. What's on it already stays the
 * only one. Returns the item's id.
 */
export declare function buyAgain(
  engine: SyncEngine,
  listId: string,
  title: string,
): Promise<string>;
