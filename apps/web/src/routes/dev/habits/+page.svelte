<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import Check from '@lucide/svelte/icons/check';
  import Flame from '@lucide/svelte/icons/flame';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import Plus from '@lucide/svelte/icons/plus';
  import { habitStats, routineOf, shiftDate, dayState, type HabitGoal } from '@ensydo/kernel';
  import HabitCard from '#lib/components/app/HabitCard.svelte';
  import HabitCheck from '#lib/components/app/HabitCheck.svelte';
  import ListIcon from '#lib/components/app/ListIcon.svelte';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { goalLabel, habitIcon, weekdayName, type CheckinChange } from '#lib/habits.js';
  import { dayTap, tapChange } from '#lib/routine-view.js';
  import { colorText } from '#lib/lists.js';
  import type { Habit } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';

  /**
   * More views for the Habits page on phones (task r5f6J2Vc). Phones only get the
   * week view today. A phone mock: the real habit cards (week, month, year) on demo data, and two
   * new views drawn here (Table, Compact), with two ways to switch between them. Taps check off
   * like in the app, but only in this page.
   */

  type View = 'week' | 'month' | 'year' | 'table' | 'compact';
  const VIEWS: { id: View; label: string; isNew?: boolean; note: string }[] = [
    { id: 'week', label: 'Week', note: 'Today’s view: a card per habit with the last 7 days.' },
    {
      id: 'month',
      label: 'Month',
      note: 'The month calendar from the details on each card. Tall: about two habits per screen. Past days can be tapped here too.',
    },
    {
      id: 'year',
      label: 'Year',
      note: 'The desktop year grid: on a phone about half a year fits, older weeks are cut off on the left. Shows the long run at a glance.',
    },
    {
      id: 'table',
      label: 'Table',
      isNew: true,
      note: 'New (like Loop): a row per habit, the last 5 days as columns. All habits on one screen, any day ticked off in one tap.',
    },
    {
      id: 'compact',
      label: 'Compact',
      isNew: true,
      note: 'New: a line per habit with goal, streak and today’s check, no history. The quickest to tick through; close to Today’s strip.',
    },
  ];

  const today = new Date().toLocaleDateString('sv');
  /** Demo check-ins: the same every load (a seeded random walk per habit). */
  function demo(
    id: string,
    name: string,
    icon: string,
    color: string,
    goal: HabitGoal,
    rate: number,
    seed: number,
  ): Habit {
    const checkins: Habit['data']['checkins'] = {};
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const target = goal.per === 'day' ? goal.count : 1;
    for (let i = 1; i < 240; i++) {
      const date = shiftDate(today, -i);
      const r = rnd();
      if (r < rate) checkins[date] = { count: target, skipped: false };
      else if (r < rate + 0.04) checkins[date] = { count: 0, skipped: true };
      else if (target > 1 && r < rate + 0.15)
        checkins[date] = { count: Math.ceil(target / 2), skipped: false };
    }
    const startDate = shiftDate(today, -239);
    return {
      id,
      listId: null,
      routine: routineOf({ goal }),
      mode: 'together' as const,
      joined: [],
      takesPart: true,
      byPerson: { '': checkins },
      name,
      description: '',
      icon,
      color,
      goal,
      reminders: [],
      order: id,
      category: null,
      archivedAt: null,
      createdBy: null,
      data: { goal, startDate, checkins, routine: routineOf({ goal }) },
    };
  }
  let habits = $state<Habit[]>([
    demo('a', 'Stretch', 'lucide:person-standing', 'green', { per: 'day', count: 1 }, 0.85, 7),
    demo('b', 'Drink water', 'lucide:glass-water', 'blue', { per: 'day', count: 8 }, 0.6, 11),
    demo('c', 'Read', 'lucide:book-open', 'orange', { per: 'day', count: 1 }, 0.7, 23),
    demo('d', 'Run', 'lucide:footprints', 'red', { per: 'week', count: 3 }, 0.4, 5),
    demo('e', 'No phone in bed', 'lucide:moon', 'purple', { per: 'day', count: 1 }, 0.55, 3),
  ]);

  function checkin(id: string, date: string, c: CheckinChange) {
    const h = habits.find((h) => h.id === id);
    if (!h) return;
    h.data.checkins = { ...h.data.checkins, [date]: { count: c.count, skipped: c.skipped } };
  }

  onMount(() => {
    document.getElementById('boot-shell')?.remove();
  });

  let view = $state<View>('week');
  let switcher = $state<'menu' | 'row'>('menu');
  let menuOpen = $state(false);
  const current = $derived(VIEWS.find((v) => v.id === view)!);

  const tableDays = $derived(Array.from({ length: 5 }, (_, i) => shiftDate(today, i - 4)));

  let holder = $state(0);
  const PHONE = { width: 360, height: 720 };
  const scale = $derived(holder ? Math.min(1, holder / PHONE.width) : 1);

  const fill = (h: Habit, date: string) => {
    const s = dayState(h.data, date, today);
    return s === 'done'
      ? 'bg-current'
      : s === 'partial'
        ? 'bg-current/35'
        : s === 'skipped'
          ? 'bg-muted-foreground/35'
          : s === 'off' || s === 'none'
            ? 'bg-muted/50'
            : 'bg-muted';
  };
