<script lang="ts">
  import { untrack } from 'svelte';
  import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
  import type { PasskeyInfo } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { loginParams, verifyPassword } from '#lib/api.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { m } from '#lib/i18n.js';
  import { loginKeysInWorker } from '#lib/kdf.js';
  import {
    listPasskeys,
    PasskeyCancelled,
    PasskeyFailed,
    passkeysAvailable,
    reauthWithPasskey,
  } from '#lib/passkeys.js';
  import PasswordInput from './PasswordInput.svelte';

  /**
   * "Confirm it's you": the password or one of the user's passkeys (reauth.svelte.ts). In
   * ReauthDialog, or as a step of a dialog that's open already (TwoStepDialog).
   */
  let {
    onconfirmed,
    busy = $bindable(false),
    disabled = false,
    autofocus = false,
  }: {
    onconfirmed: () => void;
    /** Checking what was given: it can't be closed meanwhile */
    busy?: boolean;
    /** Confirmed already, the change is running */
    disabled?: boolean;
    autofocus?: boolean;
  } = $props();

  let password = $state('');
  let error = $state<string | null>(null);
  let passkeys = $state<PasskeyInfo[]>([]);
  const me = $derived(app.me);
  /** The address as it is now: it may have changed on another device, and the keys come from it. */
  const fresh: Promise<unknown> = untrack(() => app.refreshMe()).catch(() => null);
  void listPasskeys()
    .then((list) => (passkeys = list))
    .catch(() => {});

  const canPasskey = $derived(passkeys.length > 0 && passkeysAvailable());

  async function withPassword(e: SubmitEvent) {
    e.preventDefault();
    if (!password || busy || disabled) return;
    busy = true;
    error = null;
    try {
      await fresh;
      const params = await loginParams(me?.email ?? '');
      const failed =
        typeof params === 'string'
          ? params
          : await loginKeysInWorker(me?.email ?? '', password, params).then(({ authKey, old }) =>
              verifyPassword(authKey, old?.authKey),
            );
      if (!failed) return onconfirmed();
      error =
        failed === 'invalid_credentials'
          ? m.reauth_wrong_password()
          : failed === 'too_many_attempts'
            ? m.login_too_many()
            : m.settings_offline();
    } finally {
      busy = false;
    }
  }

  async function withPasskey() {
    busy = true;
    error = null;
    try {
      await reauthWithPasskey();
      onconfirmed();
    } catch (err) {
      if (err instanceof PasskeyCancelled) return;
      error =
        err instanceof PasskeyFailed && err.code === 'password_required'
          ? m.reauth_password_only()
          : m.reauth_passkey_failed();
    } finally {
      busy = false;
    }
  }
</script>

<form class="flex flex-col gap-2" onsubmit={withPassword}>
  <Input type="email" class="hidden" autocomplete="username" value={me?.email ?? ''} />
  <PasswordInput
    bind:value={password}
    autocomplete="current-password"
    aria-label={m.login_password()}
    placeholder={m.login_password()}
    disabled={busy || disabled}
    {autofocus}
  />
  <Button type="submit" disabled={busy || disabled || !password}>{m.reauth_confirm()}</Button>
</form>
{#if canPasskey}
  <Button variant="outline" disabled={busy || disabled} onclick={() => void withPasskey()}>
    <FingerprintPattern />{m.reauth_passkey()}
  </Button>
{/if}
{#if error}
  <p class="text-destructive text-sm" role="alert">{error}</p>
{/if}
