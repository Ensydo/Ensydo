<script lang="ts">
  import CloudCheck from '@lucide/svelte/icons/cloud-check';
  import CloudOff from '@lucide/svelte/icons/cloud-off';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { SyncState } from '#lib/app.svelte.js';
  import { cn } from '#lib/utils.js';

  let { state, class: className = 'size-4' }: { state: SyncState; class?: string } = $props();
</script>

{#if state === 'synced'}
  <CloudCheck class={className} />
{:else if state === 'syncing'}
  <RefreshCw class={cn(className, 'animate-spin')} />
{:else if state === 'offline'}
  <!-- Red like a failed sync: changes stay on this device until it's back. -->
  <CloudOff class={cn(className, 'text-destructive')} />
{:else}
  <TriangleAlert class={cn(className, 'text-destructive')} />
{/if}
