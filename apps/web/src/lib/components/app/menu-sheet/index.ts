import * as ContextMenu from '#lib/components/ui/context-menu/index.js';
import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
import Item from './Item.svelte';
import Label from './Label.svelte';
import Separator from './Separator.svelte';
import Shortcut from './Shortcut.svelte';
import Sub from './Sub.svelte';
import SubContent from './SubContent.svelte';
import SubTrigger from './SubTrigger.svelte';

export { default as MenuSheet } from './MenuSheet.svelte';

/** Where a menu's items are shown: a dropdown, a right-click menu, or a phone's sheet (`MenuSheet`) */
export type MenuKind = 'dropdown' | 'context' | 'sheet';

const SHEET = { Item, Label, Sub, SubTrigger, SubContent, Separator, Shortcut };

/** The parts a menu's items are made of, for where they're shown */
export function menuParts(kind: MenuKind) {
  if (kind === 'sheet') return SHEET;
  const M = kind === 'dropdown' ? DropdownMenu : ContextMenu;
  return {
    Item: M.Item,
    Label: M.Label,
    Sub: M.Sub,
    SubTrigger: M.SubTrigger,
    SubContent: M.SubContent,
    Separator: M.Separator,
    Shortcut: M.Shortcut,
  };
}
