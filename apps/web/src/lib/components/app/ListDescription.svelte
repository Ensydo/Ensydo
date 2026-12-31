<script lang="ts">
  import { onMount } from 'svelte';
  import type { List, SavedFilter } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListNotes from './ListNotes.svelte';
  import { onlyLooks } from '#lib/areas.svelte.js';
  import { markdownLite } from '#lib/markdown-lite.js';

  /**
   * A list's description, or a saved filter's (GiCPzQ4c): saved on it, and focusable from its
   * menu.
   */
  const { list, filter }: { list?: List; filter?: SavedFilter } = $props();
  const { data, shell, lists } = getWorkspace();

  let notes = $state<ListNotes | null>(null);

  onMount(() => {
    const focus = () => void notes?.focus();
    shell.focusListDescription = focus;
    return () => {
      if (shell.focusListDescription === focus) shell.focusListDescription = null;
    };
  });
</script>

{#if list && onlyLooks(list.id)}
  <!-- Only to look at (TZUZD20X): as text, as a read-only link shows it (SharedPage). -->
  {#if list.description}
    <div
      class="markdown-editor text-muted-foreground mt-1 min-w-0 text-sm"
      data-testid="list-look-notes"
    >
      <div class="tiptap">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- markdown-lite escapes everything -->
        {@html markdownLite(list.description)}
      </div>
    </div>
  {/if}
{:else}
  {#key list?.id ?? filter?.id}
    <ListNotes
      bind:this={notes}
      value={(list ? list.description : filter?.description) ?? ''}
      hideEmpty={shell.phone}
      merges
      onsave={(description, was) => {
        if (list) {
          const id = list.id;
          void data.updateList(id, { description }, was);
        } else if (filter) lists.describeFilter(filter.id, description, was);
      }}
    />
  {/key}
{/if}
