package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** What's written on the card is as wide full screen as it is on the card, to the pixel, so no line wraps differently (7TLYPFDU). */
class CardTextWidthTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Pack", done = false, listId = "inbox")

    private fun place(): Pair<Float, Float> =
        rule.onNodeWithTag("notes-editor", useUnmergedTree = true).fetchSemanticsNode().let { it.positionInRoot.x to it.size.width.toFloat() }

    private fun check() {
        rule.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.Row(Rect(0f, 120f, 400f, 164f))),
                    listName = "Inbox",
                    inInbox = true,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    body = "Socks, charger, the blue notebook",
                    notesCore = FakeNotesCore(),
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                )
            }
        }
        await { count("notes-editor") == 1 }
        rule.waitForIdle()
        val card = place()
        rule.mainClock.autoAdvance = false
        for (action in listOf(SemanticsActions.Expand, SemanticsActions.Collapse)) {
            rule.onNodeWithTag("card-grip", useUnmergedTree = true).performSemanticsAction(action)
            val seen = List(60) { rule.mainClock.advanceTimeByFrame(); place() }
            assertEquals(setOf(card), seen.toSet())
            // (It did go: what it can do now is the other way.)
            val now = rule.onNodeWithTag("card-grip", useUnmergedTree = true).fetchSemanticsNode().config
            assertTrue(if (action == SemanticsActions.Expand) SemanticsActions.Collapse in now else SemanticsActions.Expand in now)
        }
    }

    // @feature:tasks.description
    @Test
    @Config(qualifiers = "w411dp-h891dp-420dpi")
    fun onAPixel() = check()

    // @feature:tasks.description
    @Test
    @Config(qualifiers = "w360dp-h780dp-xxhdpi")
    fun onAPhoneWithWholePixels() = check()

    // @feature:tasks.description
    @Test
    @Config(qualifiers = "w393dp-h851dp-440dpi")
    fun onAnotherOddOne() = check()
}
