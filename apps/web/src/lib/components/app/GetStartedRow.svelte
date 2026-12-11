<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import { Button } from '#lib/components/ui/button/index.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { m } from '#lib/i18n.js';
  import GetStartedSteps from './GetStartedSteps.svelte';
  import ProgressRing from './ProgressRing.svelte';

  /**
   * Get started atop the Inbox and Today while steps are open (NDThBpTl; only there since
   * 7PC9CFC9, not in every list, nor in a list shared with you): a
   * card with the next step (the next one follows right away; ⌃ folds it into a row until the
   * next start), the row opens in place to every step, with Hide (Undo) at its end. No view of its
   * own, no ✕. Part of the view's scrolled content, so it scrolls away with the tasks (WgBVGppR);
   * boards (no page scroll) keep it above their columns.
   */
  let { class: cls = '' }: { class?: string } = $props();
  const card = $derived(getStarted.card !== null && !getStarted.expanded);
  const progress = $derived(m.start_progress({ done: getStarted.done, total: getStarted.total }));
</script>

<!-- It steps back with the rows while a task stands out (its ground isn't the page's, so the shade
     under them didn't reach it: DgFuMRL1). -->
<div class={['below-title shrink-0 pb-2', cls]} data-steps-back data-testid="start-host">
  <div
    class="island-surface text-foreground flex w-full flex-col rounded-page"
    data-testid={card ? 'start-card' : 'start-row'}
    data-open={getStarted.expanded || undefined}
  >
    {#if card}
      <div class="flex flex-col gap-1.5 px-3.5 pt-2 pb-3.5">
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground focus-ring -mx-1.5 flex min-h-9 items-center gap-2 rounded-md px-1.5 text-xs"
          aria-label={m.start_fold()}
          onclick={() => (getStarted.folded = true)}
          data-testid="start-fold"
        >
          <span class="flex-1 text-start font-medium">{m.start_title()}</span>
          <span class="text-primary-text font-medium tabular-nums" data-testid="start-progress"
            >{progress}</span
          >
          <ChevronUp class="size-4" />
        </button>
        <GetStartedSteps mode="card" />
      </div>
    {:else}
      <button
        type="button"
        class="focus-ring flex min-h-control items-center gap-2.5 rounded-sheet px-3 py-2 text-start text-row font-medium sm:text-sm"
        aria-expanded={getStarted.expanded}
        onclick={() => (getStarted.expanded = !getStarted.expanded)}
        data-testid="start-toggle"
      >
        <ProgressRing done={getStarted.done} total={getStarted.total} coloured class="size-5" />
        <span class="flex-1">{m.start_title()}</span>
        <span class="text-muted-foreground text-xs tabular-nums" data-testid="start-progress"
          >{progress}</span
        >
        {#if getStarted.expanded}<ChevronUp
            class="text-subtle-foreground size-4"
          />{:else}<ChevronDown class="text-subtle-foreground size-4" />{/if}
      </button>
      {#if getStarted.expanded}
        <div class="flex flex-col gap-3 px-3.5 pt-1 pb-3">
          <GetStartedSteps mode="list" />
          <Button
            variant="ghost"
            size="sm"
            class="text-muted-foreground -ms-3 self-start"
            onclick={() => {
              getStarted.expanded = false;
              getStarted.hide();
            }}
            data-testid="start-hide">{m.start_hide()}</Button
          >
        </div>
      {/if}
    {/if}
  </div>
</div>
