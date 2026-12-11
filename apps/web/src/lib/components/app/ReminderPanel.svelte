<script lang="ts">
  import { m } from '#lib/i18n.js';
  import Bell from '@lucide/svelte/icons/bell';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import { MAX_REMINDERS, type Due } from '@ensydo/core';
  import {
    ALL_DAY_REMINDERS,
    eveningReminders,
    localDate,
    longDate,
    reminderChipLabel,
    reminderLabel,
    reminderWhen,
    timeLabel,
    TIMED_REMINDERS,
  } from '#lib/dates.js';
  import { hour12 } from '#lib/format.svelte.js';
  import {
    enableNotifications,
    notificationState,
    type NotificationState,
  } from '#lib/notifications.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import PickWheel from './PickWheel.svelte';

  /**
   * The reminders before one of a task's dates, on the When sheet's Reminder page: what's set,
   * each as the moment it fires, then the common ones to add with a tap (a set one is pressed, and
   * a tap takes it away again), and "Other…" for any other one on a wheel. Offsets are minutes
   * relative to the date's time, or to midnight of its day when it has none (see the item schema).
   */
  let {
    anchor,
    due,
    reminders,
    onchange,
    large = false,
    evening = false,
  }: {
    /** Which date they're before: the deadline's are red */
    anchor: 'start' | 'deadline';
    due: Due;
    reminders: number[];
    onchange: (reminders: number[]) => void;
    large?: boolean;
    /** A "This Evening" task: the evening's hours instead of 9:00 and days before */
    evening?: boolean;
  } = $props();
  const timed = $derived(!!due.time);
  const red = $derived(anchor === 'deadline');
  let otherOpen = $state(false);

  const ws = getWorkspace();
  const tonight = $derived(evening && !timed && due.date === (ws?.nav.today ?? localDate()));
  /** What's set, earliest first */
  const set = $derived([...reminders].sort((a, b) => a - b));
  /** The common ones to add. This evening's are its next hours, earliest first. */
  const chips = $derived(
    tonight ? eveningReminders() : [...(timed ? TIMED_REMINDERS : ALL_DAY_REMINDERS)],
  );
  const full = $derived(reminders.length >= MAX_REMINDERS);
  /** The chips say only what differs; the label above them says the rest (the user, 2026-12-03) */
  const chipsLabel = $derived(
    tonight
      ? m.action_add()
      : timed
        ? m.reminders_add_before()
        : m.reminders_add_days({ time: timeLabel('09:00') }),
  );
  /** This evening's are its hours; the rest how long before */
  const chipLabel = (offset: number) =>
    tonight
      ? timeLabel(
          `${String(Math.floor(offset / 60)).padStart(2, '0')}:${String(offset % 60).padStart(2, '0')}`,
        )
      : reminderChipLabel(offset, timed);

  const context = $derived.by(() => {
    const day = longDate(due.date);
    const when = due.time ? `${day}, ${timeLabel(due.time)}` : m.reminders_all_day({ date: day });
    return red ? m.reminders_for_deadline({ when }) : m.reminders_for({ when });
  });

  function toggle(offset: number) {
    onchange(
      reminders.includes(offset) ? reminders.filter((r) => r !== offset) : [...reminders, offset],
    );
  }

  let notifications = $state<NotificationState | null>(null);
  $effect(() => {
    if (reminders.length && notifications === null) {
      void notificationState().then((s) => (notifications = s));
    }
  });

  // "Other…": a wheel. Without a time: which day (from the day itself back), hour and minute;
  // with one: how long before, in which unit.
  const DAYS = [0, 1, 2, 3, 4, 5, 6, 7, 14];
  const MINUTE = 1;
  const HOUR = 60;
  const DAY = 24 * HOUR;
  const WEEK = 7 * DAY;
  /** How many of each unit the amount column goes up to */
  const MOST: Record<number, number> = { [MINUTE]: 60, [HOUR]: 48, [DAY]: 31, [WEEK]: 52 };
  let wheel = $state({ day: 0, hour: 9, minute: 0, amount: 15, unit: MINUTE });
  let picker = $state<{ settle: () => void }>();
  /** The amount, at most what its unit's column goes up to */
  const amount = $derived(Math.min(wheel.amount, MOST[wheel.unit] ?? 60));

  const pad = (n: number) => String(n).padStart(2, '0');
  const range = (from: number, to: number, step = 1) =>
    Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
  const columns = $derived(
    timed
      ? [
          {
            key: 'amount' as const,
            label: m.how_long_before(),
            items: range(1, MOST[wheel.unit] ?? 60).map((n) => ({ value: n, label: String(n) })),
            value: amount,
          },
          {
            key: 'unit' as const,
            label: m.unit(),
            wide: true,
            items: [
              { value: MINUTE, label: m.unit_minutes_short() },
              { value: HOUR, label: m.unit_hours_short() },
              { value: DAY, label: m.unit_days() },
              { value: WEEK, label: m.unit_weeks() },
            ],
            value: wheel.unit,
          },
        ]
      : [
          {
            key: 'day' as const,
            label: m.reminder_day(),
            wide: true,
            items: DAYS.map((d) => ({
              value: d,
              label:
                d === 0
                  ? m.reminder_on_the_day()
                  : m.reminder_before({
                      amount:
                        d % 7 === 0 ? m.unit_week({ count: d / 7 }) : m.unit_day({ count: d }),
                    }),
            })),
            value: wheel.day,
          },
          {
            key: 'hour' as const,
            label: m.time_hour(),
            items: range(0, 23).map((h) => ({
              value: h,
              label: hour12() ? `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}` : pad(h),
            })),
            value: wheel.hour,
          },
          {
            key: 'minute' as const,
            label: m.time_minute(),
            items: range(0, 55, 5).map((n) => ({ value: n, label: pad(n) })),
            value: wheel.minute,
          },
        ],
  );
  const other = $derived(
    timed ? -amount * wheel.unit : -wheel.day * DAY + wheel.hour * HOUR + wheel.minute,
  );
  const canAdd = $derived(!full && !reminders.includes(other));
