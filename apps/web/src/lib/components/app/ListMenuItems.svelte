<script lang="ts">
  import Link2 from '@lucide/svelte/icons/link-2';
  import Check from '@lucide/svelte/icons/check';
  import { copied, copyFromMenu } from '#lib/copy.svelte.js';
  import { shareUrl } from '#lib/routes.js';
  import { m } from '#lib/i18n.js';
  import NotebookText from '@lucide/svelte/icons/notebook-text';
  import Pencil from '@lucide/svelte/icons/pencil';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { app } from '#lib/app.svelte.js';
  import { syncFlow } from '#lib/sync-flow.svelte.js';
  import ShoppingCart from '@lucide/svelte/icons/shopping-cart';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import LogOut from '@lucide/svelte/icons/log-out';
  import FileDown from '@lucide/svelte/icons/file-down';
  import { feedback } from '#lib/feedback.svelte.js';
  import { tips } from '#lib/tips.svelte.js';
  import { exportName, exportOneList, saveExport, toCsv, toJson, wholeList } from '#lib/export.js';
  import { reportError } from '#lib/report.js';
  import Archive from '@lucide/svelte/icons/archive';
  import Bell from '@lucide/svelte/icons/bell';
  import { setNotifyLevel, type NotifyLevel } from '@ensydo/kernel';
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import Copy from '@lucide/svelte/icons/copy';
  import LayoutTemplate from '@lucide/svelte/icons/layout-template';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import AreaIcon from './AreaIcon.svelte';
  import { sidebarAreas, watchesList } from '#lib/areas.svelte.js';
  import Plus from '@lucide/svelte/icons/plus';
  import NewTabItem from './NewTabItem.svelte';
  import { menuParts, type MenuKind } from './menu-sheet/index.js';
  import type { List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  const ws = getWorkspace();

  /**
   * The items of a list's menu: the sidebar's ⋯ and right-click menus and the page header's ⋯ show
   * the same, in groups: open/filter · the list · people · move and copies · archive and delete.
   */
  let {
    list,
    menu,
    href,
    onedit,
    ondelete,
    onfilter,
    onnotes,
    onshare,
    lists = [],
    onarchive,
  }: {
    list: List;
    menu: MenuKind;
    /** The sidebar's: its link, for Open in new tab */
    href?: string;
    onedit: (list: List) => void;
    ondelete: (list: List) => void;
    /** Shown where the list is open: Filter tasks, at the top */
    onfilter?: () => void;
    /** Shown where the list is open: puts the cursor in its notes */
    onnotes?: () => void;
    onshare?: (list: List) => void;
    /** Every list, for Move to area (its areas) */
    lists?: List[];
    /** Archives the list (true) or takes it out of the archive (false) */
    onarchive?: (list: List, archived: boolean) => void;
  } = $props();

  /** A list moves to an area; an area doesn't move. */
  const isArea = $derived(list.kind === 'area');
  const areaChoices = $derived(lists.filter((l) => l.kind === 'area'));
  /** The area it shows in (one with no area of its own shows in the first: sidebarAreas) */
  const here = $derived(
    sidebarAreas(ws.data.view.lists).find((g) => g.lists.some((x) => x.list.id === list.id))?.key,
  );

  /** Shared with others: what they do here can be told (lib/activity.ts) */
  const shared = $derived((app.spaces.find((s) => s.id === list.id)?.members ?? 1) > 1);
  const level = $derived(ws.data.view.notifyLevels.get(list.id) ?? 'default');
  const NOTIFY: { level: NotifyLevel; label: () => string }[] = [
    { level: 'default', label: m.list_notify_default },
    { level: 'all', label: m.list_notify_all },
    { level: 'mine', label: m.list_notify_mine },
    { level: 'off', label: m.list_notify_off },
  ];

  /** Lists shared with this user belong to someone else: they can leave, not delete. */
  const owner = $derived((app.spaces.find((s) => s.id === list.id)?.role ?? 'owner') === 'owner');

  const parts = $derived(menuParts(menu));
  const Item = $derived(parts.Item);
  const Sub = $derived(parts.Sub);
  const SubTrigger = $derived(parts.SubTrigger);
  const SubContent = $derived(parts.SubContent);
  const Separator = $derived(parts.Separator);
  const Shortcut = $derived(parts.Shortcut);

  async function exportAs(kind: 'json' | 'csv') {
    try {
      // Every task: the view has only those completed in the last 7 days.
      const engine = ws.data.reader();
      const whole = engine ? await wholeList(engine.storage, list) : list;
      const text = kind === 'json' ? toJson(exportOneList(whole)) : toCsv(whole);
      await saveExport(kind, text, exportName(list.name));
    } catch (err) {
      reportError('export', err);
      feedback.warn({ key: 'export', message: m.export_failed() });
    }
  }
</script>

<!-- Variant C of the menu's lab (qLVXeYyz): grouped (a line only between groups: the area's New
     list, the list's own items, then Archive/Delete; Separator hides itself at an edge or next to
     another), the rare items folded into submenus, and
     nothing that adds to the list (that's the header's +). -->
{#if isArea}
  <!-- An area's first item (the same as the + on its heading), a gap after it. -->
  <Item
    onSelect={() => {
      ws.lists.creatingIn = list.id;
      ws.lists.creating = true;
    }}
    data-testid="area-new-list"
  >
    <Plus />
    {m.area_new_list()}
  </Item>
  <Separator />
{/if}
<NewTabItem {href} {menu} />
{#if onfilter}
  <Item onSelect={onfilter} data-testid="menu-filter">
    <ListFilter />
    {m.filter_tasks()}
    <Shortcut>F</Shortcut>
  </Item>
{/if}
<Item onSelect={() => onedit(list)}>
  <Pencil />
  {m.action_edit()}
</Item>
{#if onnotes}
  <Item onSelect={onnotes}>
    <NotebookText />
    {list.description ? m.list_notes_edit() : m.list_notes_add()}
  </Item>
{/if}
{#if !isArea && !list.inbox && !list.archivedAt && !ws.nav.isNotebook(list.id) && !watchesList(list.id)}
  <!-- What's added goes under its group of the shop (MwduwHc4). -->
  <Item
    onSelect={() => void ws.lists.toggleShopping(list)}
    role="menuitemcheckbox"
    aria-checked={!!list.shopping}
    data-testid="list-shopping"
  >
    <ShoppingCart />
    {m.shopping_list()}
    {#if list.shopping}<Check class="ms-auto" />{/if}
  </Item>
{/if}
{#if !list.inbox && onshare}
  <Item
    onSelect={() =>
      app.local
        ? (syncFlow.needed = { kind: 'share', name: list.name || m.untitled() })
        : onshare(list)}
  >
    <UserPlus />
    {m.share_list()}
  </Item>
{/if}
<Item onSelect={(e: Event) => copyFromMenu(e, shareUrl(ws.data.view.links, list.id))}>
  {#if copied.url === shareUrl(ws.data.view.links, list.id)}<Check
    />{m.link_copied_short()}{:else}<Link2 />
    {m.copy_link()}{/if}
</Item>
{#if shared}
  <!-- How much of what others do here is told (lib/activity.ts); only the signed-in user's choice. -->
  <Sub>
    <SubTrigger data-testid="list-notify">
      <Bell />
      {m.list_notify()}
    </SubTrigger>
    <SubContent>
      {#each NOTIFY as n (n.level)}
        <Item
          data-testid="list-notify-{n.level}"
          onSelect={() => {
            // Its ID now: the menu (and this list's props) may be gone when the edit's turn comes.
            const id = list.id;
            void ws.data.edit(() => setNotifyLevel(ws.data.engine(), id, n.level));
          }}
        >
          {#if level === n.level}<Check />{:else}<span class="size-4" aria-hidden="true"
            ></span>{/if}
          {n.label()}
        </Item>
      {/each}
    </SubContent>
  </Sub>
{/if}
{#if !isArea && !list.inbox && areaChoices.length}
  <Sub>
    <SubTrigger data-testid="list-move">
      <FolderInput />
      {m.area_move_to()}
    </SubTrigger>
    <SubContent>
      {#each areaChoices as a (a.id)}
        <Item
          onSelect={() => {
            if (a.id === here) return;
            // Dragging onto an area's heading does the same (tips: nest-drag).
            tips.slow('nest-drag');
            // At the end of that area's lists.
            const there = ws.data.view.lists
              .filter((x) => x.parent === a.id)
              .sort((x, y) => (x.order < y.order ? -1 : 1));
            ws.lists.moveToArea(list, a.id, there, there.length);
          }}
          aria-current={a.id === here || undefined}
        >
          {#if a.id === here}<Check />{:else}<AreaIcon area={a} />{/if}
          {a.name || m.untitled()}
        </Item>
      {/each}
    </SubContent>
  </Sub>
{/if}
{#if !isArea}<Sub>
    <SubTrigger data-testid="list-copies">
      <Copy />
      {m.list_copies()}
    </SubTrigger>
    <SubContent>
      {#if !list.archivedAt}
        <Item onSelect={() => void ws.lists.duplicateList(list)} data-testid="list-duplicate">
          <Copy />
          {m.duplicate()}
        </Item>
      {/if}
      <Item onSelect={() => void ws.lists.saveTemplate(list)} data-testid="list-save-template">
        <LayoutTemplate />
        {m.save_as_template()}
      </Item>
      <Separator />
      <Item onSelect={() => void exportAs('json')} data-testid="list-export-json">
        <FileDown />
        {m.export_json_as()}
      </Item>
      <Item onSelect={() => void exportAs('csv')} data-testid="list-export-csv">
        <FileDown />
        {m.export_csv_as()}
      </Item>
    </SubContent>
  </Sub>{/if}
{#if !list.inbox && owner}
  <Separator />
  {#if onarchive}
    <Item onSelect={() => onarchive(list, !list.archivedAt)}>
      <Archive />
      {list.archivedAt ? m.unarchive_list() : m.archive_list()}
    </Item>
  {/if}
  <Item variant="destructive" onSelect={() => ondelete(list)}>
    <Trash2 />
    {m.action_delete()}
  </Item>
{/if}
{#if !list.inbox && !owner && !app.local}
  <!-- Members leave where owners delete (wL6ZJwTv); LeaveListDialog asks first. -->
  <Separator />
  <Item variant="destructive" onSelect={() => (ws.lists.leaving = list)} data-testid="list-leave">
    <LogOut />
    {m.share_leave_more()}
  </Item>
{/if}
