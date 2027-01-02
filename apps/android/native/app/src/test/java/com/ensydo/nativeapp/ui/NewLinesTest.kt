package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.CheckLine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The lines Enter put below another, between the core's until it has them (5o1XdPt2). */
class NewLinesTest {
    private val news = NewLines()
    private var open = listOf("a", "b", "c").map { CheckLine(it, it, false) }
    private val told = mutableListOf<ChecklistTap>()

    private fun shown() = news.among(open).map { it.id }
    private fun tap(tap: ChecklistTap) = news.tap(tap, shown()) { told += it }
    private fun below(id: String): String {
        news.below(id)
        return news.next!!.also { news.take() }
    }

    // @feature:tasks.checklist-enter
    @Test
    fun anEmptyOneIsNeverTheCores() {
        val n = below("a")
        assertEquals(listOf("a", n, "b", "c"), shown())
        tap(ChecklistTap.Tick(n, true))
        tap(ChecklistTap.Delete(n))
        assertEquals(listOf("a", "b", "c"), shown())
        assertEquals(emptyList<ChecklistTap>(), told)
    }

    // @feature:tasks.checklist-enter
    @Test
    fun itsWrittenOnceAndThenEdited() {
        val n = below("b")
        tap(ChecklistTap.Edit(n, "x"))
        tap(ChecklistTap.Edit(n, "xy"))
        assertEquals("xy", news.among(open).single { it.id == n }.text)
        open = open.take(2) + CheckLine(n, "xy", false) + open.drop(2)
        news.drop(open.mapTo(mutableSetOf()) { it.id })
        // The core's from here on: gone there, it's gone here.
        open = open.filter { it.id != n }
        assertEquals(listOf("a", "b", "c"), shown())
        assertEquals(listOf(ChecklistTap.AddBelow("b", n, "x"), ChecklistTap.Edit(n, "xy")), told)
    }

    // The core counts the places of the lines it knows.
    // @feature:tasks.checklist-enter
    @Test
    fun aMoveIsToldWithoutTheOnesTheCoreDoesntKnow() {
        val n = below("a")
        // c up to right below the new one: a, n, c, b.
        tap(ChecklistTap.Move("c", 2))
        assertEquals(listOf(ChecklistTap.Move("c", 1)), told)
        open = listOf(open[0], open[2], open[1])
        assertEquals(listOf("a", n, "c", "b"), shown())
        // The new one itself, to the first place: written there.
        tap(ChecklistTap.Move(n, 0))
        assertEquals(listOf(n, "a", "c", "b"), shown())
        tap(ChecklistTap.Edit(n, "x"))
        assertEquals(ChecklistTap.AddBelow(null, n, "x"), told.last())
        assertEquals(2, told.size)
    }

    // @feature:tasks.checklist-enter
    @Test
    fun itStaysAsTheOneAboveGoes() {
        val n = below("b")
        tap(ChecklistTap.Delete("b"))
        open = open.filter { it.id != "b" }
        assertEquals(listOf("a", n, "c"), shown())
        // Gone on another device: at the end, where the core puts it.
        open = open.filter { it.id != "a" }
        assertEquals(listOf("c", n), shown())
    }

    // @feature:tasks.checklist-enter
    @Test
    fun enterIsToldFromAPaste() {
        assertEquals("milk", enterIn("milk", "milk\n"))
        assertEquals("", enterIn("", "\n"))
        assertEquals("milk", enterIn("milk", "mi\nlk"))
        assertEquals("selected words stay", "oat milk", enterIn("oat milk", "oat \n"))
        assertEquals("corrected with it", "oat milk", enterIn("oat mlik", "oat milk\n"))
        assertEquals("completed with it", "hello", enterIn("helo", "hello\n"))
        assertEquals("Milk", enterIn("milk", "Milk\n"))
        assertEquals("a lot", enterIn("alot", "a lot\n"))
        assertNull("pasted over a word", enterIn("oat", "soy milk\n"))
        assertNull(enterIn("", "milk\n"))
        assertNull(enterIn("oat ", "oat milk\n"))
        assertNull(enterIn("oat", "oat milk\nbread\n"))
        assertNull(enterIn("oat", "oat\nmilk"))
        assertNull(enterIn("mil", "milk"))
        assertNull(enterIn("milk", "milk"))
    }
}
