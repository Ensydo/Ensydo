package com.ensydo.app

import java.util.concurrent.CountDownLatch
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What the background page can call (window.EnsydoNative) and the files it's served. */
@RunWith(RobolectricTestRunner::class)
class BackgroundRunnerTest : AppTest() {

    @Test
    fun mimeTypes() {
        assertEquals("text/javascript", BackgroundRunner.Files.mime("/_app/x.mjs"))
        assertEquals("application/wasm", BackgroundRunner.Files.mime("/a.WASM"))
        assertEquals("application/json", BackgroundRunner.Files.mime("/manifest.webmanifest"))
        assertEquals("text/html", BackgroundRunner.Files.mime("/index.html"))
        assertEquals("application/octet-stream", BackgroundRunner.Files.mime("/noext"))
    }

    @Test
    fun theBridgeAppliesTheQueueAndFinishes() {
        val finished = CountDownLatch(1)
        val bridge = BackgroundRunner.Bridge(c, finished, System.currentTimeMillis() - 500)
        Store.enqueue(c, Store.entry("done", "a").put("qid", "q1"))
        assertEquals("q1", JSONArray(bridge.queue()).getJSONObject(0).getString("qid"))
        bridge.ack("[\"q1\"]")
        assertEquals("[]", bridge.queue())

        bridge.setSnapshot(JSONObject().put("today", JSONArray()).toString())
        assertEquals(true, Store.snapshot(c).has("today"))
        bridge.setSnapshot("not json")
        assertEquals(true, Store.snapshot(c).has("today"))

        bridge.finish("ok")
        assertEquals(0, finished.count)
        val last = JSONObject(Store.prefs(c).getString("lastRun", null)!!)
        assertEquals("ok", last.getString("result"))
        assertEquals(true, last.getLong("ms") >= 500)
    }

    /** v5HB8aXi: a live update's folder that an older APK left in Capacitor's prefs is never served. */
    @Test
    fun servesOnlyTheApksOwnFiles() {
        val stale = java.io.File(c.filesDir, "versions/old").apply { mkdirs() }
        java.io.File(stale, "index.html").writeText("stale live update")
        c.getSharedPreferences("CapWebViewSettings", android.content.Context.MODE_PRIVATE).edit()
            .putString("serverBasePath", stale.path).commit()
        val served = BackgroundRunner.Files(c).open("/index.html")?.use { it.readBytes().decodeToString() }
        // The APK's own index.html (unit-tests.sh stubs one when there's no web build).
        assertNotNull(served)
        assertTrue(served!!.contains("<html", ignoreCase = true))
        assertNotEquals("stale live update", served)
        assertNull(BackgroundRunner.Files(c).open("/../versions/old/index.html"))
    }
}
