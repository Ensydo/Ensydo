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
}
