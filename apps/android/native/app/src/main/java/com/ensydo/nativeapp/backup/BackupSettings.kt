package com.ensydo.nativeapp.backup

import android.net.Uri
import android.provider.DocumentsContract
import android.text.format.Formatter
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.ui.ActionRow
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyBody
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyState
import com.ensydo.nativeapp.ui.account.RecoveryKeyActionsVm
import com.ensydo.nativeapp.ui.announced
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** Why a local profile's new recovery key is shown: before its first download, before the first backup into its folder, or replacing the one its backups open with. */
enum class KeyFor { Download, Folder, Replace }

/** Settings › Your data's backup, as the core and the download left it. */
@Immutable
data class BackupUi(
    /** A local profile's recovery key is known (`backupState`); null until the core said. An account's always is. */
    val recoveryKnown: Boolean? = null,
    /** The new key's form is open for this. */
    val keyFor: KeyFor? = null,
    /** The key was saved for a download: the save picker opens. */
    val askFile: Boolean = false,
    /** Turn on backups was tapped (Get started): the folder picker opens. */
    val askFolder: Boolean = false,
    /** A backup is being made. */
    val running: Boolean = false,
    /** How far it is; null until its size is known. */
    val progress: BackupProgress? = null,
    /** The last one failed. */
    val failed: Boolean = false,
    /** The last one's size in bytes. */
    val done: Long? = null,
    /** Records the last one left out: they couldn't be read (`writeBackup`'s `skipped`). */
    val skipped: Int = 0,
    /** Attachments the last one left out: they couldn't be fetched. */
    val missing: Int = 0,
    /** Backups take the attachments along (on unless turned off; the web's `backupFiles`). */
    val withFiles: Boolean = true,
    /** The folder the daily backups go to; null: none picked. */
    val folder: BackupFolder.Folder? = null,
    /** The folder picked that the app can't write to any more (deleted, its access taken away): its name; the row says so. */
    val lost: String? = null,
    /** The folder's last backup. */
    val last: BackupFolder.Last? = null,
    /** The folder was looked up (until then its row waits). */
    val folderRead: Boolean = false,
)

/** Restoring a backup (RestoreBackup.svelte): its sheet, the file picked, the core's answer. */
@Immutable
data class RestoreUi(
    val open: Boolean = false,
    /** Into this profile (Your data); else a new local profile (the start screen). */
    val merge: Boolean = false,
    /** Reading the file, or restoring. */
    val busy: Boolean = false,
    /** A backup file was read: its recovery key is asked for. */
    val picked: Boolean = false,
    /** The picked backup's `createdAt` (ISO), to say which one it is. */
    val createdAt: String? = null,
    /** Why the last step failed (the core's code, or `not_a_backup` for the zip). */
    val error: String? = null,
    /** A merge's outcome. */
    val result: AccountNote.Restored? = null,
    /** Its attachments that couldn't be uploaded (offline, the quota): restoring again tries them again. */
    val filesFailed: Int = 0,
)

/** What Your data's backup sends to the view model. */
class BackupActions(
    val onShown: () -> Unit,
    val onNewKey: (KeyFor) -> Unit,
    val onFileAsked: () -> Unit,
    val onDownload: (Uri) -> Unit,
    /** Restore from backup's sheet opens (merged into this profile). */
    val onRestore: () -> Unit,
    /** Include attachments switched. */
    val onWithFiles: (Boolean) -> Unit,
    /** A backup folder picked (Choose folder, Change folder). */
    val onFolder: (Uri) -> Unit,
    /** Back up now, into the folder. */
    val onBackupNow: () -> Unit,
    /** Stop backing up into the folder. */
    val onStopFolder: () -> Unit,
    /** The new key's form: saving it typed again, closing it. */
    val key: RecoveryKeyActionsVm,
    /** The folder picker opened for Turn on backups. */
    val onFolderAsked: () -> Unit = {},
)

/** What the restore sheet sends: a file picked, Restore with the key, closed. */
class RestoreActions(val onPick: (Uri) -> Unit, val onRun: (String) -> Unit, val onClose: () -> Unit, val onDrafts: () -> Unit = {})

/** `ensydo-backup-2026-10-22-0815.zip`, in local time (the web's `backupName`). */
internal fun backupName(now: java.time.LocalDateTime = java.time.LocalDateTime.now()): String =
    "ensydo-backup-" + now.format(DateTimeFormatter.ofPattern("yyyy-MM-dd-HHmm")) + ".zip"

