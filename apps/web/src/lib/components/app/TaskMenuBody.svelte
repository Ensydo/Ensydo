<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { fontScale } from '#lib/font-scale.js';
  import { m } from '#lib/i18n.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { PRIORITIES } from '#lib/priority.js';
  import { app } from '#lib/app.svelte.js';
  import { copied, copyFromMenu } from '#lib/copy.svelte.js';
  import { taskKeyAction, type MenuDay, type TaskMenuModel } from '#lib/task-menu-model.js';
  import { PRIORITY_KEYS, TASK_KEYS, taskKeyOf, type TaskKey } from '#lib/task-keys.js';
  import { menuParts, type MenuKind } from './menu-sheet/index.js';
  import { DropdownMenu as Bits } from 'bits-ui';
  import MoveToMenu from './MoveToMenu.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import { SectionIcon } from '#lib/section-icon.js';
  import ListTree from '@lucide/svelte/icons/list-tree';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import TagIcon from '@lucide/svelte/icons/tag';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import Signature from '@lucide/svelte/icons/signature';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
  import Download from '@lucide/svelte/icons/download';
  import Sun from '@lucide/svelte/icons/sun';
  import Moon from '@lucide/svelte/icons/moon';
  import Sunrise from '@lucide/svelte/icons/sunrise';
  import Flag from '@lucide/svelte/icons/flag';
  import UserRound from '@lucide/svelte/icons/user-round';
  import UserRoundX from '@lucide/svelte/icons/user-round-x';
  import Check from '@lucide/svelte/icons/check';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Pin from '@lucide/svelte/icons/pin';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Copy from '@lucide/svelte/icons/copy';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Bell from '@lucide/svelte/icons/bell';
  import BellOff from '@lucide/svelte/icons/bell-off';
  import Quote from '@lucide/svelte/icons/quote';
  import History from '@lucide/svelte/icons/history';
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import SkipForward from '@lucide/svelte/icons/skip-forward';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import ListIndentDecrease from '@lucide/svelte/icons/list-indent-decrease';
  import Trash2 from '@lucide/svelte/icons/trash-2';

  /**
   * A task's menu (xwLID0Cr): the same everywhere, a
   * row's right-click and ⋯, the open task's ⋯, and on phones in a sheet. Big tiles for what can
   * be added, cards with the value for what can be set (When and Priority with their one-click
   * choices in them), a row of round buttons for the task, the rare ones under More, Delete last.
   * In a dropdown (`kind`), bits-ui's items, so the keyboard walks through it as through any menu.
   */
  let {
    kind,
    menu,
    onclose,
  }: {
    kind: MenuKind;
    menu: TaskMenuModel;
    /** Closes the menu: its keys do their entry's part and close it, as a click does */
    onclose?: () => void;
  } = $props();

  const P = $derived(menuParts(kind));
  const sheet = $derived(kind === 'sheet');
  /** Desktops: each entry shows its key (lib/task-keys.ts), and the keys work while it's open */
  const keys = $derived(!sheet);

  /**
   * A key while the menu is open: its entry's part, then the menu closes (as a click). Move and
   * Assignee open their submenus. Before the menu's own handling (bits-ui's jump to an entry by
   * its first letter would take the letters).
   */
  /**
   * Alt (⌥) held while it's open: every entry shows its key in its corner (
   * shown all the time, the menu was too busy). Otherwise the keys are in the tooltips, and at
   * the end of the plain rows as in any menu.
   */
  let altHeld = $state(false);
  /** A key's tooltip: the entry's name with its key */
  const keyTip = (label: string, key: string, side?: 'bottom') =>
    tip(label, keys ? key : undefined, side);

  function onkeyup(e: KeyboardEvent) {
    if (e.key === 'Alt') altHeld = false;
  }
  function onkey(e: KeyboardEvent) {
    if (!keys) return;
    if (e.key === 'Alt') {
      altHeld = true;
      return;
    }
    if (e.defaultPrevented) return;
    // Only while it has the focus: not while it fades out with something it opened in front.
    const t = e.target as Element | null;
    if (!t?.closest?.('[role=menu]') || t.closest('input, textarea, [contenteditable=true]'))
      return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (plain && (PRIORITY_KEYS as readonly string[]).includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      menu.priority.set(Number(e.key));
      onclose?.();
      return;
    }
    const id = taskKeyOf(e);
    if (!id) return;
    if (id === 'move' || id === 'assignee') {
      const trigger = document.querySelector<HTMLElement>(
        `[data-testid="${id === 'move' ? 'more-move' : 'more-assign'}"]:not([data-disabled])`,
      );
      if (!trigger) return;
      e.preventDefault();
      e.stopPropagation();
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      return;
    }
    const run = taskKeyAction(menu, id);
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    onclose?.();
    setTimeout(run, 0);
  }
  /** Below this many rem (times the text's growth) a sheet's rows stack their choices */
  const NARROW_REM = 20;

  /**
   * A sheet too narrow for a row with its choices beside it (Android's large Display size, a big
   * Font size, a small phone): the choices go under their row as equal tiles, the flags on their
   * own, the task's buttons three to a row. Measured on the Priority row, which every task and note
   * has. The WebView zooms rem by the Font size, labels grow at most 1.3× (kit.css): the room a
   * row needs is 20 unzoomed rem times the labels' growth.
   */
  let narrow = $state(false);
  const measure: Attachment<HTMLElement> = (el) => {
    if (!sheet) return;
    const check = () => {
      const f = fontScale();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / f;
      narrow = el.clientWidth < NARROW_REM * rem * Math.min(f, 1.3);
    };
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  };
  /** A group's name over it (the groups are told apart by these and some room, no lines) */
  const heading = $derived(
    cn(
      'text-muted-foreground font-medium',
      sheet ? 'px-3 pt-3 pb-1 text-sm' : 'px-2 pt-2 pb-0.5 text-xs',
    ),
  );
  /**
   * The When sheet's buttons (option A1, 2026-12-04): what's pressed has the quiet fill,
   * a tint under the pointer or the focus, and what's on a ring as well. Plain items take the
   * menu's own look; these reset its row shape.
   */
  const tile = $derived(
    cn(
      'label-cap bg-fill-quiet min-h-0 w-auto min-w-0 flex-col items-center justify-center gap-1 rounded-control px-1 text-center text-xs leading-tight font-medium',
      'hover:bg-accent focus:bg-accent data-highlighted:bg-accent',
      "[&_svg:not([class*='text-'])]:text-muted-foreground",
      sheet ? 'h-16 [&_svg:not([class*=size-])]:size-6' : 'h-14 [&_svg:not([class*=size-])]:size-5',
      narrow && 'gap-0.5',
    ),
  );
  /** A tile that is on (a day picked) */
  const onTile =
    'data-[on]:bg-accent data-[on]:ring-1 data-[on]:ring-inset data-[on]:ring-state/40';
  /** A one-click choice at the end of the When and Priority rows */
  const choice = $derived(
    cn(
      'bg-fill-quiet min-h-0 w-auto shrink-0 justify-center rounded-md p-0 active:bg-accent data-[on]:bg-accent',
      'data-[on]:ring-state/40 data-[on]:ring-1 data-[on]:ring-inset',
      sheet
        ? 'size-11 [&_svg:not([class*=size-])]:size-5.5'
        : 'size-8 [&_svg:not([class*=size-])]:size-4.5',
    ),
  );
  /**
   * The same in a dropdown: bits-ui's radio items (menuitemradio, aria-checked: one of them is
   * on), with the look of the menu's items
   */
  const radio =
    'bg-fill-quiet focus:bg-accent data-highlighted:bg-accent data-[state=checked]:bg-accent data-[state=checked]:ring-1 data-[state=checked]:ring-inset data-[state=checked]:ring-state/40 relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none select-none [&_svg:not([class*=size-])]:size-4.5';
  /** The task's buttons: an icon over its name, a round tint under the pointer */
  const round = $derived(
    cn(
      'relative min-h-0 w-auto min-w-0 flex-auto flex-col items-center justify-center gap-0.5 bg-transparent! px-0.5 py-1 text-center text-xs leading-tight whitespace-nowrap',
      'menu-round',
      "[&_svg:not([class*='text-'])]:text-muted-foreground",
      sheet ? '[&_svg:not([class*=size-])]:size-6' : '[&_svg:not([class*=size-])]:size-5',
    ),
  );
  /** A key beside the top right of a round button's disc */
  const NEAR_DISC = 'left-1/2 top-0.5 translate-x-4';
  const disc = $derived(
    cn(
      'bg-fill-quiet grid shrink-0 place-items-center rounded-full transition-colors',
      // (Named here, not as the button's `>span`: a hover or state rule that ends in a tag puts
      // every such tag under whatever's hovered in its reach, style-cost.test.ts.)
      '[.menu-round:is(:hover,:focus,[data-highlighted],[data-state=open])>&]:bg-accent',
      sheet ? 'size-11' : 'size-9',
    ),
  );

  const DAYS: { id: MenuDay; label: () => string; icon: typeof Sun }[] = [
    { id: 'today', label: () => m.day_today(), icon: Sun },
    { id: 'evening', label: () => m.quick_evening(), icon: Moon },
    { id: 'tomorrow', label: () => m.day_tomorrow(), icon: Sunrise },
  ];
  const current = $derived(
    menu.priority.value === null ? null : PRIORITIES.find((p) => p.value === menu.priority.value),
  );
  const hasMore = $derived(
    !!(
      menu.steps ||
      menu.addToCalendar ||
      menu.follow ||
      menu.activity ||
      menu.mentions ||
      menu.wontdo ||
      menu.skip ||
      menu.convert ||
      menu.sections?.list.length ||
      menu.unnest
    ),
  );
  const assigned = $derived(
    menu.assignee?.value ? menu.assignee.members.find((u) => u.id === menu.assignee!.value) : null,
  );
