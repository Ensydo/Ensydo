<script lang="ts">
  import { named } from '#lib/named.js';
  import { reveal } from '#lib/scroll-motion.svelte.js';
  import { cn } from '#lib/utils.js';
  import { m } from '#lib/i18n.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { Button } from '#lib/components/ui/button/index.js';
  import { HeadingButton, SectionToggle } from '#lib/components/ui/heading-button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import type { List, Section } from '#lib/tasks.js';
  import { tick, untrack, type Component, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import ListIcon from './ListIcon.svelte';
  import { MenuSheet, menuParts, type MenuKind } from './menu-sheet/index.js';
  import { getWorkspace, type Workspace } from '#lib/workspace/workspace.svelte.js';
  import { colorHeading } from '#lib/lists.js';
  import { keyboardComing } from '#lib/keyboard.svelte.js';

  /** A section's heading in a list: collapse, rename in place, delete. Without a section, the
   * "No section" heading, or any other group's (`label`): collapse only. */
  let {
    section,
    label: groupLabel,
    warn = false,
    count,
    collapsed,
    renaming = $bindable(false),
    ontoggle,
    onopen,
    onrename,
    ondelete,
    onmove,
    canmove = [false, false],
    onaddbeside,
    horizontal = false,
    tint,
    list,
    icon: Icon,
    iconClass,
    tone,
    hint,
    onadd,
    onopenlist,
    handle,
    drop,
    tight = false,
    ghost = false,
    unstuck = false,
    labels,
    action,
    testid,
  }: {
    section: Section | null;
    /** A group's heading other than a section's (a date, a priority, Pinned, ...) */
    label?: string;
    /** The heading in red (overdue) */
    warn?: boolean;
    /**
     * Open tasks in it (Completed: "12 · 2 won't do"): not in the heading (3KkysFsI), an info line
     * in a section's ⋯ menu; headings without one show none.
     */
    count: number | string;
    collapsed: boolean;
    renaming?: boolean;
    /** Without it (on a board), the section can't be collapsed. */
    /** Desktop lists: the heading scrolls by (their sections are in the outline, SectionOutline). */
    unstuck?: boolean;
    /**
     * An empty group shown only while a task is dragged (rUfbJOtm): thinner and muted, so less
     * jumps as they come; lit while the task is over it (GroupDrop's `data-over`).
     */
    ghost?: boolean;
    ontoggle?: () => void;
    /** Instead of folding, its name opens a page of its own (Today's Routines), a chevron after it */
    onopen?: () => void;
    onrename?: (name: string) => void;
    ondelete?: () => void;
    /** Moves the section before (-1) or after (1) its neighbour. */
    onmove?: (dir: -1 | 1) => void;
    /** Whether it can move before and after (not the first one up, not the last one down) */
    canmove?: [boolean, boolean];
    /** A board column's ⋯: Add section left (-1) or right (1) of it (SMiPUTVI) */
    onaddbeside?: (dir: -1 | 1) => void;
    /** A board column: moves left and right */
    horizontal?: boolean;
    /** A section's list colour: its heading takes it (the accent colour without one). */
    tint?: string | null;
    /** Grouped by list: the list's icon before its name, in its colour (the Inbox's blue) */
    list?: List;
    /** An icon before the name, e.g. the moon of Today's This Evening */
    icon?: Component;
    /** The icon's own colour (a tag's, a priority's) */
    iconClass?: string;
    /** The heading's colour for a group of a tag or priority */
    tone?: string;
    /** Faint words after the name (a day's date and "in 2 days") */
    hint?: string;
    /** Desktop lists: a + (shown on hover) for a new task at the top of the section */
    onadd?: () => void;
    /** Grouped by list: a chevron at its end opens the list */
    onopenlist?: () => void;
    /** A list's section is dragged by its name (a click still folds it) */
    handle?: Attachment<HTMLElement>;
    /** Makes the heading a drop target (a habit category's, for habits) */
    drop?: Attachment<HTMLElement>;
    /** Less room above it: the part above ends in its quiet Add a task row (desktop lists), which
     * is most of the room */
    tight?: boolean;
    /** Its words for something other than a list's section (a habit category) */
    labels?: {
      name: string;
      menu: string;
      remove: string;
      add: (name: string) => string;
      /** The count's line in the ⋯ menu (default: "N tasks") */
      count?: (count: number) => string;
    };
    /** A button of the group's own, right after its name (Today's Overdue: Reschedule) */
    action?: Snippet;
    /** Its test id, for a heading that isn't a group's (Today's Schedule and Habits) */
    testid?: string;
  } = $props();

  /** Sections of a list are coloured; other groupings stay plain. */
  const colour = $derived(
    warn
      ? ''
      : tone
        ? tone
        : list
          ? list.color
            ? colorHeading(list.color)
            : list.inbox
              ? 'text-inbox'
              : ''
          : section && (ontoggle || horizontal)
            ? tint
              ? colorHeading(tint)
              : 'text-foreground'
            : '',
  );

  /** In a view's flow (not a board column's) */
  const inList = $derived(!!ontoggle || !!onopen);
  /** A section's name: larger than the rows and no line after it (UDPRrLfh) */
  const nameSize = 'text-section title-lg font-title';
  /** Its icons go with the name's size (kit.css), but not a ghost's small name */
  const iconSize = $derived(ghost ? 'size-4' : 'size-section-icon');

  const label = $derived(section ? section.name || m.untitled() : (groupLabel ?? m.no_section()));
  let draft = $state('');
  /** The name as renaming started */
  let opened = '';
  let input = $state<HTMLInputElement | null>(null);

  // Only when renaming starts: a new section's object is replaced once it's saved, and that must
  // not put its name back over what's being typed (a slow phone lost the typed name). `renaming`
  // is often a getter binding that reads the section too, so the derived keeps just its value.
  const editing = $derived(renaming);
  $effect(() => {
    if (!editing) return;
    const name = untrack(() => section?.name);
    if (name === undefined) return;
    draft = opened = name;
    queueMicrotask(() => {
      if (!input) return;
      input.select();
      // A new section is added at the end, often out of sight: it comes into view (the middle of
      // the screen, above a phone's keyboard; a board's column into the middle across).
      // (A phone's keyboard that's coming: above where it will end, not the screen's bottom. The
      // page is only shrunk once it's on its way, in the app after this ran: kvTrJycN.)
      const r = input.getBoundingClientRect();
      const bottom = Math.min(visualViewport?.height ?? innerHeight, keyboardComing() ?? Infinity);
      if (r.top < 0 || r.bottom > bottom - 64 || r.left < 0 || r.right > innerWidth)
        void reveal(input, { block: 'center', inline: 'center' });
    });
  });

  function finish(save: boolean) {
    if (!renaming) return;
    renaming = false;
    const name = draft.trim();
    // (Not typed in: another device's name since stays.)
    if (save && name && name !== opened.trim() && section && name !== section.name)
      onrename?.(name);
  }

  /** Phones: its ⋯ is a bottom sheet (ws38nyWK); outside the app (a lab) a dropdown */
  const ws = getWorkspace() as Workspace | undefined;
  const phone = $derived(ws?.shell.phone ?? false);
  let menuOpen = $state(false);
  /** The sheet is built the first time it's opened, not with every heading of a list (U8iSXCDI) */
  let sheetBuilt = $state(false);
  async function openSheet() {
    sheetBuilt = true;
    await tick();
    menuOpen = true;
  }
</script>

{#snippet menuItems(kind: MenuKind)}
  {@const P = menuParts(kind)}
  <!-- The section's task count: an info line, not in the heading (3KkysFsI) -->
  <P.Label
    ><span data-testid="section-count"
      >{typeof count === 'number'
        ? (labels?.count?.(count) ?? m.task_count({ count }))
        : count}</span
    ></P.Label
  >
  <P.Separator />
  <P.Item onSelect={() => (renaming = true)}>
    <Pencil />
    {m.rename_section()}
  </P.Item>
  {#if onmove && canmove[0]}
    <P.Item onSelect={() => onmove(-1)}>
      {#if horizontal}<ArrowLeft />{m.section_move_left()}{:else}<ArrowUp
        />{m.section_move_up()}{/if}
    </P.Item>
  {/if}
  {#if onmove && canmove[1]}
    <P.Item onSelect={() => onmove(1)}>
      {#if horizontal}<ArrowRight />{m.section_move_right()}{:else}<ArrowDown
        />{m.section_move_down()}{/if}
    </P.Item>
  {/if}
  {#if onaddbeside && horizontal}
    <P.Item onSelect={() => onaddbeside(-1)} data-testid="section-add-left">
      <Plus />{m.section_add_left()}
    </P.Item>
    <P.Item onSelect={() => onaddbeside(1)} data-testid="section-add-right">
      <Plus />{m.section_add_right()}
    </P.Item>
  {/if}
  <P.Item variant="destructive" onSelect={ondelete}>
    <Trash2 />
    {labels?.remove ?? m.delete_section()}
  </P.Item>
{/snippet}

<!-- In a list: no line, room above it instead (more on touch, where no add row stands there), and on
     phones it sticks to the top while its tasks scroll by. -->
<!-- A click anywhere in a list's heading row opens or folds it (its own controls aside); the
     toggle button is the keyboard's way. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  onclick={(e) => {
    if (!ontoggle || renaming) return;
    const at = e.target as Element;
    if (at.closest('button, a, input, [role=menuitem]')) return;
    ontoggle();
  }}
  class={[
    'group/section flex items-center gap-1 px-2',
    ontoggle && !renaming && 'cursor-pointer',
    inList ? 'pt-1 pb-0.5' : 'pb-1',
    // A board's columns' headings are level: as high as one with a button, also without one (on
    // touch the button is the higher). The padding comes on top, as it does under a button.
    horizontal && 'box-content min-h-control-xs',
    ontoggle && unstuck && 'relative',
    // (No line under it on phones: the board's cards stand on the page, as a list's rows do,
    // W53piEAC.)
    horizontal && !ontoggle && 'mb-1',
    // In a list: it sticks under the add field while its tasks scroll by (the next one covers it).
    // Under the glass header's layers (glass.css, islands.css: 4–9), or it takes the header's clicks.
    // eslint-disable-next-line ensydo-style/tokens -- ordered against the glass header's z-index
    ontoggle && !unstuck && 'bg-background sticky top-(--sticky-top,0px) z-[5]',
    // (Today's, one room above each: layout.css [data-even-headings].)
    inList && (ghost ? !tight && 'mt-2' : tight ? 'mt-2.5' : 'mt-5 pointer-coarse:mt-8'),
    // Its background reaches under the chevron hanging left of it (desktop), so rows scrolling
    // by don't show beside it.
    ontoggle &&
      !unstuck &&
      'pointer-fine:before:bg-background pointer-fine:before:absolute pointer-fine:before:inset-y-0 pointer-fine:before:-left-4 pointer-fine:before:w-4',
    // And beside it on both sides: a task open in place under it is wider (to the screen's edges
    // on phones) and showed at its ends.
    ontoggle && !unstuck && 'cover-sides',
  ]}
  data-sticky-heading={ontoggle && !unstuck ? '' : undefined}
  data-section-heading
  data-ghost={ghost || undefined}
  data-testid={testid ?? (section ? 'section' : groupLabel !== undefined ? 'group' : 'no-section')}
  data-section-id={section?.id}
  data-flip="heading:{section?.id ?? groupLabel ?? label}"
  {@attach drop}
>
  {#if renaming}
    <Input
      bind:ref={input}
      bind:value={draft}
      variant="heading"
      class="min-w-0 flex-1"
      aria-label={labels?.name ?? m.section_name()}
      enterkeyhint="done"
      onblur={() => finish(true)}
      onkeydown={(e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
    />
  {:else}
    {#if onopen}
      <h2 class="flex min-w-0">
        <HeadingButton section onclick={onopen} data-testid="section-open">
          {#if Icon}<Icon class={cn('shrink-0', iconSize, iconClass)} />{/if}
          <span class="truncate" data-section-label>{label}</span>
          <ChevronRight class="text-muted-foreground shrink-0 {iconSize}" aria-hidden="true" />
        </HeadingButton>
      </h2>
    {:else if !ontoggle}
      <h2
        class={[
          'flex min-w-0 flex-1 items-baseline gap-1.5 text-base font-semibold',
          colour,
          warn && 'text-destructive',
        ]}
      >
        {#if Icon}<Icon class={cn('shrink-0 self-center', iconSize, iconClass)} />{/if}
        <!-- A name with a faint hint (a day's date) keeps its whole width: the hint gives way. -->
        <span
          class={['truncate', nameSize, hint && 'max-w-full shrink-0']}
          data-section-label
          data-testid={section ? 'section-name' : undefined}>{label}</span
        >
        {@render faint()}
      </h2>
    {:else}
      <!-- The name's button takes the row; ⋯ and + after it. -->
      <!-- (Named by the section: a screen reader's list of headings read "Show or hide …" for each) -->
      <h2 class="flex min-w-0 flex-1" aria-label={hint ? `${label}, ${hint}` : label}>
        <SectionToggle
          {ghost}
          {warn}
          tone={colour}
          aria-expanded={!collapsed}
          aria-label={m.toggle_section({ name: label })}
          data-section-toggle
          {@attach handle}
          onclick={ontoggle}
        >
          <!-- Desktop: hanging left of the heading, shown on hover (or folded); the name lines up
               with the tasks' checkboxes. Touch: after the name, and only while folded (below),
               so the name lines up with them there too. -->
          <ChevronRight
            class="text-muted-foreground {iconSize} shrink-0 self-center motion-chevron absolute -left-5.5 pointer-coarse:hidden {ghost
              ? 'invisible'
              : ''} {collapsed
              ? ''
              : 'rotate-90 opacity-0 group-hover/section:opacity-100 group-focus-within/section:opacity-100'}"
          />
          {#if list}<ListIcon
              {list}
              class={cn(
                'self-center',
                !ghost && 'size-section-icon text-base leading-none',
                list.inbox && !list.color && 'text-inbox',
              )}
            />{/if}
          {#if Icon}<Icon class={cn('shrink-0 self-center', iconSize, iconClass)} />{/if}
          <span
            class={['truncate', !ghost && nameSize, hint && 'max-w-full shrink-0']}
            data-section-label
            data-testid={section ? 'section-name' : undefined}>{label}</span
          >
          {@render faint()}
          {#if collapsed && !ghost}<ChevronRight
              class="text-muted-foreground size-section-mark shrink-0 self-center pointer-fine:hidden"
            />{/if}
        </SectionToggle>
      </h2>
    {/if}
    {#if ontoggle && !phone}
      <!-- A list's heading: its controls in one slot at least one button wide (with a mouse), so
           a heading's button ends at the same place with a ⋯ and without (a priority's group,
           Upcoming's days). -->
      <div
        class="flex shrink-0 items-center justify-end gap-1 pointer-fine:min-w-6"
        data-section-end
      >
        {@render ends()}
      </div>
    {:else}
      {@render ends()}
    {/if}
  {/if}
</div>

{#snippet ends()}
  <!-- Boards: + then ⋯ at the column's end; lists: ⋯ then +. -->
  {#if !ontoggle}{@render addButton()}{/if}
  {#if section && onrename}
    {#if phone}
      <!-- Phones: the app's bottom sheet (ws38nyWK). -->
      <!-- A list's: faint, the heading's quietest part (a board column's is its only menu) -->
      <Button
        variant={ontoggle ? 'quiet' : 'ghost'}
        size="icon-xs"
        aria-label={named(labels?.menu ?? m.section_menu(), label)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onclick={openSheet}
      >
        <Ellipsis class="size-section-mark" />
      </Button>
      {#if sheetBuilt}
        <MenuSheet
          bind:open={menuOpen}
          title={section.name || m.untitled()}
          testid="section-menu-sheet"
        >
          {@render menuItems('sheet')}
        </MenuSheet>
      {/if}
    {:else}
      <!-- (Built as the pointer or focus comes to it: one per section was in the tap that opened a
           list, U8iSXCDI.) -->
      <DropdownMenu.Late align="end">
        {#snippet button({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-xs"
            reveal="menu"
            aria-label={named(labels?.menu ?? m.section_menu(), label)}
          >
            <Ellipsis class="size-section-mark" />
          </Button>
        {/snippet}
        {@render menuItems('dropdown')}
      </DropdownMenu.Late>
    {/if}
  {/if}
  {#if ontoggle}{@render addButton()}{/if}
  {@render action?.()}
  {#if onopenlist}
    <Button
      variant="muted"
      size="icon-xs"
      aria-label={m.open_list({ name: label })}
      data-testid="group-open-list"
      onclick={onopenlist}
    >
      <ChevronRight class="size-section-mark" />
    </Button>
  {/if}
{/snippet}

<!-- (On a heading that folds, the heading's own name says it.) -->
{#snippet faint()}
  {#if hint}
    <span
      class="text-subtle-foreground min-w-0 shrink-[9] truncate text-sm font-normal"
      aria-hidden={ontoggle ? true : undefined}
      data-testid="group-hint">{hint}</span
    >
  {/if}
{/snippet}

{#snippet addButton()}
  {#if onadd}
    <Button
      variant="ghost"
      size="icon-xs"
      reveal="add"
      aria-label={labels?.add(label) ?? m.add_to_section({ name: label })}
      data-testid="section-add"
      onclick={onadd}
    >
      <Plus class="size-section-mark" />
    </Button>
  {/if}
{/snippet}