/** A restore's failure in the web's words (RestoreBackup's `messageOf`). */
@Composable
private fun restoreMessage(code: String): String = stringResource(
    when (code) {
        "not_a_backup" -> R.string.backup_not_backup
        "backup_too_new" -> R.string.backup_too_new
        "wrong_recovery_key", "malformed_recovery_key" -> R.string.backup_wrong_key
        "other_keys" -> R.string.backup_other_account
        else -> R.string.backup_restore_failed
    },
)

/**
 * Settings › Your data's Backup (BackupSettings.svelte, as the web without a folder): the
 * encrypted backup file, downloaded where the user picks (SAF). A local profile notes its recovery
 * key first, before the first download (shown once, typed in again), and can replace it later; an
 * account's backup opens with the account's key. Restore from backup merges one in.
 */
// @feature:backup.local-setup
// @feature:backup.download
@Composable
fun BackupSection(backup: BackupUi, recovery: NewRecoveryKeyState, local: Boolean, actions: BackupActions) {
    val c = LocalColors.current
    val context = LocalContext.current
    LaunchedEffect(Unit) { actions.onShown() }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
        if (uri != null) actions.onDownload(uri)
    }
    LaunchedEffect(backup.askFile) {
        if (backup.askFile) {
            actions.onFileAsked()
            save.launch(backupName())
        }
    }
    // @feature:backup.auto-folder
    val pickFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri -> if (uri != null) actions.onFolder(uri) }
    LaunchedEffect(backup.askFolder) {
        if (backup.askFolder) {
            actions.onFolderAsked()
            pickFolder.launch(DOCUMENTS)
        }
    }
    val needsKey = local && backup.recoveryKnown != true
    Column(Modifier.testTag("settings-backup"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Group(
            stringResource(R.string.settings_backup),
            note = stringResource(if (needsKey) R.string.local_backup_needs_key else R.string.backup_desc),
        ) {
            ActionRow(label = { Txt(stringResource(R.string.backup_row), Type.row, c.foreground, maxLines = Int.MAX_VALUE) }) {
                QuietAction(
                    stringResource(if (backup.running) R.string.backup_running else R.string.backup_download_go),
                    "backup-download",
                    // A local profile's waits for the core to say whether its key is known.
                    enabled = !backup.running && !recovery.busy && !(local && backup.recoveryKnown == null),
                ) { if (needsKey) actions.onNewKey(KeyFor.Download) else save.launch(backupName()) }
            }
            // @feature:backup.include-attachments
            SwitchRow(
                stringResource(R.string.backup_with_files),
                backup.withFiles,
                "backup-files",
                desc = stringResource(R.string.backup_with_files_desc),
                enabled = !backup.running,
                onToggle = actions.onWithFiles,
            )
            // @feature:backup.auto-folder
            // A local profile without a key notes it once the folder is picked. Until then backups
            // are off, also with a folder kept from an app closed at the key.
            if (backup.folderRead && !(local && backup.recoveryKnown == null)) FolderRow(if (needsKey) backup.copy(folder = null, last = null, lost = null) else backup, actions) { pickFolder.launch(backup.folder?.let { Uri.parse(it.uri) } ?: DOCUMENTS) }
        }
        if (backup.running && backup.progress != null) Progress(backup.progress)
        backup.done?.let { Line(stringResource(R.string.backup_done, Formatter.formatShortFileSize(context, it)), c.mutedForeground, "backup-done") }
        if (backup.done != null && backup.skipped > 0) Line(stringResource(R.string.backup_skipped, backup.skipped), c.destructive, "backup-skipped")
        if (backup.done != null && backup.missing > 0) Line(stringResource(R.string.backup_missing, backup.missing), c.destructive, "backup-missing")
        if (backup.failed || (backup.keyFor != null && recovery.key == null && recovery.error != null)) {
            Line(stringResource(R.string.backup_failed), c.destructive, "backup-failed")
        }
        // Local mode has no Sign-in & unlock part: a new recovery key is made here.
        if (local && backup.recoveryKnown == true) {
            Group(stringResource(R.string.local_recovery_new), modifier = Modifier.padding(top = 16.dp)) {
                ActionRow(vertical = 10.dp, label = { Txt(stringResource(R.string.local_recovery_new_desc), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE) }) {
                    QuietAction(stringResource(R.string.keys_new), "local-recovery-new", enabled = !recovery.busy) { actions.onNewKey(KeyFor.Replace) }
                }
            }
        }
        // @feature:backup.restore
        Group(stringResource(R.string.backup_restore), modifier = Modifier.padding(top = 16.dp, bottom = 24.dp), note = stringResource(R.string.backup_restore_merge_desc)) {
            ActionRow(label = { Txt(stringResource(R.string.backup_row), Type.row, c.foreground, maxLines = Int.MAX_VALUE) }) {
                QuietAction(stringResource(R.string.backup_pick), "backup-restore", onClick = actions.onRestore)
            }
        }
    }
    // The key shows once: only its own buttons close it, and the window stays out of screenshots.
    EnsydoSheet(
        visible = backup.keyFor != null && recovery.key != null,
        dismissible = false,
        onDismiss = actions.key.onClose,
    ) {
        NewRecoveryKeyBody(
            recovery,
            stringResource(R.string.local_only_here),
            actions.key,
            onCancel = actions.key.onClose,
            desc = stringResource(
                when (backup.keyFor) {
                    KeyFor.Download -> R.string.local_backup_key_desc
                    KeyFor.Folder -> R.string.local_backup_android_key_desc
                    else -> R.string.local_recovery_new_desc
                },
            ),
            save = stringResource(if (backup.keyFor == KeyFor.Replace) R.string.keys_recovery_save else R.string.local_backup_key_saved),
        )
    }
}

