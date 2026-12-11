<script lang="ts">
  import type { Snippet } from 'svelte';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import { Label } from '#lib/components/ui/label/index.js';

  /**
   * A labelled field of the screens before the app: the label, a quiet link beside it (Forgot
   * password?), the field, and under it what went wrong or a hint.
   */
  let {
    label,
    for: id,
    aside,
    error,
    hint,
    hintTestid,
    children,
  }: {
    label: string;
    for: string;
    /** Beside the label, at the end (a quiet link) */
    aside?: Snippet;
    /** What went wrong with this field: shown under it instead of the hint */
    error?: string | null;
    hint?: string | null;
    hintTestid?: string;
    children: Snippet;
  } = $props();
</script>

<div class="flex flex-col gap-2">
  <div class="flex items-center justify-between gap-2">
    <Label for={id}>{label}</Label>
    {#if aside}<div class="-my-3 flex pointer-coarse:-my-4">{@render aside()}</div>{/if}
  </div>
  {@render children()}
  {#if error}
    <p class="text-destructive flex items-start gap-1.5 text-sm" role="alert">
      <CircleAlert class="mt-0.5 size-4 shrink-0" />{error}
    </p>
  {:else if hint}
    <p class="text-muted-foreground text-sm" data-testid={hintTestid}>{hint}</p>
  {/if}
</div>
