package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.movein.OnlyInOldCopy
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.espresso.Espresso
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.movein.withOldRest
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The account sheet and "Log out anyway?": what their taps hand on. */
class AccountSheetComposeTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val actions = AccountActions(
        onTheme = { taps += "theme:$it" },
        onSync = { taps += "sync" },
        onSettings = { taps += "settings" },
        onHelp = { taps += "help" },
        onSite = { taps += "site" },
        onLogout = { taps += "logout" },
        onUpdate = { taps += "update" },
        onFeedback = { taps += "feedback" },
        onReplies = { taps += "replies" },
    )

    // The web's row: Send feedback, or where a reply waits.
    // @feature:feedback.send
    // @feature:feedback.thread
    @Test
    fun sendFeedbackIsYourFeedbackWhileAReplyWaits() {
        var view by mutableStateOf(previewAccount)
        rule.setContent { EnsydoTheme { AccountSheetBody(view, actions) } }
        rule.onNodeWithTag("menu-feedback").performClick()
        rule.onNodeWithText(str(R.string.feedback_send)).assertExists()
        rule.onNodeWithTag("menu-feedback-dot", useUnmergedTree = true).assertDoesNotExist()
        view = previewAccount.copy(reply = true)
        rule.onNodeWithText(str(R.string.feedback_yours)).assertExists()
        rule.onNodeWithTag("menu-feedback-dot", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("menu-feedback").performClick()
        assertEquals(listOf("feedback", "replies"), taps)
    }

    // @feature:account.menu
    @Test
    fun rowsHandOnTheirTaps() {
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount, actions) } }
        for (tag in listOf("account-sync-now", "theme-dark", "open-settings", "menu-help", "app-menu-site")) {
            rule.onNodeWithTag(tag).performClick()
        }
        assertEquals(listOf("sync", "theme:dark", "settings", "help", "site"), taps)
    }

    // @feature:platform.update
    @Test
    fun aNewerVersionOfTheAppIsOffered() {
        var view by mutableStateOf(previewAccount)
        rule.setContent { EnsydoTheme { AccountSheetBody(view, actions) } }
        rule.onNodeWithTag("update-row").assertDoesNotExist()
        view = previewAccount.copy(update = true)
        rule.onNodeWithText(str(R.string.update_ready)).assertExists()
        rule.onNodeWithTag("update-run").performClick()
        assertEquals(listOf("update"), taps)
    }

    // The account's circle is the profile's (the web's AccountAvatar), the email's letter before one is here.
    // @feature:account.profile
    @Test
    fun theAccountShowsTheProfilesCircle() {
        var view by mutableStateOf(previewAccount)
        rule.setContent { EnsydoTheme { AccountSheetBody(view, actions) } }
        rule.onNodeWithText("A").assertExists()
        rule.onNodeWithTag("account-avatar").assertDoesNotExist()
        view = previewAccount.copy(avatar = CardAssignee("me", "", true, "teal", "AL"))
        rule.onNodeWithTag("account-avatar").assertExists()
        rule.onNodeWithText("AL").assertExists()
        // Without an account: this device's glyph, as before.
        view = previewAccount.copy(local = true, avatar = CardAssignee("me", "", true, "teal", "AL"))
        rule.onNodeWithTag("account-avatar").assertDoesNotExist()
    }

    // The profile's name above the email (the web's account card); the address's own part before the name is here.
    // @feature:account.profile
    @Test
    fun theAccountShowsTheProfilesNameAboveTheEmail() {
        var view by mutableStateOf(previewAccount.copy(name = null))
        rule.setContent { EnsydoTheme { AccountSheetBody(view, actions) } }
        rule.onNodeWithTag("account-sheet-name", useUnmergedTree = true).assertTextEquals("ada")
        view = previewAccount.copy(name = "Ada Lovelace")
        rule.onNodeWithTag("account-sheet-name", useUnmergedTree = true).assertTextEquals("Ada Lovelace")
        rule.onNodeWithTag("account-email", useUnmergedTree = true).assertTextEquals("ada@example.com")
        val name = rule.onNodeWithTag("account-sheet-name", useUnmergedTree = true).getBoundsInRoot()
        val email = rule.onNodeWithTag("account-email", useUnmergedTree = true).getBoundsInRoot()
        assertTrue("$name over $email", name.bottom <= email.top)
    }

    // @feature:account.logout
    @Test
    fun logOutFromTheSheet() {
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount, actions) } }
        rule.onNodeWithTag("logout").performClick()
        assertEquals(listOf("logout"), taps)
    }

    // @feature:account.logout
    @Test
    fun logOutAnywayOrCancel() {
        rule.setContent { EnsydoTheme { LogoutDialog(2, { taps += "anyway" }, { taps += "cancel" }) } }
        rule.onNodeWithTag("logout-confirm").performClick()
        rule.onNodeWithTag("logout-cancel").performClick()
        rule.waitForIdle()
        assertEquals(listOf("anyway", "cancel"), taps)
    }

    // @feature:account.logout
    @Test
    fun logOutAsksFirstAndBackOrCancelKeepsEverything() {
        var ask by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme { if (ask) LogoutAskDialog({ taps += "logout" }, { taps += "cancel"; ask = false }) }
        }
        rule.onNodeWithText(str(R.string.logout_ask_title)).assertExists()
        rule.onNodeWithText(str(R.string.logout_ask_text), substring = true).assertExists()
        rule.onNodeWithText(str(R.string.logout_ask_only_here), substring = true).assertExists()
        rule.onNodeWithTag("logout-ask-cancel").performClick()
        rule.onNodeWithTag("logout-ask-dialog").assertDoesNotExist()
        rule.runOnIdle { ask = true }
        rule.onNodeWithTag("logout-ask-dialog").assertExists()
        Espresso.pressBack()
        rule.onNodeWithTag("logout-ask-dialog").assertDoesNotExist()
        assertEquals(listOf("cancel", "cancel"), taps)
        rule.runOnIdle { ask = true }
        rule.onNodeWithTag("logout-ask-confirm").performClick()
        assertEquals(listOf("cancel", "cancel", "logout"), taps)
    }

    /** What it takes from the old app's data isn't read yet: no log-out before that's said. */
    // @feature:app.move-in
    @Test
    fun logOutWaitsForWhatItHasToSay() {
        rule.setContent { EnsydoTheme { LogoutAskDialog({ taps += "logout" }, {}, OnlyInOldCopy(null, known = false)) } }
        rule.onNodeWithTag("logout-ask-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("logout-ask-cancel").assertIsEnabled()
    }

    // @feature:app.move-in
    @Test
    fun logOutSaysWhatOnlyTheOldDataHas() = withOldRest(3) {
        rule.setContent { EnsydoTheme { LogoutAskDialog({}, {}) } }
        rule.waitUntil(5_000) { rule.onAllNodes(hasText(it, substring = true)).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun str(id: Int) = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

    private fun show(sync: SyncShown, limit: SyncLimit? = null) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                AccountSheetBody(previewAccount.copy(sync = sync, limit = limit), actions)
            }
        }
    }

    // @feature:sync.status
    @Test
    fun syncedSaysSoAndSyncsOnTap() {
        show(SyncShown.Synced)
        rule.onNodeWithTag("sync-icon-synced").assertExists()
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.account_synced_detail))
        rule.onNodeWithTag("account-sync-now").performClick()
        assertEquals(listOf("sync"), taps)
    }

    // @feature:sync.status
    @Test
    fun syncedSaysHowLongAgo() {
        var synced by mutableStateOf(LastSynced(Ago(5, Ago.Unit.Minute)))
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount.copy(synced = synced), actions) } }
        rule.onNodeWithTag("account-sync-text").assertTextEquals("Last synced 5 minutes ago")
        synced = LastSynced(null)
        rule.onNodeWithTag("account-sync-text").assertTextEquals("Last synced just now")
        // TalkBack says a state that changed, not each minute that passes.
        val live = SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion)
        rule.onNodeWithTag("account-sync-text").assert(live)
        rule.mainClock.advanceTimeBy(6_000)
        rule.onNodeWithTag("account-sync-text").assert(!live)
    }

    // @feature:sync.status
    @Test
    fun syncNowRestsWhileSyncing() {
        show(SyncShown.Syncing)
        rule.onNodeWithTag("sync-icon-syncing").assertExists()
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.sync_syncing))
        rule.onNodeWithTag("account-sync-now").assertIsNotEnabled().performClick()
        assertEquals(emptyList<String>(), taps)
    }

    // @feature:sync.status
    @Test
    fun aFailedSyncSaysWhyAndTriesAgain() {
        show(SyncShown.Error)
        rule.onNodeWithTag("sync-icon-error").assertExists()
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.account_error_head))
        rule.onNodeWithTag("account-sync-now").performClick()
        assertEquals(listOf("sync"), taps)
    }

    // @feature:sync.limits
    @Test
    fun aLimitSaysWhichAndThatChangesStay() {
        show(SyncShown.Error, SyncLimit.Lists)
        rule.onNodeWithTag("sync-icon-error").assertExists()
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.sync_limit_lists))
        rule.onNodeWithText(str(R.string.sync_limit_lists_detail)).assertExists()
        rule.onNodeWithTag("sync-update").assertDoesNotExist()
        rule.onNodeWithTag("account-sync-now").performClick()
        assertEquals(listOf("sync"), taps)
    }

    // @feature:sync.limits
    @Test
    fun aLimitStaysInTheCardWhileARetryRuns() {
        show(SyncShown.Syncing, SyncLimit.Storage)
        rule.onNodeWithTag("sync-icon-error").assertExists()
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.sync_limit_storage))
    }

    // @feature:sync.update-required
    @Test
    fun anOldVersionOffersUpdateInsteadOfSyncNow() {
        show(SyncShown.Error, SyncLimit.Update)
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.sync_update))
        rule.onNodeWithTag("account-sync-now").assertDoesNotExist()
        rule.onNodeWithTag("sync-update").assertTextEquals(str(R.string.update_app_short)).performClick()
        assertEquals(listOf("update"), taps)
    }

    // @feature:sync.status
    @Test
    fun offlineSaysSo() {
        show(SyncShown.Offline)
        rule.onNodeWithTag("sync-icon-offline").assertExists()
        rule.onNodeWithTag("account-sync-text").assertTextEquals(str(R.string.sync_offline))
    }

    /** A profile's tasks that go in once online: said quietly in the sheet, never over the app (round 5, M1). */
    // @feature:sync.local-tasks-choice
    @Test
    fun tasksThatWaitForTheNetworkAreSaidInTheSheet() {
        var waiting by androidx.compose.runtime.mutableStateOf<Long?>(12)
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount.copy(sync = SyncShown.Offline, waiting = waiting), actions) } }
        rule.onNodeWithText("12 tasks from this phone will be added when you're online.").assertExists()
        rule.runOnIdle { waiting = 0 }
        rule.onNodeWithText("The lists from this phone will be added when you're online.").assertExists()
        rule.runOnIdle { waiting = null }
        rule.onNodeWithTag("account-local-waiting").assertDoesNotExist()
    }

    /** A moved profile's attachments still on their way into the account: said quietly in the sheet. */
    // @feature:sync.start
    @Test
    fun attachmentsStillOnTheirWayAreSaidInTheSheet() {
        var files by androidx.compose.runtime.mutableStateOf(3)
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount.copy(waitingFiles = files), actions) } }
        rule.onNodeWithText("Attachments not uploaded yet: 3. They stay on this phone and upload by themselves.").assertExists()
        rule.runOnIdle { files = 0 }
        rule.onNodeWithTag("account-local-files").assertDoesNotExist()
    }

    /** A Start syncing's kept tasks that can't be read: said while signed in to an account too (round 6, L-g). */
    // @feature:sync.start
    @Test
    fun keptTasksThatCantBeReadAreSaidInTheSheet() {
        var unreadable by androidx.compose.runtime.mutableStateOf<Boolean?>(false)
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount.copy(unreadable = unreadable), actions) } }
        rule.onNodeWithText(str(R.string.start_move_unreadable_account)).assertExists()
        rule.runOnIdle { unreadable = true }
        rule.onNodeWithText(str(R.string.start_move_broken_account)).assertExists()
        rule.runOnIdle { unreadable = null }
        rule.onNodeWithTag("account-local-unreadable").assertDoesNotExist()
    }

    // @feature:onboarding.local-mode
    @Test
    fun aProfileOnThisDeviceSaysSoWithNoSyncOrLogOut() {
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount.copy(email = "", server = "", local = true), actions) } }
        rule.onNodeWithText(str(R.string.local_this_device)).assertExists()
        rule.onNodeWithText(str(R.string.local_only_here)).assertExists()
        rule.onNodeWithTag("account-email").assertDoesNotExist()
        rule.onNodeWithTag("account-sync").assertDoesNotExist()
        rule.onNodeWithTag("logout").assertDoesNotExist()
        rule.onNodeWithTag("open-settings").performClick()
        assertEquals(listOf("settings"), taps)
    }
}
