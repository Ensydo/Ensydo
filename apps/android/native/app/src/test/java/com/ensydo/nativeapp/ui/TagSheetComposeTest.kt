package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** The tag sheet and the member picker draw the core's screens and send what a tap does. */
class TagSheetComposeTest : NotesComposeTest() {
    /** The core: a tag sheet with "work" on both tasks and "home" on one; two members. */
    private class Fake : ScreenSource {
        val keys = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(JSONObject(key))
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? {
            val k = JSONObject(key)
            return when (k.getString("screen")) {
                "tagPicker" -> {
                    val query = k.optString("query")
                    val rows = JSONArray()
                        .put(row("work", on = true, trail = null, add = false))
                        .put(row("home", on = false, trail = "1/2", add = true))
                    JSONObject().put("screen", "tagPicker").put("ids", k.getJSONArray("ids"))
                        .put("first", JSONArray().put("work").put("home"))
                        .put("rows", if (query.isEmpty()) rows else JSONArray())
                        .put("typed", query).put("canCreate", query.isNotEmpty()).toString()
                }
                "members" -> JSONObject().put("screen", "members").put("list", k.getString("list")).put("canAssign", true)
                    .put("assignees", JSONArray().put(person("u1", "Alice", me = true)).put(person("u2", "Bob", me = false)))
                    .toString()
                else -> null
            }
        }

        override fun send(event: () -> JSONObject) {}

        private fun row(tag: String, on: Boolean, trail: String?, add: Boolean) =
            JSONObject().put("tag", tag).put("color", "teal").put("on", on).put("trail", trail ?: JSONObject.NULL).put("add", add)

        private fun person(id: String, name: String, me: Boolean) =
            JSONObject().put("id", id).put("name", name).put("me", me)
                .put("avatar", JSONObject().put("color", "blue").put("letters", name.take(1)).put("picture", JSONObject.NULL))
    }

    private val picks = mutableListOf<Pair<String, Boolean>>()
    private val assigned = mutableListOf<String?>()

    // @feature:tasks.batch-actions
    @Test
    fun a_tap_switches_a_tag_as_the_core_says_and_a_typed_one_is_made() {
        val screens = Fake()
        var closed = 0
        rule.setContent {
            EnsydoTheme { TagSheet(screens, listOf("a", "b"), visible = true, onDismiss = { closed++ }, onPick = { t, add -> picks.add(t to add) }, many = true) }
        }
        rule.await { rule.onAllNodes(hasTestTag("tag-option"), useUnmergedTree = true).fetchSemanticsNodes().size == 2 }
        rule.onAllNodesWithTag("tag-option", useUnmergedTree = true)[0].performClick()
        rule.onAllNodesWithTag("tag-option", useUnmergedTree = true)[1].performClick()
        assertEquals(listOf("work" to false, "home" to true), picks)
        // The next keys carry the tags on at the start, and the selection's flag.
        rule.onNodeWithTag("tag-field", useUnmergedTree = true).performTextInput("errand")
        rule.await { rule.onAllNodes(hasTestTag("tag-new"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        val last = screens.keys.last { it.getString("screen") == "tagPicker" }
        assertEquals("errand", last.getString("query"))
        assertEquals(2, last.getJSONArray("first").length())
        assertTrue(last.getBoolean("many"))
        rule.onNodeWithTag("tag-new", useUnmergedTree = true).performClick()
        assertEquals("errand" to true, picks.last())
        // It stays for more of them; Done closes it.
        assertEquals(0, closed)
        rule.onNodeWithTag("sheet-done", useUnmergedTree = true).performClick()
        rule.await { closed == 1 }
    }

    // @feature:tasks.assign
    @Test
    fun the_member_picker_assigns_a_member_or_unassigns() {
        val screens = Fake()
        rule.setContent {
            EnsydoTheme { MemberPicker(screens, "l1", visible = true, onDismiss = {}, onAssign = { assigned.add(it) }, current = "u2") }
        }
        rule.await { rule.onAllNodes(hasTestTag("assign-u2"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(1, rule.onAllNodes(hasText("Alice (you)"), useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithTag("assign-u2", useUnmergedTree = true).performClick()
        rule.onNodeWithTag("unassign", useUnmergedTree = true).performClick()
        assertEquals(listOf("u2", null), assigned)
    }
}
