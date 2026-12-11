<script lang="ts">
  import * as Sidebar from '#lib/components/ui/sidebar/index.js';
  import Plus from '@lucide/svelte/icons/plus';
  import { m } from '#lib/i18n.js';
  import { touchOnly } from '#lib/pointer.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import HabitShowTree from './HabitShowTree.svelte';
  import type { Snippet } from 'svelte';

  /** The sidebar's New habit row, first in the first block */
  let { head }: { head?: Snippet } = $props();

  const { habits } = getWorkspace();

  /** Desktop, the sidebar in Habits: New habit, then which habits the page shows */
</script>

<Sidebar.Group>
  <Sidebar.Menu>
    {@render head?.()}
  </Sidebar.Menu>
</Sidebar.Group>

<Sidebar.Group class="pt-0">
  {#if habits.keys.length}
    <HabitShowTree />
  {:else}
    <!-- No habits yet: what the place is for, and a way to add one, as Tasks' "No lists yet"
         (SidebarColumn). -->
    <Sidebar.Menu aria-label={m.view_habits()}>
      <li>
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground bg-fill-quiet focus-ring w-full rounded-control px-3 py-3 text-center text-xs"
          onclick={() => habits.create(habits.pageList)}
          data-testid="habits-sidebar-empty"
        >
          {#if touchOnly()}
            {m.habits_sidebar_empty_touch()}
          {:else}
            {m.habits_sidebar_empty_before()}
            <Plus class="inline size-3 align-[-2px]" />
            {m.habits_sidebar_empty_after()}
          {/if}
        </button>
      </li>
    </Sidebar.Menu>
  {/if}
</Sidebar.Group>
