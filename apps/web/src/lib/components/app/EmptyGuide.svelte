<script lang="ts">
  import { tick } from 'svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { guide } from '#lib/guide.svelte.js';
  import { m } from '#lib/i18n.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { addToTitle, keepTitleFocus, titleField, writeTitle } from '#lib/guide-title.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import Plus from '@lucide/svelte/icons/plus';

  /**
   * The guide's first beat (X6hx668Y, lib/guide.ts): the empty Inbox says how adding works, with
   * three examples that write themselves into a new task (its date, repeat and tag light up as
   * read). While a new task is open, its line answers what's typed: a date or repeat found, or,
   * with none, that it stays in the Inbox, with words that add one. Loaded only while the guide
   * waits for the first task (EmptyList).
   */
  let { onnew }: { onnew: () => void } = $props();
  const { shell, addBar } = getWorkspace();
  const examples = $derived([m.guide_example_1(), m.guide_example_2(), m.guide_example_3()]);
  const tries = $derived([m.guide_try_1(), m.guide_try_2(), m.guide_try_3()]);
  const kind = $derived(guide.typed);
  const hint = $derived(
    kind === 'undated'
      ? m.guide_typed_undated()
      : kind === 'dated'
        ? m.guide_typed_dated()
        : kind === 'repeats'
          ? m.guide_typed_repeats()
          : m.guide_empty_desc(),
  );

  /**
   * An example tapped: a new task opens and the example is written into its title. With one open
   * already, the example takes the title's place (it was chosen over what's there).
   */
  async function example(title: string) {
    const open = titleField();
    if (open) return writeTitle(open, title);
    if (shell.phone && prefs.phoneDetails.current !== 'inline') {
      shell.quickPlace = null;
      shell.quickList = null;
      shell.quickDue = undefined;
      shell.quickAdd = true;
    } else await addBar.openNewCardNear({ section: null });
    let f: HTMLTextAreaElement | null = null;
    for (let i = 0; i < 60 && !f; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      f = titleField();
    }
    if (!f) return;
    await tick();
    writeTitle(f, title);
  }
</script>

<!-- data-keeps-card: a press here (an example, a date word) leaves the new task open (WindowShortcuts) -->
<div
  class="flex max-w-sm flex-col items-center gap-3 px-4"
  data-testid="empty-guide"
  data-keeps-card
>
  <p class="text-row font-semibold">{m.guide_empty_title()}</p>
  <div class="-mt-2 flex flex-col items-center gap-2" data-testid="guide-hint-block">
    <p
      class="text-muted-foreground min-h-[2lh] text-sm text-balance"
      aria-live="polite"
      data-testid="guide-hint"
      data-typed={kind}
    >
      {hint}
    </p>
    {#if kind === 'undated'}
      <div class="flex flex-wrap justify-center gap-2">
        {#each tries as word (word)}
          <Button
            variant="secondary"
            size="sm"
            class="font-normal"
            onpointerdown={keepTitleFocus}
            onclick={() => addToTitle(word)}
            data-testid="guide-try">+ {word}</Button
          >
        {/each}
      </div>
    {/if}
  </div>
  {#if kind === 'empty'}
    <div class="flex flex-wrap justify-center gap-2 pt-1">
      {#each examples as text (text)}
        <Button
          variant="outline"
          size="sm"
          class="bg-transparent font-normal"
          onpointerdown={keepTitleFocus}
          onclick={() => void example(text)}
          data-testid="guide-example">{text}</Button
        >
      {/each}
    </div>
  {/if}
  {#if guide.draft !== null}
    <!-- (A new task is open: nothing more to start one with.) -->
  {:else if shell.phone}
    <p class="text-muted-foreground text-sm">{m.guide_empty_own_phone()}</p>
  {:else}
    <Button size="sm" onclick={onnew} data-testid="empty-new-task">
      <Plus />{m.guide_empty_own()}
      <Kbd class="bg-primary-foreground/15 text-primary-foreground ms-1 pointer-coarse:hidden"
        >T</Kbd
      >
    </Button>
  {/if}
</div>
