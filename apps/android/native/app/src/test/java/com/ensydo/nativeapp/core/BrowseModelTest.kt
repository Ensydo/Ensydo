package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListIcons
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
            """{"id":null,"name":null,"shared":true,"lists":[{"id":"s","name":"Groceries","count":{"late":1,"today":0},"reach":"others"}]}]}""",
    )

    // What each drop asks first, by area (the core's `asks`; null: no area): share it, or whether it stays shared.
    // @feature:areas.share-confirm
    @Test
    fun readsWhatADropAsksFirst() {
        val b = BrowseModel.parse(
            JSONObject(
                """{"inbox":null,"smart":[],"filters":[],"headings":true,"areas":[{"id":"c","name":"Club","shared":false,"lists":""" +
                    """[{"id":"x","name":"Chess","count":{"late":0,"today":0},"asks":[{"area":"f","ask":{"kind":"share"}},""" +
                    """{"area":null,"ask":{"kind":"unshare","area":"Club"}}]}]}]}""",
            ),
        )!!
        val x = b.areas.single().lists.single()
        assertEquals(mapOf("f" to ShareAsk.Share, null to ShareAsk.Unshare("Club")), x.asks)
    }

    // The account button's circle: the user's profile's letters and colour, none before the profile is here.
    // @feature:account.profile
    @Test
    fun readsTheUsersOwnCircle() {
        assertNull(BrowseModel.parse(json)!!.me)
        val withMe = JSONObject(json.toString()).put("me", JSONObject("""{"picture":null,"color":"teal","letters":"AL"}"""))
        val me = BrowseModel.parse(withMe)!!.me!!
        assertEquals(listOf("AL", "teal", true), listOf(me.letters, me.color, me.you))
        assertNull(me.picture)
    }

    // What the account button calls the user: as the core says it, nothing without an account.
    // @feature:account.profile
    @Test
    fun readsTheUsersOwnName() {
        assertNull(BrowseModel.parse(json)!!.meName)
        assertEquals("Ada Lovelace", BrowseModel.parse(JSONObject(json.toString()).put("meName", "Ada Lovelace"))!!.meName)
    }

    @Test
    fun readsTheInboxAndTheAreasLists() {
        val b = BrowseModel.parse(json)!!
        assertEquals(BrowsePlace("in", "Inbox", 2, 1, ListGlyph.Lucide(LucidePaths.Inbox)), b.inbox)
        assertEquals(BrowsePlace("a", "Garden › Beds", 0, 0, ListGlyph.Emoji("🌱"), "green"), b.areas[0].lists.single())
        assertEquals(listOf("Work", null), b.areas.map { it.name })
        assertEquals(listOf(false, true), b.areas.map { it.shared })
        assertEquals(BrowsePlace("s", "Groceries", 1, 0, reach = Reach.Others), b.areas[1].lists.single())
        assertEquals(true, b.headings)
    }

    // Edit list's switch starts from the core's `marked`.
    // @feature:lists.color-on-tasks
    @Test
    fun readsWhetherAListsTasksShowItsColour() {
        val o = JSONObject("""{"inbox":null,"areas":[{"id":null,"name":null,"lists":[{"id":"a","name":"A","count":{"late":0,"today":0},"icon":{"kind":"lucide","name":"list"},"color":"red","marked":true},{"id":"b","name":"B","count":{"late":0,"today":0},"icon":{"kind":"lucide","name":"list"},"color":null}]}],"headings":false}""")
        assertEquals(listOf(true, false), BrowseModel.parse(o)!!.areas[0].lists.map { it.marked })
    }

    // @feature:views.sidebar
    @Test
    fun readsTheSmartViewsWithTheirNumbersInTheCoresOrder() {
        val b = BrowseModel.parse(json)!!
        assertEquals(listOf(BrowseSmart("today", 1, 3), BrowseSmart("upcoming", 0, 0)), b.smart)
    }

    // Where Arrange may drag each list: the core's `reach`, the user's own when it's left out.
    // @feature:views.phone-arrange
    @Test
    fun readsWhereEachListMayBeDragged() {
        val b = BrowseModel.parse(json)!!
        assertEquals(listOf(Reach.Own, Reach.Others), b.areas.map { it.lists.single().reach })
    }

    @Test
    fun namesAListByItsId() {
        val b = BrowseModel.parse(json)!!
        assertEquals("Inbox", b.name("in"))
        assertEquals("Garden › Beds", b.name("a"))
        assertNull(b.name("gone"))
        assertNull(b.name(null))
    }

    // @feature:areas.manage
    @Test
    fun readsAnAreasLooksItsListsInsideAndWhetherItsTheUsers() {
        val b = BrowseModel.parse(
            JSONObject(
                """{"inbox":null,"headings":true,"areas":[{"id":"h","name":"Home","shared":false,"iconStored":"lucide:house","color":"teal","icon":{"kind":"lucide","name":"house"},"mine":true,"movable":{"at":1,"last":true},""" +
                    """"inside":["Garden","Beds"],"lists":[{"id":"g","name":"Garden","count":{"late":0,"today":0}}]},""" +
                    """{"id":"j","name":"Job","shared":false,"lists":[]}]}""",
            ),
        )!!
        assertEquals(
            BrowseArea(
                "h", "Home", false, b.areas[0].lists, "lucide:house", "teal", listOf("Garden", "Beds"), mine = true, movable = Movable(1, last = true),
                // Its icon for its heading (3KkysFsI: areas showed none).
                icon = ListGlyph.Lucide(ListIcons.byName.getValue("house")),
            ),
            b.areas[0],
        )
        assertEquals(false, b.areas[0].movable!!.first)
        assertEquals(BrowseArea("j", "Job", false, emptyList()), b.areas[1])
    }

    @Test
    fun theCoresLoadingIsNoModel() {
        assertNull(BrowseModel.parse(JSONObject("""{"screen":"loading"}""")))
    }
}
