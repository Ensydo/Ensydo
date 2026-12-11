<script lang="ts">
  import { onMount } from 'svelte';
  import type { List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListNotes from './ListNotes.svelte';

  /** A list's description: saved on the list, and focusable from the list menu. */
  const { list }: { list: List } = $props();
  const { data, shell } = getWorkspace();

  let notes = $state<ListNotes | null>(null);

  onMount(() => {
    const focus = () => void notes?.focus();
    shell.focusListDescription = focus;
    return () => {
      if (shell.focusListDescription === focus) shell.focusListDescription = null;
    };
  });
</script>

{#key list.id}
  <ListNotes
    bind:this={notes}
    value={list.description}
    hideEmpty={shell.phone}
    onsave={(description) => {
      const id = list.id;
      void data.updateList(id, { description });
    }}
  />
{/key}
