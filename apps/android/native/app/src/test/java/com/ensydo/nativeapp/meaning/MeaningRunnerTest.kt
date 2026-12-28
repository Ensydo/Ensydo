package com.ensydo.nativeapp.meaning

import android.app.Application
import android.content.ComponentCallbacks2
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkInfo
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.CoreReaders
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.screens.RealCore
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.withLock
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.Meaning
import uniffi.ensydo_core_uniffi.newStorageKey

/**
 * When search by meaning loads and what stops it (rOhEQvBu): never before its delay, never after
 * a close, never while it's off or on a phone low on memory, never with a key it made itself, and
 * no indexing for a while once the system asks for memory back. Real time: what has to happen is
 * waited for ([until]), however slow the machine; only what must not happen gets a short wait. The
 * index itself is the Rust core's on the JVM where a test needs one (`-PrustLib`).
 */
@RunWith(RobolectricTestRunner::class)
class MeaningRunnerTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val fast = MeaningTiming(start = 100, settle = 30, idle = 60_000, pause = 400)
    private val local = Session("", "", "p1", "", local = true)
    private val runners = mutableListOf<MeaningRunner>()

    @After
    fun closeAll() = runners.forEach { it.close() }

    private class Downloads : MeaningDownloads {
        val asked = CopyOnWriteArrayList<String>()

        override fun watch(scope: CoroutineScope, seen: (WorkInfo?) -> Unit) = seen(null)

        override fun auto(server: String) {
            asked += "auto"
        }

        override fun now(server: String) {
            asked += "now"
        }

        override fun cancel() {
            asked += "cancel"
        }

        override fun oldModel() {
            asked += "old"
        }
    }

    /** When each index round ran (each reads the core; `System.nanoTime`); answers none. */
    private class Reads : CoreReaders {
        val at = CopyOnWriteArrayList<Long>()

        override fun <T> reading(what: String, failed: String, call: (Core) -> T): T? {
            at += System.nanoTime()
            return null
        }
    }

    private val db by lazy { File(app.noBackupFilesDir, "ensydo.db") }
    private val index get() = MeaningFiles.indexOf(db)
    private val models get() = MeaningFiles.modelsDir(app)

    private fun realOpen(): Meaning = rust { Meaning.open(index.path, rust { newStorageKey(DeviceKeys.random32()) }, DeviceKeys.random32(), models.path) }

    private fun runner(
        open: () -> Meaning?,
        on: Boolean = true,
        low: Boolean = false,
        downloads: Downloads = Downloads(),
        reads: CoreReaders = Reads(),
        session: Session = local,
        timing: MeaningTiming = fast,
    ) = MeaningRunner(app, reads, session, open, MeaningPrefs.of(app).apply { this.on = on }, { true }, models, { low }, downloads, timing).also { runners += it }

    private fun idle(ms: Long) {
        Thread.sleep(ms)
        shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.nanoTime() + 10_000_000_000
        while (!done()) {
            assertTrue(what, System.nanoTime() < end)
            idle(5)
        }
    }

    /** The start opened the index and asked it where it stands (the real core's; it's on). */
    private fun untilOpen(r: MeaningRunner) = until("the index opened") { r.status.value !is MeaningStatus.Off }

    /** Everything the runner was asked so far is done: its one thread came to a Download now asked after it. */
    private fun untilDone(r: MeaningRunner, downloads: Downloads) {
        val before = downloads.asked.count { it == "now" }
        r.downloadNow()
        until("the runner got to it") { downloads.asked.count { it == "now" } > before }
    }

    /** WorkManager that doesn't start (a full phone) closed the app from this coroutine. */
    @Test
    fun aDownloadThatCantBeFollowedEndsNothing() {
        val thrown = CopyOnWriteArrayList<Throwable>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default + CoroutineExceptionHandler { _, e -> thrown += e })
        MeaningDownloads.Work(app) { error("no database") }.watch(scope) {}
        runBlocking { withTimeout(5_000) { scope.coroutineContext.job.children.forEach { it.join() } } }
        assertEquals(emptyList<Throwable>(), thrown)
        scope.cancel()
    }

    // A log-out or Delete everything within the start's delay: the index is never opened after it,
    // so nothing writes it again once it's deleted (security's must-fix).
    // @feature:search.by-meaning
    @Test
    fun aCloseBeforeTheStartNeverOpensTheIndex() {
        val opened = AtomicInteger()
        val real = RealCore.available
        // (A start late enough that this thread closes first, also when it stalls.)
        val late = fast.copy(start = 1_000)
        val r = runner({ opened.incrementAndGet(); if (real) realOpen() else null }, timing = late)
        r.close()
        Thread { MeaningFiles.forget(db) }.apply { start() }.join()
        idle(late.start + 200)
        assertEquals(0, opened.get())
        assertFalse(index.exists())
    }

    // The close itself still runs under that policy: an index that opened is closed, and forget's wait ends.
    // @feature:search.by-meaning
    @Test
    fun aCloseAfterTheStartClosesTheIndex() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val opened = AtomicInteger()
        val r = runner({ opened.incrementAndGet(); realOpen() })
        untilOpen(r)
        assertEquals(1, opened.get())
        r.close()
        val waited = System.nanoTime()
        Thread { MeaningFiles.forget(db) }.apply { start() }.join()
        assertTrue("forget waited for the close only", System.nanoTime() - waited < 5_000_000_000L)
        assertFalse(index.exists())
    }

    // Right after Delete everything there's no storage key and no store: the runner makes none,
    // so it can't race the next profile's first key (security's must-fix).
    // @feature:search.by-meaning
    @Test
    fun withoutAStorageKeyTheRunnerMakesNoneAndOpensNothing() {
        val keys = DeviceKeys(app)
        val keyFile = File(app.noBackupFilesDir, "device/storage-key")
        assertFalse(keyFile.exists())
        val opened = AtomicInteger()
        MeaningPrefs.of(app).on = true
        val r = MeaningRunner(app, Reads(), local, {
            val key = MeaningRunner.keyOf(app, keys)
            opened.incrementAndGet()
            key?.let { error("a key appeared") }
        }, MeaningPrefs.of(app), { true }, models, { false }, Downloads(), fast).also { runners += it }
        until("the start asked for the index") { opened.get() > 0 }
        idle(100)
        assertEquals(1, opened.get())
        assertFalse("no key was made", keyFile.exists())
        assertFalse(index.exists())
        assertTrue(r.status.value is MeaningStatus.Off)
    }

    // Off on this device: the index isn't opened (no empty file for everyone); turned on, it is.
    // @feature:search.by-meaning
    @Test
    fun whileOffTheIndexIsNotOpened() {
        val opened = AtomicInteger()
        val real = RealCore.available
        val r = runner({ opened.incrementAndGet(); if (real) realOpen() else null }, on = false)
        idle(fast.start * 4)
        assertEquals(0, opened.get())
        assertFalse(index.exists())
        assertEquals(MeaningStatus.Off(present = false), r.status.value)
        r.switch(true)
        until("turned on, it opens") { opened.get() > 0 }
        idle(200)
        assertEquals(1, opened.get())
    }

    // A phone Android calls low on memory: ordinary search only. Nothing opens or downloads, Download
    // now included; the old app's copy of the model is still seen to.
    // @feature:search.by-meaning
    @Test
    fun aPhoneLowOnMemoryLoadsNothing() {
        val opened = AtomicInteger()
        val downloads = Downloads()
        val r = runner({ opened.incrementAndGet(); null }, low = true, downloads = downloads)
        until("the start saw the phone") { r.status.value == MeaningStatus.LowMemory }
        r.switch(true)
        r.downloadNow()
        r.changed()
        idle(200)
        assertEquals(0, opened.get())
        assertEquals(MeaningStatus.LowMemory, r.status.value)
        assertEquals(listOf("old"), downloads.asked)
        assertEquals(null, r.search("groceries"))
    }

    // The system asks for memory back: the model goes, and no round runs until the pause is over.
    // @feature:search.by-meaning
    @Test
    fun afterATrimNoRoundRunsForAWhile() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val reads = Reads()
        val r = runner({ realOpen() }, reads = reads)
        untilOpen(r)
        r.changed()
        until("a change's round") { reads.at.size > 0 }
        idle(150)
        assertEquals(1, reads.at.size)
        val trimmed = System.nanoTime()
        r.trim()
        r.changed()
        until("the change made in the pause, at its end") { reads.at.size > 1 }
        assertTrue("paused", reads.at[1] - trimmed >= TimeUnit.MILLISECONDS.toNanos(fast.pause))
        idle(150)
        assertEquals("one round for it", 2, reads.at.size)
        r.changed()
        until("again after the pause") { reads.at.size > 2 }
        idle(150)
        assertEquals(3, reads.at.size)
    }

    // An edit less than the settle before the system asked for memory back: the trim cancelled its
    // settle, and the core never heard of it, so it was never embedded. Its rounds run at the resume.
    // @feature:search.by-meaning
    @Test
    fun aChangeRightBeforeATrimRunsAfterThePause() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val reads = Reads()
        // (A settle that can't end by itself here, also when this thread stalls before the trim.)
        val r = runner({ realOpen() }, reads = reads, timing = fast.copy(settle = 60_000))
        untilOpen(r)
        r.changed()
        val trimmed = System.nanoTime()
        r.trim()
        until("the change's round ran at the resume") { reads.at.size > 0 }
        assertTrue("paused", reads.at[0] - trimmed >= TimeUnit.MILLISECONDS.toNanos(fast.pause))
        idle(150)
        assertEquals(1, reads.at.size)
    }

    // Remove while a download is keeping its last file: the cancel only asks, so the removal waits
    // for the download's lock, and the file it kept goes too (it came back after Remove before).
    // @feature:search.by-meaning
    @Test
    fun aRemoveWaitsForTheDownloadThatIsWritingAndItsFileGoesToo() {
        val downloads = Downloads()
        val r = runner({ null }, on = false, downloads = downloads)
        idle(fast.start * 4)
        models.mkdirs()
        val holding = CountDownLatch(1)
        val release = CountDownLatch(1)
        val kept = File(models, "kept-by-the-download")
        val download = Thread {
            ModelFetch.writing.withLock {
                holding.countDown()
                release.await(10, TimeUnit.SECONDS)
                kept.writeText("the model")
            }
        }.apply { start() }
        try {
            holding.await()
            r.removeModel()
            val until = System.nanoTime() + 10_000_000_000
            while (!ModelFetch.writing.hasQueuedThreads()) {
                assertTrue("the removal waits for the download", System.nanoTime() < until)
                Thread.sleep(5)
            }
            assertEquals(listOf("cancel"), downloads.asked.filter { it != "old" })
        } finally {
            release.countDown()
            download.join()
        }
        untilDone(r, downloads)
        assertFalse(kept.exists())
        assertFalse(models.exists())
    }

    // Remove while it's on with a server account: the model would come back by itself at the next
    // Wi-Fi and charge (security's must-fix). The runner refuses it, as Settings offers Remove only
    // while it's off: nothing is cancelled or deleted, and no download is asked for after.
    // @feature:search.by-meaning
    @Test
    fun aRemoveWhileOnDoesNothingAndAsksNoDownload() {
        val downloads = Downloads()
        val real = RealCore.available
        val account = Session("https://sync.example", "a@example.com", "u1", "t")
        val opened = CountDownLatch(1)
        val r = runner({ (if (real) realOpen() else null).also { opened.countDown() } }, downloads = downloads, session = account)
        // The index's opening deletes what isn't the model's from there: this test's file comes after it.
        assertTrue("the index opened", opened.await(10, TimeUnit.SECONDS))
        untilDone(r, downloads)
        models.mkdirs()
        val file = File(models, "a-model-file").apply { writeText("the model") }
        downloads.asked.clear()
        r.removeModel()
        untilDone(r, downloads)
        idle(200)
        assertEquals("only this test's own", listOf("now"), downloads.asked)
        assertTrue("the model's files stay", file.exists())
    }

    // Which of the system's calls free the model: running low and worse, or in the background; not the screen going.
    @Test
    @Suppress("DEPRECATION")
    fun theTrimLevelsThatFree() {
        assertTrue(MeaningHub.frees(ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW))
        assertTrue(MeaningHub.frees(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL))
        assertTrue(MeaningHub.frees(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND))
        assertTrue(MeaningHub.frees(ComponentCallbacks2.TRIM_MEMORY_COMPLETE))
        assertFalse(MeaningHub.frees(ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE))
        assertFalse(MeaningHub.frees(ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN))
    }

    init {
        if (RealCore.available) CoreLibrary.load()
    }
}
