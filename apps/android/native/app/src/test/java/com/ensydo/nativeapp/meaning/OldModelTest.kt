package com.ensydo.nativeapp.meaning

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.movein.OldData
import com.ensydo.nativeapp.movein.OldDataException
import com.ensydo.nativeapp.screens.RealCore
import java.io.File
import java.util.Base64
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.meaningDownloads

/**
 * The old app's copy of search by meaning's model after the switch (rOhEQvBu): taken over only
 * where the core says each file is the model's (size and SHA-256 over the whole file), then
 * deleted, so ~124 MB isn't kept twice; only deleted on a phone low on memory. The old app's
 * page is the test's own ([OldData], as assets/movein/page.js and forget.js answer); the core is
 * the Rust one on the JVM (`-PrustLib`).
 */
@RunWith(RobolectricTestRunner::class)
class OldModelTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val dir get() = MeaningFiles.modelsDir(app)

    /** The old app's cache `ensydo-model`: key → bytes. */
    private class OldCache(val files: MutableMap<String, ByteArray>) : OldData {
        val asked = mutableListOf<String>()
        var dropped = false
        var fail: String? = null

        override suspend fun ask(op: String, q: JSONObject): Any? {
            asked += op
            if (op == fail) throw OldDataException("renderer", lost = true)
            return when (op) {
                "cached" -> if (dropped) null else files[q.getString("key")]?.size
                "cachedPart" -> {
                    val b = files.getValue(q.getString("key"))
                    val from = q.getLong("from").toInt()
                    Base64.getEncoder().encodeToString(b.copyOfRange(from, minOf(b.size, from + PART)))
                }
                "dropCache" -> {
                    assertEquals(OldModel.CACHE, q.getString("cache"))
                    dropped = true
                    files.clear()
                    null
                }
                else -> throw OldDataException("missing")
            }
        }
    }

    private fun run(old: OldCache, take: Boolean) = runBlocking { OldModel.run(app, dir, take) { use -> use(old) } }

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

    // A phone low on memory takes nothing; the old copy goes, once.
    // @feature:search.by-meaning
    @Test
    fun onAPhoneLowOnMemoryTheOldCopyOnlyGoes() {
        val old = OldCache(mutableMapOf(OldModel.keyOf("a".repeat(64)) to ByteArray(10)))
        assertTrue(OldModel.due(app))
        assertTrue(run(old, take = false))
        assertEquals(listOf("dropCache"), old.asked)
        assertTrue(old.dropped)
        assertFalse(OldModel.due(app))
        // Done: not again.
        val again = OldCache(mutableMapOf())
        assertTrue(run(again, take = false))
        assertEquals(emptyList<String>(), again.asked)
    }

    // A file in the old cache that isn't the model's, though its size is: the core refuses it, nothing
    // is kept or left half, and the old copy goes all the same (the model downloads as usual).
    // @feature:search.by-meaning
    @Test
    fun aFileThatIsNotTheModelsIsNotTakenOver() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val missing = meaningDownloads(dir.path, "")
        val tokenizer = missing.first { it.size.toLong() < 50_000_000 }
        val fake = ByteArray(tokenizer.size.toInt()) { (it % 7).toByte() }
        val old = OldCache(mutableMapOf(OldModel.keyOf(tokenizer.sha256) to fake))
        assertTrue(run(old, take = true))
        assertTrue("read in parts", old.asked.count { it == "cachedPart" } > 1)
        assertTrue(old.dropped)
        assertEquals(emptyList<String>(), dir.list().orEmpty().toList())
        assertEquals(missing, meaningDownloads(dir.path, ""))
    }

    // The page gone midway: nothing is noted, the old copy stays, and it's tried again later.
    // @feature:search.by-meaning
    @Test
    fun aPageThatGoesLeavesItForLater() {
        val old = OldCache(mutableMapOf()).apply { fail = "dropCache" }
        assertFalse(run(old, take = false))
        assertTrue(OldModel.due(app))
    }

    // Somebody went back to the old app and came back: its cache may hold the model again.
    // @feature:search.by-meaning
    @Test
    fun theOldAppRanAgainSoItsCopyIsSeenToAgain() {
        assertTrue(run(OldCache(mutableMapOf()), take = false))
        assertFalse(OldModel.due(app))
        File(app.filesDir, "native/snapshot.json").apply { writeText("{\"again\":true}"); setLastModified(lastModified() + 5_000) }
        assertTrue(OldModel.due(app))
    }

    // An app that never took the old one's place has no old copy, and its own WebView's folder is its own.
    // @feature:search.by-meaning
    @Test
    fun withoutAnOldAppNothingIsAsked() {
        MoveGate.successor = { false }
        val old = OldCache(mutableMapOf())
        assertTrue(run(old, take = true))
        assertEquals(emptyList<String>(), old.asked)
    }

    private companion object {
        /** page.js's PART. */
        const val PART = 3 shl 18
    }
}
