package com.ensydo.nativeapp.screens.share

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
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

/** The Share sheet's groups: it draws the core's share-groups screen and sends the groups events `share` and `unshare`, as the web's ShareGroups.svelte. */
class ShareGroupsComposeTest : NotesComposeTest() {
    /** The core: the share-groups screen [groups] and an empty members screen; records the events and ends each groups one with [answer]. */
    private class Fake(@Volatile var groups: JSONObject, val answer: JSONObject = JSONObject().put("outcome", "done")) : ScreenSource {
        val events = CopyOnWriteArrayList<JSONObject>()
        val ends = MutableSharedFlow<String>(extraBufferCapacity = 16)

        override val groupsDone: Flow<String> = ends

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String? = when (JSONObject(key).optString("screen")) {
            "shareGroups" -> groups.toString()
            "members" -> JSONObject().put("screen", "members").put("list", "l1").put("fetch", "ready").put("canInvite", true).put("people", JSONArray()).toString()
            else -> null
        }

        override fun send(event: () -> JSONObject) {
            val e = event()
            events += e
            if (e.optString("feature") != "groups") return
            val call = JSONObject().put("call", e.getString("event")).put("group", e.optString("group")).put("list", e.optString("list"))
            ends.tryEmit(JSONObject().put("effect", "groups").put("op", "done").put("call", call).put("result", answer).toString())
            // The core asks for the groups again after a change.
            val load = JSONObject().put("call", "load").put("ask", 1)
            val groups = JSONObject().put("outcome", "groups").put("groups", JSONArray())
            ends.tryEmit(JSONObject().put("effect", "groups").put("op", "done").put("call", load).put("result", groups).toString())
        }
    }

    private fun avatar(letters: String) = JSONObject().put("picture", JSONObject.NULL).put("color", "blue").put("letters", letters)

    private fun model(owner: Boolean, linked: Boolean, addable: Boolean, looks: Boolean = false) = JSONObject()
        .put("screen", "shareGroups").put("fetch", "ready").put("owner", owner)
        .put(
            "linked",
            if (!linked) JSONArray() else JSONArray().put(
                JSONObject().put("id", "g1").put("name", "Family").put("people", JSONArray().put("").put("Bob"))
                    .put("faces", JSONArray().put(avatar("BO"))).put("looks", looks),
            ),
        )
        .put("addable", if (!addable) JSONArray() else JSONArray().put(JSONObject().put("id", "g2").put("name", "Friends")))

    private fun open(screens: Fake) {
        rule.setContent { EnsydoTheme { ListShareHost("l1", "Groceries", screens, null) {} } }
    }

    private fun groupEvents(screens: Fake, name: String) = screens.events.filter { it.optString("feature") == "groups" && it.optString("event") == name }

    // @feature:share.groups
    @Test
    fun a_group_of_the_users_is_added_from_the_sheet() {
        val screens = Fake(model(owner = true, linked = false, addable = true))
        open(screens)
        await { rule.onAllNodes(hasTestTag("share-add-group") and inSight).fetchSemanticsNodes().size == 1 }
        rule.onAllNodes(hasTestTag("share-add-group") and hasText("Add Friends") and inSight)[0].performClick()
        await { groupEvents(screens, "share").isNotEmpty() }
        val e = groupEvents(screens, "share").single()
        assertEquals("g2", e.getString("group"))
        assertEquals("l1", e.getString("list"))
    }

