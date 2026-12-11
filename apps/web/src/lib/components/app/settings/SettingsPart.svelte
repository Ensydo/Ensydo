<script lang="ts">
  import type { Snippet } from 'svelte';

  /**
   * One former page inside a merged one (Your data, Privacy & security, Help): its
   * name, then what it's for and its groups, each the same distance apart (a page's own
   * intro, like Backup's, sits where a `desc` would).
   */
  let {
    title,
    desc,
    testid,
    children,
  }: {
    title: string;
    desc?: string;
    testid?: string;
    children: Snippet;
  } = $props();
</script>

<section class="flex flex-col gap-2 not-first:pt-6" data-testid={testid}>
  <h4 class="settings-title px-4 sm:px-0">{title}</h4>
  <div class="flex flex-col gap-4">
    {#if desc}
      <p class="text-muted-foreground text-sm max-sm:px-4 max-sm:text-meta">{desc}</p>
    {/if}
    {@render children()}
  </div>
</section>
