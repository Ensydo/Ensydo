<script lang="ts">
  import { WrongDeviceLinkError } from '@ensydo/kernel';
  import { renderSVG } from 'uqr';
  import { app } from '#lib/app.svelte.js';
  import AuthButton from './auth/AuthButton.svelte';
  import { copyLink } from '#lib/copy.svelte.js';
  import { openLink } from '#lib/device-link.js';
  import { m } from '#lib/i18n.js';

  /**
   * The unlock screen's "Unlock with another device": a QR code for an unlocked device of this
   * account to scan, waiting until that device hands over the key (lib/device-link.ts).
   */
  let { onclose }: { onclose: () => void } = $props();

  let url = $state<string | null>(null);
  let phase = $state<'waiting' | 'expired' | 'error'>('waiting');
  let error = $state<string | null>(null);
  let copied = $state(false);
  /** A new code: bumped by "New code". */
  let round = $state(0);

  $effect(() => {
    void round;
    const stop = new AbortController();
    phase = 'waiting';
    url = null;
    void (async () => {
      try {
        const link = await openLink();
        if (stop.signal.aborted) return;
        url = link.url;
        const masterKey = await link.wait(stop.signal);
        if (stop.signal.aborted) return;
        if (!masterKey) {
          phase = 'expired';
          return;
        }
        await app.unlockWithKey(masterKey);
      } catch (err) {
        if (stop.signal.aborted) return;
        phase = 'error';
        error = err instanceof WrongDeviceLinkError ? m.link_wrong() : m.settings_offline();
      }
    })();
    return () => stop.abort();
  });

  // Dark on white in both themes: phone cameras read that best.
  const svg = $derived(url ? renderSVG(url, { border: 2 }) : null);
</script>

<div class="flex flex-col gap-3" data-testid="device-link">
  <!-- The title and how to scan it are the screen's (PassphraseScreen). -->
  {#if phase === 'expired'}
    <p class="text-sm" role="status">{m.link_expired()}</p>
    <AuthButton variant="outline" onclick={() => round++}>{m.link_new()}</AuthButton>
  {:else if phase === 'error'}
    <p class="text-destructive text-sm" role="alert">{error}</p>
    <AuthButton variant="outline" onclick={() => round++}>{m.link_new()}</AuthButton>
  {:else}
    <div
      class="mx-auto aspect-square w-56 max-w-full rounded-surface overflow-hidden bg-white [&>svg]:size-full"
      data-testid="device-link-qr"
      data-url={url}
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr's SVG of our own URL -->
      {#if svg}{@html svg}{/if}
    </div>
    <p class="text-muted-foreground text-center text-xs" role="status">{m.link_waiting()}</p>
    <AuthButton
      variant="outline"
      disabled={!url}
      onclick={async () => {
        if (url && (await copyLink(url))) copied = true;
      }}
    >
      {copied ? m.link_copied() : m.link_copy()}
    </AuthButton>
  {/if}
  <AuthButton variant="ghost" onclick={onclose}>{m.action_back()}</AuthButton>
</div>
