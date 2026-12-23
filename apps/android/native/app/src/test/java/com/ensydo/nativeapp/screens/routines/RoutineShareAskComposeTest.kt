package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.share.InviteMode
import com.ensydo.nativeapp.screens.share.LocalServerAddress
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A routine's Share asks about an address with no account as the list's Share does
 * (ShareInviteNew.svelte): worded as the server invites, the core's `invites` on its ask.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class RoutineShareAskComposeTest : NotesComposeTest() {
    private val yes = mutableListOf<Unit>()

    private fun ask(invites: String?, discovery: Boolean = true) =
        ShareAsk.NoAccount("l", "Family", "new@x.test", "new@x.test", discovery, invites)

    private fun show(a: ShareAsk) = rule.setContent {
        EnsydoTheme { CompositionLocalProvider(LocalServerAddress provides "https://ensydo.example") { ShareAskDialog(a, onYes = { yes += Unit }, onNo = {}) } }
    }

    private fun shown(tag: String) = rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    // @feature:share.routines @feature:share.invite-by-email
    @Test
    fun aSignUpLinkIsEmailedWhereTheServerSendsOne() {
        show(ask("email"))
        rule.onNodeWithText("No one with a confirmed email new@x.test uses Ensydo here yet.", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("They get a link to sign up with that address. Once they have, the list's invitation goes to them by itself.", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("routine-share-ask-yes").assertTextEquals("Email them an invite").performClick()
        assertEquals(1, yes.size)
    }

    // @feature:share.routines
    @Test
    fun anInviteOnlyServersAdminIsAsked() {
        show(ask("admin"))
        rule.onNodeWithText("This server is invite-only: its admin decides who joins. Once they're in, the list's invitation goes to them by itself.", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("routine-share-ask-yes").assertTextEquals("Ask the admin to invite new@x.test")
    }

    // Without discovery every address reads the same: an invitation, whatever there is.
    // @feature:share.routines
    @Test
    fun withoutDiscoveryItsAnInvitation() {
        show(ask("email", discovery = false))
        rule.onNodeWithText("They'll get an invitation. You'll see them here once they accept.", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("routine-share-ask-yes").assertTextEquals("Invite new@x.test")
    }

    // @feature:share.routines @feature:share.invite-by-email
    @Test
    fun aServerWithoutEmailGivesItsAddressAndSendsNothing() {
        show(ask("noMail"))
        rule.onNodeWithTag("routine-share-address", useUnmergedTree = true).assertTextEquals("https://ensydo.example")
        assertFalse(shown("routine-share-ask-yes"))
    }

    // An older server can't hold an invitation.
    // @feature:share.routines
    @Test
    fun anOlderServerCantHoldOne() {
        show(ask(null))
        rule.onNodeWithText("Nobody with that email uses this server yet (they need to have opened the app once).", useUnmergedTree = true).assertExists()
        assertFalse(shown("routine-share-ask-yes"))
    }

    // The core's ask is read and sent back as it came.
    // @feature:share.routines
    @Test
    fun theAskCarriesTheCoresInviteMode() {
        val json = JSONObject("""{"ask":"noAccount","list":"l","listName":"Family","email":"new@x.test","name":"","discovery":false,"invites":"admin"}""")
        val a = ShareAsk.parse(json) as ShareAsk.NoAccount
        assertEquals(InviteMode.Admin, a.mode)
        assertFalse(a.discovery)
        val back = a.json()
        assertEquals("admin", back.getString("invites"))
        assertFalse(back.getBoolean("discovery"))
        // An older core's ask: not said.
        val old = ShareAsk.parse(JSONObject("""{"ask":"noAccount","list":"l","email":"new@x.test"}""")) as ShareAsk.NoAccount
        assertEquals(InviteMode.Unknown, old.mode)
        assertTrue(old.discovery)
    }
}
