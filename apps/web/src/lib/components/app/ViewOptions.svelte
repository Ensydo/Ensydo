<script lang="ts">
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import type { Component } from 'svelte';
  import type { ListAlign, ListWidth } from '#lib/appearance.js';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import ListIcon from '@lucide/svelte/icons/list';
  import Kanban from '@lucide/svelte/icons/square-kanban';
  import NotebookPen from '@lucide/svelte/icons/notebook-pen';
  import GalleryVertical from '@lucide/svelte/icons/gallery-vertical';
  import { SectionIcon } from '#lib/section-icon.js';
  import Minus from '@lucide/svelte/icons/minus';
  import Calendar from '@lucide/svelte/icons/calendar';
  import CalendarClock from '@lucide/svelte/icons/calendar-clock';
  import Flag from '@lucide/svelte/icons/flag';
  import Tag from '@lucide/svelte/icons/tag';
  import FolderTree from '@lucide/svelte/icons/folder-tree';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import ArrowDownAZ from '@lucide/svelte/icons/arrow-down-a-z';
  import History from '@lucide/svelte/icons/history';
  import ArrowUpNarrowWide from '@lucide/svelte/icons/arrow-up-narrow-wide';
  import ArrowDownWideNarrow from '@lucide/svelte/icons/arrow-down-wide-narrow';
  import AppWindow from '@lucide/svelte/icons/app-window';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Rows2 from '@lucide/svelte/icons/rows-2';
  import PanelBottom from '@lucide/svelte/icons/panel-bottom';
  import Columns2 from '@lucide/svelte/icons/columns-2';
  import UsersRound from '@lucide/svelte/icons/users-round';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import AlignLeft from '@lucide/svelte/icons/align-left';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Slider } from '#lib/components/ui/slider/index.js';
  import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from '#lib/board-column-width.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import {
    groupingLabel,
    SORTINGS,
    sortingLabel,
    directionLabel,
    type Grouping,
    type Sorting,
    type ViewConfig,
  } from '#lib/arrange.js';
  import { cn } from '#lib/utils.js';

  /**
   * How a view shows its tasks, in one place (menu A of l5egLrdw): the layout
   * (lists: List or Board, with their keys), where tasks open (this device's, for all lists), Sort
   * (with its direction once it isn't Manual), Group and Width (desktop lists), then More: the
   * column's alignment (desktop lists), title lines, the description and the rarer choices. A
   * list's menu ends with how it stands against your defaults. A popover on desktop; on phones the View sheet (`inline`).
   */
  let {
    config,
    groups,
    sorts = SORTINGS,
    onconfig,
    layout = null,
    onlayout,
    notebookOption = false,
    boardDetails = null,
    onboarddetails,
    taskDetails = null,
    ontaskdetails,
    width = null,
    onwidth,
    align = null,
    onalign,
    columnWidth = null,
    oncolumnwidth,
    phoneDetails = null,
    onphonedetails,
    boardDone = null,
    onboarddone,
    cardShows = null,
    oncardshows,
    boardCards = null,
    onboardcards,
    titleLines = 2,
    ontitlelines,
    description = false,
    ondescription,
    overdue = null,
    onoverdue,
    defaults = null,
    open = $bindable(false),
    inline = false,
    keys = true,
    part,
  }: {
    config: ViewConfig;
    /** The groupings this view offers (a board's are its columns) */
    groups: Grouping[];
    /** The sortings this view offers (the Notes view's are fewer: `sortings`) */
    sorts?: Sorting[];
    onconfig: (changes: Partial<ViewConfig>) => void;
    /** A list's layout (or its preset, with `notebookOption`); null for views that aren't a list */
    layout?: 'list' | 'board' | 'notebook' | null;
    onlayout?: (layout: 'list' | 'board' | 'notebook') => void;
    /** (1Gbh2nbZ) The layout is a preset, List, Board or Notebook */
    notebookOption?: boolean;
    /** Where a board's task opens (per device); null when not offered */
    boardDetails?: 'column' | 'card' | 'panel' | null;
    onboarddetails?: (v: 'column' | 'card' | 'panel') => void;
    /** Where a task opens elsewhere on desktop (per device); null when not offered */
    taskDetails?: 'inline' | 'panel' | null;
    ontaskdetails?: (v: 'inline' | 'panel') => void;
    /** Desktop: how wide the view runs (this list's, or this kind of view's); null when not offered */
    width?: ListWidth | null;
    onwidth?: (v: ListWidth) => void;
    /** Desktop: where the view's column sits (as `width`, under More); null when not offered */
    align?: ListAlign | null;
    onalign?: (v: ListAlign) => void;
    /** Desktop: a board's column width in px (this board's on this device); null when not offered */
    columnWidth?: number | null;
    oncolumnwidth?: (px: number) => void;
    /** Where a task opens on phones: in place or in a sheet (per device); null when not offered */
    phoneDetails?: 'inline' | 'sheet' | null;
    onphonedetails?: (v: 'inline' | 'sheet') => void;
    /** A board's completed tasks: a last column or hidden; null when not a board */
    boardDone?: 'column' | 'hidden' | null;
    onboarddone?: (v: 'column' | 'hidden') => void;
    /** What a board's cards show below the title; null when not a board */
    cardShows?: CardPart[] | null;
    oncardshows?: (v: CardPart[]) => void;
    /** A board's tasks as cards, null when not a board */
    boardCards?: boolean | null;
    onboardcards?: (v: boolean) => void;
    /** Rows and cards cut their title after so many lines (0: never) */
    titleLines?: number;
    ontitlelines?: (v: number) => void;
    /** Rows and cards show their description's start below the title */
    description?: boolean;
    ondescription?: (v: boolean) => void;
    /** Today only: where its Overdue group goes; null elsewhere */
    overdue?: 'top' | 'default' | 'bottom' | null;
    onoverdue?: (v: 'top' | 'default' | 'bottom') => void;
    /**
     * A list's choices against this device's defaults for lists: what differs (named), Reset (back
     * to them) and Use for new lists (these become them); null elsewhere (l5egLrdw)
     */
    defaults?: { changed: string[]; onreset: () => void; onuse: () => void } | null;
    /** Shown (the popover) */
    open?: boolean;
    /** Only its body, in place (the phone's View sheet, ViewCardOptions) */
    inline?: boolean;
    /** Its keyboard shortcuts beside the choices (L, B) */
    keys?: boolean;
    /** Only the choices or only the defaults line (the phone's sheet puts that one last) */
    part?: 'options' | 'defaults';
  } = $props();

  /** More: title lines, description and the rarer choices, folded until asked for */
  let more = $state(false);

  type CardPart = 'date' | 'tags' | 'people' | 'counts';
  const CARD_PARTS: { value: CardPart; label: () => string; icon: Component }[] = [
    { value: 'date', label: m.card_date, icon: Calendar },
    { value: 'tags', label: m.card_tags, icon: Tag },
    { value: 'people', label: m.card_people, icon: UsersRound },
    { value: 'counts', label: m.card_counts, icon: ListChecks },
  ];

  /** The title lines offered; 0 is all of it */
  const TITLE_LINES = [1, 2, 3, 4, 0];

  const GROUP_ICONS: Record<Grouping, Component> = {
    section: SectionIcon,
    none: Minus,
    due: Calendar,
    priority: Flag,
    tag: Tag,
    list: FolderTree,
    changed: History,
  };
  const SORT_ICONS: Record<Sorting, Component> = {
    manual: GripVertical,
    due: CalendarClock,
    priority: Flag,
    title: ArrowDownAZ,
    changed: History,
  };
