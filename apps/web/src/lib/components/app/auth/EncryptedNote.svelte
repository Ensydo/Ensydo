<script lang="ts">
  import Lock from '@lucide/svelte/icons/lock';
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { m } from '#lib/i18n.js';

  /** Under Create account: what the server can't see, and the full privacy note on request. */
  let { onprivacy }: { onprivacy: () => void } = $props();
</script>

<!-- The lock goes in the line, before the first word: beside a wrapped, centred text it would sit
  at the far left edge, away from the words (yGBG4IC6). -->
<p class="text-muted-foreground text-center text-xs text-balance" data-testid="privacy-short">
  <Lock class="mr-1 inline size-3.5 -translate-y-px align-middle" />{m.privacy_short()}
  <TextButton variant="link-quiet" onclick={onprivacy}>{m.privacy()}</TextButton>
</p>
