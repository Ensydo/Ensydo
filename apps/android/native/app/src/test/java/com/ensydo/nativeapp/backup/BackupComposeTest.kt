package com.ensydo.nativeapp.backup

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.onboarding.StartWays
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyBody
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyState
import com.ensydo.nativeapp.ui.account.RecoveryKeyActionsVm
import java.time.LocalDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Settings › Your data's backup and restoring one: what each state shows and what a tap sends. */
class BackupComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<String>()
    private val keyActions = RecoveryKeyActionsVm(onNew = {}, onSave = { sent += "save:$it" }, onClose = { sent += "close" })
    private val actions = BackupActions(
        onShown = { sent += "shown" },
        onNewKey = { sent += "key:$it" },
        onFileAsked = { sent += "asked" },
        onDownload = { sent += "download" },
        onRestore = { sent += "restore" },
        onWithFiles = { sent += "files:$it" },
        onFolder = { sent += "folder" },
        onBackupNow = { sent += "now" },
        onStopFolder = { sent += "stop" },
        key = keyActions,
        onFolderAsked = { sent += "folderAsked" },
    )
    private val restoreActions = RestoreActions(onPick = { sent += "pick" }, onRun = { sent += "run:$it" }, onClose = { sent += "close" }, onDrafts = { sent += "drafts" })

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    // @feature:backup.local-setup
    @Test
    fun aLocalProfileNotesItsKeyBeforeItsFirstDownload() {
        var backup by mutableStateOf(BackupUi())
        rule.setContent { EnsydoTheme { BackupSection(backup, NewRecoveryKeyState(), local = true, actions) } }
        assertEquals(listOf("shown"), sent)
        // Until the core said whether its key is known, Download waits.
        rule.onNodeWithTag("backup-download").assertIsNotEnabled()
        backup = BackupUi(recoveryKnown = false)
        rule.onNodeWithText("An encrypted copy of your tasks, attachments included, as a file. It opens with a recovery key, which you note down once, before the first download.").assertIsDisplayed()
        tap("backup-download")
        assertEquals(listOf("shown", "key:Download"), sent)
        assertEquals(0, count("local-recovery-new"))
        // Known: a new key replaces it.
        backup = BackupUi(recoveryKnown = true)
        tap("local-recovery-new")
        assertEquals("key:Replace", sent.last())
    }

    // @feature:backup.local-setup
    @Test
    fun theLocalKeyIsShownOnceThenTypedAgain() {
        var state by mutableStateOf(NewRecoveryKeyState(key = RecoveryKey("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1K")))
        rule.setContent {
            EnsydoTheme {
                Column { NewRecoveryKeyBody(state, "Only on this device", keyActions, onCancel = { sent += "cancel" }, desc = "the local words", save = "I've saved it") }
            }
        }
        rule.onNodeWithText("the local words").assertIsDisplayed()
        tap("rk-next")
        rule.onNodeWithTag("rk-confirm").performTextInput("K7QM-2P4D")
        rule.onNodeWithText("I've saved it").assertIsDisplayed()
        tap("rk-save")
        assertEquals(listOf("save:K7QM-2P4D"), sent)
        state = state.copy(busy = true)
        rule.onNodeWithTag("rk-save").assertIsNotEnabled()
    }

    // @feature:backup.download
    @Test
    fun anAccountsBackupDownloadsAndSaysHowItWent() {
        var backup by mutableStateOf(BackupUi())
        rule.setContent { EnsydoTheme { BackupSection(backup, NewRecoveryKeyState(), local = false, actions) } }
        rule.onNodeWithTag("backup-download").assertIsEnabled()
        backup = BackupUi(running = true)
        rule.onNodeWithText("Backing up…").assertIsDisplayed()
        rule.onNodeWithTag("backup-download").assertIsNotEnabled()
        backup = BackupUi(done = 2048)
        rule.onNodeWithTag("backup-done").assertIsDisplayed()
        assertEquals(0, count("backup-skipped"))
        // Records that couldn't be read are said, as the restore says them.
        backup = BackupUi(done = 2048, skipped = 3)
        rule.onNodeWithText("Left out because they couldn't be read: 3.").assertIsDisplayed()
        assertEquals(0, count("backup-missing"))
        backup = BackupUi(failed = true)
        rule.onNodeWithText("Couldn't make the backup.").assertIsDisplayed()
        tap("backup-restore")
        assertEquals("restore", sent.last())
    }

    // @feature:backup.include-attachments
    @Test
    fun attachmentsCanBeLeftOutAndThoseThatCouldntBeFetchedAreCounted() {
        var backup by mutableStateOf(BackupUi())
        rule.setContent { EnsydoTheme { BackupSection(backup, NewRecoveryKeyState(), local = false, actions) } }
        rule.onNodeWithText("Include attachments").assertIsDisplayed()
        tap("backup-files")
        assertEquals("files:false", sent.last())
        backup = BackupUi(withFiles = false)
        tap("backup-files")
        assertEquals("files:true", sent.last())
        backup = BackupUi(done = 2048, missing = 2)
        rule.onNodeWithText("Attachments left out because they couldn't be fetched: 2.").assertIsDisplayed()
        backup = BackupUi(running = true)
        rule.onNodeWithTag("backup-files").assertIsNotEnabled()
    }

    // @feature:backup.include-attachments
    @Test
    fun aMergeSaysWhichAttachmentsDidntGoUp() {
        rule.setContent {
            EnsydoTheme {
                Column { RestoreBody(RestoreUi(open = true, merge = true, result = AccountNote.Restored(restored = 4, unchanged = 2, skipped = 0), filesFailed = 3), restoreActions) }
            }
        }
        rule.onNodeWithText("Attachments that couldn't be uploaded: 3. Restore again once you're online.").assertIsDisplayed()
    }

    // @feature:backup.auto-folder
    @Test
    fun aFolderIsChosenThenBacksUpByItselfAndCanBeStopped() {
        var backup by mutableStateOf(BackupUi(folderRead = true))
        rule.setContent { EnsydoTheme { BackupSection(backup, NewRecoveryKeyState(), local = false, actions) } }
        rule.onNodeWithText("No folder chosen yet.").assertExists()
        rule.onNodeWithText("Choose folder").assertExists()
        assertEquals(0, count("backup-now"))
        assertEquals(0, count("backup-stop"))
        backup = BackupUi(folderRead = true, folder = BackupFolder.Folder("content://tree/1", "Backups"), last = BackupFolder.Last(1_797_332_400_000L, 2048, 0, listOf("a")))
        rule.onNodeWithText("Folder: Backups").assertExists()
        rule.onNodeWithText("Change folder").assertExists()
        rule.onNodeWithTag("backup-last").assertExists()
        tap("backup-now")
        tap("backup-stop")
        assertEquals(listOf("shown", "now", "stop"), sent)
        // While one is made, nothing else starts.
        backup = backup.copy(running = true)
        rule.onNodeWithTag("backup-now").assertIsNotEnabled()
        rule.onNodeWithTag("backup-stop").assertIsNotEnabled()
        // How far it is, once that's known.
        assertEquals(0, count("backup-progress"))
        backup = backup.copy(progress = BackupProgress(12_000_000, 230_000_000))
        rule.onNodeWithText("12 MB of 230 MB").assertExists()
        backup = backup.copy(running = false, progress = null)
        rule.waitForIdle()
        assertEquals(0, count("backup-progress"))
    }

    // @feature:backup.auto-folder
    @Test
    fun aFolderOutOfReachSaysSoAndOffersToChooseAgain() {
        rule.setContent { EnsydoTheme { BackupSection(BackupUi(folderRead = true, lost = "Backups"), NewRecoveryKeyState(), local = false, actions) } }
        rule.onNode(hasTestTag("backup-folder-lost") and inSight).assertExists()
        rule.onNodeWithText("No folder chosen yet.").assertDoesNotExist()
        tap("backup-choose-folder")
    }

    // @feature:backup.auto-folder
    @Test
    fun aDeletedFolderThatStillHasItsAccessSaysSoToo() {
        val gone = BackupUi(folderRead = true, folder = BackupFolder.Folder("content://tree/backups", "Backups"), lost = "Backups")
        rule.setContent { EnsydoTheme { BackupSection(gone, NewRecoveryKeyState(), local = false, actions) } }
        rule.onNode(hasTestTag("backup-folder-lost") and inSight).assertExists()
        rule.onNodeWithText("Folder: Backups").assertDoesNotExist()
    }

    // @feature:backup.auto-folder
    @Test
    fun aLocalProfileWithoutItsKeyCanPickAFolderOnceThatIsKnown() {
        var backup by mutableStateOf(BackupUi(folderRead = true, recoveryKnown = null))
        rule.setContent { EnsydoTheme { BackupSection(backup, NewRecoveryKeyState(), local = true, actions) } }
        assertEquals(0, count("backup-folder"))
        backup = backup.copy(recoveryKnown = false)
        rule.waitForIdle()
        rule.onNodeWithTag("backup-choose-folder").assertExists()
    }

    // @feature:backup.download
    @Test
    fun theFileIsNamedAsTheWebsIs() {
        assertEquals("ensydo-backup-2026-10-22-0805.zip", backupName(LocalDateTime.of(2026, 10, 22, 8, 5)))
    }

    // @feature:backup.restore
    @Test
    fun aRestorePicksTheFileThenSendsItsKey() {
        var restore by mutableStateOf(RestoreUi(open = true))
        rule.setContent { EnsydoTheme { Column { RestoreBody(restore, restoreActions) } } }
        rule.onNodeWithTag("restore-pick").assertIsDisplayed()
        assertEquals(0, count("restore-key"))
        restore = restore.copy(picked = true, createdAt = "2026-10-22T08:05:00.000Z")
        rule.onNodeWithTag("restore-info").assertIsDisplayed()
        rule.onNodeWithTag("restore-run").assertIsNotEnabled()
        rule.onNodeWithTag("restore-key").performTextInput("K7QM-2P4D")
        tap("restore-run")
        assertEquals(listOf("run:K7QM-2P4D"), sent)
        // The core's refusals, as text.
        restore = restore.copy(error = "wrong_recovery_key")
        rule.onNodeWithText("That recovery key doesn't open this backup.").assertIsDisplayed()
        restore = restore.copy(error = "not_a_backup")
        rule.onNodeWithText("This isn't a backup of this app.").assertIsDisplayed()
        restore = restore.copy(error = "backup_too_new")
        rule.onNodeWithText("This backup was made by a newer version of the app. Update the app first.").assertIsDisplayed()
        restore = restore.copy(error = "other_keys")
        rule.onNodeWithText("This backup belongs to another account. Restore it when you set up a new account.").assertIsDisplayed()
    }

    // @feature:backup.restore
    @Test
    fun aMergeSaysWhatItDid() {
        rule.setContent {
            EnsydoTheme {
                Column { RestoreBody(RestoreUi(open = true, merge = true, result = AccountNote.Restored(restored = 4, unchanged = 2, skipped = 1)), restoreActions) }
            }
        }
        rule.onNodeWithText("Restored: 4 new or newer than here.").assertIsDisplayed()
        rule.onNodeWithText("Left out (unreadable, or lists you can't edit): 1.").assertIsDisplayed()
        assertEquals(0, count("restore-run"))
        // Nothing the server had deleted for good: no word of Drafts.
        assertEquals(0, count("restore-drafts"))
        assertEquals(0, count("restore-show-drafts"))
        tap("restore-close")
        assertEquals(listOf("close"), sent)
    }

    // fYlVvK8D: what the server had deleted for good is in Drafts, not counted as restored, with a way there.
    // @feature:backup.restore
    @Test
    fun whatWasDeletedForGoodIsSaidToBeInDrafts() {
        rule.setContent {
            EnsydoTheme {
                Column { RestoreBody(RestoreUi(open = true, merge = true, result = AccountNote.Restored(restored = 0, unchanged = 5, skipped = 0, inDrafts = 1)), restoreActions) }
            }
        }
        rule.onNodeWithText("Restored: 0 new or newer than here.").assertIsDisplayed()
        rule.onNodeWithText("Kept in Drafts: 1 you had deleted for good.").assertIsDisplayed()
        tap("restore-show-drafts")
        assertEquals(listOf("drafts"), sent)
    }

    // After the start screen's restore, sync is offered once: the web's words, Start syncing or ×.
    // @feature:backup.restore
    @Test
    fun aRestoreOffersStartSyncing() {
        rule.setContent { EnsydoTheme { RestoreSyncOffer(RestoreSyncOfferView(onStart = { sent += "start" }, onClose = { sent += "closed" })) } }
        rule.onNodeWithText("Your tasks are back. Sync them, and they're on your other devices too.").assertIsDisplayed()
        rule.onNodeWithText("Start syncing").performClick()
        assertEquals(listOf("start"), sent)
        tap("banner-close")
        assertEquals(listOf("start", "closed"), sent)
    }

    // @feature:backup.restore
    @Test
    fun attachmentsThatCouldntBeRestoredAreSaidWithTheOfferOrAlone() {
        var view by mutableStateOf(RestoreSyncOfferView(onStart = { sent += "start" }, onClose = { sent += "closed" }, filesFailed = 2))
        rule.setContent { EnsydoTheme { RestoreSyncOffer(view) } }
        val failed = "Attachments that couldn't be restored: 2. Keep the backup, and restore it again to try them once more."
        rule.onNodeWithTag("banner-title", useUnmergedTree = true)
            .assertTextEquals("Your tasks are back. Sync them, and they're on your other devices too. $failed")
        rule.onNodeWithText("Start syncing").assertIsDisplayed()
        // Where sync isn't sold: those alone, nothing offered.
        view = view.copy(offer = false)
        rule.waitForIdle()
        rule.onNodeWithTag("banner-title", useUnmergedTree = true).assertTextEquals(failed)
        rule.onNodeWithText("Start syncing").assertDoesNotExist()
        tap("banner-close")
        assertEquals(listOf("closed"), sent)
    }

    // @feature:backup.restore
    @Test
    fun theRestoresBannerShowsTheOfferAndWhatCouldntBeRestored() {
        val view = RestoreSyncOfferView(onStart = {}, onClose = {})
        val local = UiState(phase = Phase.Ready, session = Session.local(), restoreSyncOffer = true, restoreFilesFailed = 1)
        assertEquals(view.copy(offer = true, filesFailed = 1), restoreBanner(view, local))
        assertEquals(view.copy(offer = false, filesFailed = 1), restoreBanner(view, local.copy(restoreSyncOffer = false)))
        assertEquals(null, restoreBanner(view, local.copy(restoreSyncOffer = false, restoreFilesFailed = 0)))
        assertEquals(null, restoreBanner(view, local.copy(phase = Phase.SignedOut)))
    }

    // @feature:backup.restore
    @Test
    fun syncIsOfferedOnlyWhereItsSoldAndOnlyToTheRestoredProfile() {
        assertTrue(offersSyncAfterRestore(StartWays.SyncAndLogIn))
        for (w in listOf(StartWays.LogInOrSignUp, StartWays.LogIn, null)) assertFalse("$w", offersSyncAfterRestore(w))
        val local = UiState(phase = Phase.Ready, session = Session.local(), restoreSyncOffer = true)
        assertTrue(showsRestoreSyncOffer(local))
        assertFalse(showsRestoreSyncOffer(local.copy(restoreSyncOffer = false)))
        // In an account (Start syncing went through), or signed out: gone.
        assertFalse(showsRestoreSyncOffer(local.copy(session = Session("https://example.org", "a@example.org", "u1", "t"))))
        assertFalse(showsRestoreSyncOffer(local.copy(phase = Phase.SignedOut)))
    }

    // @feature:backup.auto-folder
    // @feature:backup.local-setup
    @Test
    fun turnOnBackupsOpensTheFolderPickerOnce() {
        var backup by mutableStateOf(BackupUi(recoveryKnown = false, folderRead = true, askFolder = true))
        rule.setContent { EnsydoTheme { BackupSection(backup, NewRecoveryKeyState(), local = true, actions) } }
        rule.waitForIdle()
        assertEquals(1, sent.count { it == "folderAsked" })
        backup = backup.copy(askFolder = false)
        rule.waitForIdle()
        assertEquals(1, sent.count { it == "folderAsked" })
        // Backed out of the picker: the folder can still be chosen here, before there's a key.
        rule.onNodeWithTag("backup-choose-folder").assertExists()
    }

    // @feature:backup.local-setup
    @Test
    fun aFolderKeptWithoutItsKeyDoesntLookLikeBackupsAreOn() {
        val cut = BackupUi(folderRead = true, folder = BackupFolder.Folder("content://tree/backups", "Backups"), recoveryKnown = false)
        rule.setContent { EnsydoTheme { BackupSection(cut, NewRecoveryKeyState(), local = true, actions) } }
        rule.onNodeWithText("Folder: Backups").assertDoesNotExist()
        assertEquals(0, count("backup-now") + count("backup-stop"))
        rule.onNodeWithTag("backup-choose-folder").assertExists()
    }
}
