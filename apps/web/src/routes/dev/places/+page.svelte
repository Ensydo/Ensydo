<script lang="ts">
  import { onMount, type Component } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import Archive from '@lucide/svelte/icons/archive';
  import Bell from '@lucide/svelte/icons/bell';
  import CalendarCheck from '@lucide/svelte/icons/calendar-check';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import CalendarRange from '@lucide/svelte/icons/calendar-range';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import Circle from '@lucide/svelte/icons/circle';
  import Compass from '@lucide/svelte/icons/compass';
  import History from '@lucide/svelte/icons/history';
  import Inbox from '@lucide/svelte/icons/inbox';
  import Layers from '@lucide/svelte/icons/layers';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import Menu from '@lucide/svelte/icons/menu';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Plus from '@lucide/svelte/icons/plus';
  import Repeat from '@lucide/svelte/icons/repeat';
  import ScrollText from '@lucide/svelte/icons/scroll-text';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import Sofa from '@lucide/svelte/icons/sofa';
  import SquarePen from '@lucide/svelte/icons/square-pen';
  import Target from '@lucide/svelte/icons/target';
  import Trash from '@lucide/svelte/icons/trash-2';

  /**
   * Where things live (task 9Q4KQsu6): Reminders, Activity, Completed, the archived
   * lists and the Trash, today and in four options of grouping and placing them. Hand-built
   * mockups (not the real app): a phone and a desktop, both clickable, with what moves where and
   * the trade-offs beside them.
   */

  type Icon = Component<{ class?: string }>;
  type Kind = 'reminder' | 'done' | 'activity' | 'deleted' | 'archived' | 'task';
  interface Row {
    kind: Kind;
    title: string;
    meta?: string;
    who?: string;
    action?: string;
    /** A reminder that's still coming (the log's future) */
    later?: boolean;
    missed?: boolean;
  }
  interface Section {
    heading?: string;
    rows: Row[];
    /** The log's "now" line above it */
    now?: boolean;
  }
  interface Page {
    title: string;
    icon: Icon;
    tabs?: string[];
    chips?: string[];
    body: (tab: string) => Section[];
    /** In the Tasks tool: the desktop column and the phone drawer are there */
    tasks?: boolean;
  }
  interface Tool {
    id: string;
    label: string;
    icon: Icon;
    badge?: number;
    page: string;
  }
  interface SideItem {
    label: string;
    icon: Icon;
    page: string;
    count?: number;
    small?: boolean;
  }
  interface Option {
    id: string;
    name: string;
    short: string;
    tagline: string;
    recommended?: boolean;
    rail: Tool[];
    /** Extra rows in the Tasks column: after the smart views, after the lists, at the bottom */
    afterViews?: SideItem[];
    afterLists?: SideItem[];
    bottom?: SideItem[];
    pages: Record<string, Page>;
    moves: string[];
    pros: string[];
    cons: string[];
  }

  // The demo data, the same in every option.
  const missed: Row[] = [
    {
      kind: 'reminder',
      title: 'Call the dentist',
      meta: 'Today 09:00 · Personal',
      missed: true,
      action: 'Snooze',
    },
    {
      kind: 'reminder',
      title: 'Water the plants',
      meta: 'Habit · 08:00',
      missed: true,
      action: 'Done',
    },
  ];
  const coming: Row[] = [
    { kind: 'reminder', title: 'Pay rent', meta: 'Tomorrow 10:00 · Home', later: true },
    { kind: 'reminder', title: 'Team retro', meta: 'Fri 14:00 · Work', later: true },
    { kind: 'reminder', title: 'Stretch', meta: 'Habit · daily 18:00', later: true },
  ];
  const fromOthers: Row[] = [
    {
      kind: 'activity',
      who: 'Anna',
      title: 'completed “Book flights”',
      meta: 'Trip to Lisbon · 12 min',
    },
    { kind: 'activity', who: 'Ben', title: 'commented on “Budget”', meta: 'Work · 1 h' },
    { kind: 'activity', who: 'Anna', title: 'added “Pack adapters”', meta: 'Trip to Lisbon · 2 h' },
  ];
  const mine: Row[] = [
    { kind: 'activity', who: 'You', title: 'moved “Invoice” to Done', meta: 'Work · 3 h' },
    { kind: 'activity', who: 'You', title: 'shared “Trip to Lisbon” with Anna', meta: 'yesterday' },
  ];
  const doneToday: Row[] = [
    { kind: 'done', title: 'Buy milk', meta: 'Groceries · 10:24' },
    { kind: 'done', title: 'Reply to Ben', meta: 'Inbox · 09:10' },
  ];
  const doneYesterday: Row[] = [
    { kind: 'done', title: 'Renew passport', meta: 'Personal · 17:40' },
    { kind: 'done', title: 'Weekly review', meta: 'Work · repeats · 16:00' },
  ];
  const archived: Row[] = [
    {
      kind: 'archived',
      title: 'Moving 2025',
      meta: '14 open · archived in March',
      action: 'Unarchive',
    },
    {
      kind: 'archived',
      title: 'Christmas 2025',
      meta: '2 open · archived in January',
      action: 'Unarchive',
    },
    {
      kind: 'archived',
      title: 'Old job',
      meta: '31 open · archived last year',
      action: 'Unarchive',
    },
  ];
  const trash: Row[] = [
    { kind: 'deleted', title: 'Draft blog post', meta: 'Inbox · deleted today', action: 'Restore' },
    {
      kind: 'deleted',
      title: 'Section “Later”, 4 tasks',
      meta: 'Work · deleted yesterday',
      action: 'Restore',
    },
    {
      kind: 'deleted',
      title: 'List “Test”',
      meta: 'deleted 3 days ago · gone in 27 days',
      action: 'Restore',
    },
  ];
  const inbox: Row[] = [
    { kind: 'task', title: 'Plan the weekend', meta: 'Today' },
    { kind: 'task', title: 'Order printer ink' },
    { kind: 'task', title: 'Ask Anna about the hotel', meta: 'Fri' },
    { kind: 'task', title: 'Read “Designing Data-Intensive Apps”', meta: 'Someday' },
  ];

  const activityAll = (): Section[] => [
    { heading: 'Today', rows: [...fromOthers, mine[0]!] },
    { heading: 'Yesterday', rows: [mine[1]!] },
  ];
  const completed = (): Section[] => [
    { heading: 'Today', rows: doneToday },
    { heading: 'Yesterday', rows: doneYesterday },
  ];
  const remindersPage = (): Section[] => [
    { heading: 'Missed', rows: missed },
    { heading: 'This week', rows: coming },
  ];
  const listPage: Page = {
    title: 'Inbox',
    icon: Inbox,
    tasks: true,
    body: () => [{ rows: inbox }],
  };

  /** The tabs every option keeps: Archive's old four, by name */
  const historyBody = (tab: string): Section[] =>
    tab === 'Activity'
      ? activityAll()
      : tab === 'Completed'
        ? completed()
        : tab === 'Lists' || tab === 'Archived' || tab === 'Archived lists'
          ? [{ rows: archived }]
          : [{ rows: trash }];

  const updatesBody = (tab: string): Section[] =>
    tab === 'For you'
      ? [
          { heading: 'Missed reminders', rows: missed },
          { heading: 'New from others', rows: fromOthers },
        ]
      : tab === 'Reminders'
        ? remindersPage()
        : activityAll();

  /** The log: one timeline, the future above "now", the past below */
  const logBody = (chip: string): Section[] => {
    const only = (rows: Row[]) =>
      chip === 'All'
        ? rows
        : rows.filter(
            (r) =>
              (chip === 'Reminders' && r.kind === 'reminder') ||
              (chip === 'Done' && r.kind === 'done') ||
              (chip === 'Activity' && r.kind === 'activity') ||
              (chip === 'Trash' && r.kind === 'deleted') ||
              (chip === 'Archived' && r.kind === 'archived'),
          );
    if (chip === 'Archived') return [{ heading: 'Archived lists', rows: archived }];
    const sections: Section[] = [
      { heading: 'Coming up', rows: only(coming) },
      { heading: 'Missed', rows: only(missed), now: true },
      {
        heading: 'Today',
        rows: only([
          fromOthers[0]!,
          doneToday[0]!,
          trash[0]!,
          fromOthers[1]!,
          doneToday[1]!,
          mine[0]!,
        ]),
      },
      {
        heading: 'Yesterday',
        rows: only([doneYesterday[0]!, trash[1]!, mine[1]!, doneYesterday[1]!]),
      },
    ];
    return sections.filter((s) => s.rows.length);
  };

  const tasksTool: Tool = { id: 'tasks', label: 'Tasks', icon: ListTodo, page: 'list' };
  const habitsTool: Tool = { id: 'habits', label: 'Habits', icon: Target, page: 'habits' };
  const calendarTool: Tool = {
    id: 'calendar',
    label: 'Calendar',
    icon: CalendarDays,
    page: 'calendar',
  };
  const common: Record<string, Page> = {
    list: listPage,
    habits: { title: 'Habits', icon: Target, body: () => [{ rows: [] }] },
    calendar: { title: 'Calendar', icon: CalendarDays, body: () => [{ rows: [] }] },
  };

  const OPTIONS: Option[] = [
    {
      id: 'now',
      name: 'Today',
      short: 'Today',
      tagline:
        'How it is in v0.305: Reminders is a tool, the rest are the four tabs of Archive at the bottom of the Tasks column.',
      rail: [
        tasksTool,
        habitsTool,
        calendarTool,
        { id: 'reminders', label: 'Reminders', icon: Bell, badge: 2, page: 'reminders' },
      ],
      bottom: [{ label: 'Archive', icon: Archive, page: 'archive' }],
      pages: {
        ...common,
        reminders: { title: 'Reminders', icon: Bell, body: remindersPage },
        archive: {
          title: 'Archive',
          icon: Archive,
          tasks: true,
          tabs: ['Activity', 'Completed', 'Lists', 'Trash'],
          body: historyBody,
        },
      },
      moves: [
        'Desktop: rail Tasks · Habits · Calendar · Reminders · Search; Archive is the last row of the Tasks column.',
        'Phone: Reminders in the Tools menu; Archive only in the ☰ drawer, at its very bottom.',
        'Also (not moved by any option): a list’s own Completed (filter bar chip, board column), a task’s own history, the live activity card, a list’s trash in its ⋯ menu.',
      ],
      pros: ['Nothing to learn.'],
      cons: [
        'Activity (what others did) sits under “Archive”, next to the Trash.',
        'On a phone it takes ☰ → scroll down → Archive → a tab: four steps to see what Anna did.',
        'Reminders and Activity both say “look at this”, but have two places and one badge.',
      ],
    },
    {
      id: 'a',
      name: 'A · History as a tool',
      short: 'A',
      tagline:
        'The smallest change: Archive leaves the Tasks column and becomes a tool of its own, “History”, with the same four tabs.',
      rail: [
        tasksTool,
        habitsTool,
        calendarTool,
        { id: 'reminders', label: 'Reminders', icon: Bell, badge: 2, page: 'reminders' },
        { id: 'history', label: 'History', icon: History, page: 'history' },
      ],
      pages: {
        ...common,
        reminders: { title: 'Reminders', icon: Bell, body: remindersPage },
        history: {
          title: 'History',
          icon: History,
          tabs: ['Activity', 'Completed', 'Archived', 'Trash'],
          body: historyBody,
        },
      },
      moves: [
        'Archive → a rail tool “History” (desktop) and a row in the Tools menu (phone). Same tabs.',
        'The Tasks column only holds views and lists again.',
        'Reminders stays as it is.',
      ],
      pros: [
        'One tap away on both devices.',
        'Almost no new UI: the page exists, only its door moves.',
      ],
      cons: [
        'Still one drawer for four different things (a feed, a log, a shelf, a bin).',
        'Activity from others still has no badge; Reminders and History look like twins in the rail.',
        'One more tool in the rail and the Tools menu (6 on desktop).',
      ],
    },
    {
      id: 'b',
      name: 'B · Updates + History',
      short: 'B',
      tagline:
        'Split by what you do with it: Updates = what wants your attention now (missed reminders, what others did), History = what you put away (Completed, archived lists, Trash).',
      recommended: true,
      rail: [
        tasksTool,
        habitsTool,
        calendarTool,
        { id: 'updates', label: 'Updates', icon: Bell, badge: 5, page: 'updates' },
        { id: 'history', label: 'History', icon: History, page: 'history' },
      ],
      pages: {
        ...common,
        updates: {
          title: 'Updates',
          icon: Bell,
          tabs: ['For you', 'Reminders', 'Activity'],
          body: updatesBody,
        },
        history: {
          title: 'History',
          icon: History,
          tabs: ['Completed', 'Archived lists', 'Trash'],
          body: historyBody,
        },
      },
      moves: [
        'Reminders tool → “Updates” (bell): For you (missed reminders + new from others, one badge), Reminders (the agenda as now), Activity (the whole feed with its filters).',
        'Archive → “History” tool: Completed · Archived lists · Trash. Activity leaves it.',
        'The activity card links to Updates › Activity; the bell badge counts missed reminders + unseen activity.',
      ],
      pros: [
        'Each place has one job: “look now” vs “look back / get it back”.',
        'One badge for everything that wants you, like the bell in other apps.',
        'Tasks column is views and lists only; both pages one tap away on phone and desktop.',
      ],
      cons: [
        '“Unseen” for activity is new (a last-seen mark per device or account).',
        'Two tools instead of one (rail: 5 + Search).',
        'Upcoming reminders become a tab, not the first thing on the page.',
      ],
    },
    {
      id: 'c',
      name: 'C · One Log',
      short: 'C',
      tagline:
        'Really one page: a single timeline around “now”. Coming reminders above, missed at the line, then everything that happened, by day. Chips narrow it down.',
      rail: [
        tasksTool,
        habitsTool,
        calendarTool,
        { id: 'log', label: 'Log', icon: ScrollText, badge: 2, page: 'log' },
      ],
      pages: {
        ...common,
        log: {
          title: 'Log',
          icon: ScrollText,
          chips: ['All', 'Reminders', 'Done', 'Activity', 'Trash', 'Archived'],
          body: logBody,
        },
      },
      moves: [
        'Reminders + Archive → one tool “Log”. One badge (missed reminders).',
        'Completed, activity and deletions are rows of one stream; deleted rows have Restore in place.',
        'Archived lists are a chip (they’re a state, not an event).',
      ],
      pros: [
        'The answer to “should it be one page”: yes, and the rail even shrinks by one.',
        '“What happened this morning?” is one scroll: done, Anna’s comment, the deleted draft.',
      ],
      cons: [
        'Busiest page of the app; with shared lists the feed buries your own done tasks.',
        'Archived lists and an old Trash don’t fit a timeline well (chips switch it into a list).',
        'Upcoming reminders above “now” means the page doesn’t open at its top.',
      ],
    },
    {
      id: 'd',
      name: 'D · Each where it belongs',
      short: 'D',
      tagline:
        'No catch-all page: Updates (reminders + activity) is a tool as in B, and the rest goes back next to what it is about, as first-class rows in the Tasks column, not behind a button.',
      rail: [
        tasksTool,
        habitsTool,
        calendarTool,
        { id: 'updates', label: 'Updates', icon: Bell, badge: 5, page: 'updates' },
      ],
      afterViews: [{ label: 'Completed', icon: CircleCheck, page: 'completed' }],
      afterLists: [{ label: 'Archived lists', icon: Archive, page: 'archived', count: 3 }],
      bottom: [{ label: 'Trash', icon: Trash, page: 'trash', small: true }],
      pages: {
        ...common,
        updates: {
          title: 'Updates',
          icon: Bell,
          tabs: ['For you', 'Reminders', 'Activity'],
          body: updatesBody,
        },
        completed: { title: 'Completed', icon: CircleCheck, tasks: true, body: completed },
        archived: {
          title: 'Archived lists',
          icon: Archive,
          tasks: true,
          body: () => [{ rows: archived }],
        },
        trash: { title: 'Trash', icon: Trash, tasks: true, body: () => [{ rows: trash }] },
      },
      moves: [
        'Reminders + Activity → “Updates”, as in B.',
        'Completed → a smart view under Someday (it’s tasks: filters, search and the list’s own Completed chip already speak its language).',
        'Archived lists → a folded group at the end of Lists. Trash → a quiet row at the bottom of the column (and per list in ⋯, as now).',
      ],
      pros: [
        'Things sit next to what they’re about: tasks with tasks, lists with lists.',
        'Rail stays at 4 tools + Search; no new page type.',
      ],
      cons: [
        'The Tasks column grows by three rows, and on phones they’re still behind ☰.',
        'The Trash is easy to miss (on purpose, but it’s still where you go after a mistake).',
        'Same “unseen activity” work as B.',
      ],
    },
  ];

  const KEY = 'places-lab:option';
  let chosen = $state('b');
  let device = $state<'phone' | 'desktop'>('phone');
  /** Per option: the page shown, and per page its tab */
  let pageOf = $state<Record<string, string>>({});
  let tabOf = $state<Record<string, string>>({});
  /** The phone's open menu */
  let menu = $state<'tools' | 'drawer' | null>(null);
  let holder = $state(0);

  const option = $derived(OPTIONS.find((o) => o.id === chosen)!);
  const pageId = $derived(pageOf[chosen] ?? startPage(option));
  const page = $derived(option.pages[pageId] ?? listPage);
  const tabs = $derived(page.tabs ?? page.chips);
  const tab = $derived(tabOf[`${chosen}:${pageId}`] ?? tabs?.[0] ?? '');
  const sections = $derived(page.body(tab));
  /** The phone's tools button shows a dot for the badges in its menu */
  const badges = $derived(option.rail.reduce((n, t) => n + (t.badge ?? 0), 0));
  const toolOn = $derived(
    option.rail.find((t) => t.page === pageId)?.id ?? (page.tasks ? 'tasks' : ''),
  );

  /** Each option opens on the page it's about */
  function startPage(o: Option) {
    return o.id === 'now'
      ? 'archive'
      : o.id === 'c'
        ? 'log'
        : o.id === 'd'
          ? 'updates'
          : o.rail.at(-1)!.page;
  }
  function go(p: string) {
    pageOf = { ...pageOf, [chosen]: p };
    menu = null;
  }
  function pickTab(t: string) {
    tabOf = { ...tabOf, [`${chosen}:${pageId}`]: t };
  }

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      const saved = localStorage.getItem(KEY);
      if (OPTIONS.some((o) => o.id === saved)) chosen = saved!;
    } catch {
      // The default.
    }
    device = matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone';
  });
  $effect(() => {
    try {
      localStorage.setItem(KEY, chosen);
    } catch {
      // Not remembered.
    }
  });

  const DESKTOP = { width: 1100, height: 680 };
  const PHONE = { width: 360, height: 700 };
  const scale = $derived(
    holder ? Math.min(1, holder / (device === 'desktop' ? DESKTOP.width : PHONE.width)) : 1,
  );
  const smart: SideItem[] = [
    { label: 'Inbox', icon: Inbox, page: 'list', count: 4 },
    { label: 'Today', icon: CalendarCheck, page: 'x-today' },
    { label: 'Upcoming', icon: CalendarRange, page: 'x-upcoming' },
    { label: 'Anytime', icon: Layers, page: 'x-anytime' },
    { label: 'Someday', icon: Sofa, page: 'x-someday' },
  ];
  const lists = [
    ['Groceries', 'bg-emerald-500', 6],
    ['Trip to Lisbon', 'bg-sky-500', 9],
    ['Work', 'bg-amber-500', 12],
    ['Personal', 'bg-rose-500', 3],
  ] as const;
