import type { ListView } from '@ensydo/core';
import type { ListAlign, ListWidth } from '#lib/appearance.js';

/**
 * How this device shows one list: its layout and view options (grouping, sorting, what cards
 * show, ...). What isn't chosen here is the list record's (EhRyMYps, `docs/decisions.md`).
 */
export type ListLook = {
  layout?: 'list' | 'board';
  view?: ListView;
  /** Completed tasks shown: a board's Completed column unfolded, a list's among the open ones */
  showDone?: boolean;
  /** Shown completed tasks go in a Completed section at the list's end */
  doneSection?: boolean;
  /** Desktop: how wide the list runs (View options › Width; Normal when unset, gjwzs0xU) */
  width?: ListWidth;
  /** Desktop: where the list's column sits (View options › More; Centred when unset, IcS9gLDL) */
  align?: ListAlign;
  /** Desktop: a board's column width in px (View options › Column width; else this device's) */
  columnWidth?: number;
  /**
   * The Notebook preset (1Gbh2nbZ): only notes, the open one beside them. Kept on this device
   * only: a synced field needs one the list record can carry safely (`notebook` in the record's
   * `layout` picklist would make older apps reject the whole list; docs: ~/notes/ui-redesign.md).
   */
  notebook?: boolean;
};
/** This device's looks, by list ID (`ensydo:list-looks`) */
export type ListLooks = Record<string, ListLook>;

type Shown = { id: string; layout: 'list' | 'board'; view: ListView | null };

/** The list's layout and view on this device: chosen here, else the list record's. */
export function lookOf(
  looks: ListLooks,
  list: Shown,
): { layout: 'list' | 'board'; view: ListView | null } {
  const own = looks[list.id];
  return { layout: own?.layout ?? list.layout, view: own?.view ?? list.view };
}

/** `looks` with `changes` chosen for the list `id` */
export function withLook(looks: ListLooks, id: string, changes: ListLook): ListLooks {
  return { ...looks, [id]: { ...looks[id], ...changes } };
}

/**
 * How the list `id` shows its completed tasks on this device (bxotNFbE): chosen for it, else
 * hidden, in a Completed section if `section` (the device-wide choice from before).
 */
export function doneOf(
  looks: ListLooks,
  id: string,
  section: boolean,
): { showDone: boolean; doneSection: boolean } {
  const own = looks[id];
  return { showDone: own?.showDone ?? false, doneSection: own?.doneSection ?? section };
}
