package com.ensydo.nativeapp.screens.history

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Completed model (screens/completed.rs) as the app reads it. */
@RunWith(RobolectricTestRunner::class)
class CompletedModelTest {
    // @feature:history.completed
    @Test
    fun readsTheDaysTheirRowsAndWhatIsFolded() {
        val m = CompletedModel.parse(
            JSONObject(
                """{"screen":"completed","hasWontdo":true,"more":true,"days":[""" +
                    """{"day":"2026-12-16","days":0,"thisYear":true,"count":2,"rows":[{"id":"t1","title":"Pay","done":true,"listId":"l1","listName":"Home"}]},""" +
                    """{"day":"2025-12-15","days":-366,"thisYear":false,"count":4,"folded":true,"rows":[]}]}""",
            ),
        )
        assertEquals(false, m.wontdo)
        assertEquals(true, m.hasWontdo)
        assertEquals(true, m.more)
        assertEquals(listOf("2026-12-16", "2025-12-15"), m.days.map { it.day })
        assertEquals(listOf(2, 4), m.days.map { it.count })
        assertEquals(listOf(false, true), m.days.map { it.folded })
        assertEquals(listOf(true, false), m.days.map { it.thisYear })
        assertEquals(-366L, m.days[1].days)
        assertEquals("Home", m.days[0].rows.single().listName)
    }

    /** Who a task is assigned to shows as in any list. */
    // @feature:history.completed
    @Test
    fun itsRowsHaveTheirPeople() {
        val m = CompletedModel.parse(
            JSONObject(
                """{"rowPeople":{"u2":{"id":"u2","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"}}},""" +
                    """"days":[{"day":"2026-12-16","rows":[{"id":"t1","title":"Pay","done":true,"listId":"l1","assignee":"u2"}]}]}""",
            ),
        )
        assertEquals("Bob", m.days.single().rows.single().who?.name)
    }

    // @feature:history.completed
    @Test
    fun theKeyCarriesTheTabTheFoldsAndTheLimit() {
        assertEquals("""{"screen":"completed"}""", CompletedViewModel.Look(false).key())
        assertEquals(
            """{"screen":"completed","wontdo":true,"folded":["2026-12-16"],"limit":400}""",
            CompletedViewModel.Look(true, setOf("2026-12-16"), 400).key(),
        )
    }
}
