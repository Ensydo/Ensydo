<script lang="ts">
  import { onMount, type Component } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import AlignLeft from '@lucide/svelte/icons/align-left';
  import ArrowDownAZ from '@lucide/svelte/icons/arrow-down-a-z';
  import ArrowDownWideNarrow from '@lucide/svelte/icons/arrow-down-wide-narrow';
  import ArrowUpNarrowWide from '@lucide/svelte/icons/arrow-up-narrow-wide';
  import Calendar from '@lucide/svelte/icons/calendar';
  import CalendarClock from '@lucide/svelte/icons/calendar-clock';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Circle from '@lucide/svelte/icons/circle';
  import Flag from '@lucide/svelte/icons/flag';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import History from '@lucide/svelte/icons/history';
  import Inbox from '@lucide/svelte/icons/inbox';
  import Kanban from '@lucide/svelte/icons/square-kanban';
  import Layers from '@lucide/svelte/icons/layers';
  import ListIcon from '@lucide/svelte/icons/list';
  import Minus from '@lucide/svelte/icons/minus';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Rows2 from '@lucide/svelte/icons/rows-2';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import Sun from '@lucide/svelte/icons/sun';
  import Tag from '@lucide/svelte/icons/tag';
  import X from '@lucide/svelte/icons/x';
  import { SectionIcon } from '#lib/section-icon.js';
  import {
    AUTO_MAX,
    AUTO_MIN,
    dockedMax,
    HUGE,
    MARGIN,
    MIN_GAP,
    MIN_LIST,
    panelMax,
    panelMin,
    place,
    resolveAlign,
    ROOM_FOR_PANEL,
    todayBeside,
    type Align,
    type Input,
    type Model,
    type Placed,
    type SnapMode,
  } from './models';

  /**
   * List width, list position and the task panel (gjwzs0xU), and a calmer View options menu with
   * the list's width in it (l5egLrdw): a design study, hand-built mockups (not the real app). Part
   * 1 lays out a desktop window with today's code (lib/islands.ts centredLayout) and the options;
   * part 2 is the menu. Round 2: width per list (settings model
   * A); instead of Centred/Left maybe an Auto rule (three to try); panel B with three readings of
   * "prefers to expand to the right"; menu A with Tasks open among the essentials; defaults A.
   */

  let part = $state<'layout' | 'menu'>('layout');
  let dark = $state(false);

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    dark = document.documentElement.classList.contains('dark');
  });

  // ---------------------------------------------------------------- Part 1: layout and panel

  type Width = 'narrow' | 'normal' | 'wide' | 'full';
  /** The root's 17 px: Settings › List width's rem values in px */
  const WIDTH_PX: Record<Width, number> = {
    narrow: 680,
    normal: 808,
    wide: 1020,
    full: Infinity,
  };
  const WIDTHS: { value: Width; label: string }[] = [
    { value: 'narrow', label: 'Narrow' },
    { value: 'normal', label: 'Normal' },
    { value: 'wide', label: 'Wide' },
    { value: 'full', label: 'Full' },
  ];
  const ISLAND = 268;
  const HEIGHT = 620;

  interface ModelInfo {
    id: Model;
    short: string;
    name: string;
    tagline: string;
    recommended?: boolean;
    how: string[];
    pros: string[];
    cons: string[];
  }
  const MODELS: ModelInfo[] = [
    {
      id: 'today',
      short: 'Today',
      name: 'Today',
      tagline: 'lib/islands.ts as on main: the panel beside the list, the list kept in the middle.',
      how: [
        'Opening a task puts the panel 24–48 px right of the list. Where the three don’t fit beside a centred list, they’re centred as a group.',
        'Dragging the panel’s left edge narrows the list from both sides (it stays centred), so the sidebar island moves along with the drag.',
        'Once the islands no longer fit beside a centred list, the layout switches to the centred group: the island jumps (295 px in one step at 1920 px, Normal).',
        'At the list’s narrowest (480 px) the panel’s left edge stops and its right edge runs off to the right instead.',
        'The narrowed list is remembered as a second, hidden list width (“beside the panel”) that wins over Settings › List width whenever a task is open.',
      ],
      pros: ['The panel sits right next to what it belongs to.'],
      cons: [
        'The sidebar moves when you resize something on the other side of the window.',
        'Two list widths, one of them invisible; a double-click on the edge is the only way back.',
        'Full makes Centred and Left the same layout, so the position setting does nothing.',
      ],
    },
    {
      id: 'docked',
      short: 'A',
      name: 'A · Docked panel',
      recommended: true,
      tagline: 'The panel sits at the window’s right edge. The list stays where it is.',
      how: [
        'The list sits where its width and position put it, with or without a task open.',
        'The panel opens at the window’s right edge. Only where it would cover the list does the list give way: first its right edge, then (at 480 px) the island and list slide left together.',
        'The panel has one edge to drag (its left). Dragging it changes the panel’s width only, never a list width. Nothing else moves until the panel reaches the list.',
        'List width and panel width are two settings, each set in one place.',
      ],
      pros: [
        'On a wide window, opening a task moves nothing: the list stays where your eyes are.',
        'Dragging feels like every desktop app: one edge, one thing changes.',
        'No hidden list width; the list width setting means what it says.',
      ],
      cons: [
        'On very wide windows there’s a gap between the list and the panel (it’s still the same list, the task is just further right).',
      ],
    },
    {
      id: 'beside',
      short: 'B',
      name: 'B · Beside, fixed (round 1)',
      tagline: 'Today’s look (the panel right after the list), without the moving and jumping.',
      how: [
        'The panel opens right after the list, as today.',
        'Dragging its left edge narrows the list from its right only: the island and the list’s left edge never move during a drag, and nothing jumps.',
        'At the list’s narrowest the panel just stops growing.',
        'The list’s width beside the panel is still remembered (a second list width), as today.',
      ],
      pros: ['Keeps the look the islands lab picked; only the drag changes.'],
      cons: [
        'Two list widths stay (one while a task is open, one without).',
        'Closing the panel makes the list jump back to its own width.',
      ],
    },
    {
      id: 'fill',
      short: 'B1',
      name: 'B1 · Fill to the right',
      tagline: 'B, and the panel takes the free room to the window’s right edge.',
      how: [
        'Opening a task puts the panel right after the list; it grows into the free room up to the window’s right edge (at most 55 % of the window beside the island; past that there’s a gap at the right).',
        'Its left edge narrows the list from the right (the island and the list’s left edge never move); its right edge stays at the window’s edge.',
        'Where there’s no free room (narrow windows, Full) it takes its own width and the list gives way, as B.',
        'The list’s width beside the panel is remembered, as in B (double-click the edge to forget it).',
      ],
      pros: [
        'No empty strip at the right on wide windows: the panel uses what’s there.',
        'Nothing on the left moves, ever, while you drag.',
      ],
      cons: [
        'On very wide windows the panel gets very wide (up to 55 %) whether you want it or not.',
        'Still two list widths (one beside the panel).',
      ],
    },
    {
      id: 'grow',
      short: 'B2',
      name: 'B2 · Drag widens to the right',
      recommended: true,
      tagline: 'B, but the panel has one width; widening it uses the room on the right first.',
      how: [
        `The panel opens right after the list. Until you resize it, it takes the free room up to the window’s edge, ${AUTO_MIN}–${AUTO_MAX} px (narrowing the list only to reach ${AUTO_MIN}); once you’ve resized it, it keeps your width (double-click the edge: auto again).`,
        'Dragging its left edge to the left widens it, but its right edge moves out first, until it reaches the window’s edge; only then does its left edge eat into the list.',
        'The list doesn’t move out of the way: it only narrows from its right while the panel needs the room (down to 480 px, then the panel stops growing), and comes back by itself when it doesn’t.',
        'Snap (R7, the buttons below compare rounds 4–7): with the list in the middle, as soon as the panel would take more of the list’s width than the slider allows (★ none), the sidebar and the list snap to the left at their full width, and the panel moves with them, attached to the list, at the same width. Widening it further moves its right edge out to the window’s edge, then the list narrows from its right. Narrowing the panel snaps back at the same point.',
      ],
      pros: [
        'One list width and one panel width; nothing hidden is remembered.',
        'The list keeps its full width as long as there’s room to its right.',
      ],
      cons: [
        'During the first part of a drag the edge under your pointer stays put while the far edge moves: unusual for a drag.',
      ],
    },
    {
      id: 'slide',
      short: 'B3',
      name: 'B3 · Slide, then narrow',
      tagline: 'B, but where the panel doesn’t fit, the island and the list slide left first.',
      how: [
        'The panel opens right after the list at its own width.',
        'Wider than the free room, the island and the list slide left together (keeping the list’s width) until the island reaches the window’s edge; only then does the list narrow.',
        'Dragging the left edge follows the pointer: the panel grows to the right, then pushes the island and the list left, then narrows the list.',
      ],
      pros: ['The list keeps its width longest; one stored panel width, no second list width.'],
      cons: ['Opening a task or dragging can move the sidebar (smoothly, never a jump).'],
    },
    {
      id: 'group',
      short: 'C',
      name: 'C · Centred group',
      tagline: 'Sidebar, list and panel always centred together, like one card.',
      how: [
        'With a task open, the three are centred as one group (Left: from the window’s left).',
        'Dragging the panel’s edge makes the panel wider; the group stays centred, so everything moves half as far (smoothly, never a jump).',
        'The list only narrows once the window is full.',
      ],
      pros: ['Symmetric and calm on wide windows; no remembered second width.'],
      cons: [
        'Opening a task moves the sidebar and the list (half the panel’s width).',
        'Dragging one edge moves the far side of the window too, only more slowly than today.',
      ],
    },
  ];

  let model = $state<Model>('grow');
  const info = $derived(MODELS.find((m) => m.id === model)!);
  let win = $state(1920);
  let width = $state<Width>('normal');
  let align = $state<Align>('auto-gap');
  /** Auto 2: the least room left of the sidebar island for the middle */
  let minGap = $state(MIN_GAP);
  let open = $state(true);
  /** The panel's width setting (all models); null: never resized (B2: auto, else 400 px) */
  let panelW = $state<number | null>(null);
  /** B2: how a centred list snaps to the left for the panel (the rounds to compare), or off */
  let snapMode = $state<SnapMode | 'off'>('attached');
  const snap = $derived(snapMode !== 'off');
  const SNAPS: { value: SnapMode | 'off'; label: string; how: string }[] = [
    {
      value: 'late',
      label: 'R4',
      how: 'Round 4, late: the list narrows first; once it gave up as much as there’s room left of the sidebar (200 px here), sidebar and list snap left and the list gets its width back. The panel doesn’t move at the snap.',
    },
    {
      value: 'fill',
      label: 'R5',
      how: 'Round 5, fill: as soon as the list would narrow, sidebar and list snap left at full width; the panel’s left edge follows the list and it takes the freed room to the window’s edge (its width jumps).',
    },
    {
      value: 'docked',
      label: 'R6',
      how: 'Round 6, docked: the same moment; the panel stays at the window’s right edge at its width, so a gap opens beside the list and closes as the panel widens.',
    },
    {
      value: 'attached',
      label: 'R7',
      how: 'Round 7, attached (now): the same moment; the panel moves left with the list at its width, and its right edge moves out as it widens.',
    },
    {
      value: 'off',
      label: 'Off',
      how: 'No snap: the list narrows from its right, nothing moves left.',
    },
  ];
  /** B2: how much of its width a centred list gives up before the snap */
  let snapGive = $state(0);
  /** Today and B: the list's width beside the panel, remembered from the last drag */
  let besideW = $state<number | null>(null);
  const ALIGNS: {
    value: Align;
    short: string;
    name: string;
    how: string;
    recommended?: boolean;
  }[] = [
    {
      value: 'auto-width',
      short: 'Auto 1',
      name: 'Auto 1 · By window width',
      how: `In the middle while a ${ROOM_FOR_PANEL} px panel still fits to the right of the centred list, so opening a task never moves the list there; at the left beside the island on narrower windows. The switch point depends on the list’s width.`,
    },
    {
      value: 'auto-gap',
      short: 'Auto 2',
      name: 'Auto 2 · Middle where there’s room',
      recommended: true,
      how: 'In the middle where that leaves at least the room below left of the sidebar (less looks like a mistake, not centred); at the left otherwise. Only the window and the list’s width decide it: opening or resizing a task never moves the list (it narrows from its right, B2).',
    },
    {
      value: 'auto-huge',
      short: 'Auto 3',
      name: `Auto 3 · Left, middle on huge windows`,
      how: `At the left beside the island; only on windows from ${HUGE} px on, where the right side would look empty, in the middle.`,
    },
    {
      value: 'centre',
      short: 'Middle',
      name: 'Middle (today’s setting)',
      how: 'Settings › List position › Centred, as today.',
    },
    {
      value: 'left',
      short: 'Left',
      name: 'Left (today’s setting)',
      how: 'Settings › List position › Left, as today.',
    },
  ];
  const alignInfo = $derived(ALIGNS.find((a) => a.value === align)!);

  const input = $derived<Input>({
    width: win,
    list: WIDTH_PX[width],
    align,
    island: ISLAND,
    panel: open ? (panelW ?? AUTO_MIN) : null,
    panelAuto: panelW === null,
    snap,
    snapGive,
    snapMode: snapMode === 'off' ? undefined : snapMode,
    beside: model === 'today' || model === 'beside' || model === 'fill' ? besideW : null,
    minGap,
  });
  /** Auto 2: from which window width each list width sits in the middle */
  const middleFrom = $derived(
    WIDTHS.filter((w) => w.value !== 'full').map((w) => {
      let from: number | null = null;
      for (let x = 1280; x <= 3840; x += 10)
        if (resolveAlign({ ...input, width: x, list: WIDTH_PX[w.value] }) === 'centre') {
          from = x;
          break;
        }
      return { label: w.label, from };
    }),
  );
  const placed = $derived<Placed>(place(model, input));
  /** Where the Auto rule put the list for this window */
  const resolved = $derived(resolveAlign(input));

  /** What a drag did: how far the island and the list's left edge moved, the biggest single step */
  let dragging = $state(false);
  let report = $state<{ island: number; jump: number; list: number; right: number } | null>(null);

  let stageWidth = $state(800);
  const scale = $derived(Math.min(1, stageWidth / win));
  /** The edges' grab width: 32 px, at least 36 px on the screen once drawn smaller */
  const grab = $derived(Math.max(32, 36 / scale));

  function drag(e: PointerEvent, edge: 'start' | 'end') {
    if (e.button !== 0 || placed.panel === null || placed.panelWidth === null) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const from = placed.panelWidth;
    const right0 = placed.panel + placed.panelWidth;
    const start = placed;
    let last = placed;
    let moved = 0;
    let jump = 0;
    let touched = false;
    const before = panelW;
    dragging = true;
    const move = (ev: PointerEvent) => {
      touched = true;
      const dx = (ev.clientX - x0) / scale;
      if (model === 'today') {
        if (edge === 'end') panelW = from + dx;
        else {
          const w = Math.min(panelMax(input), Math.max(panelMin, from - dx));
          panelW = w;
          const list = todayBeside({ ...input, panel: w }, w, right0 - w);
          if (list !== null) besideW = list;
        }
      } else if (model === 'docked') {
        panelW = Math.min(dockedMax(input), from - dx);
      } else if (model === 'grow' || model === 'slide') {
        panelW = Math.min(panelMax(input), Math.max(panelMin, from - dx));
      } else if (model === 'beside' || model === 'fill') {
        if (edge === 'end') {
          panelW = Math.min(from + dx, win - MARGIN - start.panel!);
        } else {
          // Its right edge stays; the list's right edge gives it the room, down to 480 px
          const gap = start.panel! - start.column - start.list;
          const w = Math.min(
            right0 - (start.column + MIN_LIST + gap),
            Math.max(panelMin, from - dx),
          );
          panelW = w;
          besideW = right0 - w - gap - start.column;
        }
      } else {
        panelW = edge === 'end' ? from + dx : from - dx;
      }
      const now = place(model, { ...input, panel: panelW, panelAuto: false, beside: besideW });
      const step = Math.abs(now.island - last.island);
      jump = Math.max(jump, step);
      moved += step;
      last = now;
    };
    const up = () => {
      dragging = false;
      if (!touched) {
        panelW = before;
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        return;
      }
      panelW = last.panelWidth ?? panelW;
      report = {
        island: Math.round(moved),
        jump: Math.round(jump),
        list: Math.round(last.column - start.column),
        right: Math.round(last.panel! + last.panelWidth! - right0),
      };
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  function reset() {
    panelW = null;
    besideW = null;
    report = null;
    open = true;
  }

  const TASKS = [
    'Book flights to Lisbon',
    'Renew passport',
    'Call the dentist about Thursday',
    'Reply to Ben’s email',
    'Water the plants',
    'Pick up the dry cleaning',
    'Plan Sunday’s lunch',
    'Write the quarterly report',
    'Fix the bike’s back light',
    'Order printer ink',
  ];
  let picked = $state(1);

  // ---------------------------------------------------------------- Part 2: View options menu

  type Sort = 'manual' | 'due' | 'priority' | 'title' | 'changed';
  type Group = 'section' | 'none' | 'due' | 'priority' | 'tag';
  interface Look {
    layout: 'list' | 'board';
    group: Group;
    sort: Sort;
    dir: 'asc' | 'desc';
    width: Width;
    opens: 'inline' | 'panel';
    lines: number;
    notes: boolean;
  }
  const FACTORY: Look = {
    layout: 'list',
    group: 'section',
    sort: 'manual',
    dir: 'asc',
    width: 'normal',
    opens: 'inline',
    lines: 2,
    notes: false,
  };
  let look = $state<Look>({ ...FACTORY });
  let defaults = $state<Look>({ ...FACTORY });
  const LOOK_LABELS: Record<keyof Look, string> = {
    layout: 'Layout',
    group: 'Group',
    sort: 'Sort',
    dir: 'Order',
    width: 'Width',
    opens: 'Tasks open',
    lines: 'Title lines',
    notes: 'Description',
  };
  /** Per list: what differs from the defaults */
  const changed = $derived(
    (Object.keys(look) as (keyof Look)[]).filter(
      (k) => look[k] !== defaults[k] && !(k === 'dir' && look.sort === 'manual'),
    ),
  );
  /** Per device, not per list: changing it changes it everywhere (today: prefs) */
  const DEVICE: (keyof Look)[] = ['opens'];

  type Menu = 'today' | 'calm' | 'rows';
  let menu = $state<Menu>('calm');
  let device = $state<'desktop' | 'phone'>('desktop');
  let menuOpen = $state(true);
  let more = $state(false);
  /** B: the row opened (its own page in the menu) */
  let page = $state<keyof Look | null>(null);

  const SORTS: { value: Sort; label: string; icon: Component }[] = [
    { value: 'manual', label: 'Manual', icon: GripVertical },
    { value: 'due', label: 'Date', icon: CalendarClock },
    { value: 'priority', label: 'Priority', icon: Flag },
    { value: 'title', label: 'Name', icon: ArrowDownAZ },
    { value: 'changed', label: 'Changed', icon: History },
  ];
  const GROUPS: { value: Group; label: string; icon: Component }[] = [
    { value: 'section', label: 'Sections', icon: SectionIcon },
    { value: 'none', label: 'None', icon: Minus },
    { value: 'due', label: 'Date', icon: Calendar },
    { value: 'priority', label: 'Priority', icon: Flag },
    { value: 'tag', label: 'Tag', icon: Tag },
  ];
  /** With the app's shortcuts (ShortcutsDialog: L, B) */
  const LAYOUTS = [
    { value: 'list', label: 'List', icon: ListIcon, kbd: 'L' },
    { value: 'board', label: 'Board', icon: Kanban, kbd: 'B' },
  ] as const;
  const OPENS = [
    { value: 'inline', label: 'In place', icon: Rows2 },
    { value: 'panel', label: 'Side panel', icon: PanelRight },
  ] as const;
  const LINES = [1, 2, 3, 4, 0];
  const dirLabel = (sort: Sort, dir: 'asc' | 'desc') =>
    sort === 'due'
      ? dir === 'asc'
        ? 'Soonest first'
        : 'Latest first'
      : sort === 'priority'
        ? dir === 'asc'
          ? 'Highest first'
          : 'Lowest first'
        : sort === 'title'
          ? dir === 'asc'
            ? 'A → Z'
            : 'Z → A'
          : dir === 'asc'
            ? 'Newest first'
            : 'Oldest first';
  const valueLabel = (k: keyof Look, of: Look = look): string => {
    const v = of[k];
    if (k === 'layout') return v === 'list' ? 'List' : 'Board';
    if (k === 'sort')
      return `${SORTS.find((s) => s.value === v)!.label}${of.sort === 'manual' ? '' : `, ${dirLabel(of.sort, of.dir)}`}`;
    if (k === 'group') return GROUPS.find((g) => g.value === v)!.label;
    if (k === 'width') return WIDTHS.find((w) => w.value === v)!.label;
    if (k === 'opens') return v === 'inline' ? 'In place' : 'Side panel';
    if (k === 'lines') return v === 0 ? 'All' : String(v);
    if (k === 'notes') return v ? 'Shown' : 'Hidden';
    return String(v);
  };

  const set = <K extends keyof Look>(k: K, v: Look[K]) => (look = { ...look, [k]: v });

  interface Row {
    title: string;
    due: number | null;
    prio: number;
    tag: string;
    section: string;
    changed: number;
    note: string;
  }
  const ROWS: Row[] = [
    {
      title: 'Book flights to Lisbon for the conference in March',
      due: 3,
      prio: 1,
      tag: 'travel',
      section: 'This week',
      changed: 2,
      note: 'Check the cheaper Tuesday flight first',
    },
    {
      title: 'Renew passport',
      due: 12,
      prio: 2,
      tag: 'admin',
      section: 'Later',
      changed: 5,
      note: 'Photos are in the drawer',
    },
    {
      title: 'Call the dentist',
      due: 1,
      prio: 3,
      tag: 'health',
      section: 'This week',
      changed: 1,
      note: '',
    },
    {
      title: 'Reply to Ben',
      due: null,
      prio: 4,
      tag: 'people',
      section: 'This week',
      changed: 0,
      note: 'About the bike',
    },
    {
      title: 'Water the plants',
      due: 0,
      prio: 4,
      tag: 'home',
      section: 'Later',
      changed: 3,
      note: '',
    },
    {
      title: 'Write the quarterly report and send it to Anna before Friday',
      due: 5,
      prio: 1,
      tag: 'work',
      section: 'Later',
      changed: 4,
      note: 'Numbers from the dashboard',
    },
  ];
  const shown = $derived.by(() => {
    const key = (r: Row): number | string =>
      look.sort === 'due'
        ? (r.due ?? 99)
        : look.sort === 'priority'
          ? r.prio
          : look.sort === 'title'
            ? r.title
            : look.sort === 'changed'
              ? r.changed
              : 0;
    const rows = [...ROWS];
    if (look.sort !== 'manual')
      rows.sort((a, b) => {
        const x = key(a);
        const y = key(b);
        const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number);
        return look.dir === 'asc' ? c : -c;
      });
    const groupOf = (r: Row) =>
      look.group === 'section'
        ? r.section
        : look.group === 'due'
          ? r.due === null
            ? 'No date'
            : r.due <= 1
              ? 'Today'
              : r.due <= 7
                ? 'This week'
                : 'Later'
          : look.group === 'priority'
            ? `Priority ${r.prio}`
            : look.group === 'tag'
              ? `#${r.tag}`
              : '';
    const groups: { name: string; rows: Row[] }[] = [];
    for (const r of rows) {
      const name = groupOf(r);
      let g = groups.find((x) => x.name === name);
      if (!g) groups.push((g = { name, rows: [] }));
      g.rows.push(r);
    }
    return groups;
  });

  interface MenuInfo {
    id: Menu;
    short: string;
    name: string;
    tagline: string;
    recommended?: boolean;
    how: string[];
  }
  const MENUS: MenuInfo[] = [
    {
      id: 'today',
      short: 'Today',
      name: 'Today',
      tagline: 'Eight groups of tiles, all at once (ViewOptions.svelte).',
      how: [
        'Layout, where tasks open, title lines, description, group, sort and order: every choice is a tile, always shown.',
        'No list width (it’s in Settings › Appearance, for every list).',
        'Nothing says which choices are this list’s and which are this device’s (Tasks open is the device’s; the rest the list’s).',
      ],
    },
    {
      id: 'calm',
      short: 'A',
      name: 'A · Essentials, then More',
      recommended: true,
      tagline:
        'Five short rows; the rest behind More. A quiet line says when the list differs from your defaults.',
      how: [
        'Layout (List · Board, with their shortcuts L and B on desktop), Tasks open (desktop: in place or in the side panel, marked “All lists”), Sort (one menu, with ↑↓ beside it once it isn’t Manual), Group, Width (desktop: Narrow · Normal · Wide · Full, this list only).',
        'More: title lines, description.',
        'At the bottom: “Same as your defaults”, or “Changed: Sort, Width · Reset”. And “Use for new lists” saves this list’s choices as your defaults.',
      ],
    },
    {
      id: 'rows',
      short: 'B',
      name: 'B · Rows that open',
      tagline: 'One line per setting with its value; tap one to choose (like iOS Settings).',
      how: [
        'Every setting is a row with its current value on the right; a tap opens its choices in the same menu, Back returns.',
        'The shortest menu, and it reads at a glance (“Sort: Date, soonest first”). Every change takes a tap more.',
        'The same defaults line and “Use for new lists” at the bottom.',
      ],
    },
  ];
  const menuInfo = $derived(MENUS.find((m) => m.id === menu)!);
</script>

<svelte:head><title>List width and view options</title></svelte:head>

{#snippet seg<T extends string | number>(
  label: string,
  options: readonly { value: T; label: string; icon?: Component; kbd?: string }[],
  value: T,
  onpick: (v: T) => void,
  disabled = false,
)}
  <div
    class={[
      'bg-foreground/6 grid gap-0.5 rounded-lg p-0.5',
      disabled && 'pointer-events-none opacity-40',
    ]}
    style:grid-template-columns="repeat({options.length}, minmax(0, 1fr))"
    role="radiogroup"
    aria-label={label}
  >
    {#each options as o (o.value)}
      <button
        type="button"
        role="radio"
        aria-checked={o.value === value}
        class={[
          'flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs',
          o.value === value
            ? 'bg-background text-foreground font-medium shadow-sm'
            : 'text-muted-foreground hover:text-foreground',
        ]}
        onclick={() => onpick(o.value)}
      >
        {#if o.icon}<o.icon class="size-3.5 shrink-0" />{/if}
        <span class="truncate">{o.label}</span>
        {#if o.kbd}<Kbd class="h-4 min-w-4 px-1 text-[10px]">{o.kbd}</Kbd>{/if}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet bullets(title: string, items: string[])}
  <div>
    <h3 class="mb-1 font-medium">{title}</h3>
    <ul class="list-disc space-y-1 pl-5">
      {#each items as p (p)}<li>{p}</li>{/each}
    </ul>
  </div>
{/snippet}

<div class={['bg-background text-foreground min-h-dvh', dark && 'dark']}>
  <header
    class="bg-background sticky top-0 z-30 flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2"
  >
    <h1 class="text-base font-semibold">List width and view options</h1>
    <div class="w-56">
      {@render seg(
        'Part',
        [
          { value: 'layout', label: '1 · Layout' },
          { value: 'menu', label: '2 · View options' },
        ],
        part,
        (v) => (part = v),
      )}
    </div>
    <Button size="sm" variant="ghost" class="h-7" onclick={() => (dark = !dark)}>
      {dark ? 'Light' : 'Dark'}
    </Button>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  {#if part === 'layout'}
    <div class="mx-auto flex max-w-[1400px] flex-col gap-4 p-4" data-testid="layout-part">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-muted-foreground text-sm">Panel behaviour</span>
        {#each MODELS as o (o.id)}
          <Button
            size="sm"
            variant={model === o.id ? 'default' : 'outline'}
            class="h-7 px-2"
            data-testid="layout-model"
            onclick={() => {
              model = o.id;
              besideW = null;
              panelW = null;
              report = null;
            }}>{o.short}{o.recommended ? ' ★' : ''}</Button
          >
        {/each}
      </div>

      <!-- The window -->
      <div bind:clientWidth={stageWidth} class="w-full">
        <div
          class="bg-muted/40 relative overflow-hidden rounded-xl border"
          style:width="{win * scale + 2}px"
          style:height="{HEIGHT * scale + 2}px"
          data-testid="layout-window"
        >
          <div
            class="absolute top-0 left-0 origin-top-left"
            style:width="{win}px"
            style:height="{HEIGHT}px"
            style:transform="scale({scale})"
          >
            {#snippet box(left: number, w: number, cls: string, testid: string)}
              <div
                class={['absolute top-[10px] bottom-[10px]', cls, !dragging && 'glide']}
                style:left="{left}px"
                style:width="{w}px"
                data-testid={testid}
              ></div>
            {/snippet}
            <!-- The island -->
            <div
              class={[
                'bg-card absolute top-[10px] bottom-[10px] flex flex-col gap-1 rounded-[22px] border p-4 shadow-sm',
                !dragging && 'glide',
              ]}
              style:left="{placed.island}px"
              style:width="{ISLAND}px"
              data-testid="layout-island"
            >
              {#each [{ l: 'Inbox', i: Inbox }, { l: 'Today', i: Sun }, { l: 'Trip to Lisbon', i: Layers }, { l: 'Groceries', i: Layers }, { l: 'Work', i: Layers }] as v, i (v.l)}
                <div
                  class={[
                    'flex h-11 items-center gap-3 rounded-xl px-3 text-[17px]',
                    i === 2 && 'bg-accent font-medium',
                  ]}
                >
                  <v.i class="text-muted-foreground size-5" />{v.l}
                </div>
              {/each}
            </div>
            <!-- The list's column -->
            <div
              class={['absolute top-[10px] bottom-[10px]', !dragging && 'glide']}
              style:left="{placed.column}px"
              style:width="{placed.list}px"
              data-testid="layout-list"
            >
              <div
                class="border-primary/50 absolute inset-y-0 -left-px border-l border-dashed"
              ></div>
              <div
                class="border-primary/50 absolute inset-y-0 -right-px border-r border-dashed"
              ></div>
              <h2 class="truncate px-3 pt-6 pb-4 text-[34px] font-bold">Trip to Lisbon</h2>
              {#each TASKS as t, i (t)}
                <button
                  type="button"
                  class={[
                    'flex h-[46px] w-full items-center gap-3 rounded-xl px-3 text-left text-[17px]',
                    open && picked === i && 'bg-accent',
                  ]}
                  onclick={() => {
                    picked = i;
                    open = true;
                  }}
                >
                  <Circle class="text-muted-foreground size-5 shrink-0" />
                  <span class="truncate">{t}</span>
                </button>
              {/each}
              <span
                class="bg-primary text-primary-foreground absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 font-mono text-[15px] whitespace-nowrap"
                >{Math.round(placed.list)} px</span
              >
            </div>
            <!-- The task panel -->
            {#if placed.panel !== null && placed.panelWidth !== null}
              <div
                class={[
                  'bg-card absolute top-[10px] bottom-[10px] rounded-[22px] border p-6 shadow-lg',
                  !dragging && 'glide',
                ]}
                style:left="{placed.panel}px"
                style:width="{placed.panelWidth}px"
                data-testid="layout-panel"
              >
                <div class="flex items-start gap-3">
                  <Circle class="text-muted-foreground mt-1 size-5 shrink-0" />
                  <p class="flex-1 text-[22px] font-semibold">{TASKS[picked]}</p>
                  <button type="button" aria-label="Close" onclick={() => (open = false)}>
                    <X class="text-muted-foreground size-6" />
                  </button>
                </div>
                <div class="bg-foreground/8 mt-6 h-4 w-3/4 rounded"></div>
                <div class="bg-foreground/8 mt-3 h-4 w-1/2 rounded"></div>
                <div class="bg-foreground/8 mt-3 h-4 w-2/3 rounded"></div>
                <!-- Its edges -->
                <button
                  type="button"
                  aria-label="Resize the panel"
                  class="group absolute inset-y-6 cursor-col-resize touch-none"
                  style:width="{grab}px"
                  style:left="{-grab / 2}px"
                  onpointerdown={(e) => drag(e, 'start')}
                  ondblclick={reset}
                  data-testid="layout-edge"
                >
                  <span
                    class="bg-primary/60 group-hover:bg-primary absolute inset-y-1/3 left-1/2 w-1.5 -translate-x-1/2 rounded-full"
                  ></span>
                </button>
                {#if model === 'today' || model === 'beside' || model === 'group'}
                  <button
                    type="button"
                    aria-label="Resize the panel from its right"
                    class="group absolute inset-y-6 cursor-col-resize touch-none"
                    style:width="{grab}px"
                    style:right="{-grab / 2}px"
                    onpointerdown={(e) => drag(e, 'end')}
                  >
                    <span
                      class="bg-primary/30 group-hover:bg-primary absolute inset-y-1/3 left-1/2 w-1.5 -translate-x-1/2 rounded-full"
                    ></span>
                  </button>
                {/if}
                <span
                  class="bg-foreground text-background absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 font-mono text-[15px]"
                  >{model === 'grow' && panelW === null ? 'auto · ' : ''}{Math.round(
                    placed.panelWidth,
                  )} px</span
                >
              </div>
            {/if}
            {@render box(win / 2 - 1, 2, 'bg-foreground/15', 'layout-middle')}
          </div>
        </div>
        <p class="text-muted-foreground mt-1 text-xs">
          A {win} px window, drawn at {Math.round(scale * 100)} %. Drag the panel’s edge (the coloured
          bar), double-click it to start over. The thin line is the window’s middle; the dashed lines
          are the list’s column.
          {#if model === 'today' || model === 'beside' || model === 'fill'}
            Remembered list width beside the panel: <b
              >{besideW === null ? 'none' : `${besideW} px`}</b
            >.
          {/if}
        </p>
        {#if report}
          <p
            class={[
              'mt-1 rounded-md px-2 py-1 text-sm',
              report.jump > 40 && !(model === 'grow' && snap)
                ? 'bg-destructive/10 text-destructive'
                : 'bg-primary/10',
            ]}
            data-testid="layout-report"
          >
            That drag moved the sidebar {report.island} px in all{report.jump > 40
              ? `, ${report.jump} px in a single step${model === 'grow' && snap ? ' (the snap)' : ''}`
              : ''}; the list’s left edge {report.list > 0 ? '+' : ''}{report.list} px; the panel’s right
            edge {report.right > 0 ? '+' : ''}{report.right} px.
          </p>
        {/if}
      </div>

      <div class="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <!-- The controls, as the settings would read -->
        <div class="flex flex-col gap-3 text-sm">
          <label class="flex flex-col gap-1">
            <span class="text-muted-foreground">Window width: {win} px</span>
            <input type="range" min="1280" max="2560" step="10" bind:value={win} />
          </label>
          <div class="flex items-center justify-between">
            <span>Task open</span>
            <Switch checked={open} onCheckedChange={(v) => (open = v)} />
          </div>
          {#if model === 'grow'}
            <div class="flex flex-col gap-1">
              <span class="text-muted-foreground text-xs"
                >Snap to the left (compare the rounds)</span
              >
              {@render seg(
                'Snap',
                SNAPS.map((o) => ({ value: o.value, label: o.label })),
                snapMode,
                (v) => (snapMode = v),
              )}
              <p class="text-xs" data-testid="layout-snap">
                {SNAPS.find((o) => o.value === snapMode)!.how}
              </p>
            </div>
            {#if snap && snapMode !== 'late'}
              <label class="flex flex-col gap-1 text-xs">
                <span
                  >Before the snap, the list gives up at most: <b>{snapGive} px</b>{snapGive === 0
                    ? ' ★'
                    : ''}</span
                >
                <input type="range" min="0" max="320" step="8" bind:value={snapGive} />
              </label>
            {/if}
            <p class="text-muted-foreground text-xs">
              Panel width: {panelW === null
                ? `auto (the free room, ${AUTO_MIN}–${AUTO_MAX} px)`
                : `${panelW} px (you resized it; double-click its edge for auto)`}.
            </p>
          {/if}

          <div class="mt-2 flex flex-col gap-2 rounded-lg border p-3">
            <p class="text-muted-foreground text-xs">
              View options (this list) › <b class="text-foreground">Width</b>
            </p>
            {@render seg('Width', WIDTHS, width, (v) => (width = v))}
            <p class="text-muted-foreground mt-1 text-xs">
              Where the list sits (try the rules; Auto has no setting)
            </p>
            {@render seg(
              'Where the list sits',
              ALIGNS.map((a) => ({ value: a.value, label: a.short })),
              align,
              (v) => (align = v),
            )}
            <p class="text-xs" data-testid="layout-align">
              <b>{alignInfo.name}{alignInfo.recommended ? ' ★' : ''}.</b>
              {alignInfo.how}
              {#if align.startsWith('auto')}
                <span class="text-muted-foreground"
                  >At {win} px with {WIDTHS.find((w) => w.value === width)!.label}: {width ===
                  'full'
                    ? 'Full fills the space, so it sits nowhere in particular'
                    : resolved === 'centre'
                      ? 'in the middle'
                      : 'at the left'}.</span
                >
              {/if}
            </p>
            {#if align === 'auto-gap'}
              <label class="mt-1 flex flex-col gap-1 text-xs">
                <span
                  >Least room left of the sidebar: <b>{minGap} px</b>{minGap === MIN_GAP
                    ? ' ★'
                    : ''}</span
                >
                <input type="range" min="0" max="600" step="20" bind:value={minGap} />
              </label>
              <p class="text-muted-foreground text-xs" data-testid="layout-middle-from">
                In the middle from: {middleFrom
                  .map(
                    (m) => `${m.label} ${m.from === null ? 'never (≤ 3840 px)' : `${m.from} px`}`,
                  )
                  .join(' · ')}.
              </p>
              <p class="text-muted-foreground text-xs">
                ★ {MIN_GAP} px: a 1920 px window centres Narrow and Normal (from 1720 and 1840 px), a
                laptop’s 1440–1680 px keeps every width at the left, Wide centres from 2060 px. With 400
                px a 1920 px window centres nothing (Narrow would leave 304 px), Normal only from 2240
                px.
              </p>
            {/if}
          </div>
        </div>

        <!-- The option -->
        <div class="flex min-w-0 flex-col gap-3 text-sm">
          <div>
            <h2 class="text-lg font-semibold">
              {info.name}{info.recommended ? ' (recommended)' : ''}
            </h2>
            <p class="text-muted-foreground">{info.tagline}</p>
          </div>
          <ul class="list-disc space-y-1 pl-5">
            {#each info.how as h (h)}<li>{h}</li>{/each}
          </ul>
          <div class="grid gap-4 sm:grid-cols-2">
            {@render bullets('Good', info.pros)}
            {@render bullets('Bad', info.cons)}
          </div>
          <div class="bg-muted/50 rounded-lg p-3">
            <p class="mb-1 font-medium">Round 4</p>
            <ul class="text-muted-foreground list-disc space-y-1 pl-5">
              <li>
                <b class="text-foreground">Decided: width per list</b> (Narrow · Normal · Wide · Full
                in the list’s View options, from your default).
              </li>
              <li>
                <b class="text-foreground">Picked: B2 + Auto 2</b>: the list sits in the middle only
                where that leaves enough room left of the sidebar (the slider; ★ 200 px) and narrows
                from its right for the panel. Round 4: the panel fills the free room up to 500 px
                until you resize it smaller; dragging it wider snaps a centred layout to the left as
                soon as it would take any of the list’s width (round 5: the list keeps its width).
              </li>
              <li>
                The others stay for comparison. Fixed: at 100 % the window’s frame was drawn as wide
                as the page, which looked like room the panel couldn’t take.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  {:else}
    <!-- Part 2: the menu -->
    <div class="mx-auto flex max-w-6xl flex-col gap-4 p-4" data-testid="menu-part">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-muted-foreground text-sm">Menu</span>
        {#each MENUS as o (o.id)}
          <Button
            size="sm"
            variant={menu === o.id ? 'default' : 'outline'}
            class="h-7 px-2"
            data-testid="menu-option"
            onclick={() => {
              menu = o.id;
              page = null;
              menuOpen = true;
            }}>{o.short}{o.recommended ? ' ★' : ''}</Button
          >
        {/each}
        <div class="ml-2 w-44">
          {@render seg(
            'Device',
            [
              { value: 'desktop', label: 'Desktop' },
              { value: 'phone', label: 'Phone' },
            ],
            device,
            (v) => {
              device = v;
              menuOpen = true;
            },
          )}
        </div>
      </div>

      <div class="flex flex-col gap-6 lg:flex-row lg:items-start">
        <!-- The mock: a list with its header's button and the menu -->
        <div class="flex shrink-0 justify-center">
          <div
            class={[
              'bg-background relative overflow-hidden border shadow-sm',
              device === 'phone'
                ? 'h-[640px] w-[360px] rounded-[28px]'
                : 'h-[600px] w-[min(640px,calc(100vw-2rem))] rounded-xl',
            ]}
            data-testid="menu-mock"
          >
            <div class="flex items-center gap-2 px-4 pt-5 pb-2">
              <h2 class="flex-1 truncate text-2xl font-bold">Trip to Lisbon</h2>
              <button
                type="button"
                class={[
                  'flex size-9 items-center justify-center rounded-md',
                  menuOpen ? 'bg-accent' : 'hover:bg-accent',
                ]}
                aria-label="View options"
                onclick={() => {
                  menuOpen = !menuOpen;
                  page = null;
                }}
                data-testid="menu-button"
              >
                <Settings2 class="size-5" />
              </button>
            </div>
            <!-- The list (narrowed by its width on desktop) -->
            <div
              class="mx-auto px-2 transition-[max-width] duration-300"
              style:max-width={device === 'desktop'
                ? { narrow: '420px', normal: '500px', wide: '580px', full: '100%' }[look.width]
                : '100%'}
            >
              {#each shown as g (g.name)}
                {#if g.name}
                  <p class="text-muted-foreground px-2 pt-3 pb-1 text-xs font-semibold">{g.name}</p>
                {/if}
                {#each g.rows as r (r.title)}
                  <div class="flex items-start gap-2.5 rounded-lg px-2 py-1.5">
                    <Circle class="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <div class="min-w-0 flex-1">
                      <p
                        class="text-sm"
                        style:display="-webkit-box"
                        style:-webkit-box-orient="vertical"
                        style:-webkit-line-clamp={look.lines || 'unset'}
                        style:overflow="hidden"
                      >
                        {r.title}
                      </p>
                      {#if look.notes && r.note}
                        <p class="text-muted-foreground truncate text-xs">{r.note}</p>
                      {/if}
                    </div>
                    {#if r.due !== null}
                      <span class="text-muted-foreground text-xs"
                        >{r.due === 0 ? 'Today' : `in ${r.due} d`}</span
                      >
                    {/if}
                  </div>
                {/each}
              {/each}
            </div>

            {#if menuOpen}
              {#if device === 'phone'}
                <button
                  type="button"
                  class="absolute inset-0 bg-black/30"
                  aria-label="Close"
                  onclick={() => (menuOpen = false)}
                ></button>
              {/if}
              <div
                class={[
                  'bg-popover text-popover-foreground absolute z-10 flex flex-col overflow-hidden border shadow-xl',
                  device === 'phone'
                    ? 'inset-x-0 bottom-0 max-h-[85%] rounded-t-[22px] pb-3'
                    : 'top-14 right-3 max-h-[530px] w-80 rounded-xl',
                ]}
                data-testid="menu-popover"
              >
                {#if device === 'phone'}
                  <div class="bg-foreground/20 mx-auto mt-2 mb-1 h-1 w-9 rounded-full"></div>
                {/if}
                <div class="min-h-0 flex-1 overflow-y-auto">
                  {#if menu === 'today'}
                    {@render todayMenu()}
                  {:else if menu === 'calm'}
                    {@render calmMenu()}
                  {:else}
                    {@render rowsMenu()}
                  {/if}
                </div>
                {#if menu !== 'today'}
                  {@render footer()}
                {/if}
              </div>
            {/if}
          </div>
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-3 text-sm">
          <div>
            <h2 class="text-lg font-semibold">
              {menuInfo.name}{menuInfo.recommended ? ' (recommended)' : ''}
            </h2>
            <p class="text-muted-foreground">{menuInfo.tagline}</p>
          </div>
          <ul class="list-disc space-y-1 pl-5">
            {#each menuInfo.how as h (h)}<li>{h}</li>{/each}
          </ul>
          <div class="bg-muted/50 rounded-lg p-3">
            <p class="mb-1 font-medium">Defaults (question 4)</p>
            <ul class="text-muted-foreground list-disc space-y-1 pl-5">
              <li>
                <b class="text-foreground">A ★ From the menu (picked).</b> “Use for new lists” saves this
                list’s choices as your defaults; lists you never changed follow them. The line at the
                bottom says whether this list differs (try it: change Sort, then Reset).
              </li>
              <li>
                <b class="text-foreground">B In Settings.</b> A “New lists” group in Settings › Appearance
                with the same choices; the menu only has Reset.
              </li>
              <li><b class="text-foreground">C None</b>: every list starts from the app’s own.</li>
            </ul>
            <p class="text-muted-foreground mt-2">
              Your defaults now: {(Object.keys(defaults) as (keyof Look)[])
                .filter((k) => k !== 'dir')
                .map((k) => `${LOOK_LABELS[k]}: ${valueLabel(k, defaults)}`)
                .join(' · ')}
            </p>
          </div>
          <div class="rounded-lg border p-3">
            <p class="mb-1 font-medium">Per list, per device</p>
            <p class="text-muted-foreground">
              Every choice here except “Tasks open” is this list’s, on this device (as Sort and
              Group are today). Width joins them. “Tasks open” stays the device’s, for every list:
              its row says “All lists”.
            </p>
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>

{#snippet label(text: string, note = '')}
  <p class="text-muted-foreground flex items-baseline justify-between px-0.5 text-xs font-medium">
    {text}{#if note}<span class="text-[11px] font-normal opacity-80">{note}</span>{/if}
  </p>
{/snippet}

{#snippet tiles<T extends string | number>(
  text: string,
  options: readonly { value: T; label: string; icon?: Component }[],
  value: T,
  onpick: (v: T) => void,
  columns: number,
)}
  <div class="flex flex-col gap-1.5">
    <h3 class="text-muted-foreground px-0.5 text-xs font-medium">{text}</h3>
    <div class="grid gap-1.5" style:grid-template-columns="repeat({columns}, minmax(0, 1fr))">
      {#each options as o (o.value)}
        <button
          type="button"
          class={[
            'flex flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-xs',
            o.value === value
              ? 'border-primary bg-primary/10 font-medium'
              : 'text-muted-foreground hover:bg-accent',
          ]}
          onclick={() => onpick(o.value)}
        >
          {#if o.icon}<o.icon class="size-4" />{/if}
          <span class="max-w-full truncate">{o.label}</span>
        </button>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet todayMenu()}
  <div class="flex flex-col gap-4 p-3">
    {@render tiles('Layout', LAYOUTS, look.layout, (v) => set('layout', v), 2)}
    {#if device === 'desktop'}
      {@render tiles('Task details', OPENS, look.opens, (v) => set('opens', v), 2)}
    {/if}
    {@render tiles(
      'Title lines',
      LINES.map((n) => ({ value: n, label: n ? String(n) : 'All' })),
      look.lines,
      (v) => set('lines', v),
      5,
    )}
    <label class="flex h-9 items-center gap-2.5 rounded-lg border px-3 text-xs">
      <AlignLeft class="text-muted-foreground size-4" />
      <span class="flex-1">Description</span>
      <Switch checked={look.notes} onCheckedChange={(v) => set('notes', v)} />
    </label>
    {@render tiles('Group', GROUPS, look.group, (v) => set('group', v), 3)}
    {@render tiles('Sort', SORTS, look.sort, (v) => set('sort', v), 3)}
    {#if look.sort !== 'manual'}
      {@render tiles(
        'Order',
        [
          { value: 'asc', label: dirLabel(look.sort, 'asc'), icon: ArrowUpNarrowWide },
          { value: 'desc', label: dirLabel(look.sort, 'desc'), icon: ArrowDownWideNarrow },
        ],
        look.dir,
        (v) => set('dir', v),
        2,
      )}
    {/if}
  </div>
{/snippet}

{#snippet select<T extends string>(
  text: string,
  options: readonly { value: T; label: string }[],
  value: T,
  onpick: (v: T) => void,
)}
  <label class="relative block min-w-0 flex-1">
    <span class="sr-only">{text}</span>
    <select
      class="bg-foreground/6 hover:bg-foreground/10 h-9 w-full appearance-none rounded-lg pr-8 pl-3 text-sm"
      {value}
      onchange={(e) => onpick((e.currentTarget as HTMLSelectElement).value as T)}
    >
      {#each options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
    </select>
    <ChevronDown
      class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2"
    />
  </label>
{/snippet}

{#snippet calmMenu()}
  <div class="flex flex-col gap-3 p-3" data-testid="calm-menu">
    {@render seg(
      'Layout',
      device === 'desktop' ? LAYOUTS : LAYOUTS.map((o) => ({ ...o, kbd: undefined })),
      look.layout,
      (v) => set('layout', v),
    )}
    {#if device === 'desktop'}
      <div class="flex flex-col gap-1">
        {@render label('Tasks open', 'All lists')}
        {@render seg('Tasks open', OPENS, look.opens, (v) => set('opens', v))}
      </div>
    {/if}
    <div class="flex flex-col gap-1">
      {@render label('Sort')}
      <div class="flex gap-1.5">
        {@render select('Sort', SORTS, look.sort, (v) => set('sort', v))}
        {#if look.sort !== 'manual'}
          <button
            type="button"
            class="bg-foreground/6 hover:bg-foreground/10 flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs"
            onclick={() => set('dir', look.dir === 'asc' ? 'desc' : 'asc')}
            aria-label="Order: {dirLabel(look.sort, look.dir)}"
          >
            {#if look.dir === 'asc'}<ArrowUpNarrowWide class="size-4" />{:else}<ArrowDownWideNarrow
                class="size-4"
              />{/if}
            {dirLabel(look.sort, look.dir)}
          </button>
        {/if}
      </div>
    </div>
    <div class="flex flex-col gap-1">
      {@render label('Group')}
      {@render select('Group', GROUPS, look.group, (v) => set('group', v))}
    </div>
    {#if device === 'desktop'}
      <div class="flex flex-col gap-1">
        {@render label('Width')}
        {@render seg('Width', WIDTHS, look.width, (v) => set('width', v))}
      </div>
    {/if}
    <button
      type="button"
      class="text-muted-foreground hover:text-foreground flex items-center gap-1 self-start px-0.5 text-xs font-medium"
      onclick={() => (more = !more)}
      aria-expanded={more}
    >
      More <ChevronDown class={['size-3.5 transition-transform', more && 'rotate-180']} />
    </button>
    {#if more}
      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          {@render label('Title lines')}
          {@render seg(
            'Title lines',
            LINES.map((n) => ({ value: n, label: n ? String(n) : 'All' })),
            look.lines,
            (v) => set('lines', v),
          )}
        </div>
        <label class="flex h-9 items-center justify-between px-0.5 text-sm">
          Description below the title
          <Switch checked={look.notes} onCheckedChange={(v) => set('notes', v)} />
        </label>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet rowsMenu()}
  {@const rows = [
    'layout',
    ...(device === 'desktop' ? ['opens'] : []),
    'sort',
    'group',
    ...(device === 'desktop' ? ['width'] : []),
    'lines',
    'notes',
  ] as (keyof Look)[]}
  {#if page === null}
    <div class="flex flex-col py-1.5" data-testid="rows-menu">
      {#each rows as k (k)}
        {#if k === 'notes'}
          <label class="flex h-11 items-center justify-between px-4 text-sm">
            Description
            <Switch checked={look.notes} onCheckedChange={(v) => set('notes', v)} />
          </label>
        {:else}
          <button
            type="button"
            class="hover:bg-accent flex h-11 items-center gap-2 px-4 text-left text-sm"
            onclick={() => (page = k)}
          >
            <span class="flex-1">{LOOK_LABELS[k]}</span>
            <span class="text-muted-foreground truncate">{valueLabel(k)}</span>
            <ChevronRight class="text-muted-foreground size-4 shrink-0" />
          </button>
        {/if}
      {/each}
    </div>
  {:else}
    <div class="flex flex-col">
      <button
        type="button"
        class="hover:bg-accent flex h-11 items-center gap-1 px-2 text-sm font-medium"
        onclick={() => (page = null)}
      >
        <ChevronLeft class="size-4" />{LOOK_LABELS[page]}
      </button>
      {#snippet choice(lbl: string, on: boolean, pick: () => void, icon?: Component)}
        <button
          type="button"
          class="hover:bg-accent flex h-11 items-center gap-3 px-4 text-left text-sm"
          onclick={pick}
        >
          {#if icon}{@const I = icon}<I class="text-muted-foreground size-4" />{/if}
          <span class="flex-1">{lbl}</span>
          {#if on}<span class="bg-primary size-2 rounded-full"></span>{/if}
        </button>
      {/snippet}
      {#if page === 'layout'}
        {#each LAYOUTS as o (o.value)}{@render choice(
            o.label,
            look.layout === o.value,
            () => set('layout', o.value),
            o.icon,
          )}{/each}
      {:else if page === 'sort'}
        {#each SORTS as o (o.value)}{@render choice(
            o.label,
            look.sort === o.value,
            () => set('sort', o.value),
            o.icon,
          )}{/each}
        {#if look.sort !== 'manual'}
          <div class="bg-border mx-4 my-1 h-px"></div>
          {#each ['asc', 'desc'] as const as d (d)}{@render choice(
              dirLabel(look.sort, d),
              look.dir === d,
              () => set('dir', d),
            )}{/each}
        {/if}
      {:else if page === 'group'}
        {#each GROUPS as o (o.value)}{@render choice(
            o.label,
            look.group === o.value,
            () => set('group', o.value),
            o.icon,
          )}{/each}
      {:else if page === 'width'}
        {#each WIDTHS as o (o.value)}{@render choice(o.label, look.width === o.value, () =>
            set('width', o.value),
          )}{/each}
      {:else if page === 'opens'}
        <p class="text-muted-foreground px-4 pb-1 text-xs">On this device, in every list</p>
        {#each OPENS as o (o.value)}{@render choice(
            o.label,
            look.opens === o.value,
            () => set('opens', o.value),
            o.icon,
          )}{/each}
      {:else if page === 'lines'}
        {#each LINES as n (n)}{@render choice(n ? String(n) : 'All of it', look.lines === n, () =>
            set('lines', n),
          )}{/each}
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet footer()}
  {@const listOnly = changed.filter((k) => !DEVICE.includes(k))}
  <div class="flex flex-col gap-1.5 border-t px-3 py-2.5 text-xs" data-testid="menu-footer">
    {#if listOnly.length === 0}
      <p class="text-muted-foreground">Same as your defaults</p>
    {:else}
      <p class="text-muted-foreground flex items-center gap-1">
        <span class="min-w-0 flex-1 truncate"
          >Changed: {listOnly.map((k) => LOOK_LABELS[k]).join(', ')}</span
        >
        <button
          type="button"
          class="text-foreground hover:bg-accent rounded px-1.5 py-0.5 font-medium"
          onclick={() => (look = { ...defaults, opens: look.opens })}
          data-testid="menu-reset">Reset</button
        >
        <button
          type="button"
          class="text-primary-text hover:bg-accent rounded px-1.5 py-0.5 font-medium"
          onclick={() => (defaults = { ...look })}
          data-testid="menu-make-default">Use for new lists</button
        >
      </p>
    {/if}
  </div>
{/snippet}

<style>
  .glide {
    transition:
      left 0.25s cubic-bezier(0.2, 0, 0, 1),
      width 0.25s cubic-bezier(0.2, 0, 0, 1);
  }
</style>