</script>

<!-- What's set, at the end of its row: nothing when nothing is -->
{#snippet value(text: string | null | undefined, cls = '')}
  {#if text !== null}
    <span
      class={cn('text-muted-foreground ms-auto truncate ps-2', sheet ? 'text-sm' : 'text-xs', cls)}
      >{text === undefined ? m.value_mixed() : text}</span
    >
  {/if}
{/snippet}

<svelte:document onkeydowncapture={onkey} onkeyupcapture={onkeyup} />
<svelte:window onblur={() => (altHeld = false)} />

<!-- An entry's key in its corner (tiles, the task's buttons, the one-click choices) -->
{#snippet badge(show: string, at = 'top-0.5 right-1')}
  {#if keys && altHeld}
    <span
      class={cn(
        'text-muted-foreground/80 text-tiny pointer-events-none absolute leading-none font-medium',
        at,
      )}
      aria-hidden="true">{show}</span
    >
  {/if}
{/snippet}
<!-- A plain row's key at its end (the More entries, Delete); the rows of Set have theirs in
     their tooltips (W there was confusing) -->
{#snippet shortcut(id: TaskKey)}
  {#if keys}<P.Shortcut>{TASK_KEYS[id].show}</P.Shortcut>{/if}
{/snippet}

{#snippet addTile(
  text: string,
  icon: Snippet,
  onSelect: (() => void) | undefined,
  testid: string,
  on: boolean | undefined,
  id: TaskKey,
)}
  <P.Item
    class={cn(tile, on && 'bg-accent ring-state/40 ring-1 ring-inset')}
    disabled={!onSelect}
    {...keyTip(text, TASK_KEYS[id].show)}
    data-testid={testid}
    onSelect={(e: Event) => {
      if (!onSelect) return;
      // A sheet's Tags opens over it, the ⋯ sheet staying (Xt2CW60h)
      if (id === 'tag' && menu.add?.tagOver) {
        e.preventDefault();
        return onSelect();
      }
      // The file picker only opens within the click (as the paperclip's did); the rest once the
      // menu has given the focus back, so the field they start keeps it.
      if (id === 'attach' || id === 'draw') onSelect();
      else setTimeout(onSelect, 0);
    }}
  >
    {@render icon()}
    <span class="max-w-full truncate">{text}</span>
    <!-- (A menu item has no pressed state) -->
    {#if on}<span class="sr-only">{m.settings_value_on()}</span>{/if}
    {@render badge(TASK_KEYS[id].show, 'left-1/2 top-1.5 translate-x-3.5')}
  </P.Item>
{/snippet}

{#if menu.count}
  <div class="px-2 pt-1 pb-1.5 text-sm font-medium" data-testid="menu-count">
    {m.batch_count({ count: menu.count })}
  </div>
{:else if menu.header}
  <div class="text-muted-foreground px-2 pt-1 pb-1.5 text-sm">{menu.header}</div>
{/if}

<!-- The same six in the same places for every task (a new one's too, a note's): what it can't
     have yet is there, greyed out, as the phone's tiles had it (jlbkm46q). -->
{#if menu.add && !menu.count}
  {@const a = menu.add}
  <div class={heading} aria-hidden="true">{m.menu_group_add()}</div>
  <div
    role="group"
    aria-label={m.menu_group_add()}
    class="grid grid-cols-3 gap-0.5"
    data-testid="menu-add"
  >
    {#snippet i1()}<ListTree />{/snippet}
    {@render addTile(m.tile_subtask(), i1, a.subtask, 'menu-subtask', false, 'subtask')}
    {#snippet i2()}<ListChecks />{/snippet}
    {@render addTile(
      m.tile_checklist(),
      i2,
      a.checklist?.toggle,
      'more-checklist',
      a.checklist?.on,
      'checklist',
    )}
    {#snippet i3()}<TagIcon />{/snippet}
    {@render addTile(m.tile_tag(), i3, a.tag, 'more-tags', false, 'tag')}
    {#snippet i4()}<MessageSquarePlus />{/snippet}
    {@render addTile(m.tile_comment(), i4, a.comment, 'add-comment', false, 'comment')}
    {#snippet i5()}<Paperclip />{/snippet}
    {@render addTile(m.tile_attach(), i5, a.attach, 'attach-files', false, 'attach')}
    {#snippet i6()}<Signature />{/snippet}
    {@render addTile(m.tile_drawing(), i6, a.draw, 'attach-drawing', false, 'draw')}
  </div>
{/if}

<div class={heading} aria-hidden="true">{m.menu_group_set()}</div>
{#if menu.when && !menu.note}
  {@const w = menu.when}
  <div
    role="group"
    aria-label={m.when()}
    class={cn('flex gap-1', narrow ? 'flex-col' : 'items-center')}
    data-testid="menu-dates"
  >
    <P.Item
      class="min-w-0 flex-1"
      onSelect={() => setTimeout(w.custom, 0)}
      {...keyTip(m.when(), TASK_KEYS.when.show)}
      data-testid="more-due"
    >
      <!-- In colour once set, as the flag and the avatar -->
      <CalendarDays
        class={cn(w.label && (w.tone === 'late' ? 'text-destructive!' : 'text-info!'))}
      />
      <span class="shrink-0">{m.when()}</span>
      {@render value(
        w.label,
        w.tone === 'late' ? 'text-destructive' : w.tone === 'now' ? 'text-info' : '',
      )}
    </P.Item>
    {#snippet dayIcon(d: (typeof DAYS)[number])}
      <d.icon class="text-muted-foreground [&_*]:text-inherit!" />
      {@render badge(TASK_KEYS[d.id].show)}
    {/snippet}
    {#if sheet}
      <!-- Narrow: under the row, as the When sheet's tiles, with their names -->
      <div class={narrow ? 'grid grid-cols-3 gap-1.5' : 'contents'}>
        {#each DAYS as d (d.id)}
          <P.Item
            class={narrow ? cn(tile, onTile) : choice}
            role="menuitemradio"
            aria-checked={w.day === d.id}
            data-on={w.day === d.id || undefined}
            aria-label={d.label()}
            data-testid="menu-{d.id}"
            onSelect={() => w.set(d.id)}
          >
            {@render dayIcon(d)}
            {#if narrow}<span class="max-w-full truncate">{d.label()}</span>{/if}
          </P.Item>
        {/each}
      </div>
    {:else}
      <Bits.RadioGroup value={w.day ?? ''} aria-label={m.when()} class="flex gap-1">
        {#each DAYS as d (d.id)}
          <Bits.RadioItem
            value={d.id}
            class={radio}
            aria-label={d.label()}
            {...keyTip(d.label(), TASK_KEYS[d.id].show, 'bottom')}
            data-testid="menu-{d.id}"
            onSelect={() => w.set(d.id)}
          >
            {@render dayIcon(d)}
          </Bits.RadioItem>
        {/each}
      </Bits.RadioGroup>
    {/if}
  </div>
{/if}
<!-- Room between it and When, so their buttons don't touch -->
<div
  role="group"
  aria-label={m.priority()}
  class={cn('flex gap-1', narrow ? 'mt-1.5' : 'mt-1 items-center')}
  data-testid="menu-priorities"
  {@attach measure}
>
  <!-- Narrow: only the flags, which say it all -->
  {#if !narrow}<div
      class={cn(
        'flex min-w-0 flex-1 items-center',
        // As the items around it: a sheet's rows are bigger
        sheet
          ? 'min-h-12 gap-3 px-3 text-row [&_svg]:size-5'
          : 'min-h-8 gap-2 px-2 text-sm [&_svg]:size-4 pointer-coarse:text-row',
      )}
    >
      <Flag class={cn(current?.value ? [current.text, 'fill-current'] : 'text-muted-foreground')} />
      <span class="shrink-0">{m.priority()}</span>
      <!-- The flags say which; only several tasks' different ones are said -->
      {#if menu.priority.value === null}{@render value(undefined)}{/if}
    </div>{/if}
  {#snippet flagIcon(p: (typeof PRIORITIES)[number])}
    <!-- Its colour also under the pointer: a menu item's highlight turns everything in it the
         ink's, the flag's parts too -->
    <Flag class={cn(p.held, '[&_*]:text-inherit!', p.value && 'fill-current')} />
    {@render badge(String(p.value))}
  {/snippet}
  {#if sheet}
    {#each PRIORITIES as p (p.value)}
      <P.Item
        class={cn(choice, narrow && 'h-12 w-auto flex-1')}
        role="menuitemradio"
        aria-checked={menu.priority.value === p.value}
        data-on={menu.priority.value === p.value || undefined}
        aria-label={p.label()}
        onSelect={() => menu.priority.set(p.value)}
      >
        {@render flagIcon(p)}
      </P.Item>
    {/each}
  {:else}
    <Bits.RadioGroup
      value={menu.priority.value === null ? '' : String(menu.priority.value)}
      aria-label={m.priority()}
      class="flex gap-1"
    >
      {#each PRIORITIES as p (p.value)}
        <Bits.RadioItem
          value={String(p.value)}
          class={radio}
          aria-label={p.label()}
          {...keyTip(p.label(), String(p.value), 'bottom')}
          onSelect={() => menu.priority.set(p.value)}
        >
          {@render flagIcon(p)}
        </Bits.RadioItem>
      {/each}
    </Bits.RadioGroup>
  {/if}
</div>
<!-- The deadline is in When's sheet (its key still opens it) -->
{#if menu.assignee}
  {@const as = menu.assignee}
  <P.Sub>
    <P.SubTrigger {...keyTip(m.assign(), TASK_KEYS.assignee.show)} data-testid="more-assign">
      {#if assigned}<MemberAvatar
          userId={assigned.id}
          email={assigned.email}
          class={sheet ? 'size-5' : 'size-4'}
        />{:else}<UserRound />{/if}
      <span class="shrink-0">{m.assignee_label()}</span>
      {@render value(
        as.value === undefined
          ? undefined
          : assigned
            ? app.nameOf(assigned.id, assigned.email)
            : null,
      )}
    </P.SubTrigger>
    <P.SubContent>
      {#each as.members as u (u.id)}
        <P.Item onSelect={() => as.set(u.id)}>
          <MemberAvatar userId={u.id} email={u.email} />
          <span class="flex-1">
            {u.id === app.me?.id
              ? m.assignee_you({ name: app.nameOf(u.id, u.email) })
              : app.nameOf(u.id, u.email)}
          </span>
          {#if as.value === u.id}<Check class="size-4" />{/if}
        </P.Item>
      {/each}
      {#if as.value !== null}
        <P.Separator />
        <P.Item onSelect={() => as.set(null)}><UserRoundX /> {m.unassign()}</P.Item>
      {/if}
    </P.SubContent>
  </P.Sub>
{/if}

<div class={heading} aria-hidden="true">
  {menu.note ? m.menu_group_note() : m.menu_group_task()}
</div>
<!-- The task's buttons, always the same five (a note has no Done): greyed out where they can't
     be used yet (a new task). -->
<!-- Narrow: three to a row, More the sixth -->
<div
  role="group"
  aria-label={m.menu_group_task()}
  class={narrow ? 'grid grid-cols-3 gap-y-1.5' : 'flex gap-1'}
  data-testid="menu-task"
>
  {#if !menu.note}
    {@const dn = menu.done}
    <P.Item
      class={round}
      disabled={!dn}
      onSelect={() => dn?.toggle()}
      {...keyTip(dn?.done ? m.tile_undone() : m.tile_done(), TASK_KEYS.done.show)}
      data-testid="menu-done"
    >
      <span class={disc}
        >{#if dn?.done}<Undo2 />{:else}<Check />{/if}</span
      >
      {dn?.done ? (dn.cancelled ? m.wontdo_reopen() : m.tile_undone()) : m.tile_done()}
      {@render badge(TASK_KEYS.done.show, NEAR_DISC)}
    </P.Item>
  {/if}
  <P.Item
    class={round}
    disabled={!menu.pin}
    onSelect={() => menu.pin?.toggle()}
    {...keyTip(menu.pin?.pinned ? m.unpin_task() : m.pin_task(), TASK_KEYS.pin.show)}
    data-testid="pin"
  >
    <span class={cn(disc, menu.pin?.pinned && 'bg-state [&_svg]:text-state-foreground!')}
      >{#if menu.pin?.pinned}<PinOff />{:else}<Pin />{/if}</span
    >
    {menu.pin?.pinned ? m.unpin_task() : m.pin_task()}
    {@render badge(TASK_KEYS.pin.show, NEAR_DISC)}
  </P.Item>
  {#if menu.move.lists.length > 1}
    <P.Sub>
      <P.SubTrigger
        class={round}
        arrow={false}
        aria-label={m.move_to()}
        {...keyTip(m.move_to(), TASK_KEYS.move.show)}
        data-testid="more-move"
      >
        <span class={disc}><FolderInput /></span>
        {m.tile_move()}
        {@render badge(TASK_KEYS.move.show, NEAR_DISC)}
      </P.SubTrigger>
      <P.SubContent class="max-h-menu min-w-48 overflow-y-auto">
        <MoveToMenu
          {kind}
          lists={menu.move.lists}
          listId={menu.move.listId ?? null}
          section={menu.move.section ?? null}
          current={menu.move.current}
          onpick={menu.move.pick}
        />
      </P.SubContent>
    </P.Sub>
  {:else}
    <P.Item class={round} disabled data-testid="more-move">
      <span class={disc}><FolderInput /></span>
      {m.tile_move()}
    </P.Item>
  {/if}
  <P.Item
    class={round}
    disabled={!menu.link}
    onSelect={(e) => menu.link && copyFromMenu(e, menu.link)}
    {...keyTip(m.copy_link(), TASK_KEYS.link.show)}
    data-testid="more-copy-link"
  >
    <span class={disc}
      >{#if menu.link && copied.url === menu.link}<Check />{:else}<Link2 />{/if}</span
    >
    {menu.link && copied.url === menu.link ? m.link_copied_short() : m.tile_link()}
    {@render badge(TASK_KEYS.link.show, NEAR_DISC)}
  </P.Item>
  <P.Item
    class={round}
    disabled={!menu.duplicate}
    onSelect={() => menu.duplicate?.()}
    {...keyTip(m.duplicate(), TASK_KEYS.duplicate.show)}
    data-testid="duplicate"
  >
    <span class={disc}><Copy /></span>
    {m.duplicate()}
    {@render badge(TASK_KEYS.duplicate.show, NEAR_DISC)}
  </P.Item>
  {#if hasMore && narrow}{@render more()}{/if}
</div>

<!-- One line, before the rows without a heading: More and Delete (
     headings and room between the groups, a line only here, so Delete stands apart). -->
<P.Separator class={sheet ? 'mt-2' : 'mt-1.5'} />
{#if hasMore && !narrow}{@render more()}{/if}

{#snippet more()}
  <P.Sub>
    <P.SubTrigger
      class={narrow ? round : undefined}
      arrow={narrow ? false : undefined}
      data-testid="more-expand"
      >{#if narrow}<span class={disc}><Ellipsis /></span>{m.more()}{:else}<Ellipsis />
        {m.more()}{/if}</P.SubTrigger
    >
    <P.SubContent class="min-w-52">
      {#if menu.steps}
        <P.Item onSelect={menu.steps} data-testid="more-steps"
          ><ListPlus /> {m.steps_suggest()}</P.Item
        >
        {#if menu.addToCalendar || menu.follow || menu.activity || menu.mentions || menu.wontdo || menu.skip || menu.convert || menu.sections?.list.length || menu.unnest}
          <P.Separator />
        {/if}
      {/if}
      {#if menu.addToCalendar}
        <P.Item onSelect={menu.addToCalendar} data-testid="task-add-to-calendar"
          >{#if sheet}<CalendarPlus /> {m.task_add_to_calendar()}{:else}<Download />
            {m.calendar_download_ics()}{/if}</P.Item
        >
      {/if}
      {#if menu.follow}
        {@const f = menu.follow}
        <P.Item onSelect={f.toggle} data-testid="more-follow">
          {#if f.on}<BellOff /> {m.unfollow_task()}{:else}<Bell /> {m.follow_task()}{/if}
          {@render shortcut('follow')}
        </P.Item>
      {/if}
      {#if menu.activity}
        {@const ac = menu.activity}
        <P.Item onSelect={() => setTimeout(ac.open, 0)} data-testid="more-activity">
          <History />
          {m.history_task_toggle({ count: ac.count })}
          {@render shortcut('activity')}
        </P.Item>
      {/if}
      {#if menu.mentions}
        {@const mentions = menu.mentions}
        <P.Item onSelect={() => setTimeout(mentions.open, 0)} data-testid="more-mentions"
          ><Quote /> {m.mentioned_in_count({ count: mentions.count })}</P.Item
        >
      {/if}
      {#if (menu.addToCalendar || menu.follow || menu.activity || menu.mentions) && (menu.wontdo || menu.skip || menu.convert || menu.sections?.list.length || menu.unnest)}
        <P.Separator />
      {/if}
      {#if menu.wontdo}
        <P.Item onSelect={menu.wontdo} data-testid="wontdo"
          ><CircleSlash /> {m.wontdo_action()}{@render shortcut('wontdo')}</P.Item
        >
      {/if}
      {#if menu.skip}
        <P.Item onSelect={menu.skip} data-testid="detail-skip"
          ><SkipForward /> {m.skip_this_one()}</P.Item
        >
      {/if}
      {#if menu.convert}
        <P.Item onSelect={menu.convert} data-testid="detail-convert">
          {#if menu.note}<SquareCheck /> {m.convert_to_task()}{:else}<StickyNote />
            {m.convert_to_note()}{/if}
          {@render shortcut('convert')}
        </P.Item>
      {/if}
      {#if menu.sections?.list.length}
        {@const sc = menu.sections}
        <P.Sub>
          <P.SubTrigger><SectionIcon /> {m.move_to_section()}</P.SubTrigger>
          <P.SubContent>
            {#each [{ id: null, name: m.no_section() }, ...sc.list] as s (s.id)}
              <P.Item onSelect={() => sc.pick(s.id)}>
                <span class="flex-1">{s.name || m.untitled()}</span>
                {#if sc.current === s.id}<Check class="size-4" />{/if}
              </P.Item>
            {/each}
          </P.SubContent>
        </P.Sub>
      {/if}
      {#if menu.unnest}
        <P.Item onSelect={menu.unnest} data-testid="detail-unnest"
          ><ListIndentDecrease /> {m.unnest_task()}</P.Item
        >
      {/if}
    </P.SubContent>
  </P.Sub>
{/snippet}
<P.Item variant="destructive" onSelect={menu.remove.run} data-testid="detail-delete">
  <Trash2 />
  {menu.remove.label}
  {@render shortcut('delete')}
</P.Item>
