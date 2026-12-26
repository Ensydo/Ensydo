package com.ensydo.nativeapp.meaning

import com.ensydo.nativeapp.screens.RealCore
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.file.Files
import java.util.zip.GZIPOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.MeaningException
import uniffi.ensydo_core_uniffi.meaningDownloads

/**
 * Search by meaning's download (RDDu4kBq): the core decides what's the model, this only caps and
 * unpacks. A file that isn't the model's is never kept. The Rust core on the JVM (`-PrustLib`,
 * skipped without it); the "network" is the test's own bytes.
 */
@RunWith(RobolectricTestRunner::class)
class ModelFetchTest {
    private val base = "https://tasks.example/api/models"

    /** Off the main thread, as the app calls it; what it throws is thrown here. */
    private fun <T> off(block: () -> T): T = java.util.concurrent.Executors.newSingleThreadExecutor().let { e ->
        try {
            e.submit(block).get()
        } catch (x: java.util.concurrent.ExecutionException) {
            throw x.cause!!
        } finally {
            e.shutdown()
        }
    }

    private fun gzip(write: (GZIPOutputStream) -> Unit): ByteArray = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use(write) }.toByteArray()

    // @feature:search.by-meaning
    @Test
    fun aFileThatIsNotTheModelsIsNotKept() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val dir = Files.createTempDirectory("models").toFile()
        val asked = mutableListOf<String>()
        val fetch = ModelFetch(dir) { url -> asked += url; ByteArrayInputStream(gzip { it.write("not the model".toByteArray()) }) }
        val before = off { meaningDownloads(dir.path, base) }
        assertEquals(2, before.size)
        assertThrows(MeaningException::class.java) { off { fetch.fetch(base) } }
        assertTrue(asked.single().startsWith("$base/"))
        // Nothing left behind, and it's still missing.
        assertEquals(emptyList<String>(), dir.list()!!.toList())
        assertEquals(before, off { meaningDownloads(dir.path, base) })
        dir.deleteRecursively()
    }

    // @feature:search.by-meaning
    @Test
    fun aFileLargerThanTheModelsIsCutOff() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val dir = Files.createTempDirectory("models").toFile()
        val first = off { meaningDownloads(dir.path, base) }.first()
        // A byte more than the model's file, unpacked (zeros pack small: under the download's cap).
        val tooLong = gzip { out ->
            val zeros = ByteArray(1 shl 16)
            var left = first.size.toLong() + 1
            while (left > 0) {
                val n = minOf(left, zeros.size.toLong()).toInt()
                out.write(zeros, 0, n)
                left -= n
            }
        }
        val fetch = ModelFetch(dir) { ByteArrayInputStream(tooLong) }
        val e = assertThrows(IOException::class.java) { off { fetch.fetch(base) } }
        assertEquals("larger than the model's file", e.message)
        assertEquals(emptyList<String>(), dir.list()!!.toList())
        dir.deleteRecursively()
    }

    // @feature:search.by-meaning
    @Test
    fun stoppingLeavesNothingBehind() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val dir = Files.createTempDirectory("models").toFile()
        val fetch = ModelFetch(dir) { ByteArrayInputStream(gzip { it.write(ByteArray(1024)) }) }
        assertEquals(false, off { fetch.fetch(base, stopped = { true }) })
        assertEquals(emptyList<String>(), dir.list()!!.toList())
        dir.deleteRecursively()
    }

    // A "Download now" replaces a download that may still be writing: the two never write the model's files at once.
    // @feature:search.by-meaning
    @Test
    fun twoDownloadsNeverWriteAtOnce() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val dir = Files.createTempDirectory("models").toFile()
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val seen = java.util.Collections.synchronizedList(mutableListOf<String>())
        val bytes = gzip { it.write("not the model".toByteArray()) }
        val first = ModelFetch(dir) {
            seen += "first"
            entered.countDown()
            release.await()
            ByteArrayInputStream(bytes)
        }
        val second = ModelFetch(dir) { seen += "second"; ByteArrayInputStream(bytes) }
        val pool = java.util.concurrent.Executors.newFixedThreadPool(2)
        try {
            val a = pool.submit { runCatching { first.fetch(base) } }
            entered.await()
            val b = pool.submit { runCatching { second.fetch(base) } }
            // The second waits for the lock the first holds while it writes.
            val until = System.nanoTime() + 10_000_000_000
            while (!ModelFetch.writing.hasQueuedThreads()) {
                assertTrue("the second download waits", System.nanoTime() < until)
                Thread.yield()
            }
            assertEquals(listOf("first"), seen.toList())
            release.countDown()
            a.get()
            b.get()
            assertEquals(listOf("first", "second"), seen.toList())
            assertEquals(emptyList<String>(), dir.list()!!.toList())
        } finally {
            release.countDown()
            pool.shutdown()
            dir.deleteRecursively()
        }
    }

    // A download whose server stopped answering holds the writer's lock in a read that would
    // wait for the 60 s timeout. A stop (WorkManager's onStopped, from a Remove's or a log-out's
    // cancel) closes its connection: the read ends now, and a Remove gets the lock at once.
    // @feature:search.by-meaning
    @Test
    fun aStopEndsAReadThatHangs() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val dir = Files.createTempDirectory("models").toFile()
        val reading = java.util.concurrent.CountDownLatch(1)
        val closed = java.util.concurrent.CountDownLatch(1)
        val hanging = object : java.io.InputStream() {
            override fun read(): Int {
                reading.countDown()
                closed.await(60, java.util.concurrent.TimeUnit.SECONDS)
                throw IOException("closed")
            }

            override fun read(b: ByteArray, off: Int, len: Int): Int = read()

            override fun close() = closed.countDown()
        }
        val fetch = ModelFetch(dir) { hanging }
        val pool = java.util.concurrent.Executors.newSingleThreadExecutor()
        try {
            val result = pool.submit<Boolean> { fetch.fetch(base) }
            assertTrue("the download reads", reading.await(10, java.util.concurrent.TimeUnit.SECONDS))
            fetch.stop()
            assertEquals("stopped, not failed", false, result.get(5, java.util.concurrent.TimeUnit.SECONDS))
            val got = ModelFetch.writing.tryLock(1, java.util.concurrent.TimeUnit.SECONDS)
            if (got) ModelFetch.writing.unlock()
            assertTrue("a Remove doesn't wait for the read", got)
            assertEquals(emptyList<String>(), dir.list()!!.toList())
        } finally {
            closed.countDown()
            pool.shutdown()
            dir.deleteRecursively()
        }
    }

    // Remove while a download waits for the lock (or hasn't seen its cancel yet): it writes nothing
    // after the removal, not even a request for the model.
    // @feature:search.by-meaning
    @Test
    fun aDownloadFromBeforeARemoveWritesNothingAfterIt() {
        val dir = Files.createTempDirectory("models").toFile()
        val asked = mutableListOf<String>()
        val fetch = ModelFetch(dir) { url -> asked += url; ByteArrayInputStream(ByteArray(0)) }
        val since = ModelFetch.removals()
        ModelFetch.removing { dir.deleteRecursively() }
        assertEquals(false, off { fetch.fetch(base, since = since) })
        assertEquals(emptyList<String>(), asked)
        assertEquals(false, dir.exists())
    }

    // An earlier model's files and a download cut off (the app killed while it wrote) go when a
    // download starts: it holds the writer's lock, so nothing is writing them.
    // @feature:search.by-meaning
    @Test
    fun aDownloadSweepsWhatIsNotTheModels() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val dir = Files.createTempDirectory("models").toFile()
        val first = off { meaningDownloads(dir.path, base) }.first()
        java.io.File(dir, "a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e").writeText("an earlier model")
        java.io.File(dir, first.sha256 + ".part").writeText("cut off")
        val fetch = ModelFetch(dir) { error("nothing is downloaded") }
        assertEquals(false, off { fetch.fetch(base, stopped = { true }) })
        assertEquals(emptyList<String>(), dir.list()!!.toList())
        dir.deleteRecursively()
    }

    // /api/instance's answer is read up to 64 KB: a longer one is no answer, and the last known place stays.
    // @feature:search.by-meaning
    @Test
    fun aLongInstanceAnswerIsNotRead() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        val prefs = MeaningPrefs.of(app).apply { knownBase = "https://tasks.example/known" }
        val long = """{"models":"/m","pad":"${"x".repeat(ModelFetch.INSTANCE_MAX)}"}""".toByteArray()
        assertEquals("https://tasks.example/known", off { ModelFetch.baseOf("https://tasks.example", prefs) { ByteArrayInputStream(long) } })
        val short = """{"models":"/api/models"}""".toByteArray()
        assertEquals("https://tasks.example/api/models", off { ModelFetch.baseOf("https://tasks.example", prefs) { ByteArrayInputStream(short) } })
        assertEquals("https://tasks.example/api/models", prefs.knownBase)
    }

    // A plain-http server on the internet isn't asked where the model is: it's refused before anything is sent.
    // @feature:search.by-meaning
    @Test
    fun plainHttpOverTheInternetIsNotAsked() {
        val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
        val prefs = MeaningPrefs.of(app).apply { knownBase = null }
        // 192.0.2.1: a public (documentation) address, as a server on the internet would be.
        assertThrows(com.ensydo.nativeapp.core.PlainHttpRefused::class.java) { off { ModelFetch.instance("http://192.0.2.1/api/instance") } }
        assertEquals(null, off { ModelFetch.baseOf("http://192.0.2.1", prefs) })
    }
}
