package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.TaskRow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TodayModelTest {
    private fun row(id: String, list: String, done: Boolean = false) =
        """{"id":"$id","listId":"$list","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null}"""

    /** As the core writes it (screens/today.rs): the web's order, empty sections left out. */
    @Test
    fun readsTheSectionsInTheWebsOrder() {
        val json = JSONObject(
            """{"screen":"today","today":"2026-12-16","nextDayAt":1,"pinned":[],"overdue":[${row("o", "w")}],""" +
                """"groups":[{"listId":"i","name":"Inbox","rows":[${row("a", "i")},${row("b", "i")}]}],""" +
                """"evening":[${row("e", "i")}],"done":[${row("d", "i", true)}],"routines":[]}""",
        )
        val model = TodayModel.parse(json)
        assertEquals("2026-12-16", model.date)
        assertEquals(listOf("overdue", "list:i", "evening", "done"), model.groups.map { it.key })
        assertEquals("Inbox", model.groups[1].name)
        assertEquals(listOf(TaskRow("a", "Task a", false, "i", "L"), TaskRow("b", "Task b", false, "i", "L")), model.groups[1].rows)
        assertTrue(model.groups.last().rows.single().done)
        assertEquals(1L, model.nextDayAt)
    }

    @Test
    fun onlyDoneTasksIsAnEmptyDay() {
        val json = JSONObject("""{"today":"2026-12-16","pinned":[],"overdue":[],"groups":[],"evening":[],"done":[${row("d", "i", true)}]}""")
        assertTrue(TodayModel.parse(json).empty)
        assertEquals(null, TodayModel.parse(json).nextDayAt)
    }
}
