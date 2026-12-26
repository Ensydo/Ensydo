<script lang="ts">
  import { untrack } from 'svelte';
  import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
  import type { PasskeyInfo } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { loginParams, verifyPassword } from '#lib/api.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { loginKeysInWorker } from '#lib/kdf.js';
  import {
    listPasskeys,
    PasskeyCancelled,
    PasskeyFailed,
    passkeysAvailable,
    reauthWithPasskey,
  } from '#lib/passkeys.js';
  import { reauth } from '#lib/reauth.svelte.js';
  import PasswordInput from './PasswordInput.svelte';

  /**
   * "Confirm it's you" (reauth.svelte.ts): before adding a sign-in method or replacing the key
   * blob, when the session signed in more than 10 minutes ago: the password or one of the user's
   * passkeys.
   */
  let password = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let passkeys = $state<PasskeyInfo[]>([]);
  const me = $derived(app.me);
  /** The address as it is now: it may have changed on another device, and the keys come from it. */
  let fresh: Promise<unknown> = Promise.resolve();

  $effect(() => {
    if (!reauth.asking) return;
    password = '';
    error = null;
    fresh = untrack(() => app.refreshMe()).catch(() => null);
    void listPasskeys()
      .then((list) => (passkeys = list))
      .catch(() => (passkeys = []));
  });

  const canPasskey = $derived(passkeys.length > 0 && passkeysAvailable());

  async function withPassword(e: SubmitEvent) {
    e.preventDefault();
    if (!password || busy) return;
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
      if (!failed) return reauth.done(true);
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
      reauth.done(true);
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

<AlertDialog.Root
  open={reauth.asking}
  onOpenChange={(next) => {
    if (!next && !busy) reauth.done(false);
  }}
>
  <!-- Above Settings, which may be open when a change there asks. -->
  <AlertDialog.Content data-testid="reauth" class="z-(--z-toast)" overlayClass="z-(--z-toast)">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.reauth_title()}</AlertDialog.Title>
      <AlertDialog.Description>{m.reauth_desc()}</AlertDialog.Description>
    </AlertDialog.Header>
    <form class="flex flex-col gap-2" onsubmit={withPassword}>
      <input type="email" class="hidden" autocomplete="username" value={me?.email ?? ''} />
      <PasswordInput
        bind:value={password}
        autocomplete="current-password"
        aria-label={m.login_password()}
        placeholder={m.login_password()}
        disabled={busy}
      />
      <Button type="submit" disabled={busy || !password}>{m.reauth_confirm()}</Button>
    </form>
    {#if canPasskey}
      <Button variant="outline" disabled={busy} onclick={() => void withPasskey()}>
        <FingerprintPattern />{m.reauth_passkey()}
      </Button>
    {/if}
    {#if error}
      <p class="text-destructive text-sm" role="alert">{error}</p>
    {/if}
    <AlertDialog.Footer>
      <AlertDialog.Cancel disabled={busy}>{m.action_cancel()}</AlertDialog.Cancel>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
