package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.DevState
import androidx.compose.runtime.CompositionLocalProvider
import org.junit.Assert.assertTrue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.graphics.Color
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.SENTINEL
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.PageHead
import org.junit.Assert.assertEquals
import org.junit.Test

/** A list's description on its page: shown when it has one, opened from ⋮, written once typing pauses or the page goes (the core is a fake). */
@OptIn(ExperimentalTestApi::class)
class ListNotesTest : NotesComposeTest() {
    private val written = mutableListOf<String>()
    private val over = mutableListOf<String?>()
    private val ui = Chrome()
    private val core = FakeNotesCore()

    private fun text(tag: String) =
        rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.removePrefix(SENTINEL.toString())

    private fun show(description: String, shown: () -> Boolean = { true }) = rule.setContent {
        EnsydoTheme {
            if (shown()) {
                ListContent(
                    ScreenState.Ready(sampleList.copy(description = description)),
                    emptySet(),
                    ui,
                    PageHead("Work", LucidePaths.List, Color.Black),
                    "route-list",
                    rememberLazyListState(),
                    {}, { _, _ -> }, {}, {}, {}, {}, {},
                    onDescribe = { md, _ -> written += md },
                    notesCore = FakeNotesCore(),
                )
            }
        }
    }

    // @feature:notes.list-description
    @Test
    fun aListsDescriptionShowsUnderItsTitle() {
        show("Plan for the week")
        await { count("notes-row-0") > 0 }
        assertEquals(1, count("list-notes"))
        assertEquals("Plan for the week", text("notes-row-0"))
    }

    // @feature:notes.list-description
    @Test
    fun withoutOneItShowsOnceTheMenuOpensItAndTakesTheFocus() {
        show("")
        rule.waitForIdle()
        assertEquals(0, count("list-notes"))
        rule.runOnIdle { ui.describe = 1L }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").assertIsFocused()
    }

    // @feature:notes.list-description
    @Test
    fun typingWritesTheDescriptionOnceTypingPauses() {
        show("Plan")
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        await { rule.mainClock.advanceTimeBy(100); written.isNotEmpty() }
        assertEquals(listOf("md1"), written)
    }

    // @feature:notes.list-description
    @Test
    fun theLastChangeIsWrittenWhenThePageGoes() {
        var on by mutableStateOf(true)
        show("Plan") { on }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        // The core's answer is on screen before the page goes.
        await { text("notes-row-0").contains("edit1") }
        assertEquals(emptyList<String>(), written)
        on = false
        rule.waitForIdle()
        assertEquals(listOf("md1"), written)
    }

    // Another device changes the description while it's typed in: the typed text stays, and is what's written.
    // @feature:notes.list-description
    @Test
    fun aChangeFromElsewhereDoesNotReplaceWhatIsBeingTyped() {
        var stored by mutableStateOf("Plan")
        rule.setContent { EnsydoTheme { ListNotes("l1", stored, 0L, { md, was -> written += md; over += was }, core) } }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        await { text("notes-row-0") == "edit1" }
        stored = "from the tablet"
        repeat(5) { rule.waitForIdle(); rule.mainClock.advanceTimeByFrame(); Thread.sleep(20) }
        assertEquals("edit1", text("notes-row-0"))
        await { rule.mainClock.advanceTimeBy(100); written.isNotEmpty() }
        assertEquals(listOf("md1"), written)
        // Over what the field had: the core keeps the tablet's lines.
        assertEquals(listOf<String?>("Plan"), over)
    }

    // Edit description builds the editor anew: with what was written, not what the page opened with.
    // @feature:notes.list-description
    @Test
    fun editDescriptionOpensWhatWasWritten() {
        var stored by mutableStateOf("Plan")
        var describe by mutableStateOf(0L)
        rule.setContent { EnsydoTheme { ListNotes("l1", stored, describe, { md, _ -> written += md; stored = md }, core) } }
        await { count("notes-row-0") > 0 }
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        await { rule.mainClock.advanceTimeBy(100); written == listOf("md1") }
        rule.waitForIdle()
        describe = 1L
        await { count("notes-row-0") > 0 && text("notes-row-0") == "md1" }
    }

    // The owner's header (MGk4MvrT): the description is right under the title, starts where it does, takes a tap there, and leaves no room in the list.
    // @feature:notes.list-description
    @Test
    fun inTheHeaderThatStaysItIsUnderTheTitleAndTakesNoRoomInTheList() {
        val at = { tag: String -> rule.onNodeWithTag(tag).getUnclippedBoundsInRoot() }
        var description by mutableStateOf("Plan for the week")
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState()) {
                EnsydoTheme {
                    ListContent(
                        ScreenState.Ready(sampleList.copy(description = description)), emptySet(), ui, PageHead("Work", LucidePaths.List, Color.Black), "route-list",
                        rememberLazyListState(), {}, { _, _ -> }, {}, {}, {}, {}, {}, onDescribe = { md, _ -> written += md }, notesCore = FakeNotesCore(),
                    )
                }
            }
        }
        await { count("notes-row-0") > 0 }
        val title = at("list-title")
        val notes = at("list-notes")
        assertTrue("${notes.top - title.bottom} below the title", (notes.top - title.bottom) in (-2).dp..10.dp)
        assertEquals(title.left.value, at("notes-row-0").left.value, 1f)
        val first = sampleList.parts.first { it.rows.isNotEmpty() }.rows.first().task.id
        val with = at("task-$first").top
        // The header over it lets a tap through.
        rule.onNodeWithTag("notes-row-0").performTouchInput { click() }
        rule.waitForIdle()
        rule.onNodeWithTag("notes-row-0").assertIsFocused()
        description = ""
        rule.waitForIdle()
        await { count("list-notes") == 0 }
        val without = at("task-$first").top
        // No more than its own height (less: without it the filters keep the room there is under a title).
        assertTrue("${with - without} for ${notes.bottom - notes.top}", (with - without).value in 0f..(notes.bottom - notes.top).value + 1f)
    }
}
