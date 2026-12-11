<script lang="ts">
  import { DONE_SECTION } from '#lib/workspace/views.js';
  import { markGroupFold } from '#lib/motion.svelte.js';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import { m } from '#lib/i18n.js';
  import { chip } from '#lib/chip.js';
  import { cn } from '#lib/utils.js';
  import type { Task } from '#lib/tasks.js';
  import { COMPLETE } from '#lib/workspace/drag.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import CompleteDrop from './CompleteDrop.svelte';
  import SectionHeader from './SectionHeader.svelte';
  import ShowOlder from './ShowOlder.svelte';
  import TaskRow from './TaskRow.svelte';
  import WindowedRows from './WindowedRows.svelte';

  let {
    done,
    showList,
    showSection = false,
    drop = false,
    older,
  }: {
    done: Task[];
    showList: boolean;
    /** Each task's section beside its title */
    showSection?: boolean;
    drop?: boolean;
    /** Offer the older ones (cold, not read yet) of this list; '' for all lists */
    older?: string;
  } = $props();

  const { model, sel, shell, act, drag, data } = getWorkspace();
  const { doneOpen } = model;
  /** Older ones to offer: the section shows for them alone too */
  const olderCount = $derived(older === undefined ? 0 : (data.olderCount(older) ?? 0));

  /** Won't-do tasks among them: counted apart, and chips to show one kind only (mOU9siuA) */
  const wontCount = $derived(done.reduce((n, t) => n + (t.cancelled ? 1 : 0), 0));
  let kind = $state<'all' | 'done' | 'wontdo'>('all');
  const rows = $derived(
    !wontCount || kind === 'all' ? done : done.filter((t) => t.cancelled === (kind === 'wontdo')),
  );
  const count = $derived(
    wontCount
      ? `${done.length - wontCount} · ${m.wontdo_count({ count: wontCount })}`
      : done.length,
  );
  const KINDS = [
    { id: 'all', label: () => m.wontdo_kind_all() },
    { id: 'done', label: () => m.wontdo_kind_done() },
    { id: 'wontdo', label: () => m.wontdo_name() },
  ] as const;
</script>

<!-- Like any other section: the same heading and rows, only muted. -->
{#if drop && drag.dragSource && !done.some((t) => t.id === drag.dragSource)}
  <!-- While a task is dragged, Completed takes it, even before there is a section. -->
  <CompleteDrop id={COMPLETE} class="mt-2">
    {#if done.length}
      {@render body()}
    {:else}
      <p
        class="text-muted-foreground flex h-9 items-center gap-2 rounded-md border border-dashed px-2 text-meta font-semibold"
        data-testid="completed-section"
      >
        <CircleCheck class="size-4" />{m.view_completed()}
      </p>
    {/if}
  </CompleteDrop>
{:else}
  {@render body()}
{/if}

{#snippet body()}
  {#if done.length || olderCount}
    <div data-testid="completed-section">
      <!-- In a list: a section the switchers can jump to (the strip, Go to on phones). -->
      <!-- (In a view of tasks from several lists on phones: for the jump menu, uiGXiAgG.) -->
      <div
        data-section-id={drop ? DONE_SECTION : undefined}
        data-jump-id={!drop && shell.phone ? DONE_SECTION : undefined}
      >
        <SectionHeader
          section={null}
          label={m.view_completed()}
          {count}
          collapsed={!doneOpen.current}
          ontoggle={() => {
            markGroupFold();
            // A list's section (Completed in the filter bar) goes, and the chip is off again.
            if (doneOpen.current && model.doneMode === 'section') model.doneMode = 'off';
            else doneOpen.current = !doneOpen.current;
          }}
        />
      </div>
      {#if doneOpen.current && wontCount}
        <div
          class="flex gap-1.5 py-1"
          role="group"
          aria-label={m.view_completed()}
          data-testid="completed-kinds"
        >
          {#each KINDS as k (k.id)}
            <button
              type="button"
              aria-pressed={kind === k.id}
              class={cn(
                chip(shell.phone),
                'focus-ring cursor-pointer',
                kind === k.id
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground bg-transparent',
              )}
              data-kind={k.id}
              onclick={() => {
                markGroupFold();
                kind = k.id;
              }}>{k.label()}</button
            >
          {/each}
        </div>
      {/if}
      {#if doneOpen.current}
        <ul data-testid="completed-list">
          <WindowedRows items={rows} keep={[sel.selected?.id]}>
            {#snippet row(task)}
              <TaskRow
                {task}
                dragDisabled={m.drag_reason_completed()}
                list={showList ? model.listsById.get(task.listId) : undefined}
                sectionName={showSection ? model.sectionNameOf(task) : undefined}
                selected={sel.isSelected(task.id)}
                onselect={(e) => sel.pick(task.id, e)}
                onhold={() => sel.hold(task.id)}
                onpick={() => sel.swipePick(task.id)}
                ontoggle={(d) => act.toggle(task, d)}
                menu={act.taskMenu(task)}
                tint={model.tintOf(task)}
              />
            {/snippet}
          </WindowedRows>
        </ul>
        {#if older !== undefined}<ShowOlder spaceId={older} />{/if}
      {/if}
    </div>
  {/if}
{/snippet}
