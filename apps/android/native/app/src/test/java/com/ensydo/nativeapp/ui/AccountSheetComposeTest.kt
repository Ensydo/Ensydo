package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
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
    )

    // @feature:account.menu
    @Test
    fun rowsHandOnTheirTaps() {
        rule.setContent { EnsydoTheme { AccountSheetBody(previewAccount, actions) } }
        for (tag in listOf("account-sync-now", "theme-dark", "open-settings", "menu-help", "app-menu-site")) {
            rule.onNodeWithTag(tag).performClick()
        }
        assertEquals(listOf("sync", "theme:dark", "settings", "help", "site"), taps)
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
        rule.onNodeWithTag("logout-cancel").performClick()
        rule.onNodeWithTag("logout-confirm").performClick()
        assertEquals(listOf("cancel", "anyway"), taps)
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
