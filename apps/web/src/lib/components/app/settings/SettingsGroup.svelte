<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '#lib/utils.js';

  /**
   * A group of settings: a rounded card with rows split by hairlines (SettingsRow), its name
   * above it and a quiet note below, like the phone's list of sections (task pPydryye, look A).
   */
  let {
    title,
    desc,
    note,
    id,
    testid,
    class: className,
    children,
  }: {
    title?: string;
    desc?: string;
    note?: string;
    /** The title's id, for aria-labelledby */
    id?: string;
    testid?: string;
    class?: string;
    children: Snippet;
  } = $props();
</script>

<section class="flex flex-col" aria-labelledby={title ? id : undefined} data-testid={testid}>
  {#if title}
    <h4 {id} class="settings-title px-4 pb-1.5">
      {title}
    </h4>
  {/if}
  {#if desc}<p class="text-muted-foreground px-4 pb-2 text-xs">{desc}</p>{/if}
  <div
    class={cn(
      'bg-card ring-outline flex flex-col overflow-hidden rounded-page py-1 ring-1',
      className,
    )}
  >
    {@render children()}
  </div>
  {#if note}<p class="text-muted-foreground px-4 pt-1.5 text-xs">{note}</p>{/if}
</section>
