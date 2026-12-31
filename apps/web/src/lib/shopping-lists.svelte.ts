import { setShoppingWords, sortShopping, type LocalRecord, type SyncEngine } from '@ensydo/kernel';
import type { Component } from 'svelte';
import { part } from './lazy.svelte.js';
import IconRoom from './components/app/IconRoom.svelte';
import { german, type List, type Section } from './tasks.js';

/**
 * What only shopping lists need (MwduwHc4): the word list, the groups' icons, turning one on and
 * off, "You often buy". Its own file, loaded only once a list is one.
 */
export const shoppingPart = part(() => import('./shopping-part.js'), { rare: true });

const ready = new WeakSet<SyncEngine>();

/** Gives the engine the words, once. `wanted`: someone just asked for it, not only a list there. */
export async function shoppingWords(engine: SyncEngine, wanted = false): Promise<void> {
  if (ready.has(engine)) return;
  const { words } = await (wanted ? shoppingPart.load() : shoppingPart.ahead());
  setShoppingWords(engine, words, german());
  ready.add(engine);
}

/** Puts what came into shopping lists without a section under its group; how many it was. */
export async function sortShoppingLists(engine: SyncEngine): Promise<number> {
  await shoppingWords(engine);
  return sortShopping(engine);
}

/** Sorts what was just added while the words were still loading (with them, it's sorted as added) */
export async function sortAdded(engine: SyncEngine, listId: string): Promise<void> {
  if (ready.has(engine)) return;
  await shoppingWords(engine, true);
  await sortShopping(engine, listId);
}

/** The icon of a shopping list's group; its room until the icons are loaded */
export const groupIcon = (list: List, section: Section): Component | undefined =>
  list.shopping && section.group
    ? (shoppingPart.current?.icons[section.group] ?? IconRoom)
    : undefined;

/** Whether a record is a shopping list */
export const isShoppingList = ({ payload }: LocalRecord): boolean =>
  payload?.type === 'list' &&
  (payload.fields as { shopping?: { on?: boolean } }).shopping?.on === true;
