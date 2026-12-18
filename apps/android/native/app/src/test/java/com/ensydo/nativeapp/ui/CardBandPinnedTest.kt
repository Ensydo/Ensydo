package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The card's band (date chip and toolbar) stays on the card's bottom edge while the card grows
 * into the full-size sheet, at every drag position (dZMelzwY): the owner saw it float mid-card.
 */
class CardBandPinnedTest : NotesComposeTest() {
    private fun show() = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(TaskRow("t1", "Write the report", done = false, listId = "inbox"), CardOrigin.None),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onRename = { _, _ -> },
                notesCore = FakeNotesCore(),
                onDone = {},
                onCheckOff = {},
                onUncheck = {},
            )
        }
    }

    private fun bandBottom(): Dp = rule.onNodeWithTag("card-band").getUnclippedBoundsInRoot().bottom
    private fun cardBottom(): Dp = rule.onNodeWithTag("card-surface").getUnclippedBoundsInRoot().bottom
    private fun cardTop(): Dp = rule.onNodeWithTag("card-surface").getUnclippedBoundsInRoot().top

    // @feature:tasks.open-details
    @Test
    fun theBandStaysOnTheCardsBottomEdgeWhileItGrows() {
        show()
        rule.waitForIdle()
        assertEquals(cardBottom().value, bandBottom().value, 1f)
        val restTop = cardTop()

        rule.onNodeWithTag("card-band").performTouchInput { down(center) }
        var lastTop = restTop
        repeat(4) { step ->
            rule.onNodeWithTag("card-band").performTouchInput { moveBy(Offset(0f, -20f)) }
            rule.waitForIdle()
            val top = cardTop()
            if (step > 0) assertTrue("the card grows as it's dragged up", top < lastTop)
            lastTop = top
            assertEquals("band on the card's bottom edge at step $step", cardBottom().value, bandBottom().value, 1f)
        }
        // And back down, toward the card.
        repeat(2) { step ->
            rule.onNodeWithTag("card-band").performTouchInput { moveBy(Offset(0f, 20f)) }
            rule.waitForIdle()
            assertEquals("band on the card's bottom edge going back, step $step", cardBottom().value, bandBottom().value, 1f)
        }
        assertTrue("still mid-growth", cardTop() < restTop && cardTop().value > 0f)
    }
}
