package com.ensydo.nativeapp.ui

import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.TaskRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** How a window is shared out between the list and the open task (A8eExgIn), and what's open in it. */
class ColumnsTest {
    @Test
    fun aPhoneHasOneColumnWhicheverWayItsHeld() {
        assertEquals(1, columnsOf(411.dp, 915.dp, 1f, taskOpen = true).count)
        assertEquals(1, columnsOf(915.dp, 411.dp, 1f, taskOpen = true).count)
        assertEquals(1, columnsOf(599.dp, 900.dp, 1f, taskOpen = true).count)
        assertEquals(411.dp, columnsOf(411.dp, 915.dp, 1f, taskOpen = true).list)
        assertEquals(0.dp, columnsOf(411.dp, 915.dp, 1f, taskOpen = false).side)
        assertNull(columnsOf(411.dp, 915.dp, 1f, taskOpen = true).cardRoom(2f, 822f, beside = true))
    }

    @Test
    fun aWideWindowHasTheTaskBesideTheList() {
        for ((window, list) in listOf(600 to 300, 700 to 329, 840 to 394.8, 1100 to 480)) {
            val of = columnsOf(window.dp, 900.dp, 1f, taskOpen = true)
            assertEquals(2, of.count)
            assertEquals(list.toFloat(), of.list.value, 0.01f)
            assertEquals(window.toFloat(), (of.list + of.task).value, 0.01f)
        }
        // With none open the list has it all, its rows in the middle.
        val alone = columnsOf(840.dp, 900.dp, 1f, taskOpen = false)
        assertEquals(840.dp, alone.list)
        assertEquals(90.dp, alone.side)
        assertEquals(82.dp, alone.headSide)
    }

    @Test
    fun aVeryWideWindowHasBrowseToo() {
        for ((window, task) in listOf(1200 to 420.0, 1280 to 430.32, 1600 to 500.0)) {
            val of = columnsOf(window.dp, 800.dp, 1f, taskOpen = true)
            assertEquals(3, of.count)
            assertEquals(302.dp, of.browse)
            assertEquals(task.toFloat(), of.task.value, 0.01f)
            assertEquals(window.toFloat(), (of.browse + of.list + of.task).value, 0.01f)
            // A new task's card and the open one stand after Browse's column.
            assertEquals(604f + of.headSide.value * 2, of.cardRoom(2f, window * 2f, beside = false)?.left)
            assertEquals((of.browse + of.list + PANEL_START).value * 2, of.cardRoom(2f, window * 2f, beside = true)?.left)
        }
        assertEquals(978.dp, columnsOf(1280.dp, 800.dp, 1f, taskOpen = false).list)
        assertEquals(2, columnsOf(1199.dp, 800.dp, 1f, taskOpen = true).count)
        assertEquals(2, columnsOf(1280.dp, 800.dp, 1.3f, taskOpen = true).count)
    }

    /** Beside Browse's column there's no bar: what stands over it goes down. */
    @Test
    fun withoutABarThePlusIsAtTheBottom() {
        assertEquals(73.dp, Bar.plusRise(BarShape.Five))
        assertEquals(0.dp, Bar.plusRise(BarShape.Five.copy(height = 0.dp, pill = false)))
    }

    /** + over the open task, or over Browse's column, adds nothing. */
    // @feature:tasks.add-drag-plus
    @Test
    fun thePlusAimsOnlyInItsList() {
        val ui = Chrome().apply { columns = 3; listColumn = 300f..800f }
        ui.plus.left = 300f
        ui.plus.width = 500f
        ui.plus.px = 1f
        ui.plus.home = androidx.compose.ui.geometry.Rect(700f, 900f, 780f, 980f)
        ui.plusBounds["a"] = androidx.compose.ui.geometry.Rect(300f, 200f, 800f, 260f)
        fun aim(x: Float) { ui.plus.at = androidx.compose.ui.geometry.Offset(x, 400f); ui.plusAim() }
        aim(500f)
        assertTrue(ui.plus.drop != null)
        aim(900f)
        assertNull(ui.plus.drop)
        aim(500f)
        assertTrue(ui.plus.drop != null)
        aim(200f)
        assertNull(ui.plus.drop)
        // By the list's edge it scrolls, by the open task's not; let go there it's no tap either.
        ui.plus.top = 390f
        ui.plus.at = androidx.compose.ui.geometry.Offset(500f, 400f)
        assertTrue(ui.plusScroll() < 0f)
        aim(900f)
        assertEquals(0f, ui.plusScroll(), 0f)
        assertTrue(ui.plusLetGo())
        assertNull(ui.card)
    }

    @Test
    fun largerTextNeedsAWiderWindow() {
        assertEquals(1, columnsOf(700.dp, 900.dp, 1.3f, taskOpen = true).count)
        assertEquals(2, columnsOf(800.dp, 900.dp, 1.3f, taskOpen = true).count)
        // Smaller text doesn't bring them to a phone.
        assertEquals(1, columnsOf(560.dp, 900.dp, 0.85f, taskOpen = true).count)
    }

    @Test
    fun thePillIsAsWideAsAPhones() {
        assertEquals(12.dp, pillEdge(411.dp, 12.dp, 1))
        assertEquals(12.dp, pillEdge(395.dp, 12.dp, 2))
        assertEquals(220.dp, pillEdge(840.dp, 12.dp, 2))
    }

    private fun card(id: String?) = CardRequest(id?.let { TaskRow(it, it, done = false, listId = "list") }, CardOrigin.None)

    // @feature:tasks.open-details
    @Test
    fun aNewTasksCardLeavesTheOneBesideTheListOpen() {
        val ui = Chrome().apply { columns = 2 }
        val open = card("a")
        ui.card = open
        assertTrue(ui.cardBeside)
        assertFalse(ui.cardOver)
        val new = card(null)
        ui.card = new
        assertEquals("a", ui.openTask?.id)
        assertTrue(ui.cardOver)
        ui.cardGone(new.nonce)
        assertEquals(open.nonce, ui.card?.nonce)
        assertNull(ui.under)
        // Closed under it, it doesn't come back.
        val next = card(null)
        ui.card = next
        ui.cardGone(open.nonce)
        ui.cardGone(next.nonce)
        assertNull(ui.card)
    }

    @Test
    fun anotherTaskTakesItsPlaceAndWhatsTypedInItIsSaved() {
        val ui = Chrome().apply { columns = 2 }
        val left = mutableListOf<String>()
        fun open(id: String) = card(id).also { it.hand.left = { left += id } }
        ui.card = open("a")
        ui.card = open("b")
        assertEquals(listOf("a"), left)
        // Over it a new one's: a link opens a third.
        ui.card = card(null)
        ui.card = open("c")
        assertEquals(listOf("a", "b"), left)
        assertNull(ui.under)
        ui.dropCard()
        assertEquals(listOf("a", "b", "c"), left)
        assertNull(ui.openTask)
    }

    @Test
    fun onAPhoneANewTasksCardIsTheOnlyOne() {
        val ui = Chrome()
        ui.card = card("a")
        ui.card = card(null)
        assertNull(ui.under)
        assertNull(ui.openTask)
    }
}
