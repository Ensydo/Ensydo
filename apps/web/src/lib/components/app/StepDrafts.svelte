<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import type { Task } from '@ensydo/kernel';
  import { stepDrafts } from '#lib/ai/step-drafts.svelte.js';
  import { dropSteps, keepSteps, suggestSteps } from '#lib/ai/steps.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import AiConsent from './AiConsent.svelte';

  /**
   * Suggest steps' drafts under a task's subtasks (a9p7Ewvq): faded, each kept (+) or left out
   * (×), or all at once; the consent before the first request to a place shows here too.
   */
  let { task }: { task: Task } = $props();
  const ws = getWorkspace();
  const draft = $derived(stepDrafts[task.id]);
</script>

{#if draft}
  <div class="flex flex-col gap-1" data-testid="step-drafts">
    {#if draft.consent}
      <AiConsent c={draft.consent} />
    {:else if draft.busy}
      <div class="flex items-center gap-2 px-1" data-testid="steps-busy">
        <p class="text-muted-foreground flex-1 text-sm">{m.steps_thinking()}</p>
        <Button
          variant="ghost"
          size="sm"
          data-testid="steps-stop"
          onclick={() => dropSteps(task.id)}>{m.steps_stop()}</Button
        >
      </div>
    {:else if draft.error}
      <div class="flex flex-col items-start gap-2 px-1" data-testid="steps-error">
        <p class="text-muted-foreground text-sm">
          {draft.error.kind === 'answer' ? m.steps_none() : draft.error.message}
        </p>
        <div class="flex gap-2">
          <Button variant="outline" size="sm" onclick={() => void suggestSteps(ws, task)}
            >{m.ask_retry()}</Button
          >
          <Button variant="ghost" size="sm" onclick={() => dropSteps(task.id)}
            >{m.steps_discard()}</Button
          >
        </div>
      </div>
    {:else}
      <h3 class="section-label px-1 pb-1">{m.steps_heading()}</h3>
      <ul>
        {#each draft.steps as step, i (step)}
          <!-- Faded: a draft, not a subtask yet -->
          <li
            class="text-subtle-foreground flex items-start gap-2.5 rounded-md px-1 py-1"
            data-testid="step-draft"
          >
            <span class="min-w-0 flex-1 text-sm wrap-anywhere">{step}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.steps_keep()}
              data-testid="step-keep"
              disabled={draft.adding}
              onclick={() => void keepSteps(ws, task, i)}><Plus /></Button
            >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={m.steps_drop()}
              data-testid="step-drop"
              disabled={draft.adding}
              onclick={() => dropSteps(task.id, i)}><X /></Button
            >
          </li>
        {/each}
      </ul>
      <div class="flex gap-2 px-1 pt-1">
        <Button
          size="sm"
          data-testid="steps-add-all"
          disabled={draft.adding}
          onclick={() => void keepSteps(ws, task)}
          >{m.steps_add_all({ count: draft.steps.length })}</Button
        >
        <Button variant="ghost" size="sm" onclick={() => dropSteps(task.id)}
          >{m.steps_discard()}</Button
        >
      </div>
    {/if}
  </div>
{/if}
