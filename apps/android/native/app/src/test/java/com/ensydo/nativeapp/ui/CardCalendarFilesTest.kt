package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.TaskCalendarModel
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Add to calendar's shared .ics files (a task's title and notes in plain text): one at a time, and none after a start. */
// @feature:tasks.add-to-calendar
class CardCalendarFilesTest {
    private val root = Files.createTempDirectory("transfers").toFile()
    private val dir = File(root, "calendar")

    private fun event(name: String) = TaskCalendarModel(name, "Notes", false, 0, 1, "BEGIN:VCALENDAR $name", "$name.ics")

    @Test
    fun aNewShareReplacesTheOnesBefore() {
        val first = CardCalendar.write(dir, event("Pay rent"))
        assertEquals("BEGIN:VCALENDAR Pay rent", first.readText())
        val second = CardCalendar.write(dir, event("Call mum"))
        assertFalse(first.exists())
        assertEquals(listOf("Call mum.ics"), dir.list()!!.toList())
        // The same task again: its file, written anew.
        assertEquals(second, CardCalendar.write(dir, event("Call mum")))
        assertTrue(second.exists())
    }

    @Test
    fun theAppsStartSweepsThemAll() {
        CardCalendar.write(dir, event("Pay rent"))
        File(dir, "Older.ics").writeText("x")
        val opened = File(root, "t1.plain").apply { writeText("y") }
        assertEquals("one shared since stays", 0, CardCalendar.sweep(dir, 0))
        assertEquals(2, CardCalendar.sweep(dir, Long.MAX_VALUE))
        assertEquals(0, dir.list()!!.size)
        // Only the calendar's: the opened files are OpenedFiles'.
        assertTrue(opened.exists())
        // Nothing shared yet: nothing to do.
        assertEquals(0, CardCalendar.sweep(File(root, "none"), Long.MAX_VALUE))
    }
}
