<script lang="ts">
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { checked } from '#lib/recovery-check.js';
  import { ui } from '#lib/ui.svelte.js';
  import { openLostRecoveryKey } from '#lib/recovery-check-offer.js';

  /**
   * The recovery key check (recovery-check.ts), from its banner: the key typed or pasted (a
   * password manager fills it as the login it saved at setup), checked on this device against the
   * recovery slot. Nothing is sent and nothing changes, except the schedule on a right answer.
   */
  let typed = $state('');
  let shown = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    if (!ui.recoveryCheck) return;
    typed = '';
    shown = false;
    error = null;
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !typed.trim()) return;
    busy = true;
    error = null;
    try {
      if (!(await app.checkRecoveryKey(typed))) {
        error = m.rk_check_wrong();
        return;
      }
      app.synced.tipsSeen.current = checked(app.synced.tipsSeen.current, Date.now());
      ui.recoveryCheck = false;
      feedback.note(m.rk_check_ok());
    } catch {
      error = m.rk_check_failed();
    } finally {
      busy = false;
    }
  }
</script>

<AlertDialog.Root
  open={ui.recoveryCheck}
  onOpenChange={(open) => {
    if (!open) ui.recoveryCheck = false;
  }}
>
  <AlertDialog.Content data-testid="recovery-check">
    <form class="flex flex-col gap-4" onsubmit={submit}>
      <AlertDialog.Header>
        <AlertDialog.Title>{m.rk_check_title()}</AlertDialog.Title>
        <AlertDialog.Description>{m.rk_check_desc()}</AlertDialog.Description>
      </AlertDialog.Header>
      <!-- The login a password manager saved the key as (RecoveryKeyForm): it can fill it here. -->
      <input
        type="text"
        name="username"
        autocomplete="username"
        class="hidden"
        tabindex="-1"
        aria-hidden="true"
        readonly
        value={m.rk_pm_username({
          account: app.local ? m.local_only_here() : (app.me?.email ?? ''),
        })}
      />
      <div class="flex flex-col gap-2">
        <Label for="recovery-check-key">{m.rk_check_label()}</Label>
        <div class="relative">
          <Input
            id="recovery-check-key"
            name="password"
            type={shown ? 'text' : 'password'}
            variant="key"
            class="pe-10"
            autocomplete="current-password"
            autocapitalize="characters"
            spellcheck="false"
            bind:value={typed}
            disabled={busy}
            required
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            class="absolute inset-y-0 end-0 h-full"
            aria-label={shown ? m.rk_hide_key() : m.rk_show_key()}
            aria-pressed={shown}
            onclick={() => (shown = !shown)}
          >
            {#if shown}<EyeOff />{:else}<Eye />{/if}
          </Button>
        </div>
      </div>
      {#if error}
        <p class="text-destructive text-sm" role="alert">{error}</p>
      {/if}
      <AlertDialog.Footer>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onclick={() => {
            ui.recoveryCheck = false;
            openLostRecoveryKey(app.local);
          }}>{m.rk_check_offer_lost()}</Button
        >
        <AlertDialog.Cancel type="button" disabled={busy}>{m.action_cancel()}</AlertDialog.Cancel>
        <Button type="submit" disabled={busy || !typed.trim()} data-testid="recovery-check-submit">
          {m.rk_check_submit()}
        </Button>
      </AlertDialog.Footer>
    </form>
  </AlertDialog.Content>
</AlertDialog.Root>
