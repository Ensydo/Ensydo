<script lang="ts">
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import NewTabItem from './NewTabItem.svelte';
  import * as ContextMenu from '#lib/components/ui/context-menu/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { m } from '#lib/i18n.js';
  import type { SavedFilter } from '#lib/tasks.js';

  /** The items of a saved filter's menu: the ⋯ dropdown and the right-click menu show the same. */
  let {
    filter,
    menu,
    href,
    onedit,
    ondelete,
  }: {
    filter: SavedFilter;
    menu: 'dropdown' | 'context';
    /** The sidebar's: its link, for Open in new tab */
    href?: string;
    onedit: (filter: SavedFilter) => void;
    ondelete: (filter: SavedFilter) => void;
  } = $props();

  const Item = $derived(menu === 'dropdown' ? DropdownMenu.Item : ContextMenu.Item);
</script>

<NewTabItem {href} {menu} line />
<Item onSelect={() => onedit(filter)} data-testid="filter-edit-item">
  <Pencil />
  {m.action_edit()}
</Item>
<Item variant="destructive" onSelect={() => ondelete(filter)} data-testid="filter-delete-item">
  <Trash2 />
  {m.action_delete()}
</Item>
