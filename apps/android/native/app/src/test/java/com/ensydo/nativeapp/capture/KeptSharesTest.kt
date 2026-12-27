package com.ensydo.nativeapp.capture

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AddEnds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.shared.Vault
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowContentResolver

/** Shares that wait to be saved outlive the app's process (6fipfXoV). */
// @feature:capture.share-target
@RunWith(RobolectricTestRunner::class)
class KeptSharesTest {
    private val dir = File(Files.createTempDirectory("shares").toFile(), KeptShares.DIR)
    private val kept = KeptShares { dir }
    private val sent = CopyOnWriteArrayList<JSONObject>()
    private val asked = AtomicInteger()
    private val failed = CountDownLatch(1)
    private val attached = CopyOnWriteArrayList<Pair<String, List<String>>>()
    private val fromTheirs = CopyOnWriteArrayList<Pair<String, List<Uri>>>()
    private val resolver = ApplicationProvider.getApplicationContext<Application>().contentResolver
    private val file = Uri.parse("content://shared/scan.pdf")

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    }

    @After
    fun noKey() {
        Vault.testKey = null
    }

    /** One run of the app over [dir], signed in as [user] once [unlocked]. */
    private inner class Run(@Volatile var user: String? = null, val known: CompletableDeferred<Unit> = CompletableDeferred(Unit)) {
        val unlocked = CompletableDeferred<Unit>()
        val seen = AtomicInteger()
        val ends = AddEnds()
        val scope = CoroutineScope(Dispatchers.Default.limitedParallelism(1))
        val target = ShareTarget(
            scope, resolver, ready = { unlocked.await() }, addEnds = ends,
            send = { e -> sent += e(); true },
            attach = { task, files, _ -> fromTheirs += task to files },
            open = {},
            kept = kept,
            account = { known.await(); seen.incrementAndGet(); user },
            first = { asked.incrementAndGet(); false },
            attachKept = { task, files, _, _, done -> attached += task to files.map { it.name + "=" + it.file.readText() }; done() },
        )
    }

    private fun waitFor(what: () -> Boolean) {
        val until = System.nanoTime() + 5_000_000_000
        while (!what()) {
            check(System.nanoTime() < until) { "not in 5 s" }
            Thread.sleep(5)
        }
    }

    private fun shareAndEnd(user: String? = null) {
        shadowOf(resolver).registerInputStream(file, ByteArrayInputStream("pdf".toByteArray()))
        val run = Run(user)
        run.target.take(SharedIn("Lease", "sign it", listOf(file), 5))
        assertEquals(1, run.target.unkept.value)
        waitFor { run.target.unkept.value == 0 }
        assertEquals("still not saved", 1, run.target.waiting.value)
        run.scope.cancel()
    }

    @Test
    fun aShareWaitingWhenTheAppEndsIsSavedOnceAtTheNextStart() {
        shareAndEnd()
        assertFalse("sealed", dir.walk().filter { it.isFile }.any { "Lease" in it.readText() || "sign it" in it.readText() })

        val next = Run("u1")
        next.target.resume()
        waitFor { next.target.waiting.value == 1 }
        next.unlocked.complete(Unit)
        waitFor { sent.isNotEmpty() }
        val e = sent.single()
        assertEquals(listOf("shared", "Lease", "sign it", "scan.pdf"), listOf(e.getString("event"), e.getString("title"), e.getString("text"), e.getJSONArray("files").getString(0)))
        // The core knows it by its id when it's sent again.
        assertEquals(dir.list()!!.single(), e.getString("id"))
        next.ends.ended(e.getString("id"))
        waitFor { next.target.waiting.value == 0 }
        assertEquals(listOf(e.getString("id") to listOf("scan.pdf=pdf")), attached)
        assertEquals(emptyList<Any>(), kept.load())
    }

    @Test
    fun anotherAccountDoesntGetItAndItStaysForItsOwn() {
        shareAndEnd("u1")
        val other = Run("u2")
        other.target.resume()
        waitFor { other.target.waiting.value == 1 }
        other.unlocked.complete(Unit)
        waitFor { other.target.waiting.value == 0 }
        assertEquals(0, sent.size)
        assertEquals("u1", kept.load().single().user)
    }

    // The app is still starting: whose it is isn't known yet, so it isn't kept for whoever signs in next.
    @Test
    fun itsAccountIsReadOnceTheAppKnowsIt() {
        val known = CompletableDeferred<Unit>()
        val run = Run("u1", known)
        run.target.take(SharedIn("Lease", "", emptyList(), 5))
        shadowOf(android.os.Looper.getMainLooper()).idle()
        Thread.sleep(700)
        assertEquals("nothing is written before", emptyList<Any>(), kept.load())
        assertEquals(0, asked.get())
        known.complete(Unit)
        waitFor { run.target.unkept.value == 0 }
        assertEquals("u1", kept.load().single().user)
        run.scope.cancel()
    }

    // Its files were handed on, and the app ended before the share was done: it's sent again as it was.
    @Test
    fun aShareWhoseFilesWentAheadKeepsTheirNames() {
        shareAndEnd()
        val folder = dir.listFiles()!!.single()
        assertTrue(File(folder, "0").delete())
        val again = kept.load().single()
        assertEquals(listOf("scan.pdf"), again.files.map { it.name })
    }

    @Test
    fun afterALogOutItIsntSaved() {
        shareAndEnd("u1")
        val next = Run("u1")
        next.target.resume()
        waitFor { next.target.waiting.value == 1 }
        kept.loggedOut()
        kept.clear()
        next.unlocked.complete(Unit)
        waitFor { next.target.waiting.value == 0 }
        assertEquals(0, sent.size)
    }

    // Those of an account whose tasks were set aside here wait for its next log-in; nobody's and the others' go.
    @Test
    fun aLogOutLeavesTheSharesOfWhoStays() {
        for ((id, user) in listOf("a" to "u1", "b" to "u2", "c" to null)) {
            kept.begin(id)
            assertNotNull(kept.keep(id, user, "Of $user", "", 1, emptyList(), first = { false }))
        }
        kept.loggedOut()
        kept.clear { it == "u1" }
        assertEquals(listOf("a" to "u1"), kept.load().map { it.id to it.user })
        // Its key is gone: it never opens again, so nobody waits for it.
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        kept.clear { it == "u1" }
        assertEquals(emptyList<String>(), dir.list().orEmpty().toList())
    }

    // Shared to a profile that is set aside before it could be saved: the next account to sign in doesn't get it.
    @Test
    fun aShareSetAsideWithItsProfileIsntSavedForTheNextAccount() {
        shareAndEnd()
        kept.loggedOut()
        val next = Run("u2")
        next.target.resume()
        waitFor { next.target.waiting.value == 1 }
        val away = File(dir.parentFile, "away")
        kept.nobodys { assertTrue(it.renameTo(away)) }
        assertTrue(away.isDirectory)
        next.unlocked.complete(Unit)
        waitFor { next.target.waiting.value == 0 }
        assertEquals(emptyList<JSONObject>(), sent)
        assertEquals(emptyList<Any>(), attached)
        next.scope.cancel()
    }

    @Test
    fun aCopyCutShortGoesAndAnUnreadableFileKeepsNothing() {
        File(dir, "cut").apply { mkdirs() }.resolve("0").writeText("half")
        assertEquals(emptyList<Any>(), kept.load())
        assertFalse(File(dir, "cut").exists())
        kept.begin("a")
        assertNull(kept.keep("a", null, "", "", 1, listOf(KeptShares.Incoming("a.txt", null) { null }), first = { false }))
        assertTrue(dir.list().isNullOrEmpty())
    }

    /** A file whose app never hands it out until [go]. */
    private class Hanging : InputStream() {
        val asked = CountDownLatch(1)
        val go = CountDownLatch(1)

        override fun read(): Int {
            asked.countDown()
            go.await()
            return -1
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int = read()
    }

    // The other app takes its time: the log-out doesn't wait for it, and its share isn't kept afterwards.
    @Test
    fun aLogOutDoesntWaitForAFileThatHangs() {
        val hangs = Hanging()
        kept.begin("slow")
        val end = CompletableFuture.supplyAsync { listOf(kept.keep("slow", "u1", "Lease", "", 1, listOf(KeptShares.Incoming("a.txt", null) { hangs }), first = { false })) }
        assertTrue(hangs.asked.await(5, TimeUnit.SECONDS))
        assertEquals("not kept yet, and left alone", emptyList<Any>(), kept.load())
        assertTrue(File(dir, "slow").exists())
        CompletableFuture.runAsync { kept.loggedOut(); kept.clear() }.get(5, TimeUnit.SECONDS)
        // One that came in after the log-out stays.
        kept.begin("next")
        assertNotNull(kept.keep("next", null, "Mine", "", 2, emptyList(), first = { false }))
        kept.clear()
        hangs.go.countDown()
        assertNull(end.get(5, TimeUnit.SECONDS).single())
        assertEquals(listOf("Mine"), kept.load().map { it.title })
        assertEquals(listOf("next"), dir.list()!!.toList())
    }

    // It can be saved while its copy still hangs: from the other app's file, and the next one isn't held up.
    @Test
    fun aCopyThatHangsHoldsUpNoShare() {
        val hangs = Hanging()
        shadowOf(resolver).registerInputStream(file, hangs)
        val run = Run("u1")
        run.target.take(SharedIn("Lease", "", listOf(file), 5))
        run.target.take(SharedIn("Next", "", emptyList(), 6))
        assertTrue(hangs.asked.await(5, TimeUnit.SECONDS))
        run.unlocked.complete(Unit)
        waitFor { sent.size == 1 }
        run.ends.ended("t1")
        waitFor { sent.size == 2 }
        run.ends.ended("t2")
        waitFor { run.target.waiting.value == 0 }
        assertEquals(listOf("Lease", "Next"), sent.map { it.getString("title") })
        assertEquals(listOf("t1" to listOf(file)), fromTheirs)
        hangs.go.countDown()
        waitFor { dir.list().isNullOrEmpty() }
    }

    // It couldn't be kept (its file can't be read now): still nobody else's.
    @Test
    fun aShareThatCouldntBeKeptIsntSavedForAnotherAccount() {
        shadowOf(resolver).registerInputStreamSupplier(Uri.parse("content://shared/gone.pdf")) { failed.countDown(); throw java.io.IOException("gone") }
        val run = Run("u1")
        run.target.take(SharedIn("Lease", "", listOf(Uri.parse("content://shared/gone.pdf")), 5))
        assertTrue(failed.await(5, TimeUnit.SECONDS))
        assertEquals(1, run.target.unkept.value)
        run.user = "u2"
        run.unlocked.complete(Unit)
        waitFor { run.target.waiting.value == 0 }
        assertEquals(0, sent.size)
    }

    // Another account's waits on the device; when its own signs in later in the same run, it's saved.
    @Test
    fun itIsSavedWhenItsOwnAccountSignsInLater() {
        shareAndEnd("u1")
        val run = Run("u2")
        run.unlocked.complete(Unit)
        run.target.resume()
        waitFor { run.seen.get() > 0 && run.target.waiting.value == 0 }
        assertEquals(0, sent.size)
        run.user = "u1"
        run.target.resume()
        waitFor { sent.isNotEmpty() }
        assertEquals("Lease", sent.single().getString("title"))
        run.scope.cancel()
    }

    @Test
    fun aShareTooLargeIsntKept() {
        val small = KeptShares(maxBytes = 10) { dir }
        fun five() = KeptShares.Incoming("a.txt", null) { ByteArrayInputStream(ByteArray(5)) }
        small.begin("fits")
        assertNotNull(small.keep("fits", null, "", "", 1, listOf(five(), five()), first = { false }))
        small.begin("large")
        assertNull(small.keep("large", null, "", "", 1, listOf(five(), five(), five()), first = { false }))
        assertEquals(listOf("fits"), dir.list()!!.toList())
    }

    // Signed in, and the Keystore says it has no key: a share must not make a new one over what it sealed.
    @Test
    fun aShareNeverMakesAKeyOverASession() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val session = File(app.noBackupFilesDir, "device/session")
        session.parentFile!!.mkdirs()
        session.writeText(Vault.seal("{}"))
        Vault.testKey = null
        val made = AtomicInteger()
        fun vault(name: String, value: () -> SecretKey?) = Vault::class.java.methods.single { it.name.startsWith(name) }.invoke(Vault, value)
        val real = listOf("getFind", "getMake").map { n -> Vault::class.java.methods.single { it.name.startsWith(n) }.invoke(Vault) }
        try {
            vault("setFind") { null }
            vault("setMake") { made.incrementAndGet(); SecretKeySpec(ByteArray(32) { 9 }, "AES") }
            kept.begin("a")
            assertNull(kept.keep("a", null, "Lease", "", 1, emptyList(), first = { DeviceKeys(app).nothingSealed() }))
            assertEquals(0, made.get())
            assertTrue(dir.list().isNullOrEmpty())
        } finally {
            session.delete()
            listOf("setFind", "setMake").forEachIndexed { i, n -> Vault::class.java.methods.single { it.name.startsWith(n) }.invoke(Vault, real[i]) }
        }
    }

    // The app it came from can take long to say its files' names: a log-out meanwhile still counts.
    @Test
    fun aLogOutWhileTheNamesAreAskedForDropsTheShare() {
        val slow = object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, columns: Array<String>?, where: String?, args: Array<String>?, order: String?): Cursor? = null.also { kept.loggedOut() }
            override fun getType(uri: Uri): String? = null
            override fun insert(uri: Uri, values: ContentValues?): Uri? = null
            override fun delete(uri: Uri, where: String?, args: Array<String>?) = 0
            override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?) = 0
        }
        ShadowContentResolver.registerProviderInternal("slow", slow)
        val outs = kept.outs
        val run = Run()
        run.unlocked.complete(Unit)
        run.target.take(SharedIn("Lease", "", listOf(Uri.parse("content://slow/scan.pdf")), 5))
        waitFor { run.target.waiting.value == 0 }
        assertEquals("asked", outs + 1, kept.outs)
        assertEquals(emptyList<JSONObject>(), sent)
    }

    @Test
    fun namesAreSafeOnDisk() {
        fun name(n: String, type: String? = null) = KeptShares.nameOf(KeptShares.Incoming(n, type) { null })
        assertEquals("a_b", name("a/b"))
        assertEquals("item", name(".item"))
        assertEquals("file", name(".."))
        assertEquals(200, name("x".repeat(400)).length)
    }
}