</script>

{#snippet views()}
  {#if view === 'table'}
    <div class="px-3 pt-1" data-testid="habits-table">
      <div class="text-muted-foreground flex items-end gap-1 pb-1 text-[11px]">
        <span class="flex-1"></span>
        {#each tableDays as d (d)}
          <span class="flex w-8 flex-col items-center leading-tight">
            <span>{weekdayName(new Date(`${d}T12:00`).getDay(), 'narrow')}</span>
            <span class={cn('tabular-nums', d === today && 'text-foreground font-semibold')}
              >{Number(d.slice(8))}</span
            >
          </span>
        {/each}
      </div>
      {#each habits as h (h.id)}
        {@const stats = habitStats(h.data, today, weekStartsOn())}
        <div
          class={cn(
            'flex items-center gap-1 border-t py-2',
            colorText(h.color) || 'text-primary-text',
          )}
        >
          <ListIcon list={habitIcon(h)} class="size-5 shrink-0" />
          <span class="min-w-0 flex-1 pl-1.5">
            <span class="text-foreground block truncate text-sm">{h.name}</span>
            {#if stats.streak}<span
                class="text-muted-foreground flex items-center gap-0.5 text-[11px]"
                ><Flame class="size-3 text-orange-500" />{stats.streak}</span
              >{/if}
          </span>
          {#each tableDays as d (d)}
            {@const c = h.data.checkins[d]}
            {@const target = h.goal.per === 'day' ? h.goal.count : 1}
            <button
              type="button"
              class={cn(
                'flex size-8 items-center justify-center rounded-md text-[11px] font-medium tabular-nums',
                fill(h, d),
                d === today && 'ring-foreground/60 ring-1',
              )}
              aria-label="{h.name} {d}"
              onclick={() =>
                checkin(
                  h.id,
                  d,
                  target > 1
                    ? { count: ((c?.count ?? 0) + 1) % (target + 1), skipped: false }
                    : ((t) => (t === 'edit' ? tapChange(h, d) : t))(dayTap(h, d)),
                )}
            >
              {#if target > 1 && (c?.count ?? 0) > 0 && (c?.count ?? 0) < target}<span
                  class="text-foreground">{c?.count}</span
                >{:else if (c?.count ?? 0) >= target}<Check class="size-4 text-white" />{/if}
            </button>
          {/each}
        </div>
      {/each}
      <p class="text-muted-foreground mt-2 text-[11px]">
        Tap a day: done → skipped → not done. Count habits count up. The habit opens its details.
      </p>
    </div>
  {:else if view === 'compact'}
    <div class="flex flex-col gap-1.5 px-3 pt-1" data-testid="habits-compact">
      {#each habits as h (h.id)}
        {@const stats = habitStats(h.data, today, weekStartsOn())}
        <div
          class={cn(
            'bg-card flex items-center gap-3 rounded-xl border px-3 py-2',
            colorText(h.color) || 'text-primary-text',
          )}
        >
          <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-current/12">
            <ListIcon list={habitIcon(h)} class="size-4.5" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="text-foreground block truncate text-sm font-medium">{h.name}</span>
            <span class="text-muted-foreground flex items-center gap-2 text-xs">
              <span class="truncate">{goalLabel(h.goal)}</span>
              {#if stats.streak}<span class="text-foreground flex items-center gap-0.5"
                  ><Flame class="size-3 text-orange-500" />{stats.streak}</span
                >{/if}
              {#if stats.rate !== null}<span>{Math.round(stats.rate * 100)}%</span>{/if}
            </span>
          </span>
          <HabitCheck habit={h} {today} ontap={() => checkin(h.id, today, tapChange(h, today))} />
        </div>
      {/each}
    </div>
  {:else}
    <div class="flex flex-col gap-3 px-3 pt-1">
      {#each habits as h (h.id)}
        <HabitCard
          habit={h}
          {today}
          mode={view}
          onselect={() => {}}
          oncheckin={(date: string, c: CheckinChange) => checkin(h.id, date, c)}
          ontap={() => checkin(h.id, today, tapChange(h, today))}
        />
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet phone()}
  <div
    class="bg-background text-foreground relative flex flex-col overflow-hidden rounded-[28px] border shadow-sm"
    style:width="{PHONE.width}px"
    style:height="{PHONE.height}px"
  >
    <header class="flex items-center gap-1 px-3 pt-4 pb-2">
      <h2 class="flex-1 pl-1 text-lg font-semibold">Habits</h2>
      {#if switcher === 'menu'}
        <button
          type="button"
          class="hover:bg-accent flex h-9 items-center gap-1 rounded-md px-2 text-sm"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="habits-view-button"
          onclick={() => (menuOpen = !menuOpen)}
        >
          <LayoutGrid class="size-4.5" />{current.label}
        </button>
      {/if}
      <span class="flex size-11 items-center justify-center"><Plus class="size-5" /></span>
    </header>
    {#if switcher === 'row'}
      <div class="flex gap-1 overflow-x-auto px-3 py-1" role="radiogroup" aria-label="View">
        {#each VIEWS as v (v.id)}
          <button
            type="button"
            role="radio"
            aria-checked={view === v.id}
            class={cn(
              'shrink-0 rounded-full border px-3 py-1 text-xs font-medium',
              view === v.id
                ? 'bg-primary text-primary-foreground border-primary'
                : 'text-muted-foreground',
            )}
            onclick={() => (view = v.id)}>{v.label}</button
          >
        {/each}
      </div>
    {/if}
    <div class="min-h-0 flex-1 overflow-y-auto pb-24">{@render views()}</div>
    <!-- The bottom bar, for the room it takes -->
    <div
      class="bg-popover absolute inset-x-6 bottom-4 flex h-14 items-center justify-around rounded-full border shadow-lg"
    >
      <span class="text-muted-foreground text-xs">Tasks</span>
      <span class="text-primary-text text-xs font-medium">Habits</span>
      <span
        class="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-full"
        ><Plus class="size-6" /></span
      >
      <span class="text-muted-foreground text-xs">Search</span>
      <span class="text-muted-foreground text-xs">More</span>
    </div>
    {#if menuOpen}
      <button
        type="button"
        class="absolute inset-0 z-10 bg-black/30"
        aria-label="Close"
        onclick={() => (menuOpen = false)}
      ></button>
      <div
        class="bg-popover absolute inset-x-2 bottom-2 z-20 rounded-2xl border p-1.5 shadow-xl"
        role="menu"
      >
        <p class="text-muted-foreground px-3 pt-1 pb-1 text-xs font-medium">View</p>
        {#each VIEWS as v (v.id)}
          <button
            type="button"
            role="menuitemradio"
            aria-checked={view === v.id}
            class="hover:bg-accent flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm"
            onclick={() => {
              view = v.id;
              menuOpen = false;
            }}
          >
            <span class="flex-1">{v.label}</span>
            {#if view === v.id}<Check class="text-primary-text size-4" />{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/snippet}

<div class="bg-background text-foreground flex min-h-dvh flex-col lg:h-dvh">
  <header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
    <h1 class="text-base font-semibold">Habit views on phones</h1>
    <Button size="sm" variant="ghost" class="ml-auto h-7" href="/">Back to the app</Button>
  </header>

  <div class="flex flex-1 flex-col gap-6 p-4 lg:min-h-0 lg:flex-row">
    <div class="min-w-0 lg:flex-1" bind:clientWidth={holder}>
      <div
        class="mx-auto"
        style:width="{PHONE.width * scale}px"
        style:height="{PHONE.height * scale}px"
      >
        <div style:transform="scale({scale})" class="origin-top-left">{@render phone()}</div>
      </div>
      <p class="text-muted-foreground mt-2 text-center text-xs">
        A mockup with the real cards on demo data: switch views, tap checks and days.
      </p>
    </div>

    <aside class="flex min-w-0 flex-col gap-4 pb-8 lg:w-[26rem] lg:shrink-0 lg:overflow-y-auto">
      <section>
        <h2 class="mb-2 text-sm font-semibold">1. Views</h2>
        <div class="flex flex-wrap gap-1" role="radiogroup" aria-label="View">
          {#each VIEWS as v (v.id)}
            <button
              type="button"
              role="radio"
              aria-checked={view === v.id}
              class={cn(
                'rounded-full border px-3 py-1 text-sm',
                view === v.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'hover:bg-accent',
              )}
              data-testid="lab-view"
              onclick={() => (view = v.id)}>{v.label}{v.isNew ? ' (new)' : ''}</button
            >
          {/each}
        </div>
        <p class="text-muted-foreground mt-2 text-sm">{current.note}</p>
      </section>
      <section>
        <h2 class="mb-2 text-sm font-semibold">2. Switching on the phone</h2>
        <div class="flex flex-wrap gap-1" role="radiogroup" aria-label="Switcher">
          {#each [['menu', 'A: button in the header'], ['row', 'B: chips under the header']] as const as [id, label] (id)}
            <button
              type="button"
              role="radio"
              aria-checked={switcher === id}
              class={cn(
                'rounded-full border px-3 py-1 text-sm',
                switcher === id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'hover:bg-accent',
              )}
              onclick={() => {
                switcher = id;
                menuOpen = false;
              }}>{label}</button
            >
          {/each}
        </div>
        <p class="text-muted-foreground mt-2 text-sm">
          {switcher === 'menu'
            ? 'A: the view’s name next to +, a tap opens a menu from the bottom (like the other phone menus). No room taken from the habits; one tap more.'
            : 'B: all views as chips above the cards, one tap to switch, always visible; takes a row and scrolls sideways if more views come.'}
        </p>
      </section>
      <section class="bg-muted/50 rounded-lg p-3 text-sm">
        <h3 class="mb-1 font-semibold">Chosen</h3>
        <ul class="text-muted-foreground list-disc space-y-1 pl-5">
          <li>
            <b class="text-foreground">Week, Month, Year and the new Table</b> on phones. Table is the
            one a phone lacks most: every habit and the last days on one screen. Compact is close to Today’s
            strip, so I’d leave it out.
          </li>
          <li>Table on desktop too (wider: the last 14 days), so both have the same choice.</li>
          <li>
            <b class="text-foreground">A</b> (header button + bottom menu): the view is picked rarely,
            the habits keep the room.
          </li>
          <li>The phone remembers its own view (Week by default), apart from the desktop’s.</li>
        </ul>
      </section>
    </aside>
  </div>
</div>
