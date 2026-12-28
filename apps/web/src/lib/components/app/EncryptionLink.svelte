<script lang="ts">
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { m } from '#lib/i18n.js';
  import { openSite, siteEncryption } from '#lib/site-links.js';

  /** "Learn more ↗" beside every mention of the encryption */
  let { class: className }: { class?: string } = $props();
</script>

<TextButton
  variant="learn"
  class={className}
  onclick={() => openSite(siteEncryption())}
  data-testid="encryption-learn-more">{m.encryption_learn_more()} ↗</TextButton
>
