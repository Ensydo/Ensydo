<script lang="ts">
  import type { Component } from 'svelte';

  /** Instead of the app's mark: what a screen is about (an email sent, a link expired…). */
  let {
    icon: Icon,
    tone = 'primary',
  }: { icon: Component<{ class?: string }>; tone?: 'primary' | 'muted' | 'destructive' } = $props();
</script>

<span
  class={[
    'rounded-surface grid size-12 place-items-center',
    tone === 'primary' && 'bg-primary/10 text-primary-text',
    tone === 'muted' && 'bg-muted text-muted-foreground',
    tone === 'destructive' && 'bg-destructive/10 text-destructive',
  ]}><Icon class="size-6" /></span
>
