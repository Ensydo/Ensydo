<script lang="ts">
  import type { HistoryEvent, View } from '@ensydo/kernel';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import UserRound from '@lucide/svelte/icons/user-round';
  import { SvelteSet } from 'svelte/reactivity';
  import { onDestroy } from 'svelte';
  import { app } from '#lib/app.svelte.js';
  import { cardLines, feedCards, seenLineAt, type CardLine } from '#lib/activity-feed.js';
  import { dayLabel, localDate } from '#lib/dates.js';
  import { timeAgo } from '#lib/devices.js';
  import { formatDateTime, formatTime } from '#lib/format.svelte.js';
  import { dayOf, describe, runSummary } from '#lib/history.js';
  import { m } from '#lib/i18n.js';
  import { notePreview } from '#lib/notes.js';
  import { formerMember, unnamed } from '#lib/people.js';
  import { tip } from '#lib/tip.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import TaskRow from './TaskRow.svelte';

  /**
   * Updates and History as cards (vdCQhbAj): one card per task
   * (or list) per day, under the day's label. On top the task's own row, as its list shows it
   * (list and section, dates, tags, people, the checkbox: ticking it here ticks the task), then
   * who did what, newest first, a comment with its first lines. With `fresh`, what's new carries a
   * dot and, with `seenLine`, a line marks where the seen cards start: the order never changes
   * with what's been seen.
   */
  let {
    events,
    view,
    fresh,
    seenLine = false,
    onopenlist,
    step = 60,
  }: {
    events: HistoryEvent[];
    view: View;
    fresh?: (e: HistoryEvent) => boolean;
    seenLine?: boolean;
    onopenlist?: (listId: string) => void;
    /** How many events show at first, and how many more each "Show more" adds */
    step?: number;
  } = $props();

  const { model, sel, act } = getWorkspace();
  const isFresh = (e: HistoryEvent) => !!fresh?.(e);

  let shown = $state(0);
  const limit = $derived(Math.max(shown, step));
  const cards = $derived(feedCards(events.slice(0, limit)));
  const seenAt = $derived(seenLine ? seenLineAt(cards, isFresh) : -1);

  /** A card shows this many lines, the rest behind "N more changes" */
  const LINES = 3;
  const unfolded = new SvelteSet<string>();

  let now = $state(Date.now());
  const tick = setInterval(() => (now = Date.now()), 60_000);
  const today = $derived(localDate(new Date(now)));
  onDestroy(() => clearInterval(tick));
  /** Today's say how long ago (the clock time in the tip); older ones their clock time */
  function when(at: number): string {
    const d = new Date(at);
    return dayOf(at) === dayOf(now)
      ? timeAgo(d.toISOString(), now)
      : formatTime(d.getHours(), d.getMinutes());
  }

  const me = $derived(app.me?.id);
  const allLists = $derived([...view.lists, ...view.archivedLists, ...view.trashedLists]);
  const listsById = $derived(new Map(allLists.map((l) => [l.id, l])));
  const listName = (id: string) => {
    const l = listsById.get(id);
    return l ? (l.inbox ? m.list_inbox() : l.name || m.untitled()) : null;
  };
  const areas = $derived(new Set(allLists.filter((l) => l.kind === 'area').map((l) => l.id)));
  const sectionNames = $derived(
    new Map(allLists.flatMap((l) => l.sections.map((s) => [s.id, s.name] as const))),
  );
  const emailOf = (userId: string, listId: string) =>
    userId === me
      ? (app.me?.email ?? null)
      : (app.membersOf(listId).find((u) => u.id === userId)?.email ?? null);
  const who = (e: HistoryEvent) =>
    !e.by
      ? m.comment_someone()
      : e.by === me
        ? m.comment_you()
        : app.nameOf(e.by, emailOf(e.by, e.list)) || unnamed(app, e.list, e.by);
  const personName = (listId: string) => (id: string) =>
    app.nameOf(id, emailOf(id, listId)) ||
    (formerMember(app, listId, id) ? m.user_former_member() : null);
  const describeIt = (e: HistoryEvent) =>
    describe(e, {
      listName,
      personName: personName(e.list),
      sectionName: (id) => sectionNames.get(id) ?? null,
      isArea: (id) => areas.has(id),
      me,
    });
  /** A line's words: one change with its detail, or several in one ("Moved, commented") */
  function says(line: CardLine): { action: string; detail: string | null } {
    if (line.events.length === 1) return describeIt(line.events[0]!);
    return {
      action: runSummary(line.events.toReversed().map((x) => describeIt(x).action)),
      detail: null,
    };
  }
  /** A comment's first lines, as the card quotes it */
  function quote(e: HistoryEvent): string | null {
    if (!e.comment) return null;
    const c = view.tasks.get(e.item)?.comments.find((x) => x.id === e.comment);
    const text = c ? notePreview(c.body, 3).join(' ') : '';
    return text ? (text.length > 280 ? `${text.slice(0, 279)}…` : text) : null;
  }
</script>

