package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The ⋯ menu's writes on the core's own JSON (src/test/resources/routine-set.json, written by
 * crates/ensydo-core/tests/routine.rs): the events Archive, Restore and Delete send, and their toasts.
 */
// @feature:habits.archive-delete
class RoutineMenuTest : NotesComposeTest() {
    private val sample = JSONObject(javaClass.getResource("/routine-set.json")!!.readText())
    private val sets = listOf(RoutineSet.Archived(true), RoutineSet.Archived(false), RoutineSet.Deleted(true))

    @Test
    fun sendsTheCoresEvents() {
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        sets.forEach { screens.setRoutine("h", it) }
        val events = sample.getJSONArray("events")
        for (i in sets.indices) {
            val want = events.getJSONObject(i).apply { remove("now") }
            val got = sent[i]
            // Timed when it's sent.
            assertEquals(true, got.getLong("now") > 0)
            got.remove("now")
            assertEquals(want.toString(), got.toString())
        }
    }

    @Test
    fun archivingAndDeletingToastWithAnUndoRestoringDoesnt() {
        val calls = sample.getJSONArray("calls")
        val ends = List(calls.length()) { CheckinEnd.parse(calls.getJSONObject(it).toString()) }
        assertEquals(CheckinEnd.Set("h", "Read", RoutineSet.Archived(true), RoutineSet.Archived(false)), ends[0])
        assertNull(ends[1])
        assertEquals(CheckinEnd.Set("h", "Read", RoutineSet.Deleted(true), RoutineSet.Deleted(false)), ends[2])
    }

    // @feature:habits.move
    @Test
    fun moveToAListComesAfterEditAndOpensItsSheet() {
        var moved = 0
        var watching by mutableStateOf(false)
        rule.setContent { EnsydoTheme { RoutineMenu("Read", archived = false, watching = watching, onEdit = {}, onMove = { moved++ }) {} } }
        // The web's order: Edit, Move to a list…, Archive, a line, Delete.
        val tops = listOf("routine-menu-edit", "routine-menu-move", "routine-menu-archive", "routine-menu-delete")
            .map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot.top }
        assertEquals(tops.sorted(), tops)
        rule.onNodeWithTag("routine-menu-move").performClick()
        assertEquals(1, moved)
        // A routine the user only watches: no Edit, no Move.
        watching = true
        rule.onNodeWithTag("routine-menu-edit").assertDoesNotExist()
        rule.onNodeWithTag("routine-menu-move").assertDoesNotExist()
        rule.onNodeWithTag("routine-menu-delete").assertExists()
    }
}
