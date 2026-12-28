<script lang="ts">
  import type { ConsentAsk } from '#lib/ai/ask.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';

  /**
   * The question before the first request to a place (cNWkU9Bm): where the tasks go, the shared
   * lists whose tasks go too, Send or Cancel. In Ask's sheet, and in place under a task for
   * Suggest steps (a9p7Ewvq).
   */
  let { c }: { c: ConsentAsk } = $props();
</script>

<div class="bg-fill-quiet rounded-surface flex flex-col gap-3 p-4" data-testid="ask-consent">
  <h3 class="text-row font-semibold">
    {c.home
      ? m.ai_consent_home_title({ name: c.provider.name })
      : m.ai_consent_cloud_title({ name: c.provider.name })}
  </h3>
  <p class="text-muted-foreground text-sm">
    {c.home === 'this'
      ? m.ai_consent_home_this({ name: c.provider.name })
      : c.home === 'network'
        ? m.ai_consent_home_network({ name: c.provider.name, host: c.host })
        : c.home === 'elsewhere'
          ? m.ai_consent_home_elsewhere({ name: c.provider.name, host: c.host })
          : m.ai_consent_cloud({ name: c.provider.name, host: c.host })}
  </p>
  {#if c.shared.length}
    <p class="text-sm" data-testid="ask-consent-shared">
      {m.ai_consent_shared({
        lists: c.shared
          .map((l) => (l.sharedWith?.length ? `${l.name} (${l.sharedWith.join(', ')})` : l.name))
          .join(', '),
      })}
    </p>
  {/if}
  <p class="text-muted-foreground text-meta">{m.ai_consent_log()}</p>
  <div class="flex justify-end gap-2">
    <Button variant="ghost" data-testid="ask-consent-cancel" onclick={() => c.answer(false)}
      >{m.ai_consent_cancel()}</Button
    >
    <Button data-testid="ask-consent-send" onclick={() => c.answer(true)}
      >{m.ai_consent_send()}</Button
    >
  </div>
</div>
