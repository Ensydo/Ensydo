<script lang="ts">
  import type { HistoryEvent } from '@ensydo/kernel';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import HistoryTimeline from './HistoryTimeline.svelte';
  import SheetMenu from './SheetMenu.svelte';

  /**
   * A task's history (without its comments, which the task shows itself), opened from its ⋯
   * menu: a dialog, on phones a sheet.
   */
  let {
    open = $bindable(false),
    events,
    title,
    touch = false,
  }: { open: boolean; events: HistoryEvent[]; title: string; touch?: boolean } = $props();

  const { data } = getWorkspace();
</script>

{#if touch}
  <SheetMenu bind:open title={m.history_tab()} testid="task-activity" sheet>
    <div class="px-3 pb-2">
      <HistoryTimeline {events} view={data.view} step={20} />
    </div>
  </SheetMenu>
{:else}
  <Dialog.Root bind:open>
    <Dialog.Content class="max-h-[85dvh] overflow-y-auto sm:max-w-md" data-testid="task-activity">
      <Dialog.Header>
        <Dialog.Title>{m.history_tab()}</Dialog.Title>
        <Dialog.Description class="truncate">{title || m.untitled()}</Dialog.Description>
      </Dialog.Header>
      <HistoryTimeline {events} view={data.view} step={20} />
    </Dialog.Content>
  </Dialog.Root>
{/if}
