<script lang="ts">
  import type { HistoryEvent, View } from '@ensydo/kernel';
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import Archive from '@lucide/svelte/icons/archive';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
  import Check from '@lucide/svelte/icons/check';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import UserRound from '@lucide/svelte/icons/user-round';
  import { app } from '#lib/app.svelte.js';
  import { dayLabel, localDate } from '#lib/dates.js';
  import { onDestroy, untrack } from 'svelte';
  import { timeAgo } from '#lib/devices.js';
  import { formatDateTime, formatTime } from '#lib/format.svelte.js';
  import { Gradually } from '#lib/gradually.svelte.js';
  import { dayOf, describe } from '#lib/history.js';
  import { m } from '#lib/i18n.js';
  import { notePreview } from '#lib/notes.js';
  import { formerMember, unnamed } from '#lib/people.js';
  import { tip } from '#lib/tip.js';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * One task's events as a timeline, newest first (its ⋯ menu's Activity): a line runs from one to
   * the next through the days. Updates and History show cards instead (ActivityCards).
   */
  let {
    events,
    view,
    step = 60,
  }: {
    events: HistoryEvent[];
    view: View;
    /** How many show at first, and how many more each "Show more" adds */
    step?: number;
  } = $props();

  let shown = $state(0);
  const limit = $derived(Math.max(shown, step));
  // A screenful of events at once, the others a frame or a few later (all 60 at once took
  // ~150 ms on a phone).
  const gradually = new Gradually(12, 12);
  // (Once, as it's shown: a new event later just shows.)
  gradually.start(untrack(() => Math.min(events.length, step)));
  onDestroy(() => gradually.stop());
  const visible = $derived(events.slice(0, Math.min(limit, gradually.limit)));
  const today = localDate();
  // Today's events say how long ago (the clock time in the tip); older ones sit under their
  // day, so the clock time says more there. Ticks each minute so "2 minutes ago" stays true.
  let now = $state(Date.now());
  const tick = setInterval(() => (now = Date.now()), 60_000);
  onDestroy(() => clearInterval(tick));
  function when(at: number): string {
    const d = new Date(at);
    return dayOf(at) === dayOf(now)
      ? timeAgo(d.toISOString(), now)
      : formatTime(d.getHours(), d.getMinutes());
  }

  const me = $derived(app.me?.id);
  const listNames = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const names = new Map<string, string>();
    for (const l of [...view.lists, ...view.archivedLists, ...view.trashedLists])
      names.set(l.id, l.inbox ? m.list_inbox() : l.name || m.untitled());
    return names;
  });
  const areas = $derived(
    new Set(
      [...view.lists, ...view.archivedLists, ...view.trashedLists]
        .filter((l) => l.kind === 'area')
        .map((l) => l.id),
    ),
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

  /** Days and events in one go, so the line goes through both */
  const rows = $derived.by(() => {
    const out: ({ day: string } | { key: string; e: HistoryEvent })[] = [];
    let day = '';
    for (const e of visible) {
      const d = dayOf(e.at);
      if (d !== day) out.push({ day: (day = d) });
      out.push({ key: e.key, e });
    }
    return out;
  });
  const sectionNames = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const names = new Map<string, string>();
    for (const l of [...view.lists, ...view.archivedLists, ...view.trashedLists])
      for (const s of l.sections) names.set(s.id, s.name);
    return names;
  });
  const describeIt = (e: HistoryEvent) =>
    describe(e, {
      listName: (id) => listNames.get(id) ?? null,
      personName: personName(e.list),
      sectionName: (id) => sectionNames.get(id) ?? null,
      isArea: (id) => areas.has(id),
      me,
    });

  const icons = {
    created: Plus,
    completed: Check,
    cancelled: CircleSlash,
    reopened: RotateCcw,
    deleted: Trash2,
    restored: RotateCcw,
    archived: Archive,
    unarchived: ArchiveRestore,
    moved: ArrowRightLeft,
    edited: Pencil,
    assigned: UserRound,
    comment: MessageSquare,
  };

  function commentLine(e: HistoryEvent): string | null {
    if (!e.comment) return null;
    const c = view.tasks.get(e.item)?.comments.find((x) => x.id === e.comment);
    const line = c ? notePreview(c.body, 1)[0] : '';
    return line ? (line.length > 140 ? `${line.slice(0, 139)}…` : line) : null;
  }
</script>

<ol class="flex flex-col" data-testid="history-timeline">
  {#each rows as row, i ('day' in row ? `day:${row.day}` : row.key)}
    {@const last = i === rows.length - 1}
    {#if 'day' in row}
      <li class="relative flex items-center gap-3 pt-2 pb-3">
        <!-- The line passes the day's label. -->
        {#if i > 0}<span class="bg-border absolute top-0 left-[11.5px] h-3 w-px" aria-hidden="true"
          ></span>{/if}
        {#if !last}<span
            class="bg-border absolute top-5 bottom-0 left-[11.5px] w-px"
            aria-hidden="true"
          ></span>{/if}
        <span class="flex w-6 shrink-0 justify-center" aria-hidden="true">
          <span class="bg-muted-foreground/50 size-2 rounded-full"></span>
        </span>
        <h3 class="section-label">
          {dayLabel(row.day, today)}
        </h3>
      </li>
    {:else}
      {@const e = row.e}
      {@const text = describeIt(e)}
      {@const Icon = icons[e.kind]}
      {@const quoted = e.kind === 'comment' ? commentLine(e) : null}
      <li class="relative flex gap-3 pb-4" data-testid="history-event" data-kind={e.kind}>
        {#if !last}<span
            class="bg-border absolute top-7 bottom-0 left-[11.5px] w-px"
            aria-hidden="true"
          ></span>{/if}
        <span class="relative mt-0.5 size-6 shrink-0">
          {#if e.by}
            <MemberAvatar userId={e.by} email={emailOf(e.by, e.list)} class="size-6" />
          {:else}
            <span
              class="bg-muted text-muted-foreground flex size-6 items-center justify-center rounded-full"
            >
              <UserRound class="size-3.5" />
            </span>
          {/if}
          <span
            class="bg-background text-muted-foreground absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border [&_svg]:size-2.5"
            aria-hidden="true"
          >
            <Icon />
          </span>
        </span>
        <div class="min-w-0 flex-1 text-sm leading-snug">
          <p class="min-w-0 break-words">
            {text.action}{#if text.detail}<span class="text-muted-foreground">
                · {text.detail}</span
              >{/if}
          </p>
          {#if quoted}
            <p class="bg-fill-quiet mt-1 rounded-md px-2 py-1 text-meta break-words">{quoted}</p>
          {/if}
          <p class="text-muted-foreground mt-0.5 flex min-w-0 flex-wrap gap-x-1.5 text-xs">
            <span>{who(e)}</span>
            {#if e.via === 'mcp'}
              <span aria-hidden="true">·</span>
              <span data-testid="history-via">{m.history_via_mcp()}</span>
            {/if}
            <span aria-hidden="true">·</span>
            <time datetime={new Date(e.at).toISOString()} {...tip(formatDateTime(new Date(e.at)))}
              >{when(e.at)}</time
            >
          </p>
        </div>
      </li>
    {/if}
  {/each}
</ol>
{#if events.length > limit}
  <TextButton
    variant="load"
    class="ml-9 self-start"
    data-testid="history-more"
    onclick={() => (shown = limit + step)}
  >
    {m.history_show_more()}
  </TextButton>
{/if}
