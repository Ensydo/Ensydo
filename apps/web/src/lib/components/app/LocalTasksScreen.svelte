<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import { madeText } from '#lib/local-tasks.js';
  import { saveBackupFile } from '#lib/backup.js';
  import { isDesktop, isNative } from '#lib/native/platform.js';
  import { WrongRecoveryKeyError } from '@ensydo/core';
  import Check from '@lucide/svelte/icons/check';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import AuthFrame from './auth/AuthFrame.svelte';
  import AuthButton from './auth/AuthButton.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import RecoveryKeyInput from './auth/RecoveryKeyInput.svelte';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';

  /**
   * Logged in while a local profile's tasks are on this device (VF8OYsDA, LocalMode
   * askLocalTasks): add them to the account, keep using this device only, or delete them. Always
   * asked, never decided silently (sync flow mockup).
   */
  const asked = $derived(app.localTasks!);
  const email = $derived(app.me?.email ?? '');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let recoveryKey = $state('');
  let deleting = $state(false);
  let downloading = $state(false);
  /**
   * Delete can't be undone, so it waits for the word typed (https://app.ensydo.com/t/v0IRoEra): the same word, in the app's language, as deleting the
   * account (DeleteAccount), any case.
   */
  const word = $derived(m.delete_account_word());
  let typed = $state('');
  const wordTyped = $derived(typed.trim().toLocaleUpperCase() === word.toLocaleUpperCase());

  const title = isNative
    ? m.local_tasks_title_phone()
    : isDesktop
      ? m.local_tasks_title_computer()
      : m.local_tasks_title_device();
  const keepLabel = isNative
    ? m.local_tasks_keep_phone()
    : isDesktop
      ? m.local_tasks_keep_computer()
      : m.move_back();
  const deleteLabel = isNative
    ? m.local_tasks_delete_phone()
    : isDesktop
      ? m.local_tasks_delete_computer()
      : m.local_tasks_delete_device();
  // The Android app keeps its backups in a folder: no download there.
  const offerBackup = $derived(asked.recoveryKnown && !isNative);

  async function run(what: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = null;
    try {
      await what();
    } catch (err) {
      error =
        err instanceof WrongRecoveryKeyError
          ? m.backup_wrong_key()
          : err instanceof Error
            ? err.message
            : String(err);
    } finally {
      busy = false;
    }
  }

  const add = () => run(() => app.addLocalTasks(asked.askKey ? recoveryKey.trim() : undefined));

  async function download() {
    downloading = true;
    try {
      const blob = await app.localTasksBackup();
      if (blob) saveBackupFile(blob);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      downloading = false;
    }
  }
</script>

<AuthFrame {title} sub={madeText(asked.counts, email)} testid="local-tasks">
  <div class="flex flex-col gap-4">
    <ul class="flex flex-col gap-2 text-sm" data-testid="local-tasks-ticks">
      {#each [m.local_tasks_inbox(), m.local_tasks_lists(), m.local_tasks_unchanged()] as line (line)}
        <li class="flex items-start gap-2">
          <Check class="text-primary-text mt-0.5 size-4 shrink-0" />{line}
        </li>
      {/each}
    </ul>
    {#if asked.askKey}
      <p class="text-muted-foreground text-sm">{m.local_tasks_key()}</p>
      <RecoveryKeyInput id="local-tasks-key" bind:value={recoveryKey} disabled={busy} />
    {/if}
    <ErrorLine message={error} testid="local-tasks-error" />
  </div>
  {#snippet actions()}
    <AuthButton disabled={busy || asked.adding} onclick={add} data-testid="local-tasks-add">
      {busy || asked.adding
        ? m.local_tasks_adding()
        : asked.retry
          ? m.action_try_again()
          : m.local_tasks_add()}
    </AuthButton>
    <!-- After an Add that failed partway, some of it may be in the account: only trying again. -->
    {#if !asked.retry}
      <AuthButton
        variant="outline"
        disabled={busy || asked.adding}
        onclick={() => run(() => app.keepLocalTasks())}
        data-testid="local-tasks-keep">{keepLabel}</AuthButton
      >
    {/if}
  {/snippet}
  {#snippet footer()}
    {#if !asked.retry}
      <QuietLink
        disabled={busy || asked.adding}
        onclick={() => {
          typed = '';
          deleting = true;
        }}
        testid="local-tasks-delete">{deleteLabel}</QuietLink
      >
    {/if}
  {/snippet}
  {#snippet overlay()}
    <AlertDialog.Root bind:open={deleting}>
      <AlertDialog.Content data-testid="local-tasks-delete-dialog">
        <AlertDialog.Header>
          <AlertDialog.Title>{m.local_tasks_delete_title()}</AlertDialog.Title>
          <AlertDialog.Description>{m.local_tasks_delete_text()}</AlertDialog.Description>
        </AlertDialog.Header>
        <div class="flex flex-col gap-2">
          <Label for="local-tasks-delete-word">{m.delete_account_type({ word })}</Label>
          <Input
            id="local-tasks-delete-word"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck={false}
            bind:value={typed}
            disabled={busy}
            data-testid="local-tasks-delete-word"
          />
        </div>
        <AlertDialog.Footer>
          <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
          {#if offerBackup}
            <AlertDialog.Action
              variant="outline"
              disabled={downloading}
              onclick={(e: MouseEvent) => {
                // Stays open: Delete comes after.
                e.preventDefault();
                void download();
              }}
              data-testid="local-tasks-backup">{m.local_tasks_delete_backup()}</AlertDialog.Action
            >
          {/if}
          <AlertDialog.Action
            variant="destructive"
            disabled={busy || !wordTyped}
            onclick={() => run(() => app.deleteLocalTasks())}
            data-testid="local-tasks-delete-confirm"
            >{m.local_tasks_delete_action()}</AlertDialog.Action
          >
        </AlertDialog.Footer>
      </AlertDialog.Content>
    </AlertDialog.Root>
  {/snippet}
</AuthFrame>
