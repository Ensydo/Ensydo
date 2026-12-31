<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { watchesList } from '#lib/areas.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { RowButton } from '#lib/components/ui/row-button/index.js';
  import { dayMonth, weekdayLong, weekdayNarrow } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { plainTitle } from '#lib/links.js';
  import { formerMember } from '#lib/people.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import type { Task } from '#lib/tasks.js';
  import { weekBack, type Waiting } from '#lib/week.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ReschedulePanel from './ReschedulePanel.svelte';

  /**
   * Archive's Your week (bgP4IqRS): what got done in the last seven days and what has waited more
   * than a week, each with Move and Let go (won't do, with Undo). It only looks back: no points,
   * no goals, no comparison with another week.
   */
  const { data, nav, model, sel, act } = getWorkspace();

  let all = $state(false);
  const week = $derived(
    weekBack(data.view, {
      today: nav.today,
      me: app.me?.id ?? null,
      all,
      watched: (l) => watchesList(l.id),
      assigneeOf: (t) =>
        t.assignee && !formerMember(app, t.listId, t.assignee) ? t.assignee : null,
    }),
  );
  const most = $derived(Math.max(1, ...week.days.map((d) => d.done)));
  const range = $derived(
    m.week_back_range({
      from: dayMonth(week.days[0]!.date),
      until: dayMonth(nav.today),
    }),
  );

  const titleOf = (t: Task) => plainTitle(t.title) || m.untitled();
  const waits = ({ count, unit }: Waiting) =>
    unit === 'days'
      ? m.week_back_days({ count })
      : unit === 'weeks'
        ? m.week_back_weeks({ count })
        : m.week_back_months({ count });
  function listName(t: Task) {
    const l = model.listsById.get(t.listId);
    return l ? (l.inbox ? m.list_inbox() : l.name || m.untitled()) : '';
  }

  /** The task whose Move is open */
  let moving = $state<string | null>(null);
  let rows = $state<HTMLElement>();
  let heading = $state<HTMLElement>();

  /** The row moved or let go, and its place: the keyboard and a screen reader go on there. */
  let leaving: { id: string; at: number } | null = null;
  const leave = (id: string) =>
    (leaving = { id, at: week.waiting.findIndex((w) => w.task.id === id) });
  $effect(() => {
    const waiting = week.waiting;
    if (!leaving || waiting.some((w) => w.task.id === leaving!.id)) return;
    const next = waiting[Math.min(leaving.at, waiting.length - 1)];
    leaving = null;
    // Something else took the focus meanwhile (a dialog, another field): it stays there.
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = next && rows?.querySelector<HTMLElement>(`[data-task-id="${next.task.id}"] button`);
    (row ?? heading)?.focus({ preventScroll: true });
  });
  function move(t: Task, date: string) {
    moving = null;
    leave(t.id);
    void act.reschedule([t], date);
  }
  function letGo(t: Task) {
    leave(t.id);
    void act.wontDo(t);
  }
</script>

<div
  class="flex-1 overflow-y-auto scrollbar-gutter-stable md:scrollbar-gutter-both px-2 pb-6 max-sm:pb-nav-room md:ps-view-start md:pe-view-end"
  {@attach scrollFade}
  data-testid="week-view"
>
  <div class="flex max-w-2xl flex-col gap-8 pt-2 max-sm:px-2">
    <section class="flex flex-col gap-4">
      <div>
        <h2 class="text-section font-semibold" data-testid="week-done">
          {week.done ? m.week_back_done({ count: week.done }) : m.week_back_none()}
        </h2>
        <p class="text-muted-foreground text-sm" data-testid="week-range">{range}</p>
      </div>
      {#if week.done}
        <ul class="flex max-w-xs gap-2" data-testid="week-days">
          {#each week.days as d (d.date)}
            <li class="flex flex-1 flex-col items-center gap-1.5">
              <span class="sr-only"
                >{m.week_back_day({ day: weekdayLong(d.date), count: d.done })}</span
              >
              <span class="flex h-12 w-full items-end" aria-hidden="true">
                <span
                  class={['w-full rounded-sm', d.done ? 'bg-state/25' : 'bg-fill-quiet']}
                  style:height={d.done ? `${Math.max(12, (d.done / most) * 100)}%` : '4%'}
                ></span>
              </span>
              <span class="text-muted-foreground text-micro" aria-hidden="true"
                >{weekdayNarrow(d.date)}</span
              >
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="flex flex-col gap-2" bind:this={rows}>
      <h2
        class="section-label focus-ring rounded-sm"
        tabindex="-1"
        bind:this={heading}
        data-testid="week-waiting"
      >
        {m.week_back_waiting()}
      </h2>
      {#if week.waiting.length}
        <ul class="flex flex-col gap-1">
          {#each week.waiting as w (w.task.id)}
            {@const title = titleOf(w.task)}
            <li
              class="flex flex-col sm:flex-row sm:items-center sm:gap-2"
              data-testid="week-waiting-row"
              data-task-id={w.task.id}
            >
              <RowButton look="person" class="flex-1" onclick={() => sel.open(w.task.id)}>
                <span class="flex min-w-0 flex-col">
                  <span class="line-clamp-2 text-row wrap-anywhere sm:text-sm">{title}</span>
                  <span class="text-muted-foreground truncate text-xs"
                    >{waits(w)} · {listName(w.task)}</span
                  >
                </span>
              </RowButton>
              <div class="flex shrink-0 gap-1 max-sm:-ms-2.5">
                <Popover.Root
                  bind:open={() => moving === w.task.id, (o) => (moving = o ? w.task.id : null)}
                >
                  <Popover.Trigger>
                    {#snippet child({ props })}
                      <Button
                        {...props}
                        variant="muted"
                        size="sm"
                        aria-label={m.week_back_move_label({ title })}
                        data-testid="week-move">{m.week_back_move()}</Button
                      >
                    {/snippet}
                  </Popover.Trigger>
                  <ReschedulePanel align="end" onpick={(date) => move(w.task, date)} />
                </Popover.Root>
                <Button
                  variant="muted"
                  size="sm"
                  aria-label={m.week_back_let_go_label({ title })}
                  data-testid="week-let-go"
                  onclick={() => letGo(w.task)}>{m.week_back_let_go()}</Button
                >
              </div>
            </li>
          {/each}
        </ul>
        {#if week.waitingCount > week.waiting.length && !all}
          <Button
            variant="muted"
            size="sm"
            class="-ms-2.5 self-start"
            data-testid="week-all"
            onclick={() => (all = true)}>{m.week_back_all({ count: week.waitingCount })}</Button
          >
        {/if}
      {:else}
        <p class="text-muted-foreground text-sm" data-testid="week-waiting-none">
          {m.week_back_waiting_none()}
        </p>
      {/if}
    </section>
  </div>
</div>
