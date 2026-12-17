package com.ensydo.nativeapp.screens.list

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The filter chips' choice in the list's key, and the chips as the core publishes them. */
@RunWith(RobolectricTestRunner::class)
class ListFilterTest {
    // @feature:tags.filter
    @Test
    fun theFilterTravelsInTheKeyButIsNeverKept() {
        val filter = ListFilter()
            .withTag("work", FilterPick.In)
            .withAssignee("none", FilterPick.Out)
            .toggleKind("note")
        val look = ListLook(showDone = true, filter = filter)
        val key = JSONObject(listKey("l1", look)).getJSONObject("look")
        assertEquals(
            """{"tags":{"work":"in"},"assignees":{"none":"out"},"hiddenKinds":["note"]}""",
            key.getJSONObject("filter").toString(),
        )
        assertFalse(look.toJson(keep = true).has("filter"))
        assertNull(look.reset().filter)
        // Nothing chosen: nothing in the key.
        assertEquals("""{"screen":"list","id":"l1"}""", listKey("l1", ListLook(filter = ListFilter())))
    }

    @Test
    fun aTapGoesOffInOutOff() {
        assertEquals(FilterPick.In, FilterPick.cycle(null))
        assertEquals(FilterPick.Out, FilterPick.cycle(FilterPick.In))
        assertNull(FilterPick.cycle(FilterPick.Out))
        assertTrue(ListFilter().withTag("a", FilterPick.In).withTag("a", null).isEmpty)
    }

    // @feature:views.kind-filter
    @Test
    fun focusShowsOnlyOneKindAndAgainAll() {
        val kinds = listOf("task", "note")
        val only = ListFilter().focusKind("note", kinds)
        assertEquals(setOf("task"), only.hiddenKinds)
        assertTrue(only.isOnlyKind("note", kinds))
        assertTrue(only.focusKind("note", kinds).isEmpty)
    }

    @Test
    fun readsTheChipsAsTheCorePublishesThem() {
        val f = ListFilters.parse(
            JSONObject(
                """{"kinds":[{"kind":"task","count":4,"hidden":false},{"kind":"note","count":1,"hidden":true}],""" +
                    """"kindsChip":{"kind":"only","shown":"task"},""" +
                    """"assignees":[{"id":"u1","me":true,"nobody":false,"name":"Ann","avatar":{"picture":null,"color":"blue","letters":"A"},"pick":"in"},""" +
                    """{"id":"none","me":false,"nobody":true,"name":"","avatar":null,"pick":null}],""" +
                    """"assigneesChip":{"first":0,"more":0},""" +
                    """"tags":[{"tag":"home","color":"green","count":2,"pick":null},{"tag":"work","color":"orange","count":3,"pick":"out"}],""" +
                    """"tagsChip":{"first":1,"more":0},"active":true}""",
            ),
        )
        assertEquals(listOf("task", "note"), f.kinds.map { it.kind })
        assertTrue(f.kinds[1].hidden)
        assertEquals(KindsChip.Only("task"), f.kindsChip)
        assertEquals(FilterPick.In, f.assignees[0].pick)
        assertEquals("A", f.assignees[0].avatar?.letters)
        assertTrue(f.assignees[1].nobody)
        assertNull(f.assignees[1].avatar)
        assertEquals(ChipPick(1, 0), f.tagsChip)
        assertEquals(FilterPick.Out, f.tags[1].pick)
        assertTrue(f.active)
        assertEquals(ListFilters(), ListFilters.parse(null))
    }
}
