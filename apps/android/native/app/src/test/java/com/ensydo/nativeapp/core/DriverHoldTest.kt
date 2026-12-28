package com.ensydo.nativeapp.core

import com.ensydo.nativeapp.ask.AskNote
import com.ensydo.nativeapp.ask.AskSetup
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.writesWhileMoving
import java.io.File
import java.nio.file.Files
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

/**
 * The driver's hold while a local profile leaves its store (`sync.start`, round 5 L1, L2), on the
 * real core (`-PrustLib`, skipped without it): what was sent before it still runs, a write sent
 * after it is refused and ends as a failure (`moving`), so nothing waits for it.
 */
@RunWith(RobolectricTestRunner::class)
class DriverHoldTest {
    private val root = Files.createTempDirectory("driver-hold").toFile()
    private val notes = LinkedBlockingQueue<Any>()
    private var driver: Driver? = null

    @After
    fun close() {
        driver?.close()
        root.deleteRecursively()
    }

    private fun random() = ByteArray(32).also { SecureRandom().nextBytes(it) }

    private fun <T> next(match: (Any) -> T?): T {
        val until = System.nanoTime() + 30_000_000_000L
        while (System.nanoTime() < until) {
            val n = notes.poll(100, TimeUnit.MILLISECONDS) ?: continue
            match(n)?.let { return it }
        }
        error("no such note")
    }

    /** A driver on a new local profile whose store takes writes. */
    private fun opened(): Driver {
        val listener = object : DriverListener {
            override fun onSync(note: SyncNote) {
                notes.put(note)
            }

            override fun onAccount(note: AccountNote) {
                notes.put(note)
            }

            override fun onBrowse(browse: BrowseModel) = Unit
            override fun onScreens(changed: JSONArray) = Unit
        }
        val d = Driver(Core.withSeed(random()), SqliteStore.open(File(root, "s.db").path, newStorageKey(random()), random()), Http("", null), listener)
        driver = d
        val user = UUID.randomUUID().toString()
        val session = Session("", "", user, "", local = true)
        d.send { AppViewModel.screensStart(session, NOW, "Inbox") }
        d.send { AppViewModel.event("account", "startLocal").put("now", NOW).put("userId", user) }
        assertEquals(AccountNote.Unlocked(true), next { it as? AccountNote })
        d.send { AppViewModel.event("sync", "open").put("now", NOW).put("userId", user) }
        d.send { AppViewModel.event("lists", "ensureInbox").put("now", NOW) }
        // The Inbox is the core's once its write is in: an add goes in from then on.
        val added = { n: Any -> n.takeIf { it is SyncNote.Added || it is SyncNote.Failed && it.call == "add" } }
        var first: Any? = null
        for (i in 0 until 50) {
            d.send { ReminderActions.addEvent("First", NOW) }
            first = next(added)
            if (first is SyncNote.Added) break
            Thread.sleep(100)
        }
        assertTrue("an add goes in before the hold: $first", first is SyncNote.Added)
        return d
    }

    // @feature:sync.start
    @Test
    fun aWriteSentWhileHeldIsRefusedAndEndsAsAFailure() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val d = opened()

        // Sent before the hold: it runs.
        d.send { ReminderActions.addEvent("Before the move", NOW) }
        d.hold(::writesWhileMoving)
        // After it: refused, and ended as a failure at once (the call before it may end later:
        // the core's work waits for its storage).
        d.send { ReminderActions.addEvent("During the move", NOW) }
        d.send { AppViewModel.event("sync", "write").put("now", NOW).put("record", JSONObject().put("spaceId", UUID.randomUUID().toString()).put("id", "x")).put("fields", JSONObject()) }
        d.send { AppViewModel.event("account", "backupState").put("now", NOW) }
        // Ask's own note: what waits for its steps, or for its settings to be saved, goes on.
        d.send { AppViewModel.event("ask", "steps").put("now", NOW).put("call", 7).put("task", "t") }
        d.send { AppViewModel.event("ask", "remove").put("now", NOW) }
        val ends = mutableListOf<Any>()
        while (ends.size < 6) {
            ends += next { n -> n.takeIf { it is SyncNote.Added || it is SyncNote.Failed || it is AccountNote || it is SyncNote.Ask } }
        }
        assertEquals("the add sent before the hold ran: $ends", 1, ends.count { it is SyncNote.Added })
        assertTrue(ends.toString(), SyncNote.Failed("add", "moving") in ends)
        assertTrue(ends.toString(), SyncNote.Failed("write", "moving") in ends)
        assertTrue(ends.toString(), AccountNote.Failed("moving") in ends)
        assertTrue(ends.toString(), SyncNote.Ask(AskNote.Ended(7, null)) in ends)
        assertTrue(ends.toString(), SyncNote.Ask(AskNote.Setup(AskSetup(null, false), null, failed = true)) in ends)

        // Let go: writes go in again.
        d.hold(null)
        d.send { ReminderActions.addEvent("After the move", NOW) }
        assertTrue(next { n -> n.takeIf { it is SyncNote.Added || it is SyncNote.Failed && it.call == "add" } } is SyncNote.Added)
    }

    /** What a drop waits for before it may go back ([Driver.written]): the store's answer, not a time (8nq2R9Xq). */
    @Test
    fun writtenWaitsForASlowStoreAndTheChangeIsThere() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val d = opened()
        runBlocking { withTimeout(30_000) { d.written() } }
        notes.clear()
        val gate = CountDownLatch(1)
        d.onStore { gate.await() }
        d.send { ReminderActions.addEvent("While the store is slow", NOW) }
        val written = CompletableFuture.runAsync { runBlocking { d.written() } }
        try {
            assertThrows(TimeoutException::class.java) { written.get(3, TimeUnit.SECONDS) }
            assertTrue("$notes", notes.none { it is SyncNote.Added })
        } finally {
            gate.countDown()
        }
        written.get(30, TimeUnit.SECONDS)
        assertTrue("$notes", notes.any { it is SyncNote.Added })
        // Closed, there's nothing to wait for.
        d.close()
        runBlocking { withTimeout(30_000) { d.written() } }
    }

    private companion object {
        const val NOW = 1_767_000_000_000L
    }
}
