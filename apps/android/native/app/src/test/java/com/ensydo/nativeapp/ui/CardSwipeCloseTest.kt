package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A swipe down closes the card back into its row while the row is on screen (dZMelzwY): the
 * owner saw it close onto an empty spot. The ride ends with the row's flash ([TaskCardOverlay]'s
 * `onDone(id)`); without a row on screen it still slides off (`onDone(null)`).
 */
class CardSwipeCloseTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "inbox")
    private val done = mutableListOf<String?>()

    private fun show(row: Rect?) = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(task, CardOrigin.Row(Rect(0f, 120f, 400f, 164f))),
                listName = "Inbox",
                inInbox = true,
                rowRect = { row },
                onSave = {},
                onRename = { _, _ -> },
                notesCore = FakeNotesCore(),
                onDone = { done += it },
                onCheckOff = {},
                onUncheck = {},
                pages = CardPages(move = { {} }),
            )
        }
    }

    private fun swipeTheCardDown() {
        rule.waitForIdle()
        rule.onNodeWithTag("card-place").performTouchInput { swipeDown(startY = centerY, endY = centerY + 600f, durationMillis = 120) }
        await { done.isNotEmpty() }
    }

    // @feature:tasks.open-details
    // @feature:tasks.card-swipe
    @Test
    fun aSwipeDownRidesBackIntoTheRowWhereItIsNow() {
        // The row moved since the card opened (an edit sorted it lower): it rides there.
        show(Rect(0f, 300f, 400f, 344f))
        swipeTheCardDown()
        assertEquals(listOf<String?>("t1"), done)
    }

    // @feature:tasks.open-details
    // @feature:tasks.card-swipe
    @Test
    fun withoutItsRowOnScreenASwipeDownStillSlidesTheCardOff() {
        show(null)
        swipeTheCardDown()
        assertEquals(listOf<String?>(null), done)
    }
}