    // @feature:share.groups
    @Test
    fun a_shared_group_shows_its_people_and_its_owner_stops_it_after_saying_so() {
        val screens = Fake(model(owner = true, linked = true, addable = false))
        open(screens)
        await { rule.onAllNodes(hasTestTag("share-group") and inSight, useUnmergedTree = true).fetchSemanticsNodes().size == 1 }
        rule.onAllNodes(hasText("Everyone in Family") and inSight, useUnmergedTree = true)[0].assertExists()
        rule.onAllNodes(hasText("you, Bob") and inSight, useUnmergedTree = true)[0].assertExists()
        assertEquals(0, count("share-add-group"))
        rule.onAllNodes(hasTestTag("share-group-role") and inSight)[0].performClick()
        // The menu is a popup of its own: waited for, then tapped in the same match.
        val remove = hasTestTag("share-group-remove") and inSight
        await { rule.onAllNodes(remove).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodes(remove)[0].performClick()
        await { count("share-group-remove-dialog") == 1 }
        // The dialog's title is a node inside it.
        val title = hasText("Stop sharing “Groceries” with Family?") and hasAnyAncestor(hasTestTag("share-group-remove-dialog"))
        await { rule.onAllNodes(title, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(0, groupEvents(screens, "unshare").size)
        rule.onAllNodes(hasTestTag("share-group-remove-confirm") and inSight)[0].performClick()
        await { groupEvents(screens, "unshare").isNotEmpty() }
        assertEquals("g1", groupEvents(screens, "unshare").single().getString("group"))
    }

    // @feature:share.groups
    @Test
    fun someone_who_only_sees_the_list_has_no_menu() {
        open(Fake(model(owner = false, linked = true, addable = false)))
        await { rule.onAllNodes(hasTestTag("share-group") and inSight, useUnmergedTree = true).fetchSemanticsNodes().size == 1 }
        assertEquals(0, count("share-group-role"))
    }

    /** Taps the node with [tag] once it's there (menus are popups of their own). */
    private fun tap(tag: String) {
        val node = hasTestTag(tag) and isEnabled() and inSight
        await { rule.onAllNodes(node).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodes(node)[0].performClick()
    }

    // @feature:share.look-only @feature:share.groups
    @Test
    fun a_groups_owner_says_that_it_only_looks() {
        val screens = Fake(model(owner = true, linked = true, addable = false))
        open(screens)
        tap("share-group-role")
        await { count("share-group-role-note") == 1 }
        tap("role-viewer")
        await { groupEvents(screens, "setRole").isNotEmpty() }
        val e = groupEvents(screens, "setRole").single()
        assertEquals("g1 l1 viewer", listOf("group", "list", "role").joinToString(" ") { e.getString(it) })
    }

    // @feature:share.look-only @feature:share.groups
    @Test
    fun a_group_is_added_to_look() {
        val screens = Fake(model(owner = true, linked = false, addable = true))
        open(screens)
        tap("share-adding-role")
        tap("role-viewer")
        tap("share-add-group")
        await { groupEvents(screens, "share").isNotEmpty() }
        assertEquals("viewer", groupEvents(screens, "share").single().getString("role"))
    }

    // @feature:share.look-only @feature:share.groups
    @Test
    fun a_server_without_looking_says_that_nobody_was_invited() {
        val refused = JSONObject().put("outcome", "failed").put("code", LOOK_UNSUPPORTED)
        val screens = Fake(model(owner = true, linked = false, addable = true), refused)
        open(screens)
        tap("share-adding-role")
        tap("role-viewer")
        tap("share-add-group")
        await { count("share-groups-error") == 1 }
        rule.onAllNodes(hasTestTag("share-groups-error") and hasText("Nobody was invited", substring = true))[0].assertExists()
        assertEquals(0, groupEvents(screens, "setRole").size)
    }

    /** Shared with it for changing meanwhile, which the server answers the same: its role is set instead. */
    // @feature:share.look-only @feature:share.groups
    @Test
    fun a_group_that_has_the_list_already_gets_the_role() {
        val refused = JSONObject().put("outcome", "failed").put("code", LOOK_UNSUPPORTED)
        val screens = Fake(model(owner = true, linked = false, addable = true), refused)
        open(screens)
        tap("share-adding-role")
        tap("role-viewer")
        await { rule.onAllNodes(hasTestTag("share-add-group") and inSight).fetchSemanticsNodes().size == 1 }
        screens.groups = model(owner = true, linked = true, addable = true).apply { getJSONArray("linked").getJSONObject(0).put("id", "g2") }
        tap("share-add-group")
        await { groupEvents(screens, "setRole").isNotEmpty() }
        assertEquals("g2", groupEvents(screens, "setRole").first().getString("group"))
    }

    // @feature:share.groups
    @Test
    fun a_share_that_fails_says_so() {
        val screens = Fake(model(owner = true, linked = false, addable = true), JSONObject().put("outcome", "failed").put("code", "offline"))
        open(screens)
        await { rule.onAllNodes(hasTestTag("share-add-group") and inSight).fetchSemanticsNodes().size == 1 }
        rule.onAllNodes(hasTestTag("share-add-group") and inSight)[0].performClick()
        await { count("share-groups-error") == 1 }
    }

    // @feature:share.groups
    @Test
    fun the_sheet_takes_taps_again_once_the_groups_came_back() {
        val screens = Fake(model(owner = true, linked = false, addable = true))
        open(screens)
        val add = hasTestTag("share-add-group") and isEnabled() and inSight
        await { rule.onAllNodes(add).fetchSemanticsNodes().size == 1 }
        rule.onAllNodes(add)[0].performClick()
        await { groupEvents(screens, "share").size == 1 }
        await { rule.onAllNodes(add).fetchSemanticsNodes().size == 1 }
        rule.onAllNodes(add)[0].performClick()
        await { groupEvents(screens, "share").size == 2 }
    }
}
