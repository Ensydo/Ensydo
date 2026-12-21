<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { app, WrongPassphraseError } from '#lib/app.svelte.js';
  import { WrongPasskeyError, WrongRecoveryKeyError, type PasskeyInfo } from '@ensydo/kernel';
  import { listPasskeys, PasskeyCancelled, passkeysAvailable } from '#lib/passkeys.js';
  import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
  import QrCode from '@lucide/svelte/icons/qr-code';
  import DeviceLinkPanel from './DeviceLinkPanel.svelte';
  import PasswordInput from './PasswordInput.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthField from './auth/AuthField.svelte';
  import MoreWays, { type Way } from './auth/MoreWays.svelte';
  import Note from './auth/Note.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import RecoveryKeyInput from './auth/RecoveryKeyInput.svelte';
  import { FIELD } from './auth/look.js';
  import { confirmedFirst } from '#lib/reauth.svelte.js';

  let { mode }: { mode: 'setup' | 'unlock' | 'recover' } = $props();
  /** Showing the QR code for another device (DeviceLinkPanel) instead of the form */
  let linking = $state(false);

  let recoveryKey = $state('');
  let passphrase = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  /**
   * Local mode (no account): no passkeys, no other device, no server to ask. Only a profile from
   * the time of the lock comes here, once (with its passphrase), or one whose
   * key this device's vault can't open (`app.localMoved`, a move to another phone). Accounts
   * unlock with their login password.
   */
  const local = $derived(app.local);
  /**
   * The password was just reset (by email or the admin): the key it gives is already here, so
   * the recovery key is all that's asked, and the old password can't unlock any more.
   */
  const afterReset = $derived(mode === 'recover' && !local && app.loginKeyHeld);

  /** The account's passkeys that unlock (online only: the list comes from the server). */
  let passkeys = $state<PasskeyInfo[]>([]);
  $effect(() => {
    if (mode !== 'unlock' || local || !passkeysAvailable()) return;
    void listPasskeys()
      .then((list) => {
        passkeys = list.filter((p) => p.key);
        // Ask right away, like a sign-in would: the passphrase field stays for when it's
        // cancelled (or the browser wants a tap first).
        if (passkeys.length && !busy) void passkeyUnlock();
      })
      .catch(() => {});
  });

  async function passkeyUnlock() {
    error = null;
    busy = true;
    try {
      if (!(await app.unlockWithPasskey(passkeys))) error = m.pass_passkey_cant_password();
    } catch (err) {
      if (err instanceof PasskeyCancelled) return;
      error =
        err instanceof WrongPasskeyError
          ? m.pass_passkey_wrong()
          : err instanceof Error
            ? err.message
            : String(err);
    } finally {
      busy = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    busy = true;
    try {
      if (mode === 'setup') await app.setup(passphrase);
      else if (mode === 'unlock') await app.unlock(passphrase);
      else await app.recover(recoveryKey, passphrase);
    } catch (err) {
      error =
        err instanceof WrongRecoveryKeyError
          ? m.pass_wrong_recovery_key()
          : err instanceof WrongPassphraseError
            ? local
              ? m.pass_wrong()
              : m.pass_wrong_password()
            : err instanceof Error
              ? `${err.message}.`.replace(/\.\.$/, '.')
              : String(err);
    } finally {
      busy = false;
    }
  }

  /**
   * "Forgot?": recovering saves a new login slot, which needs a fresh sign-in. Asked before
   * the recovery key is typed. Local profiles have no server to
   * ask.
   */
  async function toRecover() {
    error = null;
    if (local) return void (app.screen = 'recover');
    busy = true;
    try {
      if (await confirmedFirst()) app.screen = 'recover';
      else error = m.reauth_cancelled();
    } finally {
      busy = false;
    }
  }

  const titles = {
    setup: m.pass_title_setup_password(),
    unlock: m.pass_title_unlock(),
    recover: m.pass_title_recover(),
  };
  const buttons = {
    setup: [m.action_continue(), m.pass_setting_up()],
    unlock: [m.action_unlock(), m.pass_unlocking()],
    recover: [m.pass_unlock_save(), m.pass_unlocking()],
  };

  /** Unlocking without typing: a passkey, or a device that's unlocked already */
  const ways = $derived.by((): Way[] => {
    if (mode !== 'unlock' || local) return [];
    const list: Way[] = [];
    if (passkeys.length)
      list.push({
        icon: FingerprintPattern,
        label: m.login_way_passkey_label(),
        alone: m.pass_unlock_passkey(),
        desc: m.pass_way_passkey(),
        onclick: () => void passkeyUnlock(),
        testid: 'unlock-passkey',
      });
    list.push({
      icon: QrCode,
      label: m.pass_way_device_label(),
      alone: m.link_unlock(),
      desc: m.pass_way_device(),
      onclick: () => (linking = true),
      testid: 'unlock-device',
    });
    return list;
  });
  /** The field's label: the login password (local mode: the old passphrase) */
  const fieldLabel = $derived(local ? m.pass_label() : m.login_password());
  /**
   * Whose password it is, for password managers (leKjd4TB).
   */
  const account = $derived(app.me?.email ?? '');
  /** Typing the password at all: not when only the recovery key is asked */
  const asksSecret = $derived(!(local && mode === 'recover') && !afterReset);
</script>

{#snippet description()}
  {#if local && mode === 'unlock'}
    {m.pass_desc_unlock_local()}
  {:else if local && mode === 'recover' && app.localMoved}
    {m.pass_desc_recover_moved()}
  {:else if local && mode === 'recover'}
    {m.pass_desc_recover_local()}
  {:else if afterReset}
    {m.pass_desc_recover_after_reset()}
  {:else if mode === 'setup'}
    {m.pass_desc_setup_password()}
  {:else if mode === 'recover'}
    {m.pass_desc_recover_password()}
  {:else if app.me?.email}
    <!-- Whose data this is: the address on its own, so long ones wrap whole. -->
    {m.pass_desc_unlock_for()}
    <span class="text-foreground font-medium break-all" data-testid="unlock-account"
      >{app.me.email}</span
    >{m.pass_desc_unlock_after()}
  {:else}
    {m.pass_desc_unlock()}
  {/if}
{/snippet}

{#if linking}
  <AuthFrame
    title={m.link_title()}
    sub={m.link_desc()}
    back={() => (linking = false)}
    backTestid="link-back"
  >
    <DeviceLinkPanel onclose={() => (linking = false)} />
  </AuthFrame>
{:else}
  <AuthFrame title={titles[mode]} sub={description} onsubmit={submit}>
    {#if (mode === 'unlock' || mode === 'recover') && app.message && !error}
      <!-- What happened before this screen (e.g. the password was reset): read first. -->
      <Note>{app.message}</Note>
    {/if}
    {#if asksSecret && account}
      <input
        type="text"
        name="username"
        autocomplete="username"
        class="hidden"
        value={account}
        data-testid="pass-username"
      />
    {/if}
    {#if mode === 'recover'}
      <RecoveryKeyInput
        bind:value={recoveryKey}
        error={asksSecret ? null : error}
        disabled={busy}
        required
      />
    {/if}
    {#if asksSecret}
      <AuthField label={fieldLabel} for="passphrase" {error}>
        {#snippet aside()}
          {#if mode === 'unlock' && (!local || app.recoveryKnown)}
            <QuietLink disabled={busy} onclick={() => void toRecover()} testid="unlock-forgot"
              >{local ? m.pass_forgot() : m.pass_title_recover()}</QuietLink
            >
          {/if}
        {/snippet}
        <PasswordInput
          id="passphrase"
          class={FIELD}
          autocomplete="current-password"
          bind:value={passphrase}
          aria-invalid={error ? true : undefined}
          disabled={busy}
          required
        />
      </AuthField>
    {/if}
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy}
        >{(local && mode === 'recover' ? buttons.unlock : buttons[mode])[busy ? 1 : 0]}</AuthButton
      >
      <MoreWays label={m.pass_more_ways()} {ways} disabled={busy} />
    {/snippet}
    {#snippet footer()}
      {#if mode === 'recover' && !(local && app.localMoved)}
        <!-- After a reset the old password can't unlock, but a passkey or another device can. -->
        <QuietLink disabled={busy} onclick={() => (app.screen = 'unlock')} testid="recover-back">
          {local ? m.action_back() : afterReset ? m.pass_other_way() : m.pass_remember_password()}
        </QuietLink>
      {/if}
      <QuietLink
        disabled={busy}
        onclick={() => (local ? app.deleteLocal() : app.logout())}
        testid="pass-logout"
      >
        {local ? m.local_start_over() : m.action_logout()}
      </QuietLink>
    {/snippet}
  </AuthFrame>
{/if}
