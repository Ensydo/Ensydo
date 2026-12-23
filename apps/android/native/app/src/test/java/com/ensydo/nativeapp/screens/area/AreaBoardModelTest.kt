package com.ensydo.nativeapp.screens.area

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AreaBoardModelTest {
    // @feature:areas.board
    @Test
    fun readsAColumnPerListWithItsSectionsInside() {
        val m = AreaBoardModel.parse(JSONObject(areaBoardJson))
        assertEquals("Work", m.name)
        assertEquals(listOf("site", "ops"), m.columns.map { it.id })
        assertTrue(m.options.groupings.isEmpty())
        val site = m.columns[0]
        assertEquals("Website", site.name)
        assertEquals("blue", site.color)
        assertEquals(3, site.open)
        assertTrue(site.hasSections)
        assertEquals(listOf("none", "sec:d", "sec:b"), site.parts.map { it.key })
        // The tasks without a section have no heading of their own; a section's names it.
        assertNull(site.parts[0].head)
        assertEquals(listOf("cms"), site.parts[2].cards.map { it.id })
        assertEquals(listOf("sub"), site.parts[2].cards[0].subtasks.map { it.task.id })
        val ops = m.columns[1]
        assertFalse(ops.hasSections)
        assertNull(ops.color)
        assertEquals(listOf("cert"), ops.parts.single().cards.map { it.id })
        // The cards past the core's cap: counted, not sent; none left out of Website.
        assertEquals(5, ops.more)
        assertEquals(0, site.more)
    }

    // The area's own routines (its board's first column), the day they check in on and when it ends.
    // @feature:areas.board
    @Test
    fun readsTheAreasRoutinesAndItsDay() {
        val none = AreaBoardModel.parse(JSONObject(areaBoardJson))
        assertTrue(none.routines.isEmpty())
        assertNull(none.nextDayAt)
        val json = areaBoardJson.replaceFirst(
            "\"columns\":[",
            "\"routines\":[{\"id\":\"r\",\"name\":\"Stretch\",\"icon\":null,\"color\":null,\"kind\":\"build\",\"listId\":\"work\"}]," +
                "\"today\":\"2026-12-15\",\"nextDayAt\":1765839600000,\"columns\":[",
        )
        val m = AreaBoardModel.parse(JSONObject(json))
        assertEquals(listOf("Stretch"), m.routines.map { it.name })
        assertEquals("work", m.routines.single().listId)
        assertEquals("2026-12-15", m.today)
        assertEquals(1765839600000L, m.nextDayAt)
    }

    // @feature:areas.board
    @Test
    fun theAreasPageSaysWhetherItsABoard() {
        val list = AreaModel.parse(JSONObject(areaWhole))
        assertFalse(list.board)
        val board = AreaModel.parse(JSONObject(areaWhole.replaceFirst("\"lists\":[", "\"layout\":\"board\",\"options\":$areaOptions,\"lists\":[")))
        assertTrue(board.board)
        assertEquals("manual", board.options?.sort)
    }
}

internal const val areaOptions =
    """{"group":"section","sort":"manual","dir":"asc","dirApplies":false,"doneMode":"off","groupings":[],""" +
        """"sortings":["manual","due","priority","title","changed"],"lines":2,"lineChoices":[1,2,3,4,0],"notes":false,""" +
        """"view":{"group":"section","sort":"manual","dir":"asc"},"changed":[],"columnWidth":320}"""

private fun col(key: String, vararg rows: String) =
    """{"key":$key,"rows":[${rows.joinToString(",")}],"count":${rows.count { it.endsWith("\"depth\":0}") }}}"""

/** Area Work's board as the core writes it (screens/area.rs `AreaBoardScreen`): Website with sections, Ops without. */
internal val areaBoardJson =
    """{"screen":"areaBoard","id":"work","name":"Work","options":$areaOptions,"columns":[""" +
        """{"id":"site","name":"Website","icon":{"kind":"lucide","name":"list"},"color":"blue","open":3,""" +
        """"sections":[{"id":"d","name":"Design"},{"id":"b","name":"Build"}],"columns":[""" +
        col("""{"kind":"noSection"}""", areaRow("loose", "site", "Website")) + "," +
        col("""{"kind":"section","id":"d"}""", areaRow("mood", "site", "Website")) + "," +
        col("""{"kind":"section","id":"b"}""", areaRow("cms", "site", "Website"), areaRow("sub", "site", "Website", 1)) +
        "]}," +
        """{"id":"ops","name":"Ops","icon":{"kind":"emoji","emoji":"🔧"},"color":null,"open":6,"more":5,"sections":[],"columns":[""" +
        col("""{"kind":"noSection"}""", areaRow("cert", "ops", "Ops")) +
        "]}]}"
