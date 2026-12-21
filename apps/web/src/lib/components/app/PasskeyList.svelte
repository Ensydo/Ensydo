<script lang="ts">
  import { SettingsAction, SettingsRow } from './settings/index.js';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import type { PasskeyInfo } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { timeAgo } from '#lib/devices.js';
  import { m } from '#lib/i18n.js';
  import { passkeyProvider } from '#lib/passkey-names.js';
  import { passkeyAddedNote } from '#lib/passkey-offer.js';
  import {
    listPasskeys,
    PasskeyCancelled,
    PasskeyFailed,
    removePasskey,
    signalPasskeys,
  } from '#lib/passkeys.js';

  /** Settings → Passkeys: the account's passkeys, adding one, making one unlock, removing one. */
  let passkeys = $state<PasskeyInfo[] | null>(null);
  let error = $state<string | null>(null);
  let note = $state<string | null>(null);
  let busy = $state(false);
  let removing = $state<PasskeyInfo | null>(null);

  const name = (p: PasskeyInfo) => passkeyProvider(p.aaguid) ?? m.passkeys_generic();

  function failed(err: unknown) {
    if (err instanceof PasskeyCancelled) return;
    const code = err instanceof PasskeyFailed ? err.code : 'failed';
    error =
      code === 'exists'
        ? m.passkeys_exists()
        : code === 'none'
          ? m.passkeys_none_here()
          : code === 'unreachable'
            ? m.settings_offline()
            : code === 'too_many_attempts'
              ? m.passkeys_too_many()
              : m.passkeys_failed();
    if (code === 'failed') console.warn('passkey:', err);
  }

  async function load() {
    try {
      passkeys = await listPasskeys();
      if (app.me) signalPasskeys(app.me.id, passkeys);
    } catch {
      error = m.passkeys_load_failed();
    }
  }

  async function add() {
    error = note = null;
    busy = true;
    try {
      const added = await app.addPasskey();
      note = passkeyAddedNote(added);
      await load();
    } catch (err) {
      failed(err);
    } finally {
      busy = false;
    }
  }

  async function enableUnlock(p: PasskeyInfo) {
    error = note = null;
    busy = true;
    try {
      const updated = await app.enablePasskeyUnlock(p);
      if (updated) await load();
      else note = m.passkeys_no_prf();
    } catch (err) {
      failed(err);
    } finally {
      busy = false;
    }
  }

  async function remove(p: PasskeyInfo) {
    removing = null;
    error = note = null;
    try {
      await removePasskey(p.id);
      await load();
    } catch (err) {
      failed(err);
    }
  }

  $effect(() => {
    void load();
  });
</script>

{#if error}
  <SettingsRow><p class="text-destructive text-sm" role="alert">{error}</p></SettingsRow>
{:else if note}
  <SettingsRow><p class="text-sm" role="status">{note}</p></SettingsRow>
{/if}
{#if passkeys}
  {#if passkeys.length}
    <ul class="contents" data-testid="passkeys">
      {#each passkeys as p (p.id)}
        <li class="flex min-h-13 items-center gap-3 px-4 py-2.5 row-rule" data-testid="passkey">
          <KeyRound class="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-medium">
              {name(p)}
              <span class="text-muted-foreground font-normal">
                · {p.key ? m.passkeys_unlocks() : m.passkeys_signs_in()}
              </span>
            </div>
            <div class="text-muted-foreground text-xs">
              {p.lastUsedAt
                ? m.passkeys_times({ created: timeAgo(p.createdAt), used: timeAgo(p.lastUsedAt) })
                : m.passkeys_times_unused({ created: timeAgo(p.createdAt) })}
            </div>
            {#if !p.key}
              <Button
                variant="link"
                size="sm"
                class="h-auto p-0 text-xs"
                disabled={busy}
                onclick={() => enableUnlock(p)}
              >
                {m.passkeys_enable_unlock()}
              </Button>
            {/if}
          </div>
          <Button variant="outline" size="sm" disabled={busy} onclick={() => (removing = p)}>
            {m.passkeys_remove()}
          </Button>
        </li>
      {/each}
    </ul>
  {:else}
    <SettingsRow><p class="text-muted-foreground text-sm">{m.passkeys_none()}</p></SettingsRow>
  {/if}
  <SettingsAction disabled={busy} onclick={add}>
    {busy ? m.passkeys_adding() : m.passkeys_add()}
  </SettingsAction>
{:else if !error}
  <SettingsRow><p class="text-muted-foreground text-sm">{m.loading()}</p></SettingsRow>
{/if}

<AlertDialog.Root
  open={removing !== null}
  onOpenChange={(open) => {
    if (!open) removing = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.passkeys_remove_title()}</AlertDialog.Title>
      <AlertDialog.Description>
        {removing && passkeyProvider(removing.aaguid)
          ? m.passkeys_remove_desc({ provider: passkeyProvider(removing.aaguid)! })
          : m.passkeys_remove_desc_generic()}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action
        variant="destructive"
        onclick={() => {
          if (removing) void remove(removing);
        }}
      >
        {m.passkeys_remove()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
