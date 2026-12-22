package com.ensydo.nativeapp.screens.area

import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.DoneMode
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AreaModelTest {
    // @feature:areas.page
    @Test
    fun readsEachListWithItsOpenTasksWhole() {
        val model = AreaModel.parse(JSONObject(areaWhole))
        assertFalse(model.windowed)
        assertEquals("Home", model.name)
        assertEquals(listOf("chores", "garden"), model.lists.map { it.id })
        val chores = model.lists[0]
        assertEquals("Chores", chores.name)
        assertEquals("blue", chores.color)
        assertEquals(2, chores.open)
        assertEquals(listOf("c1", "c2", "c3"), chores.rows.map { it.task.id })
        assertEquals(listOf(0, 0, 1), chores.rows.map { it.depth })
        assertNull(model.lists[1].color)
    }

    /** Read by windows (screens/window.rs): a `sublist` heading per list, the window's rows, placeholders for the rest. */
    // @feature:areas.page
    @Test
    fun readsAWindowWithPlaceholdersAround() {
        val model = AreaModel.parse(JSONObject(areaWindow(from = 2, ids = listOf("c2", "c3", "g0"))))
        assertTrue(model.windowed)
        assertEquals(6, model.count)
        val chores = model.lists[0]
        assertEquals(1, chores.at)
        assertEquals(3, chores.rows.size)
        assertTrue(chores.rows[0].placeholder)
        assertEquals(TaskRow("c2", "Task c2", false, "chores", "Chores"), chores.rows[1].task)
        assertEquals("c3", chores.rows[2].task.id)
        val garden = model.lists[1]
        assertEquals("Garden", garden.name)
        assertEquals(5, garden.at)
        assertEquals("g0", garden.rows[0].task.id)
    }

    // The Completed chip: its mode and count, and the area's own completed tasks as a Completed
    // section at the end, read whole and by windows.
    // @feature:areas.page
    @Test
    fun readsTheCompletedChipAndTheAreasOwnCompletedTasks() {
        val whole = AreaModel.parse(
            JSONObject(areaWhole.removeSuffix("}") + ""","doneMode":"section","doneTotal":3,"done":[${areaRow("d1", "home", "Home")}]}"""),
        )
        assertEquals(DoneMode.Section, whole.doneMode)
        assertEquals(3, whole.doneTotal)
        assertEquals(listOf("chores", "garden"), whole.lists.map { it.id })
        assertEquals(listOf("d1"), whole.done?.rows?.map { it.task.id })
        assertEquals(listOf("chores", "garden", AreaModel.DONE), whole.parts.map { it.id })
        assertTrue(whole.chip)
        val windowed = AreaModel.parse(
            JSONObject(
                areaWindow(from = 5, ids = listOf("g0")).replace(
                    """],"items"""",
                    """,{"key":"done","head":{"head":{"kind":"completed"}},"at":7,"rows":1,"open":0}],"doneMode":"inline","doneTotal":1,"items"""",
                ),
            ),
        )
        assertEquals(DoneMode.Inline, windowed.doneMode)
        assertEquals(7, windowed.done?.at)
        assertEquals(2, windowed.lists.size)
        assertFalse(AreaModel.parse(JSONObject(areaWhole)).chip)
    }

    // @feature:areas.page
    @Test
    fun coreRangeMapsTheRowsOnScreenToTheCoresItems() {
        val model = AreaModel.parse(JSONObject(areaWindow(from = 0, ids = listOf("c1", "c2", "c3", "g0"))))
        // Items on screen: 0 header, 1 gap, 2 Chores, 3–5 its rows, 6 gap, 7 Garden, 8 its row.
        assertEquals(listOf(2, 7), headStarts(model).map { it.first })
        assertEquals(1..3, coreRange(model, 0, 5))
        assertEquals(3..5, coreRange(model, 5, 8))
        assertNull(coreRange(model, 0, 2))
    }
}

internal fun areaRow(id: String, list: String, name: String, depth: Int = 0) =
    """{"task":{"id":"$id","listId":"$list","listName":"$name","kind":"task","title":"Task $id","done":false,"cancelled":false,""" +
        """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null},"depth":$depth}"""

private fun sublist(id: String, name: String, color: String?, open: Int) =
    """{"id":"$id","name":"$name","icon":{"kind":"lucide","name":"list"},"color":${color?.let { "\"$it\"" } ?: "null"},"open":$open"""

/** Area Home as the core writes it whole (screens/area.rs): Chores (a subtask under c2) and Garden. */
internal val areaWhole =
    """{"screen":"area","id":"home","name":"Home","icon":{"kind":"lucide","name":"house"},"color":"green","lists":[""" +
        sublist("chores", "Chores", "blue", 2) + ""","rows":[${areaRow("c1", "chores", "Chores")},${areaRow("c2", "chores", "Chores")},${areaRow("c3", "chores", "Chores", 1)}]},""" +
        sublist("garden", "Garden", null, 1) + ""","rows":[${areaRow("g0", "garden", "Garden")}]}]}"""

/** Area Home read by windows: items 0 Chores, 1–3 its rows, 4 Garden, 5 its row; [ids] the rows from [from] on. */
internal fun areaWindow(from: Int, ids: List<String>): String {
    val items = ids.map { id ->
        if (id.startsWith("g")) areaRow(id, "garden", "Garden") else areaRow(id, "chores", "Chores", if (id == "c3") 1 else 0)
    }.let { rows ->
        // The headings among the window's items, where they fall.
        val out = mutableListOf<String>()
        var at = from
        for (r in rows) {
            if (at == 0) { out += """{"sublist":${sublist("chores", "Chores", "blue", 2)}}}"""; at++ }
            if (at == 4) { out += """{"sublist":${sublist("garden", "Garden", null, 1)}}}"""; at++ }
            out += """{"row":$r}"""
            at++
        }
        out
    }
    return """{"screen":"area","id":"home","name":"Home","icon":{"kind":"lucide","name":"house"},"color":"green","count":6,"from":$from,""" +
        """"parts":[{"key":"chores","head":{"sublist":${sublist("chores", "Chores", "blue", 2)}}},"at":1,"rows":3,"open":2},""" +
        """{"key":"garden","head":{"sublist":${sublist("garden", "Garden", null, 1)}}},"at":5,"rows":1,"open":1}],""" +
        """"items":[${items.joinToString(",")}]}"""
}
