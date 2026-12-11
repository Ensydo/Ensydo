<script lang="ts">
  import type { Snippet } from 'svelte';
  import { partFailed } from '#lib/crash.svelte.js';
  import CrashProbe from './CrashProbe.svelte';

  /**
   * A part of the app that may fail on its own (lib/crash.svelte.ts): when something in it throws
   * while rendering or in an effect, it's reported, the toast shows and the part is built again;
   * the rest of the app carries on. A part that keeps failing stays away (Reload offered).
   */
  let { where, children }: { where: string; children: Snippet } = $props();
</script>

<svelte:boundary
  onerror={(err: unknown, reset: () => void) => {
    // Built again after this turn: resetting within onerror would hit the same state mid-flush.
    if (partFailed(where, err)) setTimeout(reset, 0);
  }}
>
  <CrashProbe {where} />
  {@render children()}
</svelte:boundary>
