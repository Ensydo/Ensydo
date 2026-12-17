package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Inbox
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Browse model (screens/browse.rs) as the app reads it; org.json is Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class BrowseModelTest {
    private val json = JSONObject(
        """{"inbox":{"id":"in","name":"Inbox","count":{"late":2,"today":1},"icon":{"kind":"lucide","name":"inbox"}},"smart":[{"view":"today","count":{"late":1,"today":3}},{"view":"upcoming","count":{"late":0,"today":0}}],"filters":[],"headings":true,""" +
            """"areas":[{"id":"w","name":"Work","shared":false,"lists":[{"id":"a","name":"Garden › Beds","count":{"late":0,"today":0},"icon":{"kind":"emoji","emoji":"🌱"},"color":"green"}]},""" +
            """{"id":null,"name":null,"shared":true,"lists":[{"id":"s","name":"Groceries","count":{"late":1,"today":0}}]}]}""",
    )

    @Test
    fun readsTheInboxAndTheAreasLists() {
        val b = BrowseModel.parse(json)!!
        assertEquals(BrowsePlace("in", "Inbox", 2, 1, ListGlyph.Lucide(LucidePaths.Inbox)), b.inbox)
        assertEquals(BrowsePlace("a", "Garden › Beds", 0, 0, ListGlyph.Emoji("🌱"), "green"), b.areas[0].lists.single())
        assertEquals(listOf("Work", null), b.areas.map { it.name })
        assertEquals(listOf(false, true), b.areas.map { it.shared })
        assertEquals(BrowsePlace("s", "Groceries", 1, 0), b.areas[1].lists.single())
        assertEquals(true, b.headings)
    }

    // @feature:views.sidebar
    @Test
    fun readsTheSmartViewsWithTheirNumbersInTheCoresOrder() {
        val b = BrowseModel.parse(json)!!
        assertEquals(listOf(BrowseSmart("today", 1, 3), BrowseSmart("upcoming", 0, 0)), b.smart)
    }

    @Test
    fun namesAListByItsId() {
        val b = BrowseModel.parse(json)!!
        assertEquals("Inbox", b.name("in"))
        assertEquals("Garden › Beds", b.name("a"))
        assertNull(b.name("gone"))
        assertNull(b.name(null))
    }

    // @feature:lists.progress
    @Test
    fun readsTheListsProgressAndTheSidebarSwitches() {
        val b = BrowseModel.parse(
            JSONObject(
                """{"inbox":{"id":"in","name":"Inbox","count":{"late":0,"today":0}},"smart":[],"filters":[],"headings":false,"showCounts":false,"showProgress":true,""" +
                    """"areas":[{"id":null,"name":null,"shared":false,"lists":[{"id":"a","name":"A","count":{"late":0,"today":0},"progress":{"thousandths":500,"percent":50,"full":false}},""" +
                    """{"id":"b","name":"B","count":{"late":0,"today":0},"progress":{"thousandths":1000,"percent":100,"full":true}}]}]}""",
            ),
        )!!
        assertNull(b.inbox?.progress)
        assertEquals(listOf(ListProgress(500, 50, false), ListProgress(1000, 100, true)), b.areas.single().lists.map { it.progress })
        assertEquals(false, b.showCounts)
        assertEquals(true, b.showProgress)
        // Without the fields: counts on, no pies, as the settings' defaults.
        val old = BrowseModel.parse(json)!!
        assertEquals(true, old.showCounts)
        assertEquals(false, old.showProgress)
        assertNull(old.areas[0].lists.single().progress)
    }

    @Test
    fun theCoresLoadingIsNoModel() {
        assertNull(BrowseModel.parse(JSONObject("""{"screen":"loading"}""")))
    }
}
