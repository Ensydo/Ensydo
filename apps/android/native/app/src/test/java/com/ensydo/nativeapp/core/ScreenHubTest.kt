package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.screens.onboarding.StartDevice
import com.ensydo.nativeapp.screens.tags.TagSheetModel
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

    /** The core names a key with every field it has: Get started never showed, the tag sheet stayed as it opened (4dqBWOL5). */
    @Test
    fun aKeyMatchesWhenTheCoreWritesOutTheFieldsItLeftAtNothing() {
        val hub = ScreenHub()
        var start = 0
        var tags = 0
        hub.watch(StartDevice(local = false, ready = true, notificationsOn = true).key()) { start++ }
        hub.watch(TagSheetModel.key(listOf("a"), "", null, many = false)) { tags++ }
        val full = """"desktop":false,"extension":false,"mobile":null,"notifications":true,"sync":false,"offers":["showcase","reminders","date","devices","backup","import"],""" +
            """"ready":true,"blocked":false,"homeScreen":false,"backups":false,"laterAt":null,"netShown":false,"since":null,"firstSession":false"""
        hub.changed(JSONArray("""[{"screen":"start","local":false,"native":true,"notificationsOn":true,$full}]"""))
        assertEquals(1, start)
        hub.changed(JSONArray("""[{"screen":"tagPicker","ids":["a"],"query":"","first":null,"many":false,"draft":null}]"""))
        assertEquals(1, tags)
        // Another device's facts are another key.
        hub.changed(JSONArray("""[{"screen":"start","local":false,"native":true,"notificationsOn":false,$full}]"""))
        assertEquals(1, start)
        assertEquals(1, tags)
    }

    /** The feedback's screenshot greys these out, whatever they say. */
    // @feature:feedback.screenshot-take
    @Test
    fun everyTextOfAModelIsFound() {
        val model = JSONObject("""{"name":"Travel ","count":3,"note":null,"groups":[{"tasks":[{"title":"Home","tags":["Work"]}]}]}""")
        assertEquals(setOf("Travel", "Home", "Work"), ScreenHub.texts(model))
        // No core: nothing to find.
        assertEquals(emptySet<String>(), ScreenHub().words())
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
