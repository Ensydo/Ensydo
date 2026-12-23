package com.ensydo.nativeapp.screens.list

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ListLookTest {
    @Test
    fun anEmptyLookIsLeftOutOfTheKey() {
        assertEquals("""{"screen":"list","id":"l1"}""", listKey("l1", ListLook()))
    }

    @Test
    fun theLookTravelsInTheKeyAsTheCoreReadsIt() {
        val key = JSONObject(listKey("l1", ListLook(ViewConfig("due", "title", "desc"), showDone = true, doneSection = false)))
        assertEquals("l1", key.getString("id"))
        val look = key.getJSONObject("look")
        assertEquals("due", look.getJSONObject("view").getString("group"))
        assertEquals("title", look.getJSONObject("view").getString("sort"))
        assertEquals("desc", look.getJSONObject("view").getString("dir"))
        assertTrue(look.getBoolean("showDone"))
        assertFalse(look.getBoolean("doneSection"))
        // Unset parts are not written, so the core falls back as the web does.
        assertFalse(look.has("defaultView"))
    }

    @Test
    fun theCompletedChipGoesRoundOffInlineSection() {
        assertEquals(DoneMode.Inline, DoneMode.Off.next())
        assertEquals(DoneMode.Section, DoneMode.Inline.next())
        assertEquals(DoneMode.Off, DoneMode.Section.next())
        assertEquals(DoneMode.Section, DoneMode.of("section"))
        assertEquals(DoneMode.Off, DoneMode.of(null))
    }

    @Test
    fun theChipWritesShowDoneAndDoneSection() {
        assertEquals(ListLook(showDone = true, doneSection = false), ListLook().withDoneMode(DoneMode.Inline))
        assertEquals(ListLook(showDone = true, doneSection = true), ListLook().withDoneMode(DoneMode.Section))
        // Off leaves doneSection as it was.
        val section = ListLook().withDoneMode(DoneMode.Section)
        assertEquals(ListLook(showDone = false, doneSection = true), section.withDoneMode(DoneMode.Off))
    }

    @Test
    fun resetHidesCompletedTasksAndKeepsTheViewOptions() {
        val look = ListLook(ViewConfig("none", "manual", "asc"), true, true).reset()
        assertEquals(false, look.showDone)
        assertEquals(ViewConfig("none", "manual", "asc"), look.view)
    }

    @Test
    fun aLookSurvivesTheDevicesJson() {
        val look = ListLook(ViewConfig("priority", "priority", "asc"), true, true)
        assertEquals(look, ListLook.fromJson(JSONObject(look.toJson().toString())))
        assertEquals(ListLook(), ListLook.fromJson(JSONObject("{}")))
        assertNull(ViewConfig.fromJson(JSONObject("""{"group":"section"}""")))
    }

    @Test
    fun aViewTheCoreCouldNotReadIsDropped() {
        assertNull(ViewConfig.fromJson(JSONObject("""{"group":"bogus","sort":"manual","dir":"asc"}""")))
        assertNull(ViewConfig.fromJson(JSONObject("""{"group":"section","sort":"manual","dir":"up"}""")))
        assertEquals(ListLook(showDone = true), ListLook.fromJson(JSONObject("""{"view":{"group":"x","sort":"y","dir":"z"},"showDone":true}""")))
    }

    @Test
    fun theDoneModeFollowsTheLook() {
        assertEquals(DoneMode.Off, ListLook().doneMode)
        assertEquals(DoneMode.Inline, ListLook(showDone = true).doneMode)
        assertEquals(DoneMode.Section, ListLook(showDone = true, doneSection = true).doneMode)
        assertEquals(DoneMode.Off, ListLook(showDone = false, doneSection = true).doneMode)
    }

    // @feature:views.options
    @Test
    fun titleLinesDescriptionAndCardsRoundTripAndAreLeftOutWhileUnset() {
        val v = ViewConfig("section", "manual", "asc", lines = 0, notes = true, cards = false, card = listOf("date", "counts"))
        assertEquals(v, ViewConfig.fromJson(JSONObject(v.toJson().toString())))
        val bare = ViewConfig("section", "manual", "asc").toJson()
        assertFalse(bare.has("lines"))
        assertFalse(bare.has("notes"))
        assertFalse(bare.has("cards"))
        assertFalse(bare.has("card"))
        // Of a shape the core doesn't know: unset, as the core reads it.
        assertEquals(
            ViewConfig("section", "manual", "asc"),
            ViewConfig.fromJson(JSONObject("""{"group":"section","sort":"manual","dir":"asc","lines":"two","notes":1,"cards":"maybe","card":"date"}""")),
        )
    }

    // @feature:views.options
    @Test
    fun aBoardsCompletedColumnChosenOnTheWebSurvivesAChoiceMadeHere() {
        val record = ViewConfig.fromJson(JSONObject("""{"group":"section","sort":"manual","dir":"asc","done":"hidden"}"""))!!
        assertEquals("hidden", record.done)
        assertEquals("hidden", record.copy(sort = "title").toJson().getString("done"))
        assertFalse(ViewConfig("section", "manual", "asc").toJson().has("done"))
    }

    // @feature:views.options
    @Test
    fun theDevicesDefaultsTravelInTheKeyAsDefaultView() {
        val defaults = ViewConfig("due", "due", "asc", lines = 3)
        val look = JSONObject(listKey("l1", ListLook(defaultView = defaults))).getJSONObject("look")
        assertEquals(defaults, ViewConfig.fromJson(look.getJSONObject("defaultView")))
        assertFalse(look.has("view"))
        assertEquals(ListLook(defaultView = defaults), ListLook.fromJson(look))
    }

    // @feature:views.options
    @Test
    fun todaysOverduePlaceRoundTripsAndIsLeftOutWhileUnset() {
        val bottom = ViewConfig("list", "due", "asc", overdue = "bottom")
        assertEquals(bottom, ViewConfig.fromJson(JSONObject(bottom.toJson().toString())))
        assertEquals("top", ViewConfig.fromJson(JSONObject("""{"group":"list","sort":"due","dir":"asc","overdue":"top"}"""))!!.overdue)
        // Unset (under the routines) isn't written; a place the core doesn't know reads as unset.
        assertFalse(ViewConfig("list", "due", "asc").toJson().has("overdue"))
        assertNull(ViewConfig.fromJson(JSONObject("""{"group":"list","sort":"due","dir":"asc","overdue":"middle"}"""))!!.overdue)
    }

    // @feature:notes.notebook
    @Test
    fun aNotebookIsAListSortedByLastChangeAndLeavingItGivesTheViewBack() {
        val mine = ListLook(ViewConfig("section", "manual", "asc"), layout = "list")
        val book = mine.withPreset("notebook")
        assertEquals(true, book.notebook)
        assertEquals("list", book.layout)
        assertEquals(NOTEBOOK_VIEW, book.view)
        // Kept on the device as the core reads it.
        assertTrue(book.toJson().getBoolean("notebook"))
        assertEquals(book, ListLook.fromJson(JSONObject(book.toJson().toString())))
        // Back to a board: the list's own View options again.
        val board = book.withPreset("board")
        assertNull(board.notebook)
        assertEquals("board", board.layout)
        assertNull(board.view)
        // A list that wasn't one keeps its View options.
        assertEquals(mine.view, mine.withPreset("board").view)
    }

    // @feature:board.cards
    @Test
    fun aDetailOfTheCardsTurnedOffLeavesTheOthersOn() {
        val v = ViewConfig("section", "manual", "asc")
        assertTrue(v.shows("tags"))
        val off = v.toggled("tags")
        assertEquals(listOf("date", "people", "counts"), off.card)
        assertFalse(off.shows("tags"))
        // On again, in the core's order; none at all is a choice too.
        assertEquals(ViewConfig.CARD_PARTS, off.toggled("tags").card)
        assertEquals(emptyList<String>(), ViewConfig.fromJson(v.copy(card = emptyList()).toJson())?.card)
        assertFalse(v.copy(card = emptyList()).shows("date"))
    }
}
