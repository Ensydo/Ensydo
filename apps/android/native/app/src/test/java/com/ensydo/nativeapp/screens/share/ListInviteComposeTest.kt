package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.account.AccountSettingsState
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** The invite part sends the core's sharing events and draws how each ended. */
class ListInviteComposeTest : NotesComposeTest() {
    /** The core: records the events, and answers them with [answer] (a sharing `done`'s `result`, by the event). */
    private class Fake(@Volatile var members: String? = null, val answer: (JSONObject) -> JSONObject?) : ScreenSource {
        val events = CopyOnWriteArrayList<JSONObject>()
        val ends = MutableSharedFlow<String>(extraBufferCapacity = 16)

        override val checkins: Flow<String> = ends

        val watched = CopyOnWriteArrayList<String>()

        /** Tells the screen its answer is another one. */
        @Volatile var changed: () -> Unit = {}

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched += key
            changed = onChange
            onChange()
            return AutoCloseable { watched -= key }
        }

        override fun read(key: String): String? = if (JSONObject(key).optString("screen") == "members") members else null

        override fun send(event: () -> JSONObject) {
            val e = event()
            events += e
            val result = answer(e) ?: return
            val call = JSONObject().put("call", e.getString("event")).apply {
                if (e.has("list")) put("list", e.getString("list"))
                if (e.has("email")) put("email", e.getString("email"))
            }
            ends.tryEmit(JSONObject().put("effect", "sharing").put("op", "done").put("call", call).put("result", result).toString())
        }
    }

    private val done = CopyOnWriteArrayList<Sent>()

    private fun open(screens: Fake) {
        rule.setContent { EnsydoTheme { ListInvite(screens, "l1", "https://tasks.example.com", onDone = { done += it }) } }
    }

    private fun events(screens: Fake, name: String) = screens.events.filter { it.getString("event") == name }

    /** The core's contacts' end: none, on a server that finds people by email or not ([discovery]), inviting as [invites]. */
    private fun contacts(invites: String, discovery: Boolean = true, list: JSONArray = JSONArray()) =
        JSONObject().put("outcome", "contacts").put("contacts", list).put("discovery", discovery).put("invites", invites)

    /**
     * The core: the contacts' ask failed (offline when the sheet opened), an invite with no
     * account answered as the server is, and an invitation by email by [via].
     */
    private fun noAccount(invites: String, discovery: Boolean = true, via: String = "email") = Fake { e ->
        when (e.getString("event")) {
            "contacts" -> JSONObject().put("outcome", "failed").put("code", "unreachable")
            "invite" -> JSONObject().put("outcome", "noAccount").put("email", e.getString("email").lowercase())
                .put("discovery", discovery).put("invites", invites)
            "inviteByEmail" -> JSONObject().put("outcome", "invitedByEmail").put("via", via)
            else -> null
        }
    }

    /** One node with [tag] showing [text]: matched and checked in one query. */
    private fun shows(tag: String, text: String) = rule.onAllNodes(
        hasTestTag(tag) and (hasText(text, substring = true) or hasAnyDescendant(hasText(text, substring = true))),
        useUnmergedTree = true,
    ).fetchSemanticsNodes().isNotEmpty()

    private fun add(address: String) {
        rule.onNodeWithTag("list-invite-new-email").performTextInput(address)
        rule.onNodeWithTag("list-invite-new-add").performClick()
    }

    // @feature:share.invite-by-email
    @Test
    fun an_address_without_an_account_is_emailed_an_invite_once_the_user_says_so() {
        val screens = noAccount("email")
        open(screens)
        rule.onNodeWithTag("list-invite-new-email").performTextInput("Ada@Example.com")
        rule.onNodeWithTag("list-invite-new-add").performClick()
        await { count("list-invite-ask") == 1 }
        val invite = events(screens, "invite").single()
        assertEquals("l1", invite.getString("list"))
        assertEquals("Ada@Example.com", invite.getString("email"))
        rule.onNodeWithTag("list-invite-ask-yes").performClick()
        await { count("list-invite-sent-row") == 1 }
        val byEmail = events(screens, "inviteByEmail").single()
        assertEquals("ada@example.com", byEmail.getString("email"))
        assertEquals("l1", byEmail.getString("list"))
        assertEquals(listOf(Sent("Ada@Example.com", SentVia.Email)), done.toList())
        await { shows("list-invite-sent-row", "Invited · waiting for them to join") }
    }

    // @feature:share.look-only @feature:share.invite-by-email
    @Test
    fun whoever_is_added_can_only_look_once_said_so() {
        val screens = noAccount("email").apply { members = SharePeopleFixtures.owner().toString() }
        open(screens)
        await { shows("share-adding-means", "Can add, change and tick off") }
        rule.onNodeWithTag("share-adding-role").performClick()
        rule.onNodeWithTag("role-viewer").performClick()
        await { shows("share-adding-means", "can’t change it") }
        add("ada@example.com")
        await { count("list-invite-ask") == 1 }
        assertEquals("viewer", events(screens, "invite").single().getString("role"))
        rule.onNodeWithTag("list-invite-ask-yes").performClick()
        await { events(screens, "inviteByEmail").isNotEmpty() }
        assertEquals("viewer", events(screens, "inviteByEmail").single().getString("role"))
    }

    /** A routine's people do it too or watch, which its own Share asks. */
    // @feature:share.look-only
    @Test
    fun a_routines_list_offers_no_role() {
        open(noAccount("email").apply { members = SharePeopleFixtures.owner().put("routine", true).toString() })
        await { count("list-invite-new-email") == 1 }
        rule.waitForIdle()
        assertEquals(0, count("share-adding"))
    }

    // @feature:share.invite-by-email
    @Test
    fun on_an_invite_only_server_the_admin_is_asked() {
        val screens = noAccount("admin", via = "admin")
        open(screens)
        add("ada@example.com")
        await { shows("list-invite-ask", "invite-only") && shows("list-invite-ask-yes", "Ask the admin to invite ada@example.com") }
        rule.onNodeWithTag("list-invite-ask-yes").performClick()
        await { shows("list-invite-sent-row", "Requested · waiting for the admin") }
        assertEquals(listOf(Sent("ada@example.com", SentVia.Admin)), done.toList())
    }

    // @feature:share.invite-by-email
    @Test
    fun without_user_discovery_any_address_is_invited_alike() {
        val screens = noAccount("email", discovery = false)
        open(screens)
        add("ada@example.com")
        await { shows("list-invite-ask", "They'll get an invitation") && shows("list-invite-ask-yes", "Invite ada@example.com") }
        rule.onNodeWithTag("list-invite-ask-yes").performClick()
        await { shows("list-invite-sent-row", "Waiting for them") }
        assertEquals(1, events(screens, "inviteByEmail").size)
    }

    // @feature:share.invite-by-email
    @Test
    fun a_server_without_email_gives_its_address_without_asking() {
        val screens = noAccount("noMail")
        open(screens)
        add("ada@example.com")
        await { shows("list-invite-none", "ada@example.com") && shows("list-invite-address", "https://tasks.example.com") }
        assertEquals(0, count("list-invite-ask"))
        assertEquals(0, events(screens, "inviteByEmail").size)
    }

    // @feature:share.invite-by-email
    @Test
    fun an_older_server_says_it_cant_invite_them() {
        val screens = noAccount("unknown")
        open(screens)
        add("ada@example.com")
        await { shows("list-invite-ask", "Nobody with that email uses this server yet") }
        assertEquals(0, count("list-invite-ask-yes"))
    }

    // @feature:share.trust-new-key
    @Test
    fun a_changed_key_is_trusted_only_as_the_user_saw_it() {
        val screens = Fake { e ->
            when {
                e.getString("event") != "invite" -> null
                e.has("trustedFingerprint") -> JSONObject().put("outcome", "invited").put("userId", "u2")
                else -> JSONObject().put("outcome", "keyChanged").put("userId", "u2").put("publicKey", "k").put("fingerprint", "111 222")
            }
        }
        open(screens)
        rule.onNodeWithTag("list-invite-new-email").performTextInput("bo@example.com")
        rule.onNodeWithTag("list-invite-new-add").performClick()
        await { count("list-invite-fingerprint") == 1 }
        rule.onNodeWithTag("list-invite-ask-yes").performClick()
        await { done.isNotEmpty() }
        assertEquals("111 222", events(screens, "invite").last().getString("trustedFingerprint"))
        assertEquals(listOf(Sent("bo@example.com", SentVia.Account)), done.toList())
    }

    // @feature:share.invite
    @Test
    fun a_contact_is_suggested_and_invited_with_a_tap() {
        val screens = Fake { e ->
            when (e.getString("event")) {
                "contacts" -> contacts(
                    "email",
                    discovery = false,
                    list = JSONArray().put(JSONObject().put("userId", "u3").put("email", "cy@example.com").put("keyEpoch", 1).put("name", "Cy Young")),
                )
                // On its way: nothing comes back yet.
                else -> null
            }
        }
        open(screens)
        await { screens.events.any { it.getString("event") == "contacts" } }
        // By their name, shown with their address.
        rule.onNodeWithTag("list-invite-new-email").performTextInput("young")
        await { shows("list-invite-suggestion", "Cy Young") && shows("list-invite-suggestion", "cy@example.com") }
        rule.onNodeWithTag("list-invite-suggestion").performClick()
        await { events(screens, "invite").isNotEmpty() }
        assertEquals("cy@example.com", events(screens, "invite").single().getString("email"))
        // While it's on its way, Add waits.
        rule.onNodeWithTag("list-invite-new-email").performTextInput("x@y.z")
        rule.onNodeWithTag("list-invite-new-add").assertIsNotEnabled()
    }

    // @feature:share.invite
    @Test
    fun a_failure_says_why() {
        val screens = Fake { e ->
            if (e.getString("event") == "invite") JSONObject().put("outcome", "failed").put("code", "already_member").put("status", 409) else null
        }
        open(screens)
        rule.onNodeWithTag("list-invite-new-email").performTextInput("bo@example.com")
        rule.onNodeWithTag("list-invite-new-add").performClick()
        await { count("list-invite-error") == 1 }
        assertEquals(0, done.size)
    }

    // @feature:share.invite
    @Test
    fun a_viewer_gets_no_field() {
        val screens = Fake { null }
        open(screens)
        await { count("list-invite-new-email") == 1 }
        // Who only watches has nothing to do here: no field, no empty group.
        screens.members = """{"screen":"members","list":"l1","canInvite":false,"people":[],"pending":[]}"""
        screens.changed()
        await { count("list-invite") == 0 }
        assertEquals(0, count("list-invite-new-email"))
        assertEquals(listOf(JSONObject().put("screen", "members").put("list", "l1").toString()), screens.watched.toList())
    }

    // @feature:share.invite
    @Test
    fun an_unconfirmed_email_is_confirmed_in_the_sheet() {
        val screens = Fake { e -> if (e.getString("event") == "contacts") contacts("email") else null }
        val asked = CopyOnWriteArrayList<String>()
        rule.setContent {
            EnsydoTheme {
                var account by remember { mutableStateOf(AccountSettingsState(emailVerified = false)) }
                val confirm = ShareConfirm(
                    account,
                    "me@example.com",
                    onShown = { asked += "shown" },
                    onSend = {
                        asked += "send"
                        account = account.copy(codeSent = true)
                    },
                    onConfirm = { code ->
                        asked += code
                        account = account.copy(emailVerified = true, emailConfirmed = true, codeSent = false)
                    },
                )
                ListShareHost("l1", "Groceries", screens, null, confirm = confirm) {}
            }
        }
        await { count("share-confirm-first") == 1 && count("list-invite-new-email") == 0 }
        rule.onNodeWithTag("share-confirm-open").performClick()
        // Opened, it mails the code; the code confirms, and the field is back.
        await { count("email-confirm-code") == 1 }
        rule.onNodeWithTag("email-confirm-code").performTextInput("123456")
        rule.onNodeWithTag("email-confirm-submit").performClick()
        await { count("list-invite-new-email") == 1 && count("share-confirm-first") == 0 }
        assertEquals(listOf("shown", "send", "123456"), asked.toList())
    }

    // @feature:share.invite
    @Test
    fun the_servers_refusal_asks_to_confirm_even_when_it_read_as_confirmed() {
        val screens = Fake { e ->
            if (e.getString("event") == "invite") JSONObject().put("outcome", "failed").put("code", "email_unconfirmed").put("status", 403) else null
        }
        rule.setContent {
            EnsydoTheme {
                val confirm = ShareConfirm(AccountSettingsState(emailVerified = true), "me@example.com", {}, {}, {})
                ListShareHost("l1", "Groceries", screens, null, confirm = confirm) {}
            }
        }
        add("bo@example.com")
        await { count("share-confirm-first") == 1 && count("list-invite-new-email") == 0 }
    }

    // @feature:share.invite
    @Test
    fun the_lists_menu_opens_the_share_sheet() {
        val screens = Fake { null }
        rule.setContent {
            EnsydoTheme {
                var shown by remember { mutableStateOf<String?>(null) }
                Column { ShareListRow { shown = "l1" } }
                ListShareHost(shown, "Groceries", screens, null) { shown = null }
            }
        }
        rule.onNodeWithTag("list-menu-share").performClick()
        await { count("list-invite-new-email") == 1 }
        rule.onNodeWithText("Share “Groceries”").assertExists()
    }
}
