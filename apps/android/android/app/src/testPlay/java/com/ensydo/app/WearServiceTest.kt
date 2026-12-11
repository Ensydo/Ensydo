package com.ensydo.app

import com.google.android.gms.wearable.MessageEvent
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class WearServiceTest : AppTest() {

    private fun event(path: String, body: String) = object : MessageEvent {
        override fun getRequestId() = 1
        override fun getPath() = path
        override fun getData() = body.toByteArray()
        override fun getSourceNodeId() = "watch"
    }

    @Test
    fun theWatchesMessagesGoIntoTheQueue() {
        val s = Robolectric.setupService(WearService::class.java)
        s.onMessageReceived(event(WatchView.PATH_ADD, JSONObject().put("qid", "w").put("title", "Call mum").toString()))
        assertEquals(listOf("Call mum"), queued().map { it.getString("title") })
    }

    @Test
    fun withoutPlayServicesNothingIsPutAndNothingBreaks() {
        // Robolectric has no Play services: refresh (and so Wear.publish) must still go through.
        snapshot("lists" to org.json.JSONArray())
        Wear.publish(c, force = true)
        assertEquals(null, Store.prefs(c).getString("watchViewSent", null))
    }

    @Test
    fun onlyAHashOfTheSentViewIsKeptNotItsTitles() {
        val prefs = Store.prefs(c)
        val view = JSONObject().put("lists", org.json.JSONArray().put(JSONObject().put("name", "Groceries")))
            .put("tasks", org.json.JSONArray().put(JSONObject().put("title", "Call mum"))).toString()
        Wear.remember(prefs, view)
        val kept = prefs.getString("watchViewSent", null)!!
        assertFalse(kept.contains("Call mum"))
        assertFalse(kept.contains("Groceries"))
        assertTrue(Regex("[0-9a-f]{64}").matches(kept))
        assertTrue(Wear.unchanged(prefs, view))
        assertFalse(Wear.unchanged(prefs, view.replace("Call mum", "Call dad")))
    }

    @Test
    fun aViewKeptInPlainTextByAnOlderBuildIsDropped() {
        val plain = JSONObject().put("tasks", org.json.JSONArray().put(JSONObject().put("title", "Call mum"))).toString()
        Store.prefs(c).edit().putString("watchViewSent", plain).commit()
        Wear.publish(c)
        assertEquals(null, Store.prefs(c).getString("watchViewSent", null))
        // A hash stays: it is what tells an unchanged view.
        Wear.remember(Store.prefs(c), plain)
        Wear.publish(c)
        assertEquals(Wear.digest(plain), Store.prefs(c).getString("watchViewSent", null))
    }
}
