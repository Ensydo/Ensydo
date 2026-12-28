<script lang="ts">
  import { untrack } from 'svelte';
  import { FilePick } from '#lib/components/ui/file-pick/index.js';
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import { OtherKeysError, readHead, type Restored } from '#lib/backup.js';
  import { reportError } from '#lib/report.js';
  import { storageFull } from '#lib/storage-full.js';
  import { offerSyncAfterRestore } from '#lib/sync-flow.svelte.js';
  import {
    BackupFormatError,
    BackupTooNewError,
    WrongRecoveryKeyError,
    type BackupHead,
  } from '@ensydo/kernel';
  import FileArchive from '@lucide/svelte/icons/file-archive';
  import AuthButton from './auth/AuthButton.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import RecoveryKeyInput from './auth/RecoveryKeyInput.svelte';

  /**
   * Restoring a backup (backup.ts): pick the file, type its recovery key. `new`: first-time setup
   * from it (the recovery key screen), the app starts once it's in; `merge`: into this account's
   * data (Settings), which nothing replaces; `local`: a new local profile from it (the start
   * screen).
   */
  let {
    mode,
    preset,
  }: {
    mode: 'new' | 'merge' | 'local';
    /** A backup picked already (local mode's data moving into a new account, move.ts) */
    preset?: Blob;
  } = $props();
  let input = $state<HTMLInputElement>();
  let file = $state.raw<File | null>(null);
  let head = $state.raw<BackupHead | null>(null);
  let recoveryKey = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let result = $state.raw<Restored | null>(null);

  const created = $derived(
    head
      ? new Date(head.manifest.createdAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : '',
  );

  const messageOf = (err: unknown) =>
    err instanceof BackupFormatError
      ? m.backup_not_backup()
      : err instanceof BackupTooNewError
        ? m.backup_too_new()
        : err instanceof WrongRecoveryKeyError
          ? m.backup_wrong_key()
          : err instanceof OtherKeysError
            ? m.backup_other_account()
            : storageFull(err)
              ? m.change_not_saved_full()
              : m.backup_restore_failed();

  async function picked(given?: Blob) {
    const f = given ?? input?.files?.[0];
    if (input) input.value = '';
    if (!f) return;
    error = null;
    result = null;
    head = null;
    file = f as File;
    busy = true;
    try {
      head = await readHead(f);
    } catch (err) {
      error = messageOf(err);
      file = null;
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    if (!preset) return;
    const blob = preset;
    untrack(() => void picked(blob));
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    await run();
  }

  async function run() {
    if (!file || !head) return;
    busy = true;
    error = null;
    try {
      if (mode === 'local') {
        await app.restoreLocal(file, head, recoveryKey.trim());
        // On a fresh device: sync is offered once (when this server sells it).
        void offerSyncAfterRestore();
      } else if (mode === 'new') await app.restoreNew(file, head, recoveryKey.trim());
      else result = await app.restoreInto(file, head, recoveryKey.trim());
      recoveryKey = '';
    } catch (err) {
      if (
        !(err instanceof WrongRecoveryKeyError) &&
        !(err instanceof OtherKeysError) &&
        !(err instanceof BackupFormatError)
      )
        reportError('restore', err);
      error = messageOf(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-col gap-5" data-testid="restore-backup">
  <p class="text-muted-foreground text-sm">
    {preset
      ? m.move_restore_desc()
      : mode === 'merge'
        ? m.backup_restore_merge_desc()
        : mode === 'local'
          ? m.local_restore_desc()
          : m.backup_restore_new_desc()}
  </p>
  <FilePick
    bind:ref={input}
    accept=".zip,application/zip"
    data-testid="restore-file"
    onchange={() => picked()}
  />
  {#if !preset}
    <button
      type="button"
      class="border-muted-foreground/30 hover:bg-muted/50 focus-ring flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-4 text-sm outline-none disabled:opacity-50"
      disabled={busy}
      onclick={() => input?.click()}
      ondragover={(e) => e.preventDefault()}
      ondrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer?.files[0];
        if (f) void picked(f);
      }}
      data-testid="restore-pick"
    >
      <FileArchive class="text-muted-foreground size-6" />
      <span class="font-medium">{file && head ? file.name : m.backup_pick()}</span>
      {#if !file}<span class="text-muted-foreground text-xs max-sm:hidden">{m.backup_drop()}</span
        >{/if}
    </button>
  {/if}
  {#if head}
    <form class="flex flex-col gap-4" onsubmit={submit}>
      <p class="text-sm" data-testid="restore-info">{m.backup_file_info({ date: created })}</p>
      <RecoveryKeyInput id="restore-key" bind:value={recoveryKey} disabled={busy} required />
      <AuthButton type="submit" disabled={busy || !recoveryKey.trim()} data-testid="restore-run">
        {busy ? m.backup_restoring() : m.backup_restore_run()}
      </AuthButton>
    </form>
  {/if}
  <ErrorLine message={error} />
  {#if result}
    <div class="flex flex-col gap-1 text-sm" role="status" data-testid="restore-result">
      <p>{m.backup_restored({ n: result.restored })}</p>
      {#if result.skipped}<p class="text-muted-foreground">
          {m.backup_restored_skipped({ n: result.skipped })}
        </p>{/if}
      {#if result.failedFiles}<p class="text-destructive">
          {app.local
            ? m.local_restore_files_failed({ n: result.failedFiles })
            : m.backup_restored_files_failed({ n: result.failedFiles })}
        </p>{/if}
    </div>
  {/if}
</div>
