<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';

  /**
   * Asks before handing the master key to a new device whose QR code this device was opened
   * with (lib/device-link.ts). Only once this device is unlocked; signing in first keeps the code.
   */
  let busy = $state(false);
  const open = $derived(!!app.pendingLink && app.screen === 'ready');

  async function approve() {
    const link = app.pendingLink;
    if (!link) return;
    busy = true;
    try {
      const ok = await app.approveLink(link);
      if (ok) feedback.note(m.link_done());
      else feedback.warn({ key: 'link', message: m.link_gone() });
    } catch {
      feedback.warn({ key: 'link', message: m.settings_offline() });
    } finally {
      busy = false;
      app.doneWithLink();
    }
  }
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next && !busy) app.doneWithLink();
  }}
>
  <AlertDialog.Content data-testid="device-link-ask">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.link_ask_title()}</AlertDialog.Title>
      <AlertDialog.Description>{m.link_ask_desc()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel disabled={busy}>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action disabled={busy} onclick={() => void approve()}>
        {m.link_ask_ok()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
