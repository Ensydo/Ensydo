<script lang="ts">
  import { m } from '#lib/i18n.js';
  import Bot from '@lucide/svelte/icons/bot-message-square';
  import { assistant } from './state.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';

  /** Phones: the Assistant's row on top of Browse (MobileNavMenu), behind its flag */
  const { onopen }: { onopen: () => void } = $props();
</script>

<div class="px-3 pb-2">
  <Button
    variant="secondary"
    size="row"
    data-testid="browse-assistant"
    onclick={() => {
      onopen();
      assistant.open = true;
    }}
  >
    <Bot class="text-muted-foreground" />
    <span class="flex-1 text-start font-medium">{m.assistant_title()}</span>
    <span class="text-muted-foreground">{m.assistant_field()}</span>
  </Button>
</div>