/** Where the folder picker starts when none is picked yet: Documents, on the phone. */
private val DOCUMENTS: Uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents")

/** The daily backups' folder (the web's `backup-folder` row): which one, the last backup, Choose or Change folder, Back up now, Stop backing up. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FolderRow(backup: BackupUi, actions: BackupActions, pick: () -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current
    val folder = backup.folder
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).testTag("backup-folder"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (backup.lost != null) {
            Txt(stringResource(R.string.backup_folder_lost, backup.lost), Type.row, c.destructive, Modifier.testTag("backup-folder-lost"), maxLines = 5)
        } else {
            Txt(
                if (folder != null) stringResource(R.string.backup_folder_name, folder.name) else stringResource(R.string.backup_folder_none),
                Type.row,
                c.foreground,
                maxLines = 2,
            )
        }
        if (folder != null && backup.last != null) {
            val date = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
                .format(Instant.ofEpochMilli(backup.last.at).atZone(ZoneId.systemDefault()))
            Txt(stringResource(R.string.backup_last, date, Formatter.formatShortFileSize(context, backup.last.bytes)), Type.meta, c.mutedForeground, Modifier.testTag("backup-last"), maxLines = 2)
        }
        Txt(stringResource(R.string.backup_folder_desc), Type.meta, c.mutedForeground, maxLines = 5)
        FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            QuietAction(
                stringResource(if (folder != null) R.string.backup_change_folder else R.string.backup_choose_folder),
                "backup-choose-folder",
                enabled = !backup.running,
                onClick = pick,
            )
            if (folder != null) {
                QuietAction(stringResource(if (backup.running) R.string.backup_running else R.string.backup_now), "backup-now", enabled = !backup.running, onClick = actions.onBackupNow)
                TextAction(stringResource(R.string.backup_stop), "backup-stop", enabled = !backup.running, onClick = actions.onStopFolder)
            }
        }
    }
}

/** How far the backup under way is (the web's `backup-progress`), once its size is known: until then its button says it runs. */
// @feature:backup.auto-folder
@Composable
private fun Progress(at: BackupProgress) {
    val c = LocalColors.current
    val label = stringResource(R.string.backup_running)
    Column(Modifier.padding(horizontal = 24.dp, vertical = 4.dp).testTag("backup-progress"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LinearProgressIndicator(
            progress = { if (at.total > 0) at.done.toFloat() / at.total else 0f },
            modifier = Modifier.fillMaxWidth().height(6.dp).semantics { contentDescription = label },
            color = c.primary,
            trackColor = c.fillQuiet,
            gapSize = 0.dp,
            drawStopIndicator = {},
        )
        Txt(BackupNotice.progressText(LocalContext.current, at), Type.meta, c.mutedForeground)
    }
}

@Composable
private fun Line(text: String, color: androidx.compose.ui.graphics.Color, tag: String) {
    Txt(text, Type.meta, color, Modifier.padding(horizontal = 24.dp).announced().testTag(tag), maxLines = 3)
}

/**
 * Restore from a backup (RestoreBackup.svelte) in a sheet: pick the file (SAF), type its recovery
 * key, Restore. [RestoreUi.merge]: into this profile, which nothing replaces, and what it did is
 * said; else a new local profile from it (the start screen), on which the app then opens. The key
 * is typed here: kept out of screenshots.
 */
// @feature:backup.restore
@Composable
fun RestoreBackupSheet(restore: RestoreUi, actions: RestoreActions) {
    EnsydoSheet(visible = restore.open, onDismiss = actions.onClose, dismissible = !restore.busy, secure = true) {
        SheetForm {
            RestoreBody(restore, actions)
        }
    }
}

@Composable
internal fun ColumnScope.RestoreBody(restore: RestoreUi, actions: RestoreActions) {
    val c = LocalColors.current
    // The key stays in memory only.
    var key by remember { mutableStateOf("") }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) actions.onPick(uri) }
    val choose = { pick.launch(arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream")) }
    SheetTitle(stringResource(R.string.backup_restore_title))
    Txt(
        stringResource(if (restore.merge) R.string.backup_restore_merge_desc else R.string.local_restore_desc),
        Type.body,
        c.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("restore-desc"),
        maxLines = 5,
    )
    if (restore.picked) {
        val date = restore.createdAt?.let { at ->
            runCatching {
                DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).format(Instant.parse(at).atZone(ZoneId.systemDefault()))
            }.getOrNull()
        }
        if (date != null) Txt(stringResource(R.string.backup_file_info, date), Type.row, c.foreground, Modifier.padding(horizontal = 20.dp, vertical = 6.dp).testTag("restore-info"), maxLines = Int.MAX_VALUE)
        SheetField(
            stringResource(R.string.recovery_key),
            key,
            { key = it },
            "restore-key",
            keyboard = KeyboardType.Password,
            ime = ImeAction.Done,
            capitals = KeyboardCapitalization.Characters,
            enabled = !restore.busy,
            onDone = { if (!restore.busy && key.isNotBlank()) actions.onRun(key) },
        )
    }
    restore.error?.let {
        Txt(restoreMessage(it), Type.xs, c.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("restore-error"), maxLines = 4)
    }
    restore.result?.let { r ->
        Column(Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("restore-result")) {
            Txt(stringResource(R.string.backup_restored, r.restored), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
            if (r.skipped > 0) Txt(stringResource(R.string.backup_restored_skipped, r.skipped), Type.meta, c.mutedForeground, maxLines = 3)
            if (restore.filesFailed > 0) {
                Txt(stringResource(R.string.backup_restored_files_failed, restore.filesFailed), Type.meta, c.destructive, Modifier.testTag("restore-files-failed"), maxLines = 3)
            }
            // Deleted for good on the server: the engine kept them in Drafts, not in their lists (fYlVvK8D).
            if (r.inDrafts > 0) Txt(stringResource(R.string.backup_restored_drafts, r.inDrafts), Type.meta, c.mutedForeground, Modifier.testTag("restore-drafts"), maxLines = 3)
        }
        if (r.inDrafts > 0) {
            TextAction(
                stringResource(R.string.backup_restored_drafts_show),
                "restore-show-drafts",
                Modifier.align(Alignment.CenterHorizontally),
                onClick = actions.onDrafts,
            )
        }
    }
    when {
        restore.result != null -> Unit
        restore.picked -> {
            PrimaryButton(
                stringResource(if (restore.busy) R.string.backup_restoring else R.string.backup_restore_run),
                "restore-run",
                enabled = !restore.busy && key.isNotBlank(),
            ) { actions.onRun(key) }
            TextAction(stringResource(R.string.backup_pick), "restore-pick-again", Modifier.align(Alignment.CenterHorizontally), enabled = !restore.busy, onClick = choose)
        }
        else -> PrimaryButton(stringResource(R.string.backup_pick), "restore-pick", enabled = !restore.busy, onClick = choose)
    }
    TextAction(
        stringResource(if (restore.result != null) R.string.action_done else R.string.action_cancel),
        "restore-close",
        Modifier.align(Alignment.CenterHorizontally),
        enabled = !restore.busy,
        onClick = actions.onClose,
    )
    Spacer(Modifier.height(8.dp))
}
