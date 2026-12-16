package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The ⋯ menu's writes on the core's own JSON (src/test/resources/routine-set.json, written by
 * crates/ensydo-core/tests/routine.rs): the events Archive, Restore and Delete send, and their toasts.
 */
// @feature:habits.archive-delete
@RunWith(RobolectricTestRunner::class)
class RoutineMenuTest {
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
}
