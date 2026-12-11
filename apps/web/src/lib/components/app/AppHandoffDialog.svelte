<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';

  /**
   * Asks before signing in the Android app, the desktop app or the browser extension that opened
   * this browser at /app-signin (lib/app-handoff.ts): only once this browser is signed in and
   * unlocked. A yes leaves for the app's login redirect. Without an account here (local mode), it
   * says so.
   */
  let busy = $state(false);
  const open = $derived(!!app.pendingHandoff && app.screen === 'ready');
  const extension = $derived(app.pendingHandoff?.to === 'extension');

  async function approve() {
    const req = app.pendingHandoff;
    if (!req) return;
    busy = true;
    let to: string | null = null;
    try {
      to = await app.handOff(req);
      if (!to)
        feedback.warn({
          key: 'handoff',
          message: req.to === 'extension' ? m.handoff_ext_failed() : m.handoff_failed(),
        });
    } catch {
      feedback.warn({ key: 'handoff', message: m.settings_offline() });
    } finally {
      busy = false;
      app.doneWithHandoff();
    }
    if (to) location.href = to;
  }
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next && !busy) app.doneWithHandoff();
  }}
>
  <AlertDialog.Content data-testid="handoff-ask">
    {#if app.local}
      <AlertDialog.Header>
        <AlertDialog.Title>{m.handoff_local_title()}</AlertDialog.Title>
        <AlertDialog.Description
          >{extension
            ? m.handoff_ext_local_desc()
            : m.handoff_local_desc()}</AlertDialog.Description
        >
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Action onclick={() => app.doneWithHandoff()}
          >{m.action_done()}</AlertDialog.Action
        >
      </AlertDialog.Footer>
    {:else}
      <AlertDialog.Header>
        <AlertDialog.Title
          >{extension ? m.handoff_ext_ask_title() : m.handoff_ask_title()}</AlertDialog.Title
        >
        <AlertDialog.Description>
          {(extension ? m.handoff_ext_ask_desc : m.handoff_ask_desc)({
            email: app.me?.email ?? '',
          })}
        </AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel disabled={busy}>{m.action_cancel()}</AlertDialog.Cancel>
        <AlertDialog.Action disabled={busy} onclick={() => void approve()} data-testid="handoff-ok">
          {extension ? m.handoff_ext_ask_ok() : m.handoff_ask_ok()}
        </AlertDialog.Action>
      </AlertDialog.Footer>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
