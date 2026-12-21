<script lang="ts">
  import { SettingsGroup } from './settings/index.js';
  import Check from '@lucide/svelte/icons/check';
  import { WrongPassphraseError } from '@ensydo/kernel';
  import { NetworkError } from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { m } from '#lib/i18n.js';
  import { confirmedFirst } from '#lib/reauth.svelte.js';
  import RecoveryKeyForm from './RecoveryKeyForm.svelte';

  /**
   * Settings → Sign-in & unlock: the recovery key, what it does, and replacing it (core's key
   * blob: it replaces its own slot, the master key stays). It first asks for the current password.
   * Saving needs a fresh sign-in, so "Confirm it's you" comes before anything is asked or shown:
   * a new recovery key written down before it would never be saved if it's cancelled.
   */
  let editing = $state(false);
  /** The user closed "Confirm it's you" before this one: nothing was opened. */
  let refused = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let done = $state<string | null>(null);
  let current = $state('');
  /** The new recovery key, shown until it's typed in again. */
  let newKey = $state.raw<{ recoveryKey: string; save: () => Promise<void> } | null>(null);

  async function open() {
    done = error = null;
    refused = false;
    busy = true;
    try {
      if (!(await confirmedFirst())) return void (refused = true);
    } finally {
      busy = false;
    }
    editing = true;
    // No recovery key saved yet (the sync flow's "Later"): the old one opens for nobody, so a new
    // one asks for nothing.
    if (app.recoveryUnsaved) {
      busy = true;
      try {
        newKey = await app.newUnsavedRecoveryKey();
      } catch (err) {
        error = failure(err);
      } finally {
        busy = false;
      }
    }
  }

  function close() {
    editing = false;
    newKey = null;
    current = '';
    error = null;
  }

  function failure(err: unknown): string {
    if (err instanceof WrongPassphraseError) return m.keys_wrong_password();
    if (err instanceof NetworkError) return m.settings_offline();
    return err instanceof Error ? err.message : String(err);
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    busy = true;
    try {
      newKey = await app.newRecoveryKey(current);
      current = '';
    } catch (err) {
      error = failure(err);
    } finally {
      busy = false;
    }
  }

  async function saveKey() {
    try {
      await newKey!.save();
    } catch (err) {
      // Shown by the form; the key wasn't saved, so the old one still works.
      throw new Error(failure(err), { cause: err });
    }
    close();
    done = m.keys_recovery_saved();
  }
</script>

<SettingsGroup title={m.settings_backup_ways()}>
  {@render row(
    m.recovery_key(),
    app.recoveryUnsaved ? m.recovery_unsaved_desc() : m.settings_recovery_desc_password(),
  )}
</SettingsGroup>
{#if done}
  <p class="text-muted-foreground -mt-4 flex items-center gap-1.5 px-4 text-sm" role="status">
    <Check class="size-4 shrink-0 text-success" />{done}
  </p>
{/if}

{#snippet row(title: string, desc: string)}
  <div class="flex flex-col gap-3 px-4 py-2.5 text-sm row-rule" data-testid="key-recovery">
    <div class="flex min-h-8 items-center gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="font-medium">{title}</span>
        <span class="text-muted-foreground text-meta">{desc}</span>
      </div>
      {#if !editing}
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          disabled={busy}
          onclick={() => void open()}
        >
          {m.keys_new()}
        </Button>
      {/if}
    </div>
    {#if refused && !editing}
      <p class="text-destructive text-sm" role="alert">{m.reauth_cancelled()}</p>
    {/if}
    {#if editing}
      {#if newKey}
        <p class="text-muted-foreground text-sm">{m.keys_recovery_new_desc()}</p>
        <RecoveryKeyForm
          recoveryKey={newKey.recoveryKey}
          account={app.me?.email ?? ''}
          submit={m.keys_recovery_save()}
          onconfirm={saveKey}
        >
          {#snippet children({ busy: saving })}
            <Button type="button" variant="ghost" disabled={saving} onclick={close}>
              {m.action_cancel()}
            </Button>
          {/snippet}
        </RecoveryKeyForm>
      {:else}
        <form class="flex flex-col gap-3 pb-1" onsubmit={submit}>
          <p class="text-muted-foreground text-sm">{m.keys_recovery_intro()}</p>
          <div class="flex flex-col gap-2">
            <Label for="key-current">{m.settings_password_current()}</Label>
            <Input
              id="key-current"
              type="password"
              autocomplete="current-password"
              bind:value={current}
              disabled={busy}
              required
            />
            <p class="text-muted-foreground text-xs">{m.keys_current_hint()}</p>
          </div>
          {#if error}
            <p class="text-destructive text-sm" role="alert">{error}</p>
          {/if}
          <div class="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onclick={close}>
              {m.action_cancel()}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? m.status_saving() : m.action_continue()}
            </Button>
          </div>
        </form>
      {/if}
    {/if}
  </div>
{/snippet}