</script>

{#snippet label(text: string, id: string, note = '')}
  <h3
    class="text-muted-foreground flex items-baseline justify-between px-0.5 text-xs font-medium"
    {id}
  >
    {text}{#if note}<span class="text-subtle-foreground text-micro font-normal">{note}</span>{/if}
  </h3>
{/snippet}

<!-- One choice of a few, side by side (a segmented control) -->
{#snippet seg<T extends string | number>(
  text: string,
  options: { value: T; label: string; icon?: Component; kbd?: string }[],
  value: T,
  onpick: (v: T) => void,
  note = '',
  testid = '',
)}
  {@const id = `view-${text.replace(/\W+/g, '-').toLowerCase()}`}
  <div class="flex flex-col gap-1" data-testid={testid || undefined}>
    {@render label(text, id, note)}
    <div
      class="segmented grid"
      style:grid-template-columns="repeat({options.length}, minmax(0, 1fr))"
      role="radiogroup"
      {@attach segmentGlide}
      aria-labelledby={id}
    >
      {#each options as o (o.value)}
        {@const on = o.value === value}
        <Segment
          role="radio"
          aria-checked={on}
          onclick={() => onpick(o.value)}
          aria-keyshortcuts={o.kbd}
          data-testid={testid === 'view-title-lines' ? `title-lines-${o.value}` : undefined}
        >
          {#if o.icon}<o.icon class="size-3.5 shrink-0" />{/if}
          <span class="truncate">{o.label}</span>
          {#if o.kbd && keys}<Kbd class="h-4 min-w-4 px-1 text-tiny" aria-hidden="true">{o.kbd}</Kbd
            >{/if}
        </Segment>
      {/each}
    </div>
  </div>
{/snippet}

<!-- One choice of many: the app's select, its value in the field -->
{#snippet pick<T extends string>(
  text: string,
  options: { value: T; label: string; icon: Component }[],
  value: T,
  onpick: (v: T) => void,
)}
  {@const shown = options.find((o) => o.value === value)}
  <Select.Root type="single" {value} onValueChange={(v) => onpick(v as T)}>
    <Select.Trigger
      class={cn(
        'bg-fill-quiet hover:bg-accent w-full min-w-0 border-0 text-sm shadow-none data-[size=default]:h-9',
      )}
      aria-label={text}
    >
      <span class="flex min-w-0 items-center gap-2">
        {#if shown}<shown.icon class="text-muted-foreground size-4 shrink-0" />{/if}
        <span class="truncate">{shown?.label}</span>
      </span>
    </Select.Trigger>
    <Select.Content>
      {#each options as o (o.value)}
        <Select.Item value={o.value} label={o.label}>
          <o.icon class="text-muted-foreground size-4" />{o.label}
        </Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
{/snippet}

{#snippet body()}
  {#if part !== 'defaults'}
    <div class="flex flex-col gap-3 p-3">
      {#if layout && onlayout}
        {@render seg(
          m.layout_switch(),
          [
            { value: 'list', label: m.layout_list(), icon: ListIcon, kbd: 'L' },
            { value: 'board', label: m.layout_board(), icon: Kanban, kbd: 'B' },
            ...(notebookOption
              ? [
                  {
                    value: 'notebook' as const,
                    label: m.layout_notebook(),
                    icon: NotebookPen,
                  },
                ]
              : []),
          ],
          layout,
          onlayout,
        )}
      {/if}
      {#if boardCards !== null && onboardcards}
        <label class="flex h-9 cursor-pointer items-center justify-between gap-2.5 px-0.5 text-sm">
          <span class="flex items-center gap-2">
            <GalleryVertical class="text-muted-foreground size-4" />{m.board_cards()}
          </span>
          <Switch checked={boardCards} onCheckedChange={onboardcards} data-testid="view-cards" />
        </label>
      {/if}
      <!-- Where tasks open: this device's, for every list (the rest is this list's) -->
      {#if boardDetails && onboarddetails}
        {@render seg(
          m.view_tasks_open(),
          [
            { value: 'column', label: m.board_details_column(), icon: Columns2 },
            { value: 'card', label: m.board_details_card(), icon: AppWindow },
            { value: 'panel', label: m.board_details_panel(), icon: PanelRight },
          ],
          boardDetails,
          onboarddetails,
          m.view_all_lists(),
        )}
      {/if}
      {#if taskDetails && ontaskdetails}
        {@render seg(
          m.view_tasks_open(),
          [
            { value: 'inline', label: m.task_details_inline(), icon: Rows2 },
            { value: 'panel', label: m.board_details_panel(), icon: PanelRight },
          ],
          taskDetails,
          ontaskdetails,
          m.view_all_lists(),
        )}
      {/if}
      {#if phoneDetails && onphonedetails}
        {@render seg(
          m.view_tasks_open(),
          [
            { value: 'inline', label: m.task_details_inline(), icon: Rows2 },
            { value: 'sheet', label: m.phone_details_sheet(), icon: PanelBottom },
          ],
          phoneDetails,
          onphonedetails,
          m.view_all_lists(),
        )}
      {/if}
      <div class="flex flex-col gap-1">
        {@render label(m.view_sort(), 'view-sort')}
        <div class="flex gap-1.5">
          {@render pick(
            m.view_sort(),
            sorts.map((s) => ({
              value: s,
              label: s === 'manual' ? m.sort_manual_short() : sortingLabel(s),
              icon: SORT_ICONS[s],
            })),
            config.sort,
            (sort) => onconfig({ sort }),
          )}
          {#if config.sort !== 'manual'}
            {@const dir = config.dir}
            <button
              type="button"
              class={cn(
                'bg-fill-quiet hover:bg-accent flex h-9 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-xs',
              )}
              onclick={() => onconfig({ dir: dir === 'asc' ? 'desc' : 'asc' })}
              aria-label="{m.view_order()}: {directionLabel(config.sort, dir)}"
              data-testid="view-order"
            >
              {#if dir === 'asc'}<ArrowUpNarrowWide class="size-4" />{:else}<ArrowDownWideNarrow
                  class="size-4"
                />{/if}
              {directionLabel(config.sort, dir)}
            </button>
          {/if}
        </div>
      </div>
      {#if groups.length}
        <div class="flex flex-col gap-1">
          {@render label(m.view_group(), 'view-group')}
          {@render pick(
            m.view_group(),
            groups.map((g) => ({ value: g, label: groupingLabel(g), icon: GROUP_ICONS[g] })),
            config.group,
            (group) => onconfig({ group }),
          )}
        </div>
      {/if}
      {#if overdue && onoverdue}
        <div class="flex flex-col gap-1" data-testid="view-overdue">
          {@render label(m.view_overdue(), 'view-overdue-label')}
          {@render pick(
            m.view_overdue(),
            [
              { value: 'top', label: m.view_overdue_top(), icon: ArrowUpNarrowWide },
              { value: 'default', label: m.view_overdue_default(), icon: Rows2 },
              { value: 'bottom', label: m.view_overdue_bottom(), icon: ArrowDownWideNarrow },
            ],
            overdue,
            onoverdue,
          )}
        </div>
      {/if}
      {#if width && onwidth}
        {@render seg(
          m.view_width(),
          [
            { value: 'narrow', label: m.list_width_narrow() },
            { value: 'normal', label: m.list_width_normal() },
            { value: 'wide', label: m.list_width_wide() },
            { value: 'full', label: m.list_width_full() },
          ],
          width,
          onwidth,
          '',
          'view-width',
        )}
      {/if}
      {#if columnWidth !== null && oncolumnwidth}
        <!-- A board's columns, all as wide (xzcBUHPB: instead of dragging a column's edge) -->
        <div class="flex flex-col gap-1" data-testid="view-column-width">
          {@render label(m.board_column_width(), 'view-column-width', `${columnWidth} px`)}
          <div class="flex h-9 items-center px-1.5">
            <Slider
              type="single"
              value={columnWidth}
              onValueChange={(v: number) => oncolumnwidth(v)}
              min={MIN_COLUMN_WIDTH}
              max={MAX_COLUMN_WIDTH}
              step={8}
              aria-labelledby="view-column-width"
            />
          </div>
        </div>
      {/if}
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground flex items-center gap-1 self-start px-0.5 text-xs font-medium"
        onclick={() => (more = !more)}
        aria-expanded={more}
        data-testid="view-more"
      >
        {m.more()}
        <ChevronDown class={cn('size-3.5 transition-transform', more && 'rotate-180')} />
      </button>
      {#if more}
        {#if align && onalign}
          {@render seg(
            m.view_align(),
            [
              { value: 'centre', label: m.list_align_centre() },
              { value: 'left', label: m.list_align_left() },
            ],
            align,
            onalign,
            '',
            'view-align',
          )}
        {/if}
        {#if ontitlelines}
          {@render seg(
            m.view_title_lines(),
            TITLE_LINES.map((n) => ({ value: n, label: n ? String(n) : m.view_title_lines_all() })),
            titleLines,
            ontitlelines,
            '',
            'view-title-lines',
          )}
        {/if}
        {#if ondescription}
          <label
            class={cn(
              'flex cursor-pointer items-center justify-between gap-2.5 px-0.5 text-sm',
              'h-9',
            )}
          >
            <span class="flex items-center gap-2">
              <AlignLeft class="text-muted-foreground size-4" />{m.view_description()}
            </span>
            <Switch
              checked={description}
              onCheckedChange={ondescription}
              data-testid="view-description"
            />
          </label>
        {/if}
        {#if boardDone && onboarddone}
          {@render seg(
            m.board_done(),
            [
              { value: 'column', label: m.board_done_column(), icon: CircleCheck },
              { value: 'hidden', label: m.board_done_hidden(), icon: EyeOff },
            ],
            boardDone,
            onboarddone,
          )}
        {/if}
        {#if cardShows && oncardshows}
          {@const shows = cardShows}
          <!-- Each on or off, unlike the choices above. -->
          <div class="flex flex-col gap-1">
            {@render label(m.card_shows(), 'view-card-shows')}
            <div
              class="bg-fill-quiet grid grid-cols-4 gap-0.5 rounded-control p-0.5"
              role="group"
              aria-labelledby="view-card-shows"
            >
              {#each CARD_PARTS as o (o.value)}
                {@const on = shows.includes(o.value)}
                <button
                  type="button"
                  aria-pressed={on}
                  class={cn(
                    'flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-1 text-xs',
                    on
                      ? 'bg-background text-foreground font-medium shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  onclick={() =>
                    oncardshows(on ? shows.filter((x) => x !== o.value) : [...shows, o.value])}
                >
                  <o.icon class="size-3.5 shrink-0" />
                  <span class="truncate">{o.label()}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
  {#if defaults && part !== 'options'}
    <div
      class={cn(
        'text-muted-foreground flex items-center gap-1 text-xs',
        // (In the bar's card it closes the options, no line above it: the card's next line sets
        // it apart from Filter below.)
        inline ? 'px-3 pt-0.5 pb-1' : 'border-t px-3 py-2.5',
      )}
      data-testid="view-defaults"
    >
      {#if defaults.changed.length === 0}
        <p>{m.view_same_defaults()}</p>
      {:else}
        <p class="min-w-0 flex-1 truncate">
          {m.view_changed({ items: defaults.changed.join(', ') })}
        </p>
        <button
          type="button"
          class={cn(
            'text-foreground hover:bg-accent shrink-0 rounded-sm px-1.5 py-0.5 font-medium',
            inline && 'py-2',
          )}
          onclick={defaults.onreset}
          data-testid="view-reset">{m.view_reset()}</button
        >
        <button
          type="button"
          class={cn(
            'text-primary-text hover:bg-accent shrink-0 rounded-sm px-1.5 py-0.5 font-medium',
            inline && 'py-2',
          )}
          onclick={defaults.onuse}
          data-testid="view-use-for-new">{m.view_use_for_new()}</button
        >
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet trigger(props: Record<string, unknown> = {})}
  <Button
    {...props}
    variant="ghost"
    size="icon-bar"
    aria-label={m.view_options()}
    {...tip(m.view_options())}
    data-testid="view-options"
  >
    <Settings2 />
  </Button>
{/snippet}

{#if inline}
  {@render body()}
{:else}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        {@render trigger(props)}
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="end" class="w-80 p-0" data-testid="view-options-menu">
      {@render body()}
    </Popover.Content>
  </Popover.Root>
{/if}
