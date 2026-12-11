<script lang="ts">
  import CircleAlert from '@lucide/svelte/icons/circle-alert';

  /** What went wrong, where no single field is to blame (a server that didn't answer). */
  let { message, testid }: { message: string | null | undefined; testid?: string } = $props();
</script>

{#if message}
  <p
    class="bg-destructive-soft text-destructive rounded-control flex items-start gap-2 p-3 text-sm"
    role="alert"
    data-testid={testid}
  >
    <CircleAlert class="mt-0.5 size-4 shrink-0" /><span>{message}</span>
  </p>
{/if}
