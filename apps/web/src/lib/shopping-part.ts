import {
  setShoppingWords,
  sortShopping,
  turnOffShopping,
  turnOnShopping,
  undoShoppingOff,
  undoShoppingOn,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import Baby from '@lucide/svelte/icons/baby';
import Beef from '@lucide/svelte/icons/beef';
import Carrot from '@lucide/svelte/icons/carrot';
import Coffee from '@lucide/svelte/icons/coffee';
import Cookie from '@lucide/svelte/icons/cookie';
import CookingPot from '@lucide/svelte/icons/cooking-pot';
import Croissant from '@lucide/svelte/icons/croissant';
import CupSoda from '@lucide/svelte/icons/cup-soda';
import Bath from '@lucide/svelte/icons/bath';
import Ellipsis from '@lucide/svelte/icons/ellipsis';
import Milk from '@lucide/svelte/icons/milk';
import PawPrint from '@lucide/svelte/icons/paw-print';
import Refrigerator from '@lucide/svelte/icons/refrigerator';
import Snowflake from '@lucide/svelte/icons/snowflake';
import SprayCan from '@lucide/svelte/icons/spray-can';
import Wheat from '@lucide/svelte/icons/wheat';
import type { Component } from 'svelte';
import words from '../../../../crates/target/shim-pkg/shopping-words.txt?raw';
import OftenBought from './components/app/OftenBought.svelte';
import { m } from './i18n.js';
import { unsortedLists } from './shopping-unsorted.js';
import { german, type List } from './tasks.js';
import { undoable } from './undo.js';
import type { Workspace } from './workspace/workspace.svelte.js';

/** The groups' icons, by their key (crates/ensydo-kernel/src/shopping.rs) */
const icons: Record<string, Component | undefined> = {
  produce: Carrot,
  bakery: Croissant,
  dairy: Milk,
  meat: Beef,
  chilled: Refrigerator,
  frozen: Snowflake,
  pantry: CookingPot,
  baking: Wheat,
  breakfast: Coffee,
  snacks: Cookie,
  drinks: CupSoda,
  household: SprayCan,
  care: Bath,
  baby: Baby,
  pets: PawPrint,
  other: Ellipsis,
};

const ready = new WeakSet<SyncEngine>();

/** Gives the engine the words, once; whether it hadn't got them */
function giveWords(engine: SyncEngine): boolean {
  if (ready.has(engine)) return false;
  setShoppingWords(engine, words, german());
  ready.add(engine);
  return true;
}

/**
 * Puts what came into shopping lists without a section under its group; how many it was. Only the
 * lists `records` (the view's) say need it (`unsortedLists`): it runs after each sync.
 */
async function sortShoppingLists(engine: SyncEngine, records: LocalRecord[]): Promise<number> {
  giveWords(engine);
  let sorted = 0;
  for (const id of unsortedLists(records)) sorted += await sortShopping(engine, id);
  return sorted;
}

/**
 * Sorts what was just added without the words (with them, it's sorted as it's added). `late`: this
 * file was still loading then, whoever gave the engine the words since.
 */
async function sortAdded(engine: SyncEngine, listId: string, late: boolean): Promise<void> {
  if (giveWords(engine) || late) await sortShopping(engine, listId);
}

/** A list becomes a shopping list, or an ordinary one again, with Undo */
async function toggleShopping(ws: Workspace, { id, shopping }: List) {
  const { data, nav } = ws;
  if (shopping) {
    const done = await data.edit(() => turnOffShopping(data.engine(), id), { oneChange: true });
    if (done)
      undoable(m.toast_shopping_off(), () =>
        data.edit(() => undoShoppingOff(data.engine(), id, done), { oneChange: true }),
      );
    return;
  }
  giveWords(data.engine());
  const done = await data.edit(() => turnOnShopping(data.engine(), id), { oneChange: true });
  if (!done) return;
  // Its groups are sections: grouped another way on this device, they wouldn't show.
  const view = nav.shownLooks[id]?.view;
  const regroup = !!view?.group && view.group !== 'section';
  if (regroup) nav.chooseLook(id, { view: { ...view, group: 'section' } });
  undoable(m.toast_shopping_on(), () => {
    if (regroup) nav.chooseLook(id, { view });
    return data.edit(() => undoShoppingOn(data.engine(), id, done), { oneChange: true });
  });
}

/** Loaded by `shoppingPart` (shopping-lists.svelte.ts) */
export default { icons, sortShoppingLists, sortAdded, toggleShopping, OftenBought };
