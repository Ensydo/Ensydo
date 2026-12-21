<script lang="ts">
  import { checkInOnce, type TimelineEntry } from '@ensydo/kernel';
  import AlarmClock from '@lucide/svelte/icons/alarm-clock';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Eye from '@lucide/svelte/icons/eye';
  import Repeat from '@lucide/svelte/icons/repeat';
  import { ROW_CHECKBOX, TASK_CHECKBOX } from '#lib/checkbox.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { dayLabel, localDate, weekdayShort } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { priority } from '#lib/priority.js';
  import { SNOOZE_MINUTES } from '#lib/reminder-notification.js';
  import {
    openReminder,
    reminderRowButton,
    reminderSubject,
    reminderTime,
    reminderTimeCol,
  } from '#lib/reminder-rows.js';
  import { withList } from '#lib/reminder-text.js';
  import { swipeable } from '#lib/swipe.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import { MenuSheet, menuParts, type MenuKind } from './menu-sheet/index.js';

  /**
   * One reminder as an agenda row (vdCQhbAj): its time, the box
   * that deals with it (the task's checkbox; a habit's round one checks it in for today, the only
   * day whose reminders wait), its name with what it was for and its list, and a chevron: the row
   * opens its task or habit.
   *
   * A missed one (OrmvtmCK) keeps the title's room:
   * the title takes up to two lines, the time moves into the short line under it ("9:00 · Deadline
   * · Inbox"; For you, `explain`: "9:00 · Deadline Today"), a seen one just has no dot, and what
   * else it does (Seen, Snooze, Open) is in its ⋯ and, on touch, behind a swipe to the left.
   */
  let {
    entry: e,
    note,
    missed = false,
    fresh = false,
    explain = false,
    days,
    onseen,
    testid,
  }: {
    entry: TimelineEntry;
    /** What it was for ("Deadline", "Missed Mon, Tue") */
    note: string;
    /** Fired and still waiting: the short line, ⋯ and the swipe */
    missed?: boolean;
    /** Not seen anywhere yet, what the bell counts: a dot on its box, as on new lines (OrmvtmCK) */
    fresh?: boolean;
    /** For you: no list, the line says when it reminded and why it waits */
    explain?: boolean;
    /** A repeat that missed several days: "Missed Mon, Tue" (with `explain`) */
    days?: string;
    /** Marks it seen on every device (with `fresh`) */
    onseen?: () => void;
    testid: string;
  } = $props();

  const ws = getWorkspace();
  const { data, act, reminders } = ws;
  const view = $derived(data.view);
  const today = $derived(localDate(new Date(reminders.now)));
  const s = $derived(reminderSubject(view, e));
  const task = $derived(e.type === 'item' ? view.tasks.get(e.id) : undefined);
  /** A habit's box: only today's reminders wait to be checked in */
  const habitBox = $derived(e.type === 'habit' && (e.occ || today) === today);
  const canSeen = $derived(fresh && !!onseen);
  /** Missed ones: their own day's time, else the day ("Thu") */
  const time = $derived(
    !missed || localDate(e.at) === today ? reminderTime(e.at) : weekdayShort(localDate(e.at)),
  );

  /** For you's short line: when it reminded (or a repeat's days), then what for ("9:00 · Deadline Today") */
  const why = $derived.by(() => {
    const day = localDate(e.at);
    const at = day === today ? reminderTime(e.at) : `${weekdayShort(day)} ${reminderTime(e.at)}`;
    let rest: string | undefined;
    if (task) {
      if (e.source === 'start' && task.start)
        rest = m.reminders_starts({ when: dayLabel(task.start.date, today) });
      else if (e.source === 'deadline' && task.deadline)
        rest = m.deadline_label({ when: dayLabel(task.deadline.date, today) });
    } else rest = m.reminders_habit_open_short();
    return { first: days ?? at, rest };
  });

  function checkIn() {
    const id = e.id;
    const day = e.occ || today;
    void data.edit(() => checkInOnce(data.engine(), id, day));
  }
  function snooze() {
    const until = new Date(Date.now() + SNOOZE_MINUTES * 60_000).toISOString();
    act.change(e.id, { snoozedUntil: until });
    open = false;
  }
  function seenNow() {
    onseen?.();
    open = false;
  }

  /**
   * A touch swipe to the left lays its actions open behind it (Seen, Snooze), one to the right or a
   * tap anywhere else closes them again. Made once (TaskRow, CNUNel4v).
   */
  const swipe = $state({ dx: 0, active: false, armed: false });
  let open = $state(false);
  let actionsW = $state(0);
  let row = $state<HTMLElement>();
  const hasActions = () => missed && (canSeen || !!task);
  const swipeRow = swipeable({
    state: swipe,
    enabled: (dir) => hasActions() && (dir === 'left' ? !open : open),
    onswipe: (dir) => (open = dir === 'left'),
  });
  /** Never further than its actions: past them, a little resistance */
  const shift = $derived.by(() => {
    const x = (open ? -actionsW : 0) + swipe.dx;
    return x < -actionsW ? -actionsW + (x + actionsW) / 6 : x;
  });
  $effect(() => {
    if (!open) return;
    // A tap elsewhere only closes it: the click it makes doesn't act too.
    const swallow = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    const away = (ev: PointerEvent) => {
      if (row?.contains(ev.target as Node)) return;
      open = false;
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, true), 600);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  });
  // Nothing left behind it (seen elsewhere, a habit's Seen done): closed.
  $effect(() => {
    if (!canSeen && !task) open = false;
  });

  /** Phones: ⋯ is the app's bottom sheet (ws38nyWK) */
  const phone = $derived(ws.shell.phone);
  let menuOpen = $state(false);
