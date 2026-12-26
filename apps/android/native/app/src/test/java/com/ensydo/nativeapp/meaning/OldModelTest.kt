package com.ensydo.nativeapp.meaning

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.movein.OldData
import com.ensydo.nativeapp.movein.OldDataException
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The old app's copy of search by meaning's model after the switch (rOhEQvBu): other files than
 * this app's model, so nothing of it is taken over; it's only deleted, once per move, so ~124 MB
 * isn't kept for nothing. The page that can delete is asked `dropCache` and nothing else. The old
 * app's page is the test's own ([OldData], as assets/movein/forget.js answers).
 */
@RunWith(RobolectricTestRunner::class)
class OldModelTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    /** The old app's cache `ensydo-model`. */
    private class OldCache : OldData {
        val asked = mutableListOf<String>()
        var dropped = false
        var fail: String? = null

        override suspend fun ask(op: String, q: JSONObject): Any? {
            asked += op
            if (op == fail) throw OldDataException("renderer", lost = true)
            return when (op) {
                "dropCache" -> {
                    assertEquals(OldModel.CACHE, q.getString("cache"))
                    dropped = true
                    null
                }
                else -> throw OldDataException("missing")
            }
        }
    }

    private fun run(old: OldCache) = runBlocking { OldModel.run(app) { use -> use(old) } }

    @Before
    fun moved() {
        MoveGate.forget()
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
        File(app.filesDir, "native").mkdirs()
        File(app.filesDir, "native/snapshot.json").writeText("{}")
        MoveGate.settle(app)
    }

    @After
    fun after() {
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    // The old copy goes, once, and the page that can delete is asked nothing else.
    // @feature:search.by-meaning
    @Test
    fun theOldCopyOnlyGoesOnce() {
        val old = OldCache()
        assertTrue(OldModel.due(app))
        assertTrue(run(old))
        assertEquals(listOf("dropCache"), old.asked)
        assertTrue(old.dropped)
        assertFalse(OldModel.due(app))
        // Done: not again.
        val again = OldCache()
        assertTrue(run(again))
        assertEquals(emptyList<String>(), again.asked)
    }

    // The page gone midway: nothing is noted, the old copy stays, and it's tried again later.
    // @feature:search.by-meaning
    @Test
    fun aPageThatGoesLeavesItForLater() {
        val old = OldCache().apply { fail = "dropCache" }
        assertFalse(run(old))
        assertTrue(OldModel.due(app))
    }

    // Somebody went back to the old app and came back: its cache may hold the model again.
    // @feature:search.by-meaning
    @Test
    fun theOldAppRanAgainSoItsCopyIsSeenToAgain() {
        assertTrue(run(OldCache()))
        assertFalse(OldModel.due(app))
        File(app.filesDir, "native/snapshot.json").apply { writeText("{\"again\":true}"); setLastModified(lastModified() + 5_000) }
        assertTrue(OldModel.due(app))
    }

    // An app that never took the old one's place has no old copy, and its own WebView's folder is its own.
    // @feature:search.by-meaning
    @Test
    fun withoutAnOldAppNothingIsAsked() {
        MoveGate.successor = { false }
        val old = OldCache()
        assertTrue(run(old))
        assertEquals(emptyList<String>(), old.asked)
    }
}
