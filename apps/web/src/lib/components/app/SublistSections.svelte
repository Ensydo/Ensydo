<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import TaskRows from './TaskRows.svelte';

  /** An area's lists (model.sublists), each a section with its tasks; its heading opens the list. */
  const { nav, model } = getWorkspace();
  const { show } = nav;
  const { sublists } = $derived(model);
</script>

{#each sublists as sub (sub.id)}
  {@const top = sub.open.filter((t) => !t.parent)}
  <h2 class="mt-4 px-2 pb-1">
    <button
      type="button"
      class="hover:text-foreground flex items-center gap-1.5 text-sm font-semibold"
      aria-label={m.sublist_open({ name: sub.name || m.untitled() })}
      data-testid="sublist-section"
      onclick={() => show(sub.id)}
    >
      <ListIcon list={sub} />
      {sub.name || m.untitled()}
      <span class="text-muted-foreground text-xs font-normal">{top.length || ''}</span>
      <ChevronRight class="text-muted-foreground size-3.5" />
    </button>
  </h2>
  <TaskRows
    tasks={top}
    showList={false}
    showSection
    reason={m.drag_reason_sublist({ name: sub.name || m.untitled() })}
    nested
  />
{/each}
