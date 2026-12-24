package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** The share sheet's "Your agents": the core's access `agents`, and the core's `inviteAgent` for the one tapped. */
class ShareAgentsComposeTest : NotesComposeTest() {
    /** The core: the members screen [members], the user's agents Helper (in the list) and Claude, and [invite]'s end. */
    private class Fake(val members: JSONObject, val invite: JSONObject, @Volatile private var here: Boolean = true) : ScreenSource {
        private val watching = CopyOnWriteArrayList<() -> Unit>()
        val events = CopyOnWriteArrayList<JSONObject>()
        private val access = MutableSharedFlow<String>(replay = 16)
        private val sharing = MutableSharedFlow<String>(replay = 16)
        override val accessDone: Flow<String> get() = access
        override val checkins: Flow<String> get() = sharing

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watching += onChange
            onChange()
            return AutoCloseable { watching -= onChange }
        }

        /** The list's people, which weren't here yet. */
        fun come() {
            here = true
            watching.forEach { it() }
        }

        override fun read(key: String): String? = if (JSONObject(key).optString("screen") == "members" && here) members.toString() else null

        private fun agent(id: String, name: String) = JSONObject().put("id", id).put("name", name).put("sessions", JSONArray()).put("pairingExpiresAt", JSONObject.NULL)

        override fun send(event: () -> JSONObject) {
            val e = event()
            events += e
            when (e.getString("event")) {
                "agents" -> {
                    val result = JSONObject().put("outcome", "agents").put("agents", JSONArray().put(agent("a1", "Helper")).put(agent("a2", "Claude")))
                    access.tryEmit(JSONObject().put("op", "done").put("call", JSONObject().put("call", "agents")).put("result", result).toString())
                }
                "inviteAgent" -> {
                    val call = JSONObject().put("call", "inviteAgent").put("list", e.getString("list")).put("agent", e.getString("agent"))
                    sharing.tryEmit(JSONObject().put("effect", "sharing").put("op", "done").put("call", call).put("result", invite).toString())
                }
            }
        }
    }

    private fun open(screens: Fake) {
        rule.setContent {
            EnsydoTheme {
                val invite = rememberListInvite(screens, "l1")
                val people = SharePeople.parse(screens.members)
                Column { ShareAgents(screens, "l1", invite, people) }
            }
        }
    }

    private fun add(name: String) = rule.onNode(hasTestTag("share-agent-add") and hasText("Add $name") and inSight).performClick()

    private fun shown(text: String) = rule.onAllNodes(hasText(text) and inSight).fetchSemanticsNodes().isNotEmpty()

    // @feature:share.agents
    @Test
    fun the_users_agents_not_in_the_list_are_offered_and_the_one_tapped_is_added_by_the_core() {
        val screens = Fake(SharePeopleFixtures.owner(), JSONObject().put("outcome", "invited").put("userId", "a2"))
        open(screens)
        await { shown("Add Claude") }
        // Helper is in the list already.
        assertEquals(false, shown("Add Helper"))
        assertEquals(true, shown("Your agents"))
        add("Claude")
        await { screens.events.any { it.getString("event") == "inviteAgent" } }
        val sent = screens.events.single { it.getString("event") == "inviteAgent" }
        assertEquals("l1", sent.getString("list"))
        assertEquals("a2", sent.getString("agent"))
        assertEquals("sharing", sent.getString("feature"))
    }

    // @feature:share.agents
    @Test
    fun an_agent_that_cant_be_added_says_so() {
        val screens = Fake(SharePeopleFixtures.owner(), JSONObject().put("outcome", "failed").put("code", "no_key"))
        open(screens)
        await { shown("Add Claude") }
        add("Claude")
        await { rule.onAllNodes(hasTestTag("share-agents-error") and inSight).fetchSemanticsNodes().isNotEmpty() }
    }

    // @feature:share.agents
    @Test
    fun someone_who_only_watches_isnt_offered_agents_nor_are_they_asked_for() {
        val watching = SharePeopleFixtures.member().put("canInvite", false)
        val screens = Fake(watching, JSONObject())
        open(screens)
        rule.waitForIdle()
        assertEquals(false, shown("Your agents"))
        assertEquals(0, screens.events.count { it.getString("event") == "agents" })
    }

    // @feature:share.agents
    @Test
    fun the_agents_are_asked_for_only_once_the_lists_people_are_known() {
        val screens = Fake(SharePeopleFixtures.owner(), JSONObject(), here = false)
        open(screens)
        rule.waitForIdle()
        assertEquals(0, screens.events.count { it.getString("event") == "agents" })
        screens.come()
        await { shown("Add Claude") }
        assertEquals(1, screens.events.count { it.getString("event") == "agents" })
    }
}
