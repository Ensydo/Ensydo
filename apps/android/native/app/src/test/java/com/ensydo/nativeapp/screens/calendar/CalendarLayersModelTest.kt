package com.ensydo.nativeapp.screens.calendar

import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.lucideGlyph
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * What the calendar shows as the core sends it (src/test/resources/calendar-layers.json, the
 * shape of crates/ensydo-core/src/screens/calendar_layers.rs): parsed as it is, the changes kept
 * to be sent back verbatim.
 */
// @feature:calendar.layers
@RunWith(RobolectricTestRunner::class)
class CalendarLayersModelTest {
    private val text = javaClass.getResource("/calendar-layers.json")!!.readText()
    private val model = CalendarLayersModel.parse(JSONObject(text))

    @Test
    fun theGroupsAndTheirRowsAreAsSent() {
        assertEquals(listOf("lists", "habits", "calendars"), model.groups.map { it.id })
        assertEquals(2, model.hidden)
        val lists = model.groups[0]
        val inbox = lists.rows[0]
        assertNull(inbox.name)
        assertTrue((inbox.mark as LayerMark.List).inbox)
        assertFalse((lists.rows[3].mark as LayerMark.List).inbox)
        assertEquals(LayerMark.Deadlines, lists.rows[1].mark)
        // An area's heading comes with its icon and colour (Personal has the default icon, none).
        assertEquals(LayerMark.Area(false, lucideGlyph("list")), lists.rows[2].mark)
        assertEquals(LayerMark.Area(false, lucideGlyph("briefcase"), "blue"), lists.rows.single { it.key == "area:workarea" }.mark)
        assertNull("an area has no only", lists.rows[2].only)
        assertTrue(lists.rows[3].nested)
        assertEquals(LayerMark.Calendar("green"), model.groups[2].rows[1].mark)
        assertEquals(LayerMark.Routine("emoji:📚", "violet"), model.groups[1].rows[0].mark)
        assertEquals(LayerMark.Routine("lucide:target", "blue"), model.groups[1].rows[1].mark)
        // The core decides which groups have a heading and an eye.
        assertEquals(listOf(false, true, true), model.groups.map { it.heading })
        assertNull("the lists have no eye", lists.eye)
        assertFalse(model.groups[2].allHidden)
        assertEquals(LayerChanges(emptyList(), listOf("calendar:home", "calendar:holidays")), model.groups[2].eye)
    }

    @Test
    fun theChangesGoBackAsTheCoreGaveThem() {
        val work = model.groups[0].rows.single { it.key == "list:work" }
        assertFalse(work.shown)
        assertEquals(LayerChanges(listOf("list:work"), emptyList()), work.toggle)
        assertEquals(
            """{"show":["list:u1","list:house","list:garden","list:work","deadlines","habit:read","habit:run","calendar:home","calendar:holidays"],"hide":[]}""",
            model.showEverything.toJson().toString(),
        )
        assertEquals(model.showEverything.show, model.hideEverything.hide)
        assertEquals(listOf("list:u1", "list:house", "list:garden", "list:work", "deadlines"), model.groups[0].hideAll.hide)
    }

    @Test
    fun whenTheCalendarsWereUpdatedAndWhichFailed() {
        assertEquals(CalendarFeeds(false, null, emptyList()), model.feeds)
        val json = JSONObject(text)
        json.getJSONObject("feeds").put("updatedAgo", JSONObject().put("count", 2).put("unit", "hour")).put("failed", JSONArray(listOf("Holidays", "Work")))
        assertEquals(CalendarFeeds(false, Ago(2, Ago.Unit.Hour), listOf("Holidays", "Work")), CalendarLayersModel.parse(json).feeds)
        assertNull(CalendarLayersModel.parse(json.put("feeds", JSONObject.NULL)).feeds)
    }

    @Test(expected = JSONException::class)
    fun aMarkThisAppDoesntKnowFailsTheParse() {
        CalendarLayersModel.parse(JSONObject(text.replace("\"kind\": \"deadlines\"", "\"kind\": \"weather\"")))
    }
}