</script>

<svelte:head><title>Where things live</title></svelte:head>

{#snippet row(r: Row)}
  <li
    class={[
      'flex items-start gap-3 rounded-md px-2 py-2',
      r.later && 'opacity-60',
      r.missed && 'bg-destructive/5',
    ]}
  >
    <span class="text-muted-foreground mt-0.5 shrink-0">
      {#if r.kind === 'done'}<CircleCheck class="text-primary-text size-4" />
      {:else if r.kind === 'task'}<Circle class="size-4" />
      {:else if r.kind === 'reminder'}{#if r.meta?.startsWith('Habit')}<Target
            class="size-4"
          />{:else if r.meta?.includes('repeats')}<Repeat class="size-4" />{:else}<Bell
            class={['size-4', r.missed && 'text-destructive']}
          />{/if}
      {:else if r.kind === 'deleted'}<Trash class="size-4" />
      {:else if r.kind === 'archived'}<Archive class="size-4" />
      {:else if r.title.startsWith('commented')}<MessageSquare class="size-4" />
      {:else}<span
          class="bg-muted text-foreground flex size-4 items-center justify-center rounded-full text-[9px] font-semibold"
          >{r.who?.[0]}</span
        >{/if}
    </span>
    <span class="min-w-0 flex-1">
      <span
        class={[
          'block text-sm leading-5',
          r.kind === 'done' && 'text-muted-foreground line-through',
        ]}
      >
        {#if r.who}<b class="me-1 font-medium">{r.who}</b>{/if}{r.title}
      </span>
      {#if r.meta}<span class="text-muted-foreground block text-xs">{r.meta}</span>{/if}
    </span>
    {#if r.action}
      <span class="text-primary-text shrink-0 text-xs font-medium">{r.action}</span>
    {/if}
  </li>
{/snippet}

{#snippet pageBody(compact: boolean)}
  {#if tabs}
    <div class={['flex gap-1 overflow-x-auto py-1', compact ? '-my-1 px-3' : '-my-1 px-6']}>
      {#each tabs as t (t)}
        <button
          type="button"
          class={[
            'shrink-0 rounded-full border px-3 py-1 text-xs',
            t === tab ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-accent',
          ]}
          onclick={() => pickTab(t)}>{t}</button
        >
      {/each}
    </div>
  {/if}
  <div class={['flex-1 overflow-y-auto pb-24', compact ? 'px-2' : 'px-4 md:pb-6']}>
    {#if ['habits', 'calendar'].includes(pageId) || pageId.startsWith('x-')}
      <p class="text-muted-foreground mt-16 text-center text-sm">(Not part of this question)</p>
    {/if}
    {#each sections as s, i (i)}
      {#if s.now}
        <div
          class="text-primary-text my-2 flex items-center gap-2 px-2 text-[11px] font-semibold uppercase"
        >
          <span class="bg-primary h-px flex-1"></span>Now<span class="bg-primary h-px flex-1"
          ></span>
        </div>
      {/if}
      {#if s.heading}
        <h3 class="text-muted-foreground mt-3 px-2 text-xs font-semibold">{s.heading}</h3>
      {/if}
      <ul>
        {#each s.rows as r, j (j)}{@render row(r)}{/each}
      </ul>
    {/each}
  </div>
{/snippet}

{#snippet sideItem(it: SideItem)}
  <button
    type="button"
    class={[
      'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left',
      it.small ? 'text-muted-foreground text-xs' : 'text-sm',
      pageId === it.page ? 'bg-sidebar-accent font-medium' : 'hover:bg-sidebar-accent/60',
    ]}
    onclick={() => go(it.page)}
  >
    <it.icon class={it.small ? 'size-3.5' : 'size-4'} />
    <span class="flex-1 truncate">{it.label}</span>
    {#if it.count}<span class="text-muted-foreground text-xs">{it.count}</span>{/if}
  </button>
{/snippet}

{#snippet column()}
  <div class="flex h-full flex-col gap-0.5 overflow-y-auto p-2">
    {#each smart as it (it.label)}{@render sideItem(it)}{/each}
    {#each option.afterViews ?? [] as it (it.label)}{@render sideItem(it)}{/each}
    <div class="text-muted-foreground mt-3 flex items-center gap-1 px-2 pb-1 text-xs font-semibold">
      Lists <ChevronDown class="size-3" />
    </div>
    {#each lists as [name, color, n] (name)}
      <div class="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm">
        <span class={['size-2.5 rounded-full', color]}></span><span class="flex-1">{name}</span
        ><span class="text-muted-foreground text-xs">{n}</span>
      </div>
    {/each}
    {#each option.afterLists ?? [] as it (it.label)}
      <div class="text-muted-foreground">
        <button
          type="button"
          class={[
            'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm',
            pageId === it.page
              ? 'bg-sidebar-accent text-foreground font-medium'
              : 'hover:bg-sidebar-accent/60',
          ]}
          onclick={() => go(it.page)}
        >
          <ChevronRight class="size-4" /><span class="flex-1">{it.label}</span><span class="text-xs"
            >{it.count}</span
          >
        </button>
      </div>
    {/each}
    <span class="flex-1"></span>
    {#each option.bottom ?? [] as it (it.label)}{@render sideItem(it)}{/each}
    <div class="text-muted-foreground flex items-center gap-2.5 px-2 py-1.5 text-sm">
      <Plus class="size-4" /> New
    </div>
  </div>
{/snippet}

{#snippet desktopMock()}
  <div
    class="bg-background text-foreground flex overflow-hidden rounded-lg border shadow-sm"
    style:width="{DESKTOP.width}px"
    style:height="{DESKTOP.height}px"
  >
    <nav
      class="bg-sidebar border-sidebar-border flex w-14 shrink-0 flex-col items-center gap-1.5 border-r py-3"
    >
      <img src="/favicon.svg" alt="" class="mb-2 size-7" />
      {#each option.rail as t (t.id)}
        <button
          type="button"
          class={[
            'relative flex size-10 items-center justify-center rounded-lg',
            toolOn === t.id
              ? 'bg-sidebar-accent text-foreground'
              : 'text-muted-foreground hover:bg-sidebar-accent',
          ]}
          title={t.label}
          onclick={() => go(t.page)}
        >
          <t.icon class="size-5" />
          {#if t.badge}<span
              class="bg-primary text-primary-foreground absolute top-0.5 right-0 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-semibold"
              >{t.badge}</span
            >{/if}
        </button>
      {/each}
      <span class="text-muted-foreground flex size-10 items-center justify-center"
        ><Search class="size-5" /></span
      >
      <span class="flex-1"></span>
      <span class="text-muted-foreground flex size-10 items-center justify-center"
        ><Settings class="size-5" /></span
      >
    </nav>
    {#if page.tasks || pageId === 'list'}
      <aside class="bg-sidebar border-sidebar-border w-56 shrink-0 border-r">
        {@render column()}
      </aside>
    {/if}
    <main class="flex min-w-0 flex-1 flex-col">
      <header class="flex items-center gap-2 px-6 pt-5 pb-3">
        <page.icon class="text-muted-foreground size-5" />
        <h2 class="text-lg font-semibold">{page.title}</h2>
      </header>
      <div class="flex min-h-0 max-w-2xl flex-1 flex-col">{@render pageBody(false)}</div>
    </main>
  </div>
{/snippet}

{#snippet phoneMock()}
  <div
    class="bg-background text-foreground relative flex flex-col overflow-hidden rounded-[28px] border shadow-sm"
    style:width="{PHONE.width}px"
    style:height="{PHONE.height}px"
  >
    <header class="flex items-center gap-2 px-3 pt-4 pb-2">
      {#if page.tasks || pageId === 'list'}
        <button
          type="button"
          class="hover:bg-accent flex size-9 items-center justify-center rounded-md"
          aria-label="Open the drawer"
          onclick={() => (menu = 'drawer')}><Menu class="size-5" /></button
        >
      {:else}
        <span class="flex size-9 items-center justify-center"
          ><page.icon class="text-muted-foreground size-5" /></span
        >
      {/if}
      <h2 class="text-lg font-semibold">{page.title}</h2>
    </header>
    <div class="flex min-h-0 flex-1 flex-col">{@render pageBody(true)}</div>

    {#if menu}
      <button
        type="button"
        class="absolute inset-0 z-10 bg-black/30"
        aria-label="Close"
        onclick={() => (menu = null)}
      ></button>
    {/if}
    {#if menu === 'drawer'}
      <div class="bg-sidebar absolute inset-y-0 left-0 z-20 w-[85%] pt-4 shadow-xl">
        {@render column()}
      </div>
    {/if}
    {#if menu === 'tools'}
      <div class="bg-popover absolute inset-x-3 bottom-20 z-20 rounded-2xl border p-1.5 shadow-xl">
        {#each [...option.rail].reverse() as t (t.id)}
          <button
            type="button"
            class={[
              'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm',
              toolOn === t.id ? 'bg-accent font-medium' : 'hover:bg-accent/60',
            ]}
            onclick={() => go(t.page)}
          >
            <t.icon class="size-5" /><span class="flex-1">{t.label}</span>
            {#if t.badge}<span
                class="bg-primary text-primary-foreground rounded-full px-1.5 text-[11px] leading-5 font-semibold"
                >{t.badge}</span
              >{/if}
          </button>
        {/each}
      </div>
    {/if}

    <div
      class="bg-popover absolute inset-x-6 bottom-4 z-20 flex h-14 items-center justify-between rounded-full border px-2 shadow-lg"
    >
      {#if option.rail.find((t) => t.id === toolOn)}
        {@const t = option.rail.find((t) => t.id === toolOn)!}
        <button
          type="button"
          class="relative flex size-11 items-center justify-center rounded-full"
          aria-label="Tools"
          onclick={() => (menu = menu === 'tools' ? null : 'tools')}
        >
          <t.icon class="size-6" />
          {#if badges && !t.badge}<span
              class="bg-primary absolute top-2 right-2 size-2 rounded-full"
            ></span>{/if}
        </button>
      {/if}
      <span
        class="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-full"
        ><Plus class="size-6" /></span
      >
      <span class="flex size-11 items-center justify-center"><Compass class="size-6" /></span>
    </div>
  </div>
{/snippet}

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Where things live</h1>
    <div class="flex items-center gap-1" role="group" aria-label="Device">
      {#each ['phone', 'desktop'] as const as d (d)}
        <Button
          size="sm"
          variant={device === d ? 'secondary' : 'ghost'}
          class="h-7 px-2 capitalize"
          onclick={() => {
            device = d;
            menu = null;
          }}>{d}</Button
        >
      {/each}
    </div>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex gap-1 overflow-x-auto border-b px-4 py-2" role="tablist" aria-label="Option">
    {#each OPTIONS as o (o.id)}
      <button
        type="button"
        role="tab"
        aria-selected={o.id === chosen}
        class={[
          'shrink-0 rounded-full border px-3 py-1 text-sm',
          o.id === chosen ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-accent',
        ]}
        onclick={() => {
          chosen = o.id;
          menu = null;
        }}
        data-testid="places-option"
        >{o.short === 'Today' ? 'Today' : o.name}{o.recommended ? ' ★' : ''}</button
      >
    {/each}
  </div>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    <div class="min-w-0 lg:flex-1" bind:clientWidth={holder}>
      <div
        class="mx-auto origin-top-left"
        style:width="{(device === 'desktop' ? DESKTOP.width : PHONE.width) * scale}px"
        style:height="{(device === 'desktop' ? DESKTOP.height : PHONE.height) * scale}px"
      >
        <div style:transform="scale({scale})" class="origin-top-left">
          {#if device === 'desktop'}{@render desktopMock()}{:else}{@render phoneMock()}{/if}
        </div>
      </div>
      <p class="text-muted-foreground mt-2 text-center text-xs">
        A mockup, not the app: tap the {device === 'phone'
          ? 'Tools button (bottom left), ☰'
          : 'rail, the column'} and the tabs.
      </p>
    </div>

    <aside class="flex min-w-0 flex-col gap-4 pb-8 lg:w-[26rem] lg:shrink-0 lg:overflow-y-auto">
      <div>
        <h2 class="flex items-center gap-2 text-base font-semibold">
          {option.name}
          {#if option.recommended}<span
              class="bg-primary text-primary-foreground rounded-full px-2 py-0.5 text-[11px] font-semibold"
              >Recommended</span
            >{/if}
        </h2>
        <p class="text-muted-foreground mt-1 text-sm">{option.tagline}</p>
      </div>
      <section>
        <h3 class="mb-1 flex items-center gap-1.5 text-sm font-semibold">
          <SquarePen class="size-4" /> What moves
        </h3>
        <ul class="list-disc space-y-1 pl-5 text-sm">
          {#each option.moves as t (t)}<li>{t}</li>{/each}
        </ul>
      </section>
      <section>
        <h3 class="mb-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">Good</h3>
        <ul class="list-disc space-y-1 pl-5 text-sm">
          {#each option.pros as t (t)}<li>{t}</li>{/each}
        </ul>
      </section>
      <section>
        <h3 class="mb-1 text-sm font-semibold text-rose-600 dark:text-rose-400">Not so good</h3>
        <ul class="list-disc space-y-1 pl-5 text-sm">
          {#each option.cons as t (t)}<li>{t}</li>{/each}
        </ul>
      </section>
      <section class="bg-muted/50 rounded-lg p-3 text-sm">
        <h3 class="mb-1 font-semibold">My pick: B</h3>
        <p class="text-muted-foreground">
          The five things are two kinds: Reminders and Activity say “look at this now”, Completed,
          archived lists and the Trash are things you put away and sometimes get back. B gives each
          kind one place with one job, both one tap away on the phone, and the Tasks column goes
          back to views and lists. C is the literal “one page”, but mixes a feed with a bin; D is
          tidy on desktop but keeps phones behind ☰.
        </p>
      </section>
    </aside>
  </div>
</div>
