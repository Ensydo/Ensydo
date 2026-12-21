<script lang="ts">
  import {
    deriveIdentity,
    parseRecoveryKey,
    type ResetCheck,
    unwrapRecoverySlot,
    WrongPasskeyError,
    WrongRecoveryKeyError,
  } from '@ensydo/kernel';
  import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { m } from '#lib/i18n.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { checkPasswordReset, resetPassword, type PasswordError } from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { openWithPasskey, PasskeyCancelled, signInWithPasskey } from '#lib/passkeys.js';
  import { saveToken } from '#lib/native/vault.js';
  import { showRevoked } from '#lib/reset-notice.js';
  import PasswordInput from './PasswordInput.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthField from './auth/AuthField.svelte';
  import CodeInput from './auth/CodeInput.svelte';
  import { Input } from '#lib/components/ui/input/index.js';
  import ErrorLine from './auth/ErrorLine.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import RecoveryKeyInput from './auth/RecoveryKeyInput.svelte';
  import StateIcon from './auth/StateIcon.svelte';
  import { FIELD } from './auth/look.js';

  /**
   * The page a reset link opens (docs/decisions.md): the data is locked with the old
   * password, so before the new one is set it's opened with the recovery key (or a passkey that
   * unlocks) and wrapped with the new password in the same step. Without either, the only way on
   * is to start over: the data is deleted and the account starts empty. An account without data
   * yet just sets the password. With two-step sign-in on, the new password also needs its code
   * (or a backup code; nLGOWYoo, decision 1 A): the mailbox alone doesn't get in.
   */
  let {
    link,
    passkeyOn,
    messages,
    onInvalid,
  }: {
    link: { token: string; email: string };
    /** Passkeys sign in here */
    passkeyOn: boolean;
    messages: Record<PasswordError, () => string>;
    /** The link was used or has expired (or used up by a failed save): why, for the forgot form */
    onInvalid: (message: string) => void;
  } = $props();

  /** The server's answer; undefined while asking, a string when asking failed */
  let check = $state<ResetCheck | PasswordError | undefined>(undefined);
  let step = $state<'key' | 'password' | 'start-over'>('key');
  /** Opened with the recovery key or a passkey: wrapped with the new password on saving */
  let masterKey = $state.raw<Uint8Array | null>(null);
  /** The passkey that opened it: the reset keeps it and removes the account's other passkeys */
  let passkeyId: string | undefined;
  let recoveryKey = $state('');
  let password = $state('');
  /** Starting over: "I understand my tasks are gone for good" ticked */
  let understood = $state(false);
  /** Two-step sign-in's code, or a backup code */
  let code = $state('');
  let backupCode = $state(false);
  const twoStep = $derived(typeof check === 'object' && !!check.twoStep);
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function ask() {
    check = undefined;
    error = null;
    const got = await checkPasswordReset(link.token, link.email);
    if (got === 'invalid_token') return onInvalid(m.login_reset_invalid());
    if (typeof got === 'string') error = messages[got]();
    else if (!got.keys) step = 'password';
    check = got;
  }
  $effect(() => {
    void ask();
  });

  const keys = $derived(typeof check === 'object' ? check.keys : null);
  const passkeyUnlocks = $derived(
    passkeyOn && typeof check === 'object' && !!check.publicKey && !!check.passkeys,
  );

  function goTo(next: typeof step) {
    step = next;
    error = null;
    password = '';
    understood = false;
  }

  async function submitKey(e: SubmitEvent) {
    e.preventDefault();
    if (!keys) return;
    error = null;
    busy = true;
    try {
      parseRecoveryKey(recoveryKey);
      masterKey = await unwrapRecoverySlot(keys.recovery, recoveryKey);
      passkeyId = undefined;
      recoveryKey = '';
      goTo('password');
    } catch (err) {
      if (!(err instanceof WrongRecoveryKeyError)) throw err;
      error = /32/.test(err.message) ? m.reset_key_format() : m.reset_key_wrong();
    } finally {
      busy = false;
    }
  }

  async function usePasskey() {
    if (typeof check !== 'object') return;
    error = null;
    busy = true;
    try {
      const got = await signInWithPasskey('modal');
      if (!got.prf || !got.passkey.key) {
        error = m.reset_passkey_cant();
        return;
      }
      const mk = await openWithPasskey(got);
      // A passkey of another account opens another master key: it would replace this one's.
      if ((await deriveIdentity(mk)).publicKey !== check.publicKey) throw new WrongPasskeyError();
      masterKey = mk;
      passkeyId = got.passkey.id;
      goTo('password');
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

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    const startOver = step === 'start-over';
    if (startOver && !understood) {
      error = m.reset_start_over_unconfirmed();
      return;
    }
    if (!startOver && keys && !masterKey) return goTo('key');
    busy = true;
    try {
      const result = await resetPassword(
        link.token,
        link.email,
        password,
        startOver
          ? 'startOver'
          : masterKey && keys
            ? { masterKey, keys, passkey: passkeyId }
            : undefined,
        twoStep ? code.trim() : undefined,
      );
      if (result === 'invalid_token') return onInvalid(m.login_reset_invalid());
      if (result === 'keys_changed') return onInvalid(m.reset_keys_changed());
      if (typeof result === 'string') {
        if (result === 'wrong_code') {
          error = backupCode ? m.two_step_login_wrong_backup() : m.two_step_login_wrong();
          code = '';
        } else error = messages[result]();
        return;
      }
      if (result.token) await saveToken(result.token);
      app.resetLink = null;
      // The new password's key opens the data now (or, after starting over, sets it up anew).
      app.loggedIn(result.keys);
      password = '';
      masterKey = null;
      await app.boot();
      // The reset ended the API keys and agents' sessions too (whoever had the account may have
      // made them): say so.
      showRevoked(result.revoked);
    } finally {
      busy = false;
    }
  }

  const title = $derived(
    check === undefined
      ? m.login_reset_title()
      : step === 'key'
        ? m.reset_key_title()
        : step === 'start-over'
          ? m.reset_start_over_title()
          : m.login_reset_title(),
  );
</script>

{#snippet newPassword()}
  <!-- For password managers: which account the new password belongs to. -->
  <input type="email" class="hidden" value={link.email} autocomplete="username" readonly />
  <AuthField
    label={m.login_password_new()}
    for="password"
    error={step !== 'key' ? error : null}
    hint={m.login_password_hint()}
  >
    <PasswordInput
      id="password"
      class={FIELD}
      bind:value={password}
      autocomplete="new-password"
      minlength={8}
      disabled={busy}
      required
    />
  </AuthField>
  {#if twoStep}
    <AuthField
      label={backupCode ? m.two_step_login_backup_label() : m.two_step_login_label()}
      for="reset-code"
      hint={backupCode ? m.two_step_login_backup_sub() : m.reset_two_step_hint()}
    >
      {#if backupCode}
        <Input
          id="reset-code"
          class={[FIELD, 'font-mono tracking-widest']}
          autocomplete="off"
          autocapitalize="none"
          maxlength={12}
          placeholder="abcde-23456"
          bind:value={code}
          disabled={busy}
          required
          data-testid="reset-code"
        />
      {:else}
        <CodeInput id="reset-code" bind:value={code} disabled={busy} testid="reset-code" />
      {/if}
    </AuthField>
    <QuietLink
      disabled={busy}
      onclick={() => {
        backupCode = !backupCode;
        code = '';
      }}
      testid="reset-code-switch"
      >{backupCode ? m.two_step_login_use_app() : m.two_step_login_use_backup()}</QuietLink
    >
  {/if}
{/snippet}

{#if check === undefined || typeof check === 'string'}
  <AuthFrame {title} sub={m.reset_for({ email: link.email })}>
    {#if check === undefined}
      <p class="text-muted-foreground text-sm" role="status">{m.reset_checking()}</p>
    {:else}
      <ErrorLine message={error} />
    {/if}
    {#snippet actions()}
      {#if check !== undefined}
        <AuthButton variant="outline" onclick={() => void ask()}>{m.action_try_again()}</AuthButton>
      {/if}
    {/snippet}
  </AuthFrame>
{:else if step === 'key'}
  <AuthFrame {title} sub={m.reset_key_desc({ email: link.email })} onsubmit={submitKey}>
    <div data-testid="reset-key">
      <RecoveryKeyInput bind:value={recoveryKey} {error} disabled={busy} required />
    </div>
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy}>{m.action_continue()}</AuthButton>
      {#if passkeyUnlocks}
        <AuthButton
          variant="outline"
          disabled={busy}
          onclick={usePasskey}
          data-testid="reset-passkey"><FingerprintPattern />{m.reset_use_passkey()}</AuthButton
        >
      {/if}
    {/snippet}
    {#snippet footer()}
      <QuietLink onclick={() => goTo('start-over')} testid="reset-no-key"
        >{m.reset_no_key()}</QuietLink
      >
    {/snippet}
  </AuthFrame>
{:else if step === 'start-over'}
  <AuthFrame
    {title}
    sub={m.reset_start_over_desc()}
    back={() => goTo('key')}
    backTestid="reset-start-over-back"
    onsubmit={save}
    testid="reset-start-over"
  >
    {#snippet icon()}<StateIcon icon={TriangleAlert} tone="destructive" />{/snippet}
    <div class="flex flex-col gap-3 text-sm">
      <p class="font-medium">{m.reset_start_over_list()}</p>
      <ul class="text-muted-foreground flex list-disc flex-col gap-1 ps-5">
        <li>{m.reset_start_over_tasks()}</li>
        <li>{m.reset_start_over_lists()}</li>
        <li>{m.reset_start_over_files()}</li>
      </ul>
      <p class="text-muted-foreground">{m.reset_start_over_shared()}</p>
      <label
        class="rounded-control flex items-start gap-3 border p-3"
        data-testid="reset-understood"
      >
        <Checkbox class="mt-0.5" bind:checked={understood} disabled={busy} />
        <span>{m.reset_start_over_confirm()}</span>
      </label>
    </div>
    {@render newPassword()}
    {#snippet actions()}
      <AuthButton type="submit" variant="destructive" disabled={busy || !understood}
        >{m.reset_start_over_button()}</AuthButton
      >
      <AuthButton
        variant="outline"
        disabled={busy}
        onclick={() => goTo('key')}
        data-testid="reset-found-key">{m.reset_found_key()}</AuthButton
      >
    {/snippet}
  </AuthFrame>
{:else}
  <AuthFrame
    {title}
    sub={masterKey
      ? m.reset_password_kept({ email: link.email })
      : m.reset_for({ email: link.email })}
    onsubmit={save}
  >
    {@render newPassword()}
    {#snippet actions()}
      <AuthButton type="submit" disabled={busy}>{m.login_reset_save()}</AuthButton>
    {/snippet}
  </AuthFrame>
{/if}
