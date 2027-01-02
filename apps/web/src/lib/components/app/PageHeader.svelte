<script lang="ts">
  import { PageTitleButton } from '#lib/components/ui/heading-button/index.js';
  import { Chip } from '#lib/components/ui/chip/index.js';
  import { ViewSwitch } from '#lib/components/ui/view-switch/index.js';
  import { slowed } from '#lib/animation-speed.js';
  import { untrack } from 'svelte';
  import { beforeChrome, measureGlide, uncover } from '#lib/chrome-motion.svelte.js';
  import { EASE, markGroupFold, MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { tip } from '#lib/tip.js';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Pencil from '@lucide/svelte/icons/pencil';
  import NotebookText from '@lucide/svelte/icons/notebook-text';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Plus from '@lucide/svelte/icons/plus';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import Repeat from '@lucide/svelte/icons/repeat';
  import { SectionIcon } from '#lib/section-icon.js';
  import TagIcon from '@lucide/svelte/icons/tag';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app.svelte.js';
  import { groupings, sortings } from '#lib/arrange.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { SplitButton } from '#lib/components/ui/split-button/index.js';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import { viewSheet } from '#lib/mobile-nav/menu.svelte.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { InlineField } from '#lib/components/ui/inline-field/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { tips } from '#lib/tips.svelte.js';
  import { FEW_WORDS } from '#lib/breakpoints.js';
  import { remPx } from '#lib/root-style.js';
  import { colorBg, colorHeading, colorText, VIEW_COLOURS } from '#lib/lists.js';
  import { listChrome } from '#lib/list-chrome.svelte.js';
  import { play, settle } from '#lib/motion/runtime/play.js';
  import { CURVES, REST, shut } from '#lib/motion/runtime/plan.js';
  import { shortName } from '#lib/section-outline.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { hasLink } from '#lib/view-link.js';
  import { VIEW_ICONS, viewSubtitles, viewTitles } from '#lib/workspace/views.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ColorSwatches from './ColorSwatches.svelte';
  import ListIcon from './ListIcon.svelte';
  import ListMenuItems from './ListMenuItems.svelte';
  import { menuParts, type MenuKind } from './menu-sheet/index.js';
  import ListDescription from './ListDescription.svelte';
  import ViewOptions from './ViewOptions.svelte';
  import HabitsViewOptions from './HabitsViewOptions.svelte';
  import HabitsLayers from './HabitsLayers.svelte';
  import RoutinesLegend from './RoutinesLegend.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import SheetDone from './SheetDone.svelte';
  import SidebarButton from './SidebarButton.svelte';
  import ListSheet from './list-sheet/ListSheet.svelte';
  import {
    HABITS_SWITCH_ICONS,
    HABITS_VIEWS,
    HABITS_VIEW_ICONS,
    habitsViewLabel,
  } from '#lib/habits.js';
  import { fontScale } from '#lib/font-scale.js';

  const { data, nav, model, shell, lists, filter, addBar, habits, board: boardUi } = getWorkspace();
  const { setConfig } = model;
  const TITLES = viewTitles();
  const SUBTITLES = viewSubtitles();

  const list = $derived(nav.list);
  const tag = $derived(nav.tag);
  const saved = $derived(nav.savedFilter);
  const current = $derived(nav.current);
  const board = $derived(nav.board);
  /** An area's board: its columns are its lists, no grouping or Completed */
  const areaBoard = $derived(board && list?.kind === 'area');
  const today = $derived(nav.today);
  const phone = $derived(shell.phone);
  const title = $derived(
    TITLES[current ?? ''] ??
      (tag ? tag : saved ? saved.name || m.untitled() : list ? list.name || m.untitled() : ''),
  );
  const { configurable, config, configKind, cardShows, boardCards } = $derived(model);

  /**
   * A list scrolled past its first section's heading: the section in view after the title, a menu
   * of them all to jump to, while the outline in the margin doesn't name it (listChrome;
   * B6UPcQs4). Not on phones: their header shows the list's title alone, always (gJnCcgLc; the
   * bar's quick switcher jumps between sections there).
   */
  const here = $derived(
    !phone && list && !board && listChrome.form !== 'names' && listChrome.past
      ? listChrome.sections.find((s) => s.id === listChrome.current)
      : undefined,
  );
  /**
   * Phones: the section under the pill, in a row of its own that grows the pill down (C3b,
   * 3KkysFsI): its name and ▾, a menu of them all to jump to.
   * The row is there while the list has sections, shown while one is under the pill.
   */
  const phoneSections = $derived(
    phone && !!list && !board && listChrome.sections.length > 0 && !!listChrome.jump,
  );
  const phoneHere = $derived(
    phoneSections && listChrome.past
      ? listChrome.sections.find((s) => s.id === listChrome.current)
      : undefined,
  );
  /** The last section shown: the row keeps its name while it folds away. */
  let phoneKept = $state<{ id: string; name: string }>();
  $effect(() => {
    if (phoneHere) phoneKept = phoneHere;
  });
  let sectionRow = $state<HTMLElement>();
  let rowShown = false;
  let rowList: string | undefined;
  // Uncovered from the pill's edge down as a section comes under it, covered back up as none is
  // (one clip on the row; nothing is laid out per frame: docs/motion.md).
  $effect(() => {
    const on = !!phoneHere;
    const el = sectionRow;
    if (!el) {
      rowShown = false;
      return;
    }
    // (Another list: its own section at once, not the last one's folding away under its title.)
    const switched = rowList !== list?.id;
    rowList = list?.id;
    if (on === rowShown && !switched) return;
    rowShown = on;
    untrack(() => {
      if (switched) phoneKept = phoneHere;
      el.toggleAttribute('data-on', true);
      if (switched || reducedMotion()) {
        // (Cleared of what a leave held, so a row switched on without motion is seen.)
        settle(el);
        el.toggleAttribute('data-on', on);
        return;
      }
      const closed = {
        ...REST,
        opacity: 0,
        clip: { top: 0, right: 0, bottom: shut(el.offsetHeight), left: 0, r: 0 },
      };
      const p = play(el, {
        key: 'island-section',
        kind: on ? 'enter' : 'leave',
        from: on ? closed : REST,
        to: on ? REST : closed,
        duration: MOTION.move,
        delay: 0,
        curve: CURVES.inOut,
      });
      if (!on)
        p.finished.then(
          () => {
            if (!rowShown) el.removeAttribute('data-on');
          },
          () => {},
        );
    });
  });
  /** What a screen reader hears once the section under the pill settles (not every one passed). */
  let sectionSaid = $state('');
  $effect(() => {
    const name = phoneHere?.name;
    const id = setTimeout(() => (sectionSaid = name ? m.island_section({ name }) : ''), 600);
    return () => clearTimeout(id);
  });
  const sectionColour = $derived((list?.color && colorHeading(list.color)) || 'text-foreground');
  /** A list's or a view's filter chips out of sight while anything is chosen: what's chosen,
   *  here. (Views have their chips in the scroller too since the islands, BOuZt1bm.) */
  const doneShown = $derived((!!list || !!model.viewDone) && !board && model.doneMode !== 'off');
  const chosen = $derived(
    !board &&
      listChrome.chipsAway &&
      (filter.tags.length > 0 ||
        filter.excludedTags.length > 0 ||
        filter.assignees.size > 0 ||
        filter.hiddenKinds.size > 0 ||
        doneShown),
  );
  function stopDone() {
    markGroupFold();
    model.doneMode = 'off';
  }

  /** From a menu: the field opens now, and gets the focus once the menu has given it back. */
  function openFilter() {
    filter.open();
    setTimeout(() => filter.focus?.(), slowed(200));
  }

  /**
   * The filter field coming or going, what's beside it (the
   * header's buttons) or below it (phones: the view) takes its new place at once and glides
   * there; the field is uncovered from its edge.
   */
  let header = $state<HTMLElement>();
  let glide: ReturnType<typeof measureGlide> | null = null;
  /** What moves when the field comes or goes: the header's other parts, and what's below it */
  function besideField(h: HTMLElement) {
    const below = [];
    // (What's after it in what's above the list, ListColumn's data-page-top, and after that.)
    const after = (el: Element | null) => {
      const all: Element[] = [];
      for (let s = el?.nextElementSibling; s; s = s.nextElementSibling) all.push(s);
      return all;
    };
    const top = h.closest('[data-page-top]');
    for (const el of [...after(h), ...(top ? after(top) : [])])
      // The view's own parts, not the view: a transform on it would carry its fixed bars along.
      if (el.tagName === 'MAIN')
        below.push(
          ...[...el.children]
            .filter((c) => !['fixed', 'absolute'].includes(getComputedStyle(c).position))
            // Under the glass header (lib/glass.ts) the scroller stays put and its padding
            // makes the room: what's in it moves.
            .flatMap((c) => (c.hasAttribute('data-glass-scroller') ? [...c.children] : [c])),
        );
      else below.push(el);
    return [...h.children].filter((c) => !c.hasAttribute('data-filter-field')).concat(below);
  }
  $effect(() =>
    beforeChrome('filter', () => (glide = header ? measureGlide(besideField(header)) : null)),
  );
  $effect(() => {
    void (filter.query !== null);
    const play = glide;
    glide = null;
    if (play && !reducedMotion()) untrack(() => play({ duration: MOTION.move, easing: EASE.out }));
  });
  const fieldIn = (node: Element) => uncover(node, { from: phone ? 'top' : 'right' });
  const fieldOut = (node: Element) => uncover(node, { out: true, from: phone ? 'top' : 'right' });

  /** The + menu's item opened something that takes the focus (not the + again) */
  let added = false;
  /** A menu closing: what its item opened (a card, a section's name, the habit editor, the view's sheet) keeps the focus. */
  function keepFocus(e: Event) {
    if (added) e.preventDefault();
    added = false;
  }
  /** Phones: a tag's colour picker (its icon by the heading) */
  let tagColourOpen = $state(false);
  const moreLabel = $derived(
    list ? m.list_menu() : tag ? m.tag_menu() : saved ? m.filter_menu() : m.more(),
  );
  /** Phones: ⋯ opens the list's (tag's, saved filter's) own sheet; its view is the bar's View */
  let listSheetOpen = $state(false);
  /**
   * Where something can be added from the header (+ on desktop, Add in ⋯ on phones). Not during
   * a new device's first sync: the view is its status then (FirstSync).
   */
  const adds = $derived(
    !(app.firstSync && !app.syncedOnce) &&
      ![
        'updates',
        'activity',
        'drafts',
        'completed',
        'wontdo',
        'habits',
        'calendar',
        'reminders',
        'archive',
        'trash',
      ].includes(current ?? ''),
  );

  /** The Routines page beside its details panel: too narrow for its title and a view switch with
   * icons (the window's width alone doesn't tell) */
  const SWITCH_ICONS_REM = 42;
  const switchTight = $derived(
    shell.cardShown && shell.paneWidth - shell.detailWidth < SWITCH_ICONS_REM * remPx(),
  );

  /** Anything behind the + Task button's arrow: the Notes view adds notes alone */
  const addsMore = $derived(current !== 'notes' || lists.addsSection);
  /**
   * The pane too narrow for "+ Task" in words without cutting the title for it: a plain + there. In
   * rem: what stands beside the title, and about a title's letter; a long title is cut anyway.
   */
  const ADD_WORDS_REM = { beside: 18, letter: 0.85, most: 44, filter: 13.25 };
  const addTight = $derived(
    shell.paneWidth - (shell.cardShown ? shell.detailWidth : 0) <
      (Math.min(ADD_WORDS_REM.beside + ADD_WORDS_REM.letter * title.length, ADD_WORDS_REM.most) +
        (filter.available && filter.query !== null ? ADD_WORDS_REM.filter : 0)) *
        remPx(),
  );
  /** What one click on + Task adds: a note where there are only notes */
  function addMain() {
    if (nav.notesOnly) return addBar.addFromHeader('note');
    tips.slow('add-key');
    // Phones: as the bottom bar's + (the quick-add sheet, or a card with Inline).
    if (phone && shell.phoneAdd) shell.phoneAdd();
    else addBar.addFromHeader();
  }

  /** New habit, set to go into the list shown (if it can have habits) */
  const newHabit = () => habits.create(list?.id);

  /** Phones: the title's font, in px, from where it starts down to where it truncates instead (5SmQWt3w) */
  const TITLE_PX = { max: 24, min: 20 };
  /**
   * Phones: a title too long for its room gets smaller, down to `TITLE_PX.min`, before it's cut
   * with an ellipsis ("Weekend trip" fits whole instead of "Weeke…"). Measured again when the
   * room changes (turned, the filter field) and when the title does (`key` is only for that).
   */
  function fitTitle(key: string) {
    void key;
    return (h1: HTMLElement) => {
      const row = h1.parentElement ?? h1;
      const fit = () => {
        h1.style.fontSize = '';
        const { scrollWidth, clientWidth } = h1;
        if (scrollWidth > clientWidth) {
          // (Sizes as shown: the phone's font size zooms a px size by fontScale(), kit.css.)
          const shown = parseFloat(getComputedStyle(h1).fontSize);
          // (Large text on a phone: down to the text's own size, or two letters were left of it.)
          const least = matchMedia(FEW_WORDS).matches
            ? remPx()
            : (shown * TITLE_PX.min) / TITLE_PX.max;
          const px = Math.max(least, Math.floor((shown * clientWidth) / scrollWidth));
          h1.style.fontSize = `${px / fontScale()}px`;
        }
      };
      // Not at once: the observer's first answer comes in the first frame, after its layout and
      // before it's drawn. Read here, in the tap, it laid out the whole new page (~100 ms of a
      // phone's list switch at 4× CPU), which the tap's later changes then laid out again
      // (6qxV6akX; docs/development.md#a-tap-does-only-its-first-frame).
      const ro = new ResizeObserver(fit);
      ro.observe(row);
      return () => {
        ro.disconnect();
        h1.style.fontSize = '';
      };
    };
  }

  function focusOn(input: HTMLInputElement) {
    filter.focus = () => input.focus();
    input.focus();
    return () => (filter.focus = undefined);
  }
</script>

<!-- `rest`: behind the split button's arrow, without what its main half adds -->
{#snippet addItems(kind: MenuKind, rest = false)}
  {@const P = menuParts(kind)}
  <!-- (A notebook and the Notes view make only notes: 1Gbh2nbZ.) -->
  {#if !nav.notesOnly && !rest}<P.Item
      data-testid="header-add-task"
      onSelect={() => {
        added = true;
        addMain();
      }}
    >
      <SquareCheck />{m.add_kind_task()}
      <P.Shortcut>T</P.Shortcut>
    </P.Item>{/if}
  {#if !(nav.notesOnly && rest)}<P.Item
      data-testid="header-add-note"
      onSelect={() => {
        added = true;
        addBar.addFromHeader('note');
      }}
    >
      <StickyNote />{m.add_kind_note()}
      <P.Shortcut>N</P.Shortcut>
    </P.Item>{/if}
  <!-- (The Notes view adds notes alone, GiCPzQ4c; a notebook can still hold routines.) -->
  {#if current !== 'notes'}<P.Item
      data-testid="header-add-habit"
      onSelect={() => {
        added = true;
        newHabit();
      }}
    >
      <Repeat />{m.add_kind_habit()}
      <P.Shortcut>H</P.Shortcut>
    </P.Item>{/if}
  {#if lists.addsSection}
    <P.Separator />
    <P.Item
      data-testid="header-add-section"
      onSelect={() => {
        added = true;
        void lists.addSection();
      }}
    >
      <SectionIcon />{m.add_kind_section()}
      <P.Shortcut>S</P.Shortcut>
    </P.Item>
  {/if}
{/snippet}

{#snippet tagItems(kind: MenuKind)}
  {@const P = menuParts(kind)}
  <P.Item onSelect={openFilter} data-testid="menu-filter">
    <ListFilter />
    {m.filter_tasks()}
    <P.Shortcut>F</P.Shortcut>
  </P.Item>
  <P.Separator />
  <P.Item onSelect={() => (lists.renamingTag = tag)} data-testid="tag-rename-item">
    <Pencil />
    {m.rename_tag()}
  </P.Item>
  <P.Item variant="destructive" onSelect={() => void lists.removeTag(tag!)}>
    <X />
    {m.delete_tag()}
  </P.Item>
{/snippet}

{#snippet savedItems(kind: MenuKind)}
  {@const P = menuParts(kind)}
  <P.Item onSelect={openFilter} data-testid="menu-filter">
    <ListFilter />
    {m.filter_tasks()}
    <P.Shortcut>F</P.Shortcut>
  </P.Item>
  <P.Separator />
  <P.Item onSelect={() => (lists.editingFilter = saved)}>
    <Pencil />
    {m.action_edit()}
  </P.Item>
  <!-- Its description, as a list's menu has it (GiCPzQ4c) -->
  <P.Item
    onSelect={() => setTimeout(() => shell.focusListDescription?.(), slowed(200))}
    data-testid="filter-description-item"
  >
    <NotebookText />
    {saved?.description ? m.list_notes_edit() : m.list_notes_add()}
  </P.Item>
  <P.Item variant="destructive" onSelect={() => void lists.deleteFilter(saved!)}>
    <Trash2 />
    {m.action_delete()}
  </P.Item>
{/snippet}

{#snippet listItems(list: NonNullable<typeof nav.list>, kind: MenuKind)}
  <ListMenuItems
    {list}
    menu={kind}
    onedit={(l) => (lists.editing = l)}
    ondelete={lists.trashList}
    onfilter={openFilter}
    // After the menu has closed and given the focus back to its button.
    onnotes={() => setTimeout(() => shell.focusListDescription?.(), slowed(200))}
    onshare={(l) => (lists.sharing = l)}
    lists={data.view.lists.filter((l) => !l.inbox)}
    onarchive={lists.archiveList}
  />
{/snippet}

{#snippet sectionButton(at: { id: string; name: string }, props: Record<string, unknown>)}
  <PageTitleButton
    {...props}
    look="section"
    aria-label={m.sections_nav()}
    data-testid="header-section"
  >
    <ChevronRight class="size-4 shrink-0" aria-hidden="true" />
    <span class={['truncate font-medium', sectionColour]}>{shortName(at.name || m.untitled())}</span
    >
    <ChevronDown class="size-3.5 shrink-0 self-center" aria-hidden="true" />
  </PageTitleButton>
{/snippet}

{#snippet sectionItems(at: { id: string; name: string })}
  {#each listChrome.sections as s (s.id)}
    <!-- A long name cut, the whole in the section's own heading. -->
    <DropdownMenu.Item
      current={s.id === at.id}
      class={[s.id === at.id && sectionColour]}
      aria-current={s.id === at.id || undefined}
      onSelect={() => listChrome.jump?.(s.id)}
    >
      {shortName(s.name || m.untitled())}
    </DropdownMenu.Item>
  {/each}
{/snippet}

{#snippet phoneSectionMenu(at: { id: string; name: string })}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="sm"
          class="max-w-full min-w-0 justify-start gap-1"
          aria-label={`${m.island_section({ name: shortName(at.name || m.untitled()) })}, ${m.sections_nav()}`}
          data-testid="island-section"
        >
          <span class={['truncate font-semibold', sectionColour]}
            >{shortName(at.name || m.untitled())}</span
          >
          <ChevronDown class="size-3.5 shrink-0" aria-hidden="true" />
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      align="start"
      sideOffset={4}
      class="min-w-44"
      data-testid="island-section-menu"
    >
      {@render sectionItems(at)}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#snippet sectionMenu(at: { id: string; name: string })}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        {@render sectionButton(at, props)}
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content
      align="start"
      sideOffset={4}
      class="min-w-44"
      data-testid="header-section-menu"
    >
      {@render sectionItems(at)}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#snippet chosenFilters()}
  <div
    class="flex min-w-0 shrink items-center gap-1 overflow-hidden px-0.5 py-1"
    role="group"
    aria-label={m.tag_filter()}
    data-testid="header-filters"
  >
    {#if phone}
      <!-- One for all: the title keeps its room. -->
      <Chip
        look="token"
        touch={phone}
        aria-label={m.filter_reset()}
        onclick={() => {
          filter.clearTags();
          if (doneShown) stopDone();
        }}
      >
        <ListFilter class="size-3.5" aria-hidden="true" />
        <span class="tabular-nums"
          >{filter.tags.length +
            filter.excludedTags.length +
            filter.assignees.size +
            (filter.hiddenKinds.size ? 1 : 0) +
            (doneShown ? 1 : 0)}</span
        >
        <X class="text-muted-foreground size-3.5" aria-hidden="true" />
      </Chip>
    {:else}
      {#if doneShown}
        <Chip
          look="token"
          touch={phone}
          aria-label={m.filter_remove({ name: m.view_completed() })}
          onclick={stopDone}
        >
          {m.view_completed()}<X class="text-muted-foreground size-3" aria-hidden="true" />
        </Chip>
      {/if}
      {#if filter.hiddenKinds.size}
        <Chip
          look="token"
          touch={phone}
          aria-label={m.filter_remove({ name: m.filter_types() })}
          data-testid="header-filter-kinds"
          onclick={() => {
            markGroupFold();
            filter.hiddenKinds.clear();
          }}
        >
          {m.filter_types()}<X class="text-muted-foreground size-3" aria-hidden="true" />
        </Chip>
      {/if}
      {#if filter.assignees.size}
        <Chip
          look="token"
          touch={phone}
          aria-label={m.filter_remove({ name: m.filter_assigned() })}
          onclick={() => {
            markGroupFold();
            filter.assignees.clear();
          }}
        >
          {m.filter_assigned()}<X class="text-muted-foreground size-3" aria-hidden="true" />
        </Chip>
      {/if}
      {#each filter.tags as t (t)}
        <Chip
          look="token"
          touch={phone}
          aria-label={m.filter_remove({ name: t })}
          data-testid="header-filter-tag"
          onclick={() => filter.toggleTag(t)}
        >
          <span class="size-1.5 shrink-0 rounded-full {colorBg(app.tagColor(t))}" aria-hidden="true"
          ></span>{t}<X class="text-muted-foreground size-3" aria-hidden="true" />
        </Chip>
      {/each}
      {#each filter.excludedTags as t (t)}
        <Chip
          look="token"
          touch={phone}
          aria-label={m.filter_remove({ name: m.filter_not({ name: t }) })}
          data-testid="header-filter-tag-out"
          onclick={() => {
            markGroupFold();
            filter.setTagPick(t, undefined);
          }}
        >
          <span class="size-1.5 shrink-0 rounded-full {colorBg(app.tagColor(t))}" aria-hidden="true"
          ></span><span class="line-through">{t}</span><X
            class="text-muted-foreground size-3"
            aria-hidden="true"
          />
        </Chip>
      {/each}
    {/if}
  </div>
{/snippet}

<!-- Desktop: a big title above the list, no hairline; the lists are in the column beside it. -->
<header
  bind:this={header}
  class={[
    'group/header relative flex shrink-0 flex-wrap items-center gap-x-1 px-2 pt-3 max-sm:ps-4 md:ps-view-bar-start md:pe-view-bar-end-room md:pt-8',
    // A list's description comes right under its title, like a subtitle (it starts its tasks); a
    // board's has its filters close below it.
    list && !board ? 'pb-0.5' : list && board ? 'pb-1' : 'pb-2 md:pb-3',
  ]}
>
  <SidebarButton />
  <!-- The icon beside the heading, not in it: an emoji would become part of its text. It takes
       the room, so the buttons sit at the right: on a list at its column's edge, on a desktop
       board at the pane's (9iXwWru1). Phones: the row is the bar's height whatever the pointer, so
       the title doesn't move the list's top off a whole pixel (layout.spec "whole pixels at rest", YizmQ0qO). -->
  <div
    class={[
      'flex min-w-0 flex-1 gap-2',
      phone ? 'min-h-11 items-center' : 'items-start',
      // Large text on a phone: beside its three buttons one letter was left of the title.
      current === 'habits' && 'max-xs:basis-full',
    ]}
  >
    <!-- (Large text on a phone, max-xs: the name gets its room.) -->
    <span class="flex h-8 shrink-0 items-center empty:hidden max-xs:hidden">
      {#if list}
        <!-- The Inbox in its blue, as in the sidebar (mIJg0EZv). -->
        <ListIcon {list} class={list.inbox && !list.color ? 'size-6 text-inbox' : 'size-6'} />
      {:else if tag}
        {#snippet swatches(tag: string, titled = false)}
          <ColorSwatches
            id="tag-colour"
            label={m.tag_colour()}
            {titled}
            value={app.tagColorPicked(tag)}
            auto={app.tagColor(tag)}
            onchange={(c) => app.setTagColor(tag, c)}
          />
        {/snippet}
        {#snippet colourButton(props: Record<string, unknown>)}
          <PageTitleButton
            {...props}
            look="icon"
            aria-label={m.tag_colour()}
            data-testid="tag-colour"
          >
            <TagIcon class="size-6 {colorText(app.tagColor(tag!))}" />
          </PageTitleButton>
        {/snippet}
        {#if phone}
          <!-- Phones: the app's bottom sheet (Vs2rG8qZ). -->
          {@render colourButton({
            'aria-haspopup': 'dialog',
            'aria-expanded': tagColourOpen,
            onclick: () => (tagColourOpen = true),
          })}
          <SheetMenu
            bind:open={tagColourOpen}
            title={m.tag_colour()}
            testid="tag-colour-sheet"
            sheet
          >
            {#snippet action()}<SheetDone onclick={() => (tagColourOpen = false)} />{/snippet}
            <div class="px-3 pb-1">{@render swatches(tag, true)}</div>
          </SheetMenu>
        {:else}
          <Popover.Root>
            <Popover.Trigger>
              {#snippet child({ props })}
                {@render colourButton(props)}
              {/snippet}
            </Popover.Trigger>
            <Popover.Content align="start" class="w-auto max-w-80">
              {@render swatches(tag)}
            </Popover.Content>
          </Popover.Root>
        {/if}
      {:else if saved}
        <ListIcon
          list={{ icon: saved.icon ?? 'lucide:list-filter', color: null, inbox: false }}
          class="size-6"
        />
      {:else if VIEW_ICONS[current ?? '']}
        {@const Icon = VIEW_ICONS[current ?? '']!}
        <Icon class="size-6 shrink-0 {VIEW_COLOURS[current ?? ''] ?? 'text-muted-foreground'}" />
      {/if}
    </span>
    <div class={['label-cap flex min-w-0 flex-1 gap-1', phone ? 'items-baseline' : 'items-center']}>
      <h1
        class="min-w-0 truncate text-2xl font-title title-xl"
        data-page-title
        title={phone ? undefined : title}
        {@attach phone ? fitTitle(title) : undefined}
      >
        {title}
      </h1>
      {#if list && hasLink(list.id)}
        <!-- Anyone with its read-only link can view it (1i6f9mqd) -->
        <Link2
          class="size-4 shrink-0 {(list.color && colorHeading(list.color)) || 'text-primary-text'}"
          role="img"
          aria-label={m.sharelink_mark()}
          {...tip(m.sharelink_mark())}
          data-testid="list-link-mark"
        />
      {/if}
      {#if here}{@render sectionMenu(here)}{/if}
    </div>
  </div>
  {#if phoneSections}
    <!-- Phones: the section under the pill, the pill grown down round it (islands.css). -->
    <div bind:this={sectionRow} data-islands-section>
      <div data-islands-section-surface aria-hidden="true"></div>
      <div data-islands-section-row>
        {#if phoneHere ?? phoneKept}{@render phoneSectionMenu((phoneHere ?? phoneKept)!)}{/if}
      </div>
      <span class="sr-only" aria-live="polite" data-testid="island-section-said">{sectionSaid}</span
      >
    </div>
  {/if}
  {#if chosen}{@render chosenFilters()}{/if}
  {#if adds && !phone}
    <!-- What to add (ZNVk2Z9r, 2JC2PLrP): one click a task, in a place of notes a note (a board: in
         its first column; a list: its card at the top; other views: a card at their top, Today's
         for today); behind the arrow a note, a habit, and in a list by section or a board of
         sections a new section at its end (H1Rbjg8x). Too narrow for the words beside the title:
         a + with all of them. Phones have it in ⋯ (5SmQWt3w). -->
    <DropdownMenu.Root>
      <div class="flex shrink-0">
        {#if !addTight}<SplitButton
            part={addsMore ? 'main' : 'whole'}
            aria-label={nav.notesOnly ? m.new_note() : m.new_task()}
            {...tip(nav.notesOnly ? m.new_note() : m.new_task(), nav.notesOnly ? 'N' : 'T')}
            data-testid="header-add"
            data-keeps-card={addBar.newCard ? undefined : ''}
            onclick={addMain}
          >
            <Plus />{nav.notesOnly ? m.add_kind_note() : m.add_kind_task()}
          </SplitButton>{/if}
        {#if addTight || addsMore}<DropdownMenu.Trigger>
            {#snippet child({ props })}
              {#if addTight}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label={m.header_add()}
                  {...tip(m.header_add())}
                  data-testid="header-add"
                >
                  <Plus />
                </Button>{:else}<SplitButton
                  part="more"
                  {...props}
                  aria-label={m.header_add_more()}
                  {...tip(m.header_add_more())}
                  data-testid="header-add-more"
                >
                  <ChevronDown />
                </SplitButton>{/if}
            {/snippet}
          </DropdownMenu.Trigger>{/if}
      </div>
      <DropdownMenu.Content align="end" class="min-w-44" onCloseAutoFocus={keepFocus}>
        {@render addItems('dropdown', !addTight)}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
  {#if configurable && !phone}
    <!-- (Phones: the bar's View, ViewCardOptions.) -->
    <ViewOptions
      config={model.boardGroup ? { ...config, group: model.boardGroup } : config}
      groups={areaBoard
        ? []
        : groupings(list ? (board ? 'board' : 'list') : board ? 'smart-board' : configKind)}
      sorts={sortings(list ? 'list' : configKind)}
      onconfig={setConfig}
      layout={nav.preset ?? nav.layout}
      onlayout={(l) => (nav.preset ? nav.choosePreset(l) : l !== 'notebook' && nav.chooseLayout(l))}
      notebookOption={!!nav.preset}
      boardDetails={board ? prefs.boardDetails.current : null}
      onboarddetails={(v) => (prefs.boardDetails.current = v)}
      boardDone={board && !areaBoard && list ? (config.done ?? 'column') : null}
      onboarddone={(done) => {
        setConfig({ done });
        // (Hidden: the Completed column goes, as its chip turns off, Nd78SGCk.)
        if (done === 'hidden') model.doneOpen.current = false;
      }}
      cardShows={board ? cardShows : null}
      oncardshows={(card) => setConfig({ card })}
      boardCards={board ? boardCards : null}
      onboardcards={(cards) => setConfig({ cards })}
      titleLines={config.lines ?? 2}
      ontitlelines={(lines) => setConfig({ lines })}
      description={!!config.notes}
      ondescription={current === 'notes' ? undefined : (notes) => setConfig({ notes })}
      overdue={current === 'today' && !board ? (config.overdue ?? 'default') : null}
      onoverdue={(o) => setConfig({ overdue: o === 'default' ? undefined : o })}
      taskDetails={!board && !nav.bookLayout ? prefs.taskDetails.current : null}
      width={!board && !nav.bookLayout ? model.width : null}
      onwidth={model.setWidth}
      align={!board && !nav.bookLayout ? model.align : null}
      onalign={model.setAlign}
      columnWidth={board ? boardUi.columnWidth : null}
      oncolumnwidth={boardUi.setColumnWidth}
      defaults={list
        ? { changed: model.changed, onreset: model.resetLook, onuse: model.useForNewLists }
        : null}
      ontaskdetails={(v) => {
        shell.expandedId = null;
        prefs.taskDetails.current = v;
      }}
    />
  {/if}
  {#if phone && current === 'habits'}<RoutinesLegend phone /><HabitsLayers />{/if}
  {#if phone && (configurable || current === 'habits')}
    <!-- View beside ⋯ as on the desktop; it opens the View sheet
         (ViewSheet): how the list is shown (ViewCardOptions), in Habits its
         views (Week, Month…). -->
    <Button
      variant="ghost"
      size="icon-bar-lg"
      ink
      aria-label={m.view_options()}
      aria-haspopup="dialog"
      data-testid="view-options"
      aria-expanded={viewSheet.open}
      onclick={() => (viewSheet.open = true)}
    >
      <Settings2 />
    </Button>
  {/if}
  {#if phone}
    <!-- Phones: ⋮ (vertical dots, as phones draw "more") is everything about the list itself, as
         a sheet with each row's state (ListSheet): Add, then the list's (tag's, saved filter's)
         own items. How it's shown is the bar's View. -->
    {#if adds || tag || saved || list}
      <Button
        variant="ghost"
        size="icon-bar-lg"
        ink
        class="relative"
        aria-label={moreLabel}
        aria-haspopup="menu"
        aria-expanded={listSheetOpen}
        data-testid={tag ? 'tag-menu' : saved ? 'filter-header-menu' : 'header-more'}
        data-header-more
        onclick={() => (listSheetOpen = true)}
      >
        <EllipsisVertical />
      </Button>
      <ListSheet bind:open={listSheetOpen} title={title || moreLabel} {adds} />
    {/if}
  {:else}
    {#if tag}
      <!-- A tag's menu (it has no place in the sidebar): its colour is on the icon. -->
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.tag_menu()}
              data-testid="tag-menu"
              {...props}
            >
              <Ellipsis />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-max">
          {@render tagItems('dropdown')}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
    {#if saved}
      <!-- A saved filter's menu (the sidebar's ⋯ has the same, but for its description: that's
         written here, in sight). -->
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.filter_menu()}
              data-testid="filter-header-menu"
              {...props}
            >
              <Ellipsis />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-max">
          {@render savedItems('dropdown')}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
    {#if list}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button variant="ghost" size="icon-sm" aria-label={m.list_menu()} {...props}>
              <Ellipsis />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {@render listItems(list, 'dropdown')}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
  {/if}
  <!-- The page filter (F, or in ⋯): hides the tasks that don't match as you type; Escape, × or
       emptying it ends it. -->
  {#if filter.available && filter.query !== null}
    <div
      in:fieldIn
      out:fieldOut
      data-filter-field
      data-probe="filter-field"
      class="border-input focus-within:ring-ring/50 ms-1 flex h-8 w-52 items-center gap-1.5 rounded-md border ps-2 focus-within:ring-2 max-sm:order-last max-sm:mt-1 max-sm:w-full"
    >
      <ListFilter class="text-muted-foreground size-4 shrink-0" />
      <InlineField
        placeholder={m.filter_tasks()}
        aria-label={m.filter_tasks()}
        data-testid="filter-input"
        bind:value={filter.query}
        oninput={(e) => {
          // Emptied after typing: it goes away.
          if (!e.currentTarget.value) filter.close();
        }}
        {@attach focusOn}
        onkeydown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            filter.close();
          } else if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={m.filter_close()}
        data-testid="filter-close"
        onclick={filter.close}
      >
        <X />
      </Button>
    </div>
  {/if}
  {#if current === 'habits' && !phone}
    <!-- The history's view in sight, then as a list's: + (a habit
         here) and View options. Phones: the bar's + and View. -->
    <!-- The page's views (ViewSwitch), icons beside the labels as the tool switcher has them;
         `HABITS_SWITCH_ICONS` off: the labels alone. Narrower windows, and a list the details
         panel leaves too little room: the labels alone, the title keeping its room. -->
    {#if habits.keys.length}<ViewSwitch
        class="mr-1"
        value={shell.habitsMode}
        choices={HABITS_VIEWS.desktop.map((v) => ({
          value: v,
          label: habitsViewLabel(v),
          icon: HABITS_SWITCH_ICONS ? HABITS_VIEW_ICONS[v] : undefined,
          iconClass: switchTight ? 'hidden' : 'max-xl:hidden',
        }))}
        label={m.habits_view()}
        testid="habits-view-switch"
        onpick={(v) => shell.setHabitsMode(v)}
      />{/if}
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={m.habit_new()}
      {...tip(m.habit_new())}
      data-testid="habits-add"
      onclick={() => habits.create(habits.pageList)}
    >
      <Plus />
    </Button>
    <RoutinesLegend />
    <HabitsViewOptions
      width={model.width}
      onwidth={model.setWidth}
      table={shell.habitsMode === 'table'}
    />
  {/if}
  {#if current === 'trash' && (lists.trash.trashedLists.some(lists.ownsList) || lists.trash.trashedTasks.some(lists.canPurgeTask))}
    <Button variant="ghost" size="sm" onclick={lists.emptyTrash}>{m.empty_trash()}</Button>
  {/if}
  {#if current === 'today'}
    <!-- Which day it is, as in a diary: under the title, on its own line, so the title stays on
         one line with the buttons. Starts where the title does: past the icon (1.5rem + the
         0.5rem gap), and past the sidebar's button where there is one (SidebarButton: 640–767
         px; on phones the line was shifted by its width, nBrV7WgH). -->
    <p
      class="text-muted-foreground -mt-2 basis-full ps-8 text-xs max-xs:ps-0 sm:max-md:ps-16 md:-mt-1"
      data-testid="today-date"
    >
      {new Date(`${today}T12:00`).toLocaleDateString(intlLocale(), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      })}
    </p>
  {/if}
  {#if !list && !tag && !saved && SUBTITLES[current ?? '']}
    <!-- What the page is, as a list's description is for a list: under the title, like Today's date. -->
    <p
      class="text-muted-foreground -mt-2 basis-full ps-8 text-xs max-xs:ps-0 sm:max-md:ps-16 md:-mt-1"
      data-testid="view-subtitle"
    >
      {SUBTITLES[current ?? '']}
    </p>
  {/if}
  {#if (list || saved) && board}
    <!-- A board has no page scroll, so its description stays here under the title; other lists
         (and saved filters) scroll it away with their tasks (ListDescription at the top of
         ListView, SmartView). -->
    <div class="basis-full max-sm:ps-3">
      <ListDescription list={list ?? undefined} filter={saved ?? undefined} />
    </div>
  {/if}
</header>
