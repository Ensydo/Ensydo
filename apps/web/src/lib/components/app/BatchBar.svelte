<script lang="ts">
  import { cn } from '#lib/utils.js';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { PRIORITIES } from '#lib/priority.js';
  import { app, type Member } from '#lib/app.svelte.js';
  import type { List } from '#lib/tasks.js';
  import type { Due, RepeatRule } from '@ensydo/core';
  import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Flag from '@lucide/svelte/icons/flag';
  import FolderInput from '@lucide/svelte/icons/folder-input';
  import Pin from '@lucide/svelte/icons/pin';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import PinOff from '@lucide/svelte/icons/pin-off';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import UserRound from '@lucide/svelte/icons/user-round';
  import UserRoundX from '@lucide/svelte/icons/user-round-x';
  import X from '@lucide/svelte/icons/x';
  import DueEditor from './DueEditor.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import MoveSheet from './MoveSheet.svelte';
  import MoveToMenu from './MoveToMenu.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import TagEditor from './TagEditor.svelte';
  import { MenuSheet, menuParts, type MenuKind } from './menu-sheet/index.js';
  import TagSheet from './TagSheet.svelte';
  import TagIcon from '@lucide/svelte/icons/tag';
  import { afterClose, closeOnBack } from '#lib/back.svelte.js';

  /**
   * A floating bar at the bottom of the page while tasks are selected (Ctrl/⌘- or Shift-click;
   * on touch, a long press): the count, then what can be done to all of them at once. The same
   * icons as the task details' footer (start date, deadline, tags, ⋯), with the rest in ⋯.
   * On a phone the buttons are 44 px targets and Move to is one of them (a sheet), not in ⋯.
   * On a desktop Done, Move, Date, Tag and Priority are labelled buttons, then ⋯, and Delete on
   * its own at the end, away from ⋯ (2EvLTa1T). In a narrow pane Date, Tag and Priority lose
   * their labels first, then Done and Move: the label-less ones always sit together.
   * On a phone it's the bottom bar's pill turned into it (`inPill`, PMaHQbbZ): the pill is its
   * surface, so it draws none of its own.
   */
  let {
    inPill = false,
    count,
    lists,
    listId = null,
    tags,
    tagged,
    members,
    pinned,
    kinds,
    onclear,
    ondone,
    onpin,
    onpriority,
    ondue,
    ondeadline,
    oncleardates,
    onmove,
    onassign,
    ontag,
    onkind,
    ondelete,
  }: {
    /** In the phone's bottom bar (MobileNav): its pill is the surface */
    inPill?: boolean;
    count: number;
    lists: List[];
    /** The list all of them are in, if they share one (its sections come first in Move to) */
    listId?: string | null;
    /** Every tag in use */
    tags: string[];
    /** Each selected task's tags (the tag menu says how many have each) */
    tagged: string[][];
    /** Who they can be assigned to: the members of their shared list (all in one), else none */
    members: Member[];
    /** All of them are pinned: the action unpins */
    pinned: boolean;
    /** What the open ones can be turned into: notes if some are tasks, tasks if some are notes */
    kinds: { note: boolean; task: boolean };
    onclear: () => void;
    ondone: () => void;
    onpin: () => void;
    onpriority: (priority: number) => void;
    ondue: (changes: {
      start?: Due | null;
      reminders?: number[];
      repeat?: RepeatRule | null;
      someday?: boolean;
    }) => void;
    ondeadline: (changes: { date?: Due | null; reminders?: number[] }) => void;
    /** Every date taken away (When's Clear), as one step to undo */
    oncleardates: () => void;
    onmove: (listId: string, section: string | null) => void;
    onassign: (userId: string | null) => void;
    ontag: (tag: string, add: boolean) => void;
    onkind: (kind: 'task' | 'note') => void;
    ondelete: () => void;
  } = $props();

  const phone = new IsMobile(640);
  let tagSheet = $state(false);
  let moveSheet = $state(false);
  /** The ⋯ menu is open */
  let more = $state(false);
  // Back closes the ⋯ menu, not the selection behind it (phones' sheet has its own entry).
  closeOnBack(
    () => more && !phone.current,
    () => (more = false),
  );
  /** A ⋯ item: once the menu has left its history entry (the bar's own may go with it). */
  const then = (run: () => void) => () => void afterClose(run);
  const icon = $derived(
    phone.current
      ? 'text-muted-foreground h-14 min-w-11 flex-1 rounded-2xl [&_svg]:size-6!'
      : 'text-muted-foreground size-control',
  );
  /**
   * Desktop: a button with a label (the pane is MainPane's bar host, a container). The label's box
   * is trimmed to its capitals, so centring puts the icon level with them: Inter's capitals sit
   * high in the line box, which left the icons looking low (uDMJNKn6). The icon goes 1 px up: what
   * the trim leaves, measured at 1×, 2× and 3× (pixel rounding of the 17 px icon in the 34 px
   * button and of the label's baseline; batch-bar-centred.spec).
   */
  const labelled =
    'text-foreground h-8 gap-1.5 px-2.5 text-sm [&_svg]:text-muted-foreground [&_svg]:size-4! [&_svg]:-translate-y-px [&>span]:[text-box:trim-both_cap_alphabetic]';
  /** Its label goes first in a narrow pane (Date, Tag, Priority)… */
  const early = { button: '@max-3xl:w-8 @max-3xl:px-0', text: '@max-3xl:hidden' };
  /** …and then in a very narrow one (Done, Move) */
  const late = { button: '@max-2xl:w-8 @max-2xl:px-0', text: '@max-2xl:hidden' };
