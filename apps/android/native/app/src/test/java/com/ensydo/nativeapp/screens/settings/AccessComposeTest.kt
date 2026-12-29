package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.click
import com.ensydo.nativeapp.testing.assertTapRoom
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.hasTestTag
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
import org.junit.Assert.assertFalse
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Settings › API keys & agents sends the core's access events and draws how they end: a key the
 * server wants a fresh sign-in for asks the password, then is made and shown once; an agent is
 * removed once confirmed.
 */
// (Tall: every row in sight.)
@Config(qualifiers = "w360dp-h1600dp")
class AccessComposeTest : NotesComposeTest() {
    /** The core: answers each event at once, as its flows would. */
    private class Fake(sessions: List<String>) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val done = MutableSharedFlow<String>(replay = 64)
        var signedIn = false
        override val accessDone: Flow<String> get() = done

        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}

        override fun read(key: String): String? = null

        override fun send(event: () -> JSONObject) {
            val e = event()
            sent.add(e)
            val call = e.getString("event")
            val result = when (call) {
                "agents" -> JSONObject().put("outcome", "agents").put("agents", JSONArray().put(agent))
                "apiKeys", "agentKeys" -> JSONObject().put("outcome", "keys").put("keys", JSONArray())
                "addApiKey" -> if (signedIn) {
                    JSONObject().put("outcome", "keyAdded").put("id", "k1").put("key", "ensydo_key_s3cret")
                } else {
                    JSONObject().put("outcome", "failed").put("code", "reauth_required").put("status", 403)
                }
                "reauth" -> {
                    signedIn = e.getString("password") == "hunter22"
                    if (signedIn) JSONObject().put("outcome", "reauthed") else JSONObject().put("outcome", "failed").put("code", "invalid_credentials")
                }
                else -> JSONObject().put("outcome", "done")
            }
            val c = JSONObject().put("call", call).put("agent", e.optString("agent").ifEmpty { JSONObject.NULL })
            done.tryEmit(JSONObject().put("op", "done").put("call", c).put("result", result).toString())
        }

        private fun session(id: String) = JSONObject().put("id", id).put("name", JSONObject().put("kind", "cli")).put("active", JSONObject.NULL)

        private val agent = JSONObject()
            .put("id", "a1")
            .put("name", "Build bot")
            .put("sessions", JSONArray(sessions.map(::session)))
            .put("pairingExpiresAt", JSONObject.NULL)
    }

    private fun open(vararg sessions: String = arrayOf("s1")): Fake {
        val screens = Fake(sessions.toList())
        val vm = AccessViewModel(screens, "https://ensydo.example", "a@example.com")
        rule.setContent {
            EnsydoTheme {
                val state by vm.state.collectAsState()
                AccessSettingsSection(state, vm)
            }
        }
        await { count("agent") > 0 && count("api-keys-none") > 0 }
        return screens
    }

    private fun tap(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).performClick()

    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    // @feature:settings.api-keys
    @Test
    fun a_key_asks_for_a_fresh_sign_in_then_is_shown_once() {
        val screens = open()
        tap("api-keys-add")
        await { shown("access-name") }
        rule.onNodeWithTag("access-name", useUnmergedTree = true).performTextInput("Backup script")
        tap("access-name-submit")
        await { shown("reauth-password") }
        rule.onNodeWithTag("reauth-password", useUnmergedTree = true).performTextInput("hunter22")
        tap("reauth-confirm")
        await { shown("api-key-secret") }
        val adds = screens.sent.filter { it.getString("event") == "addApiKey" }
        assertEquals(2, adds.size)
        assertEquals("Backup script", adds.last().getString("name"))
        // The command with the key, once; Done hides it for good.
        tap("api-key-done")
        await { !shown("api-key-secret") }
    }

    // @feature:settings.agents
    @Test
    fun an_agent_is_removed_once_confirmed() {
        val screens = open()
        tap("agent-remove")
        await { shown("access-confirm-yes") }
        assertFalse(screens.sent.any { it.getString("event") == "removeAgent" })
        tap("access-confirm-yes")
        await { screens.sent.any { it.getString("event") == "removeAgent" } }
        assertEquals("a1", screens.sent.last { it.getString("event") == "removeAgent" }.getString("agent"))
    }

    /** A name left as the sheet opened isn't sent: one from another device meanwhile stays (zrVb0iBW). */
    // @feature:settings.agents
    @Test
    fun an_agents_name_left_as_it_was_is_not_sent() {
        val screens = open()
        tap("agent-rename")
        await { shown("access-name") }
        tap("access-name-submit")
        await { !shown("access-name") }
        assertFalse(screens.sent.any { it.getString("event") == "renameAgent" })
        tap("agent-rename")
        await { shown("access-name") }
        rule.onNodeWithTag("access-name", useUnmergedTree = true).performTextInput("My ")
        tap("access-name-submit")
        await { screens.sent.any { it.getString("event") == "renameAgent" } }
        assertEquals("My Build bot", screens.sent.single { it.getString("event") == "renameAgent" }.getString("name"))
    }

    // @feature:settings.agent-keys
    @Test
    fun an_agents_keys_open_below_and_a_key_is_named() {
        val screens = open()
        tap("agent-keys")
        await { shown("agent-keys-add") }
        assertEquals("a1", screens.sent.last { it.getString("event") == "agentKeys" }.getString("agent"))
        tap("agent-keys-add")
        await { shown("access-name") }
        rule.onNodeWithTag("access-name", useUnmergedTree = true).performTextInput("Cloud")
        tap("access-name-submit")
        await { screens.sent.any { it.getString("event") == "addAgentKey" } }
        val e = screens.sent.last { it.getString("event") == "addAgentKey" }
        assertEquals("a1", e.getString("agent"))
        assertEquals("a@example.com", e.getString("email"))
    }

    /** Each connection's Sign out has a finger's room and ends only its own (NpTdkIHp). */
    // @feature:settings.agents
    @Test
    fun every_connections_sign_out_has_a_fingers_room() {
        val screens = open("s1", "s2")
        val all = rule.onAllNodes(hasContentDescription("Sign out, ", substring = true))
        assertEquals(2, all.fetchSemanticsNodes().size)
        assertTapRoom(all.fetchSemanticsNodes())
        all[1].performTouchInput { click(Offset(width - 2f, 2f)) }
        await { screens.sent.any { it.getString("event") == "signOutAgent" } }
        assertEquals("s2", screens.sent.last { it.getString("event") == "signOutAgent" }.getString("session"))
    }
}
