package com.ensydo.nativeapp.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** org.json is Android's: Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class ScreenHubTest {
    @Test
    fun keysMatchAsJsonWhateverTheirFieldOrder() {
        assertEquals(
            ScreenHub.canonical(JSONObject("""{"screen":"list","id":"a","look":{"showDone":true,"view":{"sort":"due","group":"section"}}}""")),
            ScreenHub.canonical(JSONObject("""{"id":"a","look":{"view":{"group":"section","sort":"due"},"showDone":true},"screen":"list"}""")),
        )
    }

    @Test
    fun aChangeReachesTheWatchersOfThatKeyOnly() {
        val hub = ScreenHub()
        var today = 0
        var list = 0
        hub.watch("""{"screen":"today"}""") { today++ }
        val listWatch = hub.watch("""{"screen":"list","id":"a"}""") { list++ }
        hub.changed(JSONArray("""[{"id":"a","screen":"list"}]"""))
        assertEquals(0, today)
        assertEquals(1, list)
        listWatch.close()
        hub.changed(JSONArray("""[{"screen":"list","id":"a"},{"screen":"today"}]"""))
        assertEquals(1, today)
        assertEquals(1, list)
    }

    @Test
    fun theCoreClosingTellsTheWatchersSoTheyDropTheLastAccountsModel() {
        val hub = ScreenHub()
        var today = 0
        hub.watch("""{"screen":"today"}""") { today++ }
        hub.attach(null)
        assertEquals(1, today)
    }
}
