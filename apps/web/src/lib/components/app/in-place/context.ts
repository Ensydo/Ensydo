import { getContext, setContext } from 'svelte';

/** An in-place menu, for a submenu opened from it: it takes the same place, the parent hides */
export type InPlace = {
  /** Where the parent sits (fixed, px): the submenu copies it */
  place: () => Record<string, string>;
  /** A submenu is over it */
  cover: (on: boolean) => void;
};

const KEY = Symbol('in-place');
/** 'sheet': inside a menu shown as a sheet, whose submenus are sheets too */
export const setInPlace = (p: InPlace | 'sheet') => setContext(KEY, p);
export const inPlace = () => getContext<InPlace | 'sheet' | undefined>(KEY);
