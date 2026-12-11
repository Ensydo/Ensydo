<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { openSite, siteEncryption } from '#lib/site-links.js';

  /** "Learn more ↗" beside every mention of the encryption */
  let { class: className }: { class?: string } = $props();
</script>

<button
  type="button"
  class={[
    'text-primary-text focus-ring rounded-sm font-medium underline-offset-2 hover:underline',
    className,
  ]}
  onclick={() => openSite(siteEncryption())}
  data-testid="encryption-learn-more">{m.encryption_learn_more()} ↗</button
>
