import { getContext, setContext } from 'svelte';

/** What a menu shown as a phone's sheet tells what's in it (menu-sheet/SheetMenuRoot) */
export type MenuSheet = {
  /** Closes it, and the sheets it was opened from (an item was picked) */
  close: () => void;
};

const KEY = Symbol('menu-sheet');
export const setMenuSheet = (m: MenuSheet) => setContext(KEY, m);
export const menuSheet = () => getContext<MenuSheet | undefined>(KEY);

/** A submenu's open state and title (its trigger's words), shared by its trigger and content */
export type SubSheet = { open: boolean; title: string };
const SUB = Symbol('sub-sheet');
export const setSubSheet = (s: SubSheet) => setContext(SUB, s);
export const subSheet = () => getContext<SubSheet>(SUB);
