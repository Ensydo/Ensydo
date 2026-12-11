<script lang="ts">
  import { onMount } from 'svelte';
  import { m } from '#lib/i18n.js';
  import { app } from '#lib/app.svelte.js';
  import {
    backupFiles,
    backupFolder,
    backupToFolder,
    chooseBackupFolder,
    desktopBackups,
    downloadBackup,
    folderBackups,
    forgetBackupFolder,
    lastBackup,
    setBackupFiles,
    type BackupResult,
    type Folder,
    type LastBackup,
  } from '#lib/backup.js';
  import { formatSize } from '#lib/attachments.js';
  import { backupProgress } from '#lib/backup-progress.svelte.js';
  import { reportError } from '#lib/report.js';
  import { ui } from '#lib/ui.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Progress } from '#lib/components/ui/progress/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import RecoveryKeyForm from './RecoveryKeyForm.svelte';
  import RestoreBackup from './RestoreBackup.svelte';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings → Backup: the encrypted backup (backup.ts). The web downloads it; the Android app
   * also writes one into a folder the user picks, once a day by itself. In local mode there it's
   * turned on like Signal's: pick the folder, note the recovery key,
   * type it back, and the first backup is made. The web only downloads one when asked: no
   * reminders and nothing to turn on there; in local mode the first
   * download notes the recovery key first. The desktop app is like Android, but its folder is
   * there from the start (`~/Documents/Ensydo backups`, changeable), so turning on is only the key.
   */
  let folder = $state.raw<Folder | null>(null);
  /** The folder has been asked for (Android) */
  let folderRead = $state(!folderBackups);
  let last = $state.raw<LastBackup | null>(lastBackup());
  let files = $state(backupFiles());
  let downloading = $state(false);
  /** A backup is being made: here, or into the folder by anyone (the daily one too) */
  const busy = $derived(downloading || backupProgress.running);
  let failed = $state(false);
  let done = $state.raw<BackupResult | null>(null);
  /** Local mode: the recovery key backups will open with, shown until it's typed in again */
  let newKey = $state.raw<{ recoveryKey: string; save: () => Promise<void> } | null>(null);

  async function turnOn() {
    try {
      newKey = await app.newLocalRecoveryKey();
    } catch (err) {
      reportError('backup key', err);
      failed = true;
    }
  }

  /** Android, local mode: backups are off until there's a folder and a recovery key. */
  const androidOff = $derived(
    app.local && folderBackups && folderRead && !(app.recoveryKnown && folder),
  );

  onMount(() => {
    const start = ui.backupTurnOn;
    ui.backupTurnOn = false;
    if (!folderBackups) return;
    void backupFolder().then((f) => {
      folder = f;
      folderRead = true;
      // The reminder's button: straight into the folder picker.
      if (start && androidOff) void turnOnHere();
    });
  });

  /**
   * The apps, local mode: the folder first (the desktop app's default one, unless backups were
   * stopped), then the recovery key (unless it's known already).
   */
  async function turnOnHere() {
    failed = false;
    try {
      const picked = folder ?? (await chooseBackupFolder());
      if (!picked) return;
      folder = picked;
      if (app.recoveryKnown) await run('folder');
      else newKey = await app.newLocalRecoveryKey();
    } catch (err) {
      reportError('backup folder', err);
      failed = true;
    }
  }

  /** Backed out at the recovery key: off again, folder and all. */
  async function cancelTurnOn() {
    newKey = null;
    await forgetBackupFolder();
    folder = null;
  }

  const when = (at: number) =>
    new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  async function run(to: 'download' | 'folder') {
    if (to === 'download') downloading = true;
    failed = false;
    done = null;
    try {
      const src = await app.backupSource(files);
      if (!src) throw new Error('No backup source (locked)');
      done = to === 'download' ? await downloadBackup(src) : await backupToFolder(src);
      last = lastBackup();
    } catch (err) {
      reportError('backup', err);
      failed = true;
    } finally {
      downloading = false;
    }
  }

  async function choose() {
    try {
      const picked = await chooseBackupFolder();
      if (!picked || picked.uri === folder?.uri) return;
      folder = picked;
      await run('folder');
    } catch (err) {
      reportError('backup folder', err);
      failed = true;
    }
  }

  async function stop() {
    await forgetBackupFolder();
    folder = null;
    last = null;
  }
