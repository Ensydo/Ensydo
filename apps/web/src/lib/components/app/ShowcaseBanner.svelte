<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import type { List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Banner from './Banner.svelte';

  /**
   * At the top of a showcase project: removes it, every list inside and its filter in one tap
   * (to the trash, with Undo, kW8sunid).
   */
  const { list }: { list: List } = $props();
  const { lists, shell } = getWorkspace();
  const showcase = $derived(lists.showcaseOf(list.id));
</script>

{#if showcase}
  {#snippet remove()}
    <Button
      size={shell.phone ? 'default' : 'sm'}
      variant="outline"
      class="bg-transparent"
      onclick={() => void lists.removeShowcase(list)}
      data-testid="showcase-remove">{m.showcase_remove()}</Button
    >
  {/snippet}
  <!-- One design with every other banner (Banner; bJcSv1Do) -->
  <Banner
    tone="offer"
    icon={Sparkles}
    title={m.showcase_remove_desc()}
    actions={remove}
    class="mt-(--below-title) mb-3 max-sm:mx-1 md:mx-2"
    data-testid="showcase-banner"
  />
{/if}