<ol class="flex flex-col" data-testid="feed-cards">
  {#each cards as card, i (card.key)}
    {#if i === seenAt}
      <li
        class="text-muted-foreground flex items-center gap-2 pt-4 pb-1 text-xs"
        role="presentation"
        data-testid="feed-seen-line"
      >
        <span class="bg-subtle-foreground size-1.5 rounded-full" aria-hidden="true"></span>
        {m.updates_seen_line()}
      </li>
    {/if}
    {#if i === 0 || cards[i - 1]!.day !== card.day}
      <li class="pt-4 pb-2 first:pt-0" role="presentation">
        <h3 class="section-label">{dayLabel(card.day, today)}</h3>
      </li>
    {/if}
    {@const e0 = card.events[0]!}
    {@const onList = card.on === 'list'}
    {@const task = onList ? undefined : view.tasks.get(card.item)}
    {@const lines = cardLines(card.events, isFresh)}
    {@const open = unfolded.has(card.key) || lines.length <= LINES + 1}
    {@const newCount = card.events.filter(isFresh).length}
    <li
      class={[
        'bg-fill-quiet/50 dark:bg-fill-quiet mb-2 flex flex-col rounded-card px-1 pt-1 pb-2',
        fresh && !newCount && 'opacity-80',
      ]}
      data-testid="feed-card"
      data-item={card.item}
      data-on={card.on}
      data-fresh={newCount > 0 || undefined}
    >
      {#if task}
        <ul data-testid="feed-card-task">
          <TaskRow
            {task}
            list={model.listsById.get(task.listId)}
            sectionName={model.sectionNameOf(task)}
            selected={sel.isSelected(task.id)}
            onselect={(e) => sel.pick(task.id, e)}
            onhold={() => sel.hold(task.id)}
            onpick={() => sel.swipePick(task.id)}
            ontoggle={(d) => act.toggle(task, d)}
            menu={act.taskMenu(task)}
            tint={model.tintOf(task)}
            still
          />
        </ul>
      {:else if onList}
        {@const l = listsById.get(card.item)}
        {@const name = listName(card.item)}
        {#if l && name && onopenlist}
          <button
            type="button"
            class="hover:bg-accent/60 focus-ring flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left"
            data-testid="history-list-name"
            onclick={() => onopenlist(card.item)}
          >
            <ListIcon list={l} class="size-4 shrink-0" />
            <span
              class={[
                'min-w-0 flex-1 truncate font-medium',
                view.trashedLists.some((x) => x.id === l.id) &&
                  'text-muted-foreground line-through',
              ]}>{name}</span
            >
            <ChevronRight class="text-subtle-foreground size-4 shrink-0" aria-hidden="true" />
          </button>
        {:else}
          <span class="text-muted-foreground truncate px-2 py-1.5 font-medium"
            >{e0.title ?? m.history_gone_list()}</span
          >
        {/if}
      {:else}
        <span class="text-muted-foreground truncate px-2 py-1.5 font-medium"
          >{e0.title || m.history_gone_task()}</span
        >
      {/if}
      <!-- Under the task's title, right of its checkbox (the mockup): the row's padding, box and
           gap (TaskRow: px-2, ROW_CHECKBOX 1.1875rem / size-4, gap 0.6875rem / gap-2.5). -->
      <ol
        class="flex flex-col gap-1.5 ps-[2.375rem] pe-2 pt-1 text-sm leading-snug md:ps-[2.125rem]"
      >
        {#each open ? lines : lines.slice(0, LINES) as line (line.key)}
          {@const e = line.events[0]!}
          {@const text = says(line)}
          {@const q = e.kind === 'comment' ? quote(e) : null}
          <li
            class="flex gap-2.5"
            data-testid="history-event"
            data-kind={e.kind}
            data-entries={line.events.length}
            data-fresh={line.fresh || undefined}
          >
            <span class="relative mt-px size-5 shrink-0">
              {#if e.by}
                <!-- eslint-disable ensydo-style/tokens -->
                <MemberAvatar
                  userId={e.by}
                  email={emailOf(e.by, e.list)}
                  class="size-5"
                  fallbackClass="text-[9px]"
                />
                <!-- eslint-enable ensydo-style/tokens -->
              {:else}
                <span
                  class="bg-muted text-muted-foreground flex size-5 items-center justify-center rounded-full"
                >
                  <UserRound class="size-3" />
                </span>
              {/if}
              {#if line.fresh}
                <span
                  class="bg-primary ring-background absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2"
                  data-testid="history-new-dot"
                  aria-hidden="true"
                ></span>
                <span class="sr-only">{m.history_new()}</span>
              {/if}
            </span>
            <div class="min-w-0 flex-1">
              <p class="min-w-0 break-words">
                <span class="font-medium" data-testid="history-who">{who(e)}</span>
                <span class={line.fresh || !fresh ? '' : 'text-muted-foreground'}
                  >{text.action}</span
                >{#if text.detail}<span class="text-muted-foreground">
                    · {text.detail}</span
                  >{/if}{#if e.via === 'mcp'}<span
                    class="text-muted-foreground"
                    data-testid="history-via"
                  >
                    · {m.history_via_mcp()}</span
                  >{/if}
              </p>
              {#if q}
                <p
                  class="bg-background/60 mt-1 line-clamp-3 rounded-md px-2 py-1 text-meta break-words"
                  data-testid="history-quote"
                >
                  {q}
                </p>
              {/if}
            </div>
            <time
              class="text-muted-foreground shrink-0 pt-px text-xs whitespace-nowrap tabular-nums"
              datetime={new Date(e.at).toISOString()}
              {...tip(formatDateTime(new Date(e.at)))}>{when(e.at)}</time
            >
          </li>
        {/each}
      </ol>
      {#if !open}
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground focus-ring ms-[4rem] mt-1 flex md:ms-[3.75rem] items-center gap-0.5 self-start rounded-sm px-1 py-0.5 text-xs"
          data-testid="feed-card-more"
          onclick={() => unfolded.add(card.key)}
        >
          {m.history_more_changes({ count: lines.length - LINES })}
          <ChevronDown class="size-3.5" />
        </button>
      {/if}
    </li>
  {/each}
</ol>
{#if events.length > limit}
  <button
    type="button"
    class="text-primary-text hover:bg-accent self-start rounded-md px-2 py-1 text-sm font-medium"
    data-testid="history-more"
    onclick={() => (shown = limit + step)}
  >
    {m.history_show_more()}
  </button>
{/if}
