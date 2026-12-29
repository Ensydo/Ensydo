package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The light on the row a card closed into (7TLYPFDU): the card takes it on as it lands, and the row only fades. */
@Config(qualifiers = "w411dp-h891dp-420dpi")
class CardLandsLitTest : NotesComposeTest() {
    private val ui = Chrome()
    private var open by mutableStateOf(true)
    private var shut by mutableStateOf(false)
    private var there by mutableStateOf(true)
    private lateinit var decor: View

    private fun show(task: TaskRow, dark: Boolean = false) {
        rule.mainClock.autoAdvance = false
        ui.cardTaskId = task.id
        rule.setContent {
            EnsydoTheme(Appearance(theme = if (dark) ThemeChoice.DARK else ThemeChoice.LIGHT)) {
                decor = (LocalView.current.context as ComponentActivity).window.decorView
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    if (there) TaskRow(task, ui, onOpen = {}, onCheck = { _, _ -> }, modifier = Modifier.offset(y = 120.dp))
                    if (open) TaskCardOverlay(
                        req = CardRequest(task, CardOrigin.Row(androidx.compose.ui.geometry.Rect(21f, 315f, 1058f, 430f))),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { ui.rowBounds[it] },
                        rowGround = { ui.rowGrounds[it] },
                        onSave = {},
                        onRename = { _, _ -> },
                        notesCore = FakeNotesCore(),
                        shut = shut,
                        onDone = { id ->
                            open = false
                            ui.cardTaskId = null
                            if (id != null) ui.flash = id to 7L
                        },
                        onCheckOff = {},
                        onUncheck = {},
                    )
                }
            }
        }
        step(1500)
    }

    private fun step(ms: Long = 16) {
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    // One picture for all frames: 10 MB outside the Java heap, and one for each frame took 3 GB (5Pc6Ajlu).
    private val shot by lazy { Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888) }
    private val canvas by lazy { Canvas(shot) }

    /** How light the row's empty end is on the screen (0 to 255). */
    private fun light(): Int = rule.runOnUiThread<Int> {
        decor.draw(canvas)
        val row = ui.rowBounds.getValue("t1")
        shot.getPixel((row.right - 40f).toInt(), row.center.y.toInt()) shr 8 and 0xff
    }

    /** Closes the card; how light the row's place was in each frame, before and after the card was gone. */
    private fun close(): Pair<List<Int>, List<Int>> {
        shut = true
        val riding = mutableListOf<Int>()
        val after = mutableListOf<Int>()
        repeat(110) {
            step()
            (if (open) riding else after) += light()
        }
        assertFalse(open)
        return riding to after
    }

    // @feature:tasks.card-swipe
    @Test
    fun theRowOnlyFadesFromTheLightTheCardLandedWith() {
        show(TaskRow("t1", "Water", done = false, listId = "inbox"))
        val (riding, after) = close()
        val plain = after.last()
        assertEquals(255, plain)
        assertTrue("lit as it lands: $riding then $after", riding.last() < plain - 20)
        assertEquals("no jump as the card goes: $riding then $after", riding.last().toFloat(), after.first().toFloat(), 3f)
        after.zipWithNext().forEach { (a, b) -> assertTrue("only fades: $after", b >= a) }
        // Come back to within its time or later, the row doesn't light up again.
        there = false
        step(100)
        there = true
        step()
        step()
        assertEquals(plain, light())
    }

    // The card is lighter than the page in the dark: it lands in the page's colour all the same.
    // @feature:tasks.card-swipe
    @Test
    fun theDarkCardLandsInItsRowsColour() {
        show(TaskRow("t1", "Water", done = false, listId = "inbox"), dark = true)
        val (riding, after) = close()
        assertTrue("lit as it lands: $riding then $after", riding.last() > after.last() + 20)
        assertEquals("no jump as the card goes: $riding then $after", riding.last().toFloat(), after.first().toFloat(), 3f)
        // (A see-through light's colour is rounded: a step of one either way.)
        after.zipWithNext().forEach { (a, b) -> assertTrue("only fades: $after", b <= a + 1) }
    }

    // @feature:tasks.card-swipe
    @Test
    fun aDoneTasksRowStaysAsItIs() {
        show(TaskRow("t1", "Water", done = true, listId = "inbox"))
        val (_, after) = close()
        assertEquals(setOf(after.last()), after.toSet())
    }
}
