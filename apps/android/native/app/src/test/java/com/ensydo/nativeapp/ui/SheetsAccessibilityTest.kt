package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.FilterBar
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.sampleFilteredList
import com.ensydo.nativeapp.ui.dates.WhenContent
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.dates.emptyCard
import com.ensydo.nativeapp.ui.dates.reminderCard
import com.ensydo.nativeapp.ui.dates.repeatCard
import com.ensydo.nativeapp.ui.dates.sampleCard
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The sheets of the list screens with TalkBack (eTJgNVCf): headed, every control named, and rows that say whether they're on. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SheetsAccessibilityTest : NotesComposeTest() {
    private fun <T> SemanticsNode.at(key: SemanticsPropertyKey<T>): T? = config.getOrNull(key)

    private fun words(n: SemanticsNode) = n.at(SemanticsProperties.Text).orEmpty().map { it.text }

    private fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)

    private fun all() = rule.onAllNodes(isRoot()).fetchSemanticsNodes().flatMap(::under)

    private fun show(content: @Composable () -> Unit) {
        rule.setContent { EnsydoTheme { content() } }
        rule.waitForIdle()
    }

    private fun assertNamed() {
        val controls = all().filter { it.at(SemanticsActions.OnClick) != null }
        assertTrue(controls.isNotEmpty())
        for (n in controls) {
            val named = words(n).any { it.isNotBlank() } || !n.at(SemanticsProperties.ContentDescription).isNullOrEmpty()
            assertTrue("${n.at(SemanticsProperties.TestTag)} has no name", named)
        }
    }

    private fun headings() = all().filter { it.at(SemanticsProperties.Heading) != null }.map { it.at(SemanticsProperties.ContentDescription)?.first() ?: words(it).first() }

    private fun rows(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes()

    // @feature:tasks.batch-actions
    @Test
    fun `a tag says whether it is on all, some or none of the tasks`() {
        fun row(tag: String, on: Boolean, trail: String?) = JSONObject().put("tag", tag).put("color", "teal").put("on", on).put("trail", trail ?: JSONObject.NULL).put("add", !on)
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
                onChange()
                return AutoCloseable {}
            }

            override fun read(key: String): String = JSONObject().put("screen", "tagPicker").put("ids", JSONArray(listOf("a", "b"))).put("first", JSONArray(listOf("work", "home")))
                .put("rows", JSONArray().put(row("work", true, null)).put(row("home", false, "1/2")).put(row("garden", false, null))).put("typed", "").put("canCreate", false).toString()

            override fun send(event: () -> JSONObject) {}
        }
        show { TagSheet(screens, listOf("a", "b"), visible = true, onDismiss = {}, onPick = { _, _ -> }) }
        rule.await { rows("tag-option").size == 3 }
        assertNamed()
        assertEquals(listOf("Tags"), headings())
        assertEquals(listOf(ToggleableState.On, ToggleableState.Indeterminate, ToggleableState.Off), rows("tag-option").map { it.at(SemanticsProperties.ToggleableState) })
        assertEquals(listOf("Add tag"), words(rule.onNodeWithTag("tag-field").fetchSemanticsNode()))
    }

    // @feature:tags.filter
    @Test
    fun `a filter says what is in and what is left out`() {
        show { FilterBar(sampleFilteredList, {}, {}, {}, ListFilter()) }
        assertNamed()
        val reset = rule.onNodeWithTag("filter-reset").fetchSemanticsNode()
        assertEquals(Role.Button, reset.at(SemanticsProperties.Role))
        assertEquals(null, reset.at(SemanticsProperties.Selected))
        rule.onNodeWithTag("tag-filter").performScrollTo().performClick()
        rule.waitForIdle()
        assertNamed()
        assertEquals(listOf("Tags"), headings())
        assertEquals(listOf("home", "print", "work"), rows("tag-filter-row").map { words(it).first() })
        assertEquals(listOf(null, null, true), rows("tag-filter-row").map { it.at(SemanticsProperties.Selected) })
        assertEquals(listOf(null, "Not print", null), rows("tag-filter-row").map { it.at(SemanticsProperties.StateDescription) })
    }

    /** The label is read with the field; what's typed isn't replaced by it. */
    // @feature:lists.edit
    @Test
    fun `a field has its label`() {
        show { Column { ListEditBody("Work", colors = FakeColorPicker) { _, _, _, _, _, _ -> } } }
        assertNamed()
        assertEquals(listOf("Edit list"), headings())
        val name = rule.onNodeWithTag("list-name").fetchSemanticsNode()
        assertEquals(listOf("Name"), words(name))
        assertEquals("Work", name.at(SemanticsProperties.EditableText)!!.text)
        assertEquals(null, name.at(SemanticsProperties.ContentDescription))
    }

    // @feature:tasks.due-date
    @Test
    fun `When's tiles say what needs a start first`() {
        val noStart = JSONObject(emptyCard).apply { getJSONObject("picker").put("start", JSONObject.NULL) }
        show { WhenContent(WhenModel.parse(noStart), WhenPage.Main, {}, {}, read = { null }) }
        assertNamed()
        for (tile in listOf("time", "repeat", "reminder")) {
            assertTrue(tile, rule.onNodeWithTag("tile-$tile").fetchSemanticsNode().at(SemanticsProperties.Disabled) != null)
        }
        assertEquals(null, rule.onNodeWithTag("tile-deadline").fetchSemanticsNode().at(SemanticsProperties.Disabled))
        rule.onNodeWithTag("tile-deadline").performClick()
        rule.waitForIdle()
        assertNamed()
        assertEquals("Back: Deadline", headings().first())
        // (Said once: the button's name has the title.)
        assertEquals(emptyList<String>(), words(rule.onNodeWithTag("page-back").fetchSemanticsNode()))
    }

    @Test
    fun `every page of When has names`() {
        var page by mutableStateOf(WhenPage.Main)
        val cards = mapOf(WhenPage.Repeat to repeatCard, WhenPage.Reminders to reminderCard, WhenPage.DeadlineReminders to reminderCard)
        show { key(page) { WhenContent(WhenModel.parse(JSONObject(cards[page] ?: sampleCard)), page, {}, {}, other = { _, _, _ -> null }) } }
        for (p in WhenPage.entries) {
            rule.runOnIdle { page = p }
            rule.waitForIdle()
            assertNamed()
        }
    }

    /** A sheet only its own button closes has no handle that says it does. */
    @Test
    fun `the handle closes the sheet`() {
        var closed = 0
        var dismissible by mutableStateOf(true)
        show { key(dismissible) { EnsydoSheet(visible = true, onDismiss = { closed++ }, dismissible = dismissible) { SheetTitle("Tags") } } }
        rule.onNodeWithContentDescription("Close").performClick()
        rule.waitForIdle()
        assertEquals(1, closed)
        rule.runOnIdle { dismissible = false }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Close").assertDoesNotExist()
        assertEquals(listOf("Tags"), headings())
    }
}
