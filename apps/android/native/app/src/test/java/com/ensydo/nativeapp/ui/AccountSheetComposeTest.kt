package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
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
}
