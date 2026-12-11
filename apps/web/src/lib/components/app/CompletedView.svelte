<script lang="ts">
  import TagFilterBar from './TagFilterBar.svelte';
  import EmptyState from './EmptyState.svelte';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { dayLabel } from '#lib/dates.js';
  import type { Task } from '#lib/tasks.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import SectionHeader from './SectionHeader.svelte';
  import TaskRows from './TaskRows.svelte';
  import WindowedRows from './WindowedRows.svelte';

  const { nav, model, lists } = getWorkspace();
  const { today } = $derived(nav);
  const { completed } = $derived(model);
  /** History's Won't do tab: the won't-do tasks, the same way (mOU9siuA) */
  const kind = $derived(nav.current === 'wontdo' ? 'wontdo' : 'completed');

  /** Tasks per part of a day: a day can hold a hundred (an agent's list) */
  const PART = 10;
  /** Parts per chunk the fix builds at a time: up to 30 rows */
  const PARTS_PER_CHUNK = 3;
  /**
   * The days split into parts of PART tasks, as WindowedRows items, so only the rows near the
   * screen are built, however many a day holds. The first part of a day carries its heading; a
   * folded day is that heading alone.
   */
  const parts = $derived(
    completed.flatMap((g) => {
      if (lists.collapsed.current.includes(`${kind}:${g.day}`))
        return [{ id: g.day, group: g, first: true, tasks: [] as Task[] }];
      const out = [];
      for (let i = 0; i < g.tasks.length; i += PART)
        out.push({
          id: i ? `${g.day}:${i}` : g.day,
          group: g,
          first: i === 0,
          tasks: g.tasks.slice(i, i + PART),
        });
      return out;
    }),
  );
</script>

{#snippet part(p: { group: { day: string; tasks: Task[] }; first: boolean; tasks: Task[] })}
  {#if p.first}
    {@const foldKey = `${kind}:${p.group.day}`}
    <SectionHeader
      section={null}
      label={dayLabel(p.group.day, today)}
      count={p.group.tasks.length}
      collapsed={lists.collapsed.current.includes(foldKey)}
      ontoggle={() => lists.toggleCollapsed(foldKey)}
    />
  {/if}
  {#if p.tasks.length}
    <TaskRows tasks={p.tasks} showList showSection reason={m.drag_reason_completed()} />
  {/if}
{/snippet}

<div
  class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[max(1.5rem,calc(var(--gs,var(--g,0rem))+0.5rem))] md:pe-[max(1.5rem,calc(var(--ge,var(--g,0rem))+0.5rem))]"
  {@attach scrollFade}
  data-testid="completed-view"
>
  <!-- Laid out as a list's (BOuZt1bm): the filter bar scrolls away with the tasks. -->
  <TagFilterBar inline />
  <!-- Only the rows near the screen are built (WindowedRows, up to 30 per chunk), the others are
       boxes of their height until they scroll near: all ~200 rows at once took ~400 ms on a
       phone, and so did the first four days of a list where agents tick off 50 tasks a day. -->
  <ul>
    <WindowedRows items={parts} chunk={PARTS_PER_CHUNK} idsOf={(p) => p.tasks.map((t) => t.id)}>
      {#snippet row(p)}
        <li class="list-none">{@render part(p)}</li>
      {/snippet}
    </WindowedRows>
  </ul>
  {#if completed.length === 0}
    <EmptyState text={kind === 'wontdo' ? m.empty_wontdo() : m.empty_completed()} />
  {/if}
</div>
