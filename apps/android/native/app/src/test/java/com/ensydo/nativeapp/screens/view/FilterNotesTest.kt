package com.ensydo.nativeapp.screens.view

import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.SENTINEL
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A saved filter's description on its page, as a list's (GiCPzQ4c): shown when it has one, offered
 * by ⋮ as Add or Edit, opened from it, written once typing pauses. The core is a fake that publishes
 * the filter's model; the notes editor's core too.
 */
@OptIn(ExperimentalTestApi::class)
class FilterNotesTest : NotesComposeTest() {
    private val written = mutableListOf<String>()
    private val ui = Chrome()
    private val key = Route.Filter("f1").coreKey

    private fun model(description: String?) = JSONObject(
        """{"screen":"view","view":{"kind":"filter","id":"f1"},"name":"Focus",""" +
            (if (description != null) """"description":${JSONObject.quote(description)},""" else "") +
            """"options":{"group":"none","sort":"due","dir":"asc","dirApplies":true,"doneMode":"off","groupings":["none"],"sortings":["due"],""" +
            """"lines":2,"lineChoices":[1,2,0],"notes":false,"view":{"group":"none","sort":"due","dir":"asc"}},""" +
            """"groups":[{"key":{"kind":"all"},"listName":null,"rows":[]}],"done":[],"offersDone":true}""",
    ).toString()

    private class Source(private val json: String) : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String = json

        override fun send(event: () -> JSONObject) {}
    }

    private fun text(tag: String) =
        rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.removePrefix(SENTINEL.toString())

    private fun show(description: String?) {
        val vm = ViewPageViewModel(Source(model(description)), key)
        rule.setContent {
            EnsydoTheme {
                ViewPageScreen(
                    vm,
                    filterHead("Focus"),
                    filterEmpty(),
                    Route.Filter("f1").tag,
                    ui,
                    onOpenTask = {},
                    onCheck = { _, _ -> },
                    onDescribe = { md, _ -> written += md },
                    notesCore = FakeNotesCore(),
                )
            }
        }
    }

    // @feature:notes.list-description
    @Test
    fun aSavedFiltersDescriptionShowsUnderItsTitleAndTheMenuSaysEdit() {
        show("Only what matters **now**")
        // The core's first model on screen, then its description.
        await { ui.listDescribed != null && count("notes-row-0") > 0 }
        assertEquals(true, ui.listDescribed)
        assertEquals(1, count("list-notes"))
        assertEquals("Only what matters **now**", text("notes-row-0"))
    }

    // @feature:notes.list-description
    @Test
    fun withoutOneTheMenuSaysAddAndOpensItFocused() {
        show(null)
        await { ui.listDescribed != null }
        assertEquals(false, ui.listDescribed)
        assertEquals(0, count("list-notes"))
        rule.runOnIdle { ui.describe = 1L }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").assertIsFocused()
    }

    // @feature:notes.list-description
    @Test
    fun typingWritesTheFiltersDescriptionOnceTypingPauses() {
        show("Plan")
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        await { rule.mainClock.advanceTimeBy(100); written.isNotEmpty() }
        assertEquals(listOf("md1"), written)
    }

    // @feature:notes.list-description
    @Test
    fun anotherViewOffersNoDescription() {
        val vm = ViewPageViewModel(Source(model(null).replace(""""kind":"filter","id":"f1"""", """"kind":"anytime"""")), Route.View(Route.ViewKind.Anytime).coreKey)
        rule.setContent {
            EnsydoTheme {
                ViewPageScreen(vm, filterHead("x"), filterEmpty(), "route-anytime", ui, onOpenTask = {}, onCheck = { _, _ -> }, notesCore = FakeNotesCore())
            }
        }
        // The core's first model on screen.
        await { vm.state.value is ScreenState.Ready && count("list-title") > 0 }
        assertNull(ui.listDescribed)
        assertEquals(0, count("list-notes"))
    }

    /** A saved filter deleted elsewhere while its page shows: the page leaves (the app goes to the Inbox). */
    // @feature:notes.list-description
    @Test
    fun aMissingFilterLeavesItsPage() {
        var left = false
        val vm = ViewPageViewModel(Source("""{"screen":"missing"}"""), key)
        rule.setContent {
            EnsydoTheme {
                ViewPageScreen(vm, filterHead(null), filterEmpty(), Route.Filter("f1").tag, ui, onOpenTask = {}, onCheck = { _, _ -> }, notesCore = FakeNotesCore(), onMissing = { left = true })
            }
        }
        await { rule.mainClock.advanceTimeBy(100); left }
    }

    /** Under the page the back gesture takes away it stays until it's on top (the finger may go back). */
    // @feature:notes.list-description
    @Test
    fun aMissingFilterBelowAnotherPageLeavesOnlyOnceItIsOnTop() {
        var left = false
        var below by mutableStateOf(true)
        val vm = ViewPageViewModel(Source("""{"screen":"missing"}"""), key)
        rule.setContent {
            EnsydoTheme {
                ViewPageScreen(vm, filterHead(null), filterEmpty(), Route.Filter("f1").tag, ui, onOpenTask = {}, onCheck = { _, _ -> }, notesCore = FakeNotesCore(), onMissing = { left = true }, below = below)
            }
        }
        await { vm.state.value is ScreenState.Missing }
        // Longer than the moment a page gives what isn't there yet.
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(false, left)
        rule.runOnIdle { below = false }
        await { rule.mainClock.advanceTimeBy(100); left }
    }
}
