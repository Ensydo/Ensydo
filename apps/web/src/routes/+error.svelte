<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { crash, thrown } from '#lib/crash.svelte.js';
  import { reportError } from '#lib/report.js';

  /**
   * The last resort, instead of SvelteKit's bare "500 Internal Error": something outside the
   * guarded parts failed (lib/crash.svelte.ts), so only a reload brings the page back. The root
   * layout's toast says so, and that nothing was lost.
   */
  let { error }: { error?: unknown } = $props();

  onMount(() => {
    reportError('error page', thrown(error ?? page.error));
    crash.show(true);
  });
</script>

<div class="bg-background min-h-dvh" data-testid="error-page"></div>
