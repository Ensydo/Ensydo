<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { afterClose } from '#lib/back.svelte.js';
  import { helpCards, type HelpCard } from '#lib/help-cards.js';
  import { m } from '#lib/i18n.js';
  import { touchOnly } from '#lib/pointer.js';
  import { tips } from '#lib/tips.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import HelpDemo from './HelpDemo.svelte';

  /**
   * Settings › Help's Tips: a card per fast way (lib/help-cards.ts) with a looping demo and Try
   * it, which closes Settings (`close`) and points the tip bubble at the real button.
   */
  let { close }: { close: () => void } = $props();
  const { shell } = getWorkspace();

  const cards = $derived(helpCards({ bar: shell.phone, touch: touchOnly() }));

  function tryIt(card: HelpCard) {
    close();
    void afterClose(() => tips.point(card));
  }
</script>

<section class="flex w-full flex-col" aria-labelledby="help-tips">
  <h4 id="help-tips" class="settings-title px-4 pb-1.5">
    {m.help_tips()}
  </h4>
  <p class="text-muted-foreground px-4 pb-2 text-xs">{m.help_tips_desc()}</p>
  <ul class="grid w-full gap-3 sm:grid-cols-2">
    {#each cards as card (card.id)}
      <li
        class="bg-card flex flex-col gap-2.5 rounded-surface p-2.5 ring-1 ring-outline"
        data-testid="help-card"
        data-card={card.id}
      >
        <HelpDemo kind={card.id} />
        <div class="flex flex-1 flex-col gap-1 px-1">
          <p class="text-sm font-medium">{card.title()}</p>
          <p class="text-muted-foreground text-meta leading-snug">{card.text()}</p>
        </div>
        <div class="flex flex-wrap gap-2 px-1 pb-1">
          <Button size="sm" variant="outline" data-testid="help-try" onclick={() => tryIt(card)}
            >{m.help_try()}</Button
          >
          {#if card.id === 'keys'}
            <Button
              size="sm"
              variant="ghost"
              data-testid="settings-shortcuts"
              onclick={() => {
                close();
                void afterClose(() => (ui.shortcuts = true));
              }}
              >{m.shortcuts_title()}<kbd class="text-muted-foreground ms-1 font-sans text-xs">?</kbd
              ></Button
            >
          {/if}
        </div>
      </li>
    {/each}
  </ul>
</section>