</script>

{#snippet menuItems(kind: MenuKind)}
  {@const P = menuParts(kind)}
  {#if canSeen}
    <P.Item onSelect={seenNow} data-testid="reminder-menu-seen">
      <Eye />{m.reminders_mark_seen()}
    </P.Item>
  {/if}
  {#if task}
    <P.Item onSelect={snooze} data-testid="reminder-menu-snooze">
      <AlarmClock />{m.notif_snooze({ minutes: SNOOZE_MINUTES })}
    </P.Item>
  {/if}
  <P.Item onSelect={() => openReminder(ws, e)} data-testid="reminder-menu-open">
    <ChevronRight />{m.reminders_open()}
  </P.Item>
{/snippet}

{#snippet more()}
  {#if phone}
    <Button
      variant="ghost"
      size="icon-sm"
      class="text-muted-foreground shrink-0"
      aria-label={m.reminders_actions()}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      data-testid="reminder-more"
      onclick={() => (menuOpen = true)}><Ellipsis /></Button
    >
    <MenuSheet bind:open={menuOpen} title={s?.title ?? ''} testid="reminder-menu-sheet">
      {@render menuItems('sheet')}
    </MenuSheet>
  {:else}
    <DropdownMenu.Root bind:open={menuOpen}>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground shrink-0"
            aria-label={m.reminders_actions()}
            data-testid="reminder-more"><Ellipsis /></Button
          >
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="min-w-44">
        {@render menuItems('dropdown')}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
{/snippet}

{#if s}
  <li
    class={cn('relative flex flex-col', (open || swipe.active) && 'overflow-hidden')}
    data-testid={testid}
    data-seen={(missed && !fresh) || undefined}
    bind:this={row}
  >
    {#if missed && hasActions()}
      <!-- Behind the row: what a swipe to the left lays open -->
      <div
        bind:clientWidth={actionsW}
        inert={!open}
        class={cn(
          'absolute inset-y-0 right-0 flex items-stretch gap-1 py-0.5',
          !open && !swipe.active && 'opacity-0',
        )}
        data-testid="reminder-swipe-actions"
      >
        {#if canSeen}
          <button
            type="button"
            class="bg-secondary text-secondary-foreground focus-ring flex flex-col items-center justify-center gap-0.5 rounded-lg px-3 text-xs font-medium"
            data-testid="reminder-swipe-seen"
            onclick={seenNow}
            ><Eye class="size-4" aria-hidden="true" />{m.reminders_mark_seen()}</button
          >
        {/if}
        {#if task}
          <button
            type="button"
            class="bg-primary text-primary-foreground focus-ring flex flex-col items-center justify-center gap-0.5 rounded-lg px-3 text-xs font-medium"
            data-testid="reminder-swipe-snooze"
            title={m.notif_snooze({ minutes: SNOOZE_MINUTES })}
            onclick={snooze}
            ><AlarmClock class="size-4" aria-hidden="true" />{m.reminders_snooze()}</button
          >
        {/if}
      </div>
    {/if}
    <div
      class={cn(
        'bg-background relative flex items-center gap-1 touch-pan-y md:-me-2',
        !swipe.active && 'transition-transform duration-(--motion-move) ease-(--ease-out)',
      )}
      style:transform={shift ? `translateX(${shift}px)` : undefined}
      {@attach missed ? swipeRow : undefined}
    >
      {#if !missed}<span class={cn(reminderTimeCol(), 'whitespace-nowrap')}>{time}</span>{/if}
      <span
        class={cn(
          'relative flex w-6 shrink-0 justify-center',
          missed && 'self-start pt-[0.4rem] md:pt-[0.3rem]',
        )}
      >
        {#if task}
          <TaskCheckbox
            checked={!!task.completedAt}
            cancelled={task.cancelled}
            onchange={(d) => void act.toggle(task, d)}
            aria-label={task.completedAt ? m.mark_not_done() : m.mark_done()}
            class={cn(
              TASK_CHECKBOX,
              ROW_CHECKBOX,
              task.priority &&
                !task.completedAt &&
                `${priority(task.priority).border} ${priority(task.priority).fill}`,
            )}
            data-priority={task.priority || undefined}
            data-testid="reminder-done"
          />
        {:else if habitBox}
          <!-- A habit's box is round, as its check-ins are -->
          <TaskCheckbox
            checked={false}
            onchange={checkIn}
            aria-label={m.habit_check({ name: s.title })}
            class={cn(TASK_CHECKBOX, ROW_CHECKBOX, 'rounded-full')}
            data-testid="reminder-done"
          />
        {/if}
        {#if fresh}
          <!-- (On the box's corner; with no box, where the box would be) -->
          <span
            class={cn(
              'bg-primary ring-background pointer-events-none absolute size-2 rounded-full ring-2',
              task || habitBox
                ? missed
                  ? 'top-[0.3rem] right-0 md:top-[0.2rem]'
                  : '-top-0.5 right-0'
                : missed
                  ? 'top-[0.85rem] left-1/2 -translate-x-1/2 md:top-[0.7rem]'
                  : 'top-1/2 left-1/2 -translate-1/2',
            )}
            data-testid="reminder-new-dot"
            aria-hidden="true"
          ></span>
        {/if}
      </span>
      <button
        type="button"
        class={cn(reminderRowButton, 'ms-0')}
        onclick={() => (open ? (open = false) : openReminder(ws, e))}
        data-testid="reminder-open"
      >
        <span class="flex min-w-0 flex-1 flex-col">
          {#if fresh}<span class="sr-only">{m.history_new()}</span>{/if}
          <span
            class={cn(
              'min-w-0 font-medium md:text-sm md:font-normal',
              missed ? 'line-clamp-2' : 'truncate',
            )}
            data-testid="reminder-title">{s.title}</span
          >
          {#if explain}
            <span class="text-muted-foreground min-w-0 text-xs" data-testid="reminder-why"
              ><span class={fresh ? 'text-primary-text' : undefined}>{why.first}</span>{why.rest
                ? ` · ${why.rest}`
                : ''}</span
            >
          {:else if missed}
            <span class="text-muted-foreground min-w-0 truncate text-xs" data-testid="reminder-why"
              ><span class={fresh ? 'text-primary-text font-medium' : undefined}>{time}</span
              >{` · ${withList(note, s.list)}`}</span
            >
          {:else}<span class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
              {#if s.habit && !s.icon}
                <Repeat class="size-3.5 shrink-0" aria-hidden="true" />
              {:else}
                <ListIcon
                  list={{ icon: s.icon, color: s.color, inbox: !s.habit && !!s.inbox }}
                  class={cn('size-3.5', !s.habit && s.inbox && !s.color && 'text-inbox')}
                />
              {/if}
              <span class="min-w-0 truncate">{withList(note, s.list)}</span>
            </span>{/if}
        </span>
        {#if !missed}<ChevronRight
            class="text-subtle-foreground size-4 shrink-0"
            aria-hidden="true"
          />{/if}
      </button>
      <!-- (Nothing but Open in it: the row opens it already) -->
      {#if missed && hasActions()}{@render more()}{/if}
    </div>
  </li>
{/if}