</script>

<div class={cn('flex flex-col gap-2.5 px-3 pt-1 pb-3', large && 'gap-3 px-4')}>
  <p
    class={cn('text-muted-foreground px-0.5 text-meta', large && 'text-sm')}
    data-testid="reminders-{anchor}"
  >
    {context}
  </p>

  <!-- What's set: rows apart by a gap of the sheet's colour, no lines. -->
  <ul class="flex flex-col gap-0.5 overflow-hidden rounded-surface" data-testid="reminders-set">
    {#each set as offset (offset)}
      <li
        class={cn(
          'bg-fill-quiet flex min-h-12 items-center gap-2.5 py-1.5 ps-3 pe-1.5',
          large && 'min-h-13 gap-3',
        )}
        data-testid="reminder-set"
      >
        <Bell
          class={cn('size-4 shrink-0', red ? 'text-destructive' : 'text-muted-foreground')}
          aria-hidden="true"
        />
        <span class="flex min-w-0 flex-1 flex-col leading-tight">
          <span
            class={cn('truncate text-meta', large && 'text-row', red && 'text-destructive')}
            data-testid="reminder-when">{reminderWhen(due, offset)}</span
          >
          <span class={cn('text-muted-foreground truncate text-xs', large && 'text-meta')}
            >{reminderLabel(offset, timed)}</span
          >
        </span>
        <button
          type="button"
          class={cn(
            'text-muted-foreground hover:bg-accent hover:text-foreground focus-ring grid size-8 shrink-0 place-items-center rounded-full',
            large && 'size-9',
          )}
          aria-label={m.reminder_remove()}
          onclick={() => onchange(reminders.filter((r) => r !== offset))}
        >
          <X class="size-4" />
        </button>
      </li>
    {:else}
      <li class={cn('bg-fill-quiet text-muted-foreground p-3 text-meta', large && 'text-sm')}>
        {m.reminders_none_yet()}
      </li>
    {/each}
  </ul>

  {#if reminders.length && notifications && notifications !== 'on'}
    <p class="text-muted-foreground px-0.5 text-xs" role="status">
      {#if notifications === 'off'}
        {m.notifications_off()}
        <button
          type="button"
          class="text-foreground underline underline-offset-4"
          onclick={async () => (notifications = await enableNotifications())}
        >
          {m.turn_on()}
        </button>
      {:else if notifications === 'blocked'}
        {m.settings_notifications_blocked()}
      {:else}
        {m.notifications_unsupported_short()}
      {/if}
    </p>
  {/if}

  <div class="flex flex-col gap-1.5">
    <p class={cn('text-muted-foreground px-0.5 pt-1 text-xs font-medium', large && 'text-meta')}>
      {chipsLabel}
    </p>
    <div class="flex flex-wrap gap-1.5">
      {#each chips as offset (offset)}
        {@const on = reminders.includes(offset)}
        <button
          type="button"
          class={cn(
            'bg-fill-quiet hover:bg-accent focus-ring h-9 rounded-pill px-3.5 text-meta font-medium disabled:pointer-events-none disabled:opacity-50',
            large && 'h-9.5 text-sm',
            on &&
              (red
                ? 'bg-destructive hover:bg-destructive text-white'
                : 'bg-state text-state-foreground hover:bg-state'),
          )}
          aria-pressed={on}
          disabled={!on && full}
          onclick={() => toggle(offset)}>{chipLabel(offset)}</button
        >
      {/each}
    </div>
    <!-- Any other: a row of its own, an action rather than one more choice (the user, 2026-12-03) -->
    <button
      type="button"
      class={cn(
        'text-primary-text hover:bg-accent focus-ring -mx-0.5 inline-flex h-9 items-center gap-1.5 self-start rounded-control px-2 text-meta font-medium',
        large && 'h-10 text-sm',
        otherOpen && 'bg-accent',
      )}
      aria-expanded={otherOpen}
      data-testid="reminder-custom-{anchor}"
      onclick={() => (otherOpen = !otherOpen)}
    >
      <Plus class="size-4" />
      {m.reminder_other()}
    </button>
  </div>

  {#if otherOpen}
    <div class="flex flex-col gap-2.5" data-testid="reminder-other">
      <PickWheel
        {columns}
        {large}
        bind:this={picker}
        onchange={(key, value) => {
          wheel[key] = value;
          if (key === 'unit') wheel.amount = Math.min(wheel.amount, MOST[value] ?? 60);
        }}
        after={timed ? before : undefined}
      />
      <div class="flex items-center gap-2.5">
        <span
          class={cn('min-w-0 flex-1 truncate text-meta font-semibold', large && 'text-row')}
          data-testid="reminder-other-when">{reminderWhen(due, other)}</span
        >
        <button
          type="button"
          class={cn(
            'bg-state text-state-foreground focus-ring h-9 shrink-0 rounded-control px-4 text-meta font-semibold disabled:opacity-40',
            large && 'h-10 text-sm',
            red && 'bg-destructive text-white',
          )}
          disabled={!canAdd}
          onclick={() => {
            // A column still turning counts at the row it shows.
            picker?.settle();
            if (!canAdd) return;
            onchange([...reminders, other]);
            otherOpen = false;
          }}
        >
          {m.action_add()}
        </button>
      </div>
    </div>
  {/if}
</div>

{#snippet before()}
  <span class="text-muted-foreground">{m.before()}</span>
{/snippet}