</script>

<div
  class={cn(
    'text-popover-foreground pointer-events-auto flex max-w-full items-center gap-0.5',
    // In the phone's pill: the whole width, each button an equal, tall target
    inPill && 'w-full',
    !inPill && 'bg-popover ring-outline overflow-x-auto rounded-sheet p-1.5 shadow-lg ring-1',
  )}
  role="toolbar"
  aria-label={m.batch_count({ count })}
  data-testid="batch-bar"
>
  <span
    class="min-w-8 px-2 text-center text-sm font-bold whitespace-nowrap tabular-nums max-sm:min-w-9 max-sm:text-lg"
    {...tip(m.batch_count({ count }))}
    data-testid="batch-count">{count}</span
  >
  <Separator
    orientation="vertical"
    class="mx-1 h-5 shrink-0 data-vertical:self-center max-sm:h-7"
  />
  {#if !phone.current}
    <Button
      variant="ghost"
      class={cn(labelled, late.button)}
      aria-label={m.mark_done()}
      {...tip(m.mark_done())}
      data-testid="batch-done"
      onclick={ondone}
    >
      <CircleCheck /><span class={late.text}>{m.batch_done()}</span>
    </Button>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            class={cn(labelled, late.button)}
            aria-label={m.move_to()}
            {...tip(m.move_to())}
            data-testid="batch-move"
          >
            <FolderInput /><span class={late.text}>{m.batch_move()}</span>
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="center" side="top" class="max-h-80 min-w-48 overflow-y-auto">
        <MoveToMenu {lists} current={listId} onpick={(l, s) => then(() => onmove(l, s))()} />
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <Separator orientation="vertical" class="mx-1 h-5 shrink-0 self-auto" />
  {/if}
  <DueEditor
    iconOnly
    many
    start={null}
    reminders={[]}
    repeat={null}
    onclear={oncleardates}
    text={phone.current ? undefined : m.batch_date()}
    textClass={early.text}
    triggerClass={phone.current ? icon : cn(labelled, early.button)}
    onchange={({ deadline, deadlineReminders, ...start }) => {
      if (Object.keys(start).length) ondue(start);
      if (deadline !== undefined || deadlineReminders !== undefined)
        ondeadline({ date: deadline, reminders: deadlineReminders });
    }}
  />
  {#if phone.current}
    <Button
      variant="ghost"
      size="icon"
      class={icon}
      aria-label={m.add_tag()}
      {...tip(m.add_tag())}
      data-testid="batch-tags"
      onclick={() => (tagSheet = true)}
    >
      <TagIcon />
    </Button>
    <TagSheet bind:open={tagSheet} suggestions={tags} many={tagged} onpick={ontag} />
    <Button
      variant="ghost"
      size="icon"
      class={icon}
      aria-label={m.move_to()}
      {...tip(m.move_to())}
      data-testid="batch-move"
      onclick={() => (moveSheet = true)}
    >
      <FolderInput />
    </Button>
    <SheetMenu bind:open={moveSheet} title={m.move_to()} testid="batch-move-sheet" sheet>
      <MoveSheet
        {lists}
        current={listId}
        onpick={(listId, section) => {
          moveSheet = false;
          // Once the sheet's history entry is left (the bar's own goes with the selection).
          void afterClose(() => onmove(listId, section));
        }}
      />
    </SheetMenu>
  {:else}
    <TagEditor
      part="picker"
      tags={[]}
      suggestions={tags}
      many={tagged}
      onpick={ontag}
      onchange={() => {}}
      text={m.batch_tag()}
      textClass={early.text}
      triggerClass={cn(labelled, early.button)}
    />
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            class={cn(labelled, early.button)}
            aria-label={m.priority()}
            {...tip(m.priority())}
            data-testid="batch-priority"
          >
            <Flag /><span class={early.text}>{m.priority()}</span>
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="center" side="top">
        {#each PRIORITIES as p (p.value)}
          <DropdownMenu.Item onSelect={then(() => onpriority(p.value))}>
            <Flag class={cn(p.text, p.value && 'fill-current')} />
            {p.label()}
          </DropdownMenu.Item>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
  {#snippet moreItems(kind: MenuKind)}
    {@const P = menuParts(kind)}
    {#if phone.current}
      <P.Item onSelect={then(ondone)}><CircleCheck />{m.mark_done()}</P.Item>
    {/if}
    <P.Item onSelect={then(onpin)}>
      {#if pinned}<PinOff />{m.unpin_task()}{:else}<Pin />{m.pin_task()}{/if}
    </P.Item>
    {#if phone.current}
      <P.Sub>
        <P.SubTrigger data-testid="batch-priority"><Flag />{m.priority()}</P.SubTrigger>
        <P.SubContent>
          {#each PRIORITIES as p (p.value)}
            <P.Item onSelect={then(() => onpriority(p.value))}>
              <Flag class={cn(p.text, p.value && 'fill-current')} />
              {p.label()}
            </P.Item>
          {/each}
        </P.SubContent>
      </P.Sub>
    {/if}
    {#if members.length}
      <P.Sub>
        <P.SubTrigger data-testid="batch-assign"><UserRound />{m.assign()}</P.SubTrigger>
        <P.SubContent>
          {#each members as u (u.id)}
            <P.Item onSelect={then(() => onassign(u.id))}>
              <MemberAvatar userId={u.id} email={u.email} />
              {app.nameOf(u.id, u.email)}
            </P.Item>
          {/each}
          <P.Separator />
          <P.Item onSelect={then(() => onassign(null))}><UserRoundX />{m.unassign()}</P.Item>
        </P.SubContent>
      </P.Sub>
    {/if}
    {#if kinds.note}
      <P.Item onSelect={then(() => onkind('note'))} data-testid="batch-to-note">
        <StickyNote />{m.convert_to_note()}
      </P.Item>
    {/if}
    {#if kinds.task}
      <P.Item onSelect={then(() => onkind('task'))} data-testid="batch-to-task">
        <SquareCheck />{m.convert_to_task()}
      </P.Item>
    {/if}
    {#if phone.current}
      <P.Separator />
      <P.Item variant="destructive" onSelect={then(ondelete)} data-testid="batch-delete">
        <Trash2 />{m.action_delete()}
      </P.Item>
    {/if}
  {/snippet}
  {#if phone.current}
    <!-- Phones: the app's bottom sheet, a submenu a sheet over it (Vs2rG8qZ). -->
    <Button
      variant="ghost"
      size="icon-sm"
      class={icon}
      aria-label={m.more()}
      {...tip(m.more())}
      data-testid="batch-more"
      aria-haspopup="menu"
      aria-expanded={more}
      onclick={() => (more = true)}
    >
      <Ellipsis />
    </Button>
    <MenuSheet bind:open={more} title={m.batch_count({ count })} testid="batch-more-sheet" sheet>
      {@render moreItems('sheet')}
    </MenuSheet>
  {:else}
    <DropdownMenu.Root bind:open={more}>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-sm"
            class={icon}
            aria-label={m.more()}
            {...tip(m.more())}
            data-testid="batch-more"
          >
            <Ellipsis />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" side="top" class="min-w-56">
        {@render moreItems('dropdown')}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
  {#if !phone.current}
    <!-- Delete last and on its own, a gap and a hairline away from ⋯ -->
    <Separator orientation="vertical" class="mx-2 h-5 shrink-0 self-auto" />
    <Button
      variant="ghost"
      class={cn(
        labelled,
        'text-destructive hover:bg-destructive-soft hover:text-destructive [&_svg]:text-destructive',
      )}
      {...tip(m.action_delete())}
      data-testid="batch-delete"
      onclick={ondelete}
    >
      <Trash2 /><span>{m.action_delete()}</span>
    </Button>
  {/if}
  <Separator
    orientation="vertical"
    class="mx-1 h-5 shrink-0 data-vertical:self-center max-sm:h-7"
  />
  <!-- The phone's selection bar has its own big tiles (as `icon` above) -->
  <!-- eslint-disable ensydo-style/control-sizes -->
  <Button
    variant="ghost"
    size="icon"
    class={phone.current ? 'h-14 w-12 shrink-0 rounded-2xl [&_svg]:size-6!' : undefined}
    aria-label={m.batch_clear()}
    {...tip(m.batch_clear(), 'Esc')}
    data-testid="batch-clear"
    onclick={onclear}
  >
    <X />
  </Button>
  <!-- eslint-enable ensydo-style/control-sizes -->
</div>
