<script lang="ts">
  import { mod, tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Bot from '@lucide/svelte/icons/bot-message-square';
  import { openAsk } from '#lib/ai/ask-ui.svelte.js';
  import { assistant, toggleAssistant } from './state.svelte.js';
  import * as SearchWell from '#lib/components/ui/search-well/index.js';

  /**
   * The bot at the end of the sidebar's search field (SidebarHead): the Assistant, else Ask, both
   * behind their flags, so it loads only when one is on (the start budget).
   */
  const { kind }: { kind: 'assistant' | 'ask' } = $props();
</script>

{#if kind === 'assistant'}
  <SearchWell.Action
    aria-label={m.assistant_title()}
    aria-pressed={assistant.open}
    {...tip(m.assistant_title(), [mod, 'J'], 'bottom')}
    data-testid="sidebar-assistant"
    onclick={toggleAssistant}
  >
    <Bot />
  </SearchWell.Action>
{:else}
  <!-- Ask (cNWkU9Bm), behind Ask's flag -->
  <SearchWell.Action
    aria-label={m.ask_title()}
    {...tip(m.ask_title(), undefined, 'bottom')}
    data-testid="sidebar-ask"
    onclick={() => openAsk()}
  >
    <Bot />
  </SearchWell.Action>
{/if}
