import type { LocalRecord, SyncEngine } from '@ensydo/kernel';
import type { Component } from 'svelte';
import { part } from './lazy.svelte.js';
import IconRoom from './components/app/IconRoom.svelte';
import type { List, Section } from './tasks.js';

/**
 * What only shopping lists need (MwduwHc4): the word list and sorting by it, the groups' icons,
 * turning one on and off, "You often buy". Its own file, loaded only once a list is one.
 */
export const shoppingPart = part(() => import('./shopping-part.js'), { rare: true });

/** Sorts what was just added, should the words not have been there yet */
export async function sortAdded(engine: SyncEngine, listId: string): Promise<void> {
  const late = !shoppingPart.current;
  await (await shoppingPart.load()).sortAdded(engine, listId, late);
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