</script>

{#snippet progress()}
  {#if backupProgress.running}
    {@const { done: at, total } = backupProgress}
    <div class="flex flex-col gap-1.5" role="status" data-testid="backup-progress">
      <Progress
        value={total ? Math.min(at, total) : undefined}
        max={total || 1}
        aria-label={m.backup_running()}
      />
      <p class="text-muted-foreground text-xs tabular-nums">
        {total
          ? m.backup_progress({ done: formatSize(at), total: formatSize(total) })
          : m.backup_running()}
      </p>
    </div>
  {/if}
{/snippet}

{#snippet intro(text: string)}
  <p class="text-muted-foreground text-sm max-sm:px-4 max-sm:text-meta">{text}</p>
{/snippet}

{#snippet failure()}
  {#if failed}<p class="text-destructive px-4 text-sm" role="alert">{m.backup_failed()}</p>{/if}
{/snippet}

{#if !folderRead}
  <!-- Asking for the folder: a moment. -->
{:else if androidOff}
  {#if newKey}
    {@const key = newKey}
    {@render intro(
      desktopBackups ? m.local_backup_desktop_key_desc() : m.local_backup_android_key_desc(),
    )}
    <SettingsGroup>
      <SettingsRow>
        <RecoveryKeyForm
          recoveryKey={key.recoveryKey}
          account={m.local_only_here()}
          submit={m.local_backup_key_saved()}
          onconfirm={async () => {
            await key.save();
            newKey = null;
            await run('folder');
          }}
        >
          {#snippet children({ busy: saving })}
            <Button type="button" variant="ghost" disabled={saving} onclick={cancelTurnOn}>
              {m.action_cancel()}
            </Button>
          {/snippet}
        </RecoveryKeyForm>
      </SettingsRow>
    </SettingsGroup>
  {:else}
    {@render intro(
      desktopBackups && folder
        ? m.local_backup_desktop_desc({ folder: folder.name })
        : app.recoveryKnown
          ? m.local_backup_android_desc_known()
          : m.local_backup_android_desc(),
    )}
    <SettingsGroup>
      <SettingsRow label={m.local_backup_turn_on()}>
        <Button
          size="sm"
          class="shrink-0"
          onclick={turnOnHere}
          aria-label={m.local_backup_turn_on()}
          data-testid="backup-turn-on">{m.action_turn_on()}</Button
        >
      </SettingsRow>
    </SettingsGroup>
  {/if}
  {@render failure()}
{:else if app.local && !app.recoveryKnown}
  <!-- Local mode on the web: the recovery key is noted before the first download (not at the
       first start), then that download is made. -->
  {#if newKey}
    {@const key = newKey}
    {@render intro(m.local_backup_key_desc())}
    <SettingsGroup>
      <SettingsRow>
        <RecoveryKeyForm
          recoveryKey={key.recoveryKey}
          account={m.local_only_here()}
          submit={m.local_backup_key_saved()}
          onconfirm={async () => {
            await key.save();
            newKey = null;
            await run('download');
          }}
        >
          {#snippet children({ busy: saving })}
            <Button type="button" variant="ghost" disabled={saving} onclick={() => (newKey = null)}>
              {m.action_cancel()}
            </Button>
          {/snippet}
        </RecoveryKeyForm>
      </SettingsRow>
    </SettingsGroup>
  {:else}
    {@render intro(m.local_backup_needs_key())}
    <SettingsGroup>
      <SettingsRow label={m.backup_row()}>
        <Button
          variant="outline"
          size="sm"
          onclick={turnOn}
          aria-label={m.backup_download()}
          data-testid="backup-download">{m.backup_download_go()}</Button
        >
      </SettingsRow>
    </SettingsGroup>
  {/if}
  {@render failure()}
{:else}
  {@render intro(m.backup_desc())}
  <SettingsGroup
    note={desktopBackups
      ? m.backup_folder_desc_desktop()
      : folderBackups
        ? m.backup_folder_desc()
        : undefined}
  >
    <SettingsRow label={m.backup_with_files()} desc={m.backup_with_files_desc()} for="backup-files">
      <Switch
        id="backup-files"
        checked={files}
        onCheckedChange={(on) => {
          files = on;
          setBackupFiles(on);
        }}
      />
    </SettingsRow>
    {#if folderBackups}
      <SettingsRow testid="backup-folder">
        <div class="flex flex-col gap-0.5">
          <p class="text-sm font-medium">
            {folder ? m.backup_folder_name({ name: folder.name }) : m.backup_folder_none()}
          </p>
          {#if folder && last}
            <p class="text-muted-foreground text-meta">
              {m.backup_last({ date: when(last.at), size: formatSize(last.bytes) })}
            </p>
          {/if}
        </div>
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onclick={choose} disabled={busy}>
            {folder ? m.backup_change_folder() : m.backup_choose_folder()}
          </Button>
          {#if folder}
            <Button variant="outline" size="sm" onclick={() => run('folder')} disabled={busy}>
              {busy ? m.backup_running() : m.backup_now()}
            </Button>
            <Button variant="ghost" size="sm" onclick={stop} disabled={busy}
              >{m.backup_stop()}</Button
            >
          {/if}
        </div>
        {@render progress()}
      </SettingsRow>
    {:else}
      <SettingsRow label={m.backup_row()}>
        <Button
          variant="outline"
          size="sm"
          class="shrink-0"
          onclick={() => run('download')}
          disabled={busy}
          aria-label={m.backup_download()}
          data-testid="backup-download"
        >
          {busy ? m.backup_running() : m.backup_download_go()}
        </Button>
      </SettingsRow>
      {#if backupProgress.running}<SettingsRow>{@render progress()}</SettingsRow>{/if}
    {/if}
  </SettingsGroup>
  {#if done}
    <div class="flex flex-col gap-1 px-4 text-sm" role="status" data-testid="backup-done">
      <p>{m.backup_done({ size: formatSize(done.bytes) })}</p>
      {#if done.missing}<p class="text-destructive">{m.backup_missing({ n: done.missing })}</p>{/if}
    </div>
  {/if}
  {@render failure()}
  {#if app.local}
    <!-- Local mode has no Sign-in & unlock part: a new recovery key is made here. -->
    <SettingsGroup title={newKey ? m.local_recovery_new() : undefined}>
      {#if newKey}
        {@const key = newKey}
        <SettingsRow>
          <RecoveryKeyForm
            recoveryKey={key.recoveryKey}
            account={m.local_only_here()}
            submit={m.keys_recovery_save()}
            onconfirm={async () => {
              await key.save();
              newKey = null;
            }}
          >
            {#snippet children({ busy: saving })}
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onclick={() => (newKey = null)}
              >
                {m.action_cancel()}
              </Button>
            {/snippet}
          </RecoveryKeyForm>
        </SettingsRow>
      {:else}
        <SettingsRow label={m.local_recovery_new()} desc={m.local_recovery_new_desc()}>
          <Button
            variant="outline"
            size="sm"
            class="shrink-0"
            onclick={turnOn}
            data-testid="local-recovery-new">{m.keys_new()}</Button
          >
        </SettingsRow>
      {/if}
    </SettingsGroup>
  {/if}
  <SettingsGroup title={m.backup_restore()}>
    <SettingsRow>
      <RestoreBackup mode="merge" />
    </SettingsRow>
  </SettingsGroup>
{/if}
