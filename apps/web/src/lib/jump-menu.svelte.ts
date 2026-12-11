import type { NavItems } from '#lib/mobile-nav/items.svelte.js';

/**
 * The jump menu (Te60Nzzu): on phones one small button in place of "to the top" and "to the
 * bottom" opens a menu with both and the list's sections (components/app/JumpMenu.svelte, loaded
 * on first use), so Go to leaves the sections out. Its sections come from the phone bar's items.
 */
let items = $state.raw<NavItems | null>(null);

export const jumpMenu = {
  /** The phone bar's items (MobileNav): the list's sections and the jump to one */
  get items() {
    return items;
  },
  set items(v: NavItems | null) {
    items = v;
  },
};
