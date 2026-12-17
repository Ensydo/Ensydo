package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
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
    private class Fake(val members: String? = null, val answer: (JSONObject) -> JSONObject?) : ScreenSource {
        val events = CopyOnWriteArrayList<JSONObject>()
        val ends = MutableSharedFlow<String>(extraBufferCapacity = 16)

        override val checkins: Flow<String> = ends

        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched += key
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

    // @feature:share.invite-by-email
    @Test
    fun an_address_without_an_account_is_emailed_an_invite_once_the_user_says_so() {
        val screens = Fake { e ->
            when (e.getString("event")) {
                "invite" -> JSONObject().put("outcome", "noAccount").put("email", e.getString("email").lowercase())
                "inviteByEmail" -> JSONObject().put("outcome", "invitedByEmail").put("via", "email")
                else -> null
            }
        }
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
                "contacts" -> JSONObject().put("outcome", "contacts")
                    .put("contacts", JSONArray().put(JSONObject().put("userId", "u3").put("email", "cy@example.com").put("keyEpoch", 1)))
                // On its way: nothing comes back yet.
                else -> null
            }
        }
        open(screens)
        await { screens.events.any { it.getString("event") == "contacts" } }
        rule.onNodeWithTag("list-invite-new-email").performTextInput("cy")
        await { count("list-invite-suggestion") == 1 }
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
        val screens = Fake(members = """{"screen":"members","list":"l1","canInvite":false,"people":[],"pending":[]}""") { null }
        open(screens)
        await { count("list-invite") == 1 && count("list-invite-new-email") == 0 }
        assertEquals(listOf(JSONObject().put("screen", "members").put("list", "l1").toString()), screens.watched.toList())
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
