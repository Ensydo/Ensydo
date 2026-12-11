import { part } from '#lib/lazy.svelte.js';

/** InPlaceMenu, loaded apart from the start (start budget), first in the idle prefetch */
export const inPlaceMenu = part(() => import('./InPlaceMenu.svelte'), { first: true });
