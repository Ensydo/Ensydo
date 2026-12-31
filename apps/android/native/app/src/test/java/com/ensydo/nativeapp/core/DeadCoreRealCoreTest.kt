package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.reminders.BackgroundSync
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import uniffi.ensydo_core_uniffi.InternalException

/**
 * A core that dies of a bug (a panic; `panicForTheTest`, in debug builds of the core only), on the
 * real core (`-PrustLib`, skipped without it): the open app ends as in any crash instead of going
 * on without one, what runs in the background tries again with a new core, and nothing noted holds
 * the panic's message, which may quote a task.
 */
@RunWith(RobolectricTestRunner::class)
class DeadCoreRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val models = ViewModelStore()
    private val before = Thread.getDefaultUncaughtExceptionHandler()
    private val realOpen = BackgroundSync.open

    /** What ended the app, as the system's handler gets it. */
    private val ended = LinkedBlockingQueue<Throwable>()

    @Before
    fun setUp() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        ReminderActions.live = null
        Thread.setDefaultUncaughtExceptionHandler { _, e -> ended.put(e) }
        Crashes.install(app)
        startedOnce()
    }

    @After
    fun done() {
        stop()
        Thread.setDefaultUncaughtExceptionHandler(before)
        BackgroundSync.open = realOpen
        BackgroundSync.session = { DeviceKeys(it).session() }
        BackgroundSync.wake = { c, s -> com.ensydo.nativeapp.push.Wake.sync(c, s) }
        Crashes.dismiss()
        Crashes.answered()
        Vault.testKey = null
    }

    private fun stop() {
        models.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun until(what: String, seconds: Int = 20, done: () -> Boolean) {
        val end = System.nanoTime() + seconds * 1_000_000_000L
        while (!done()) {
            check(System.nanoTime() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        val t = Thread { out = runCatching(work) }.apply { start() }
        while (t.isAlive) {
            shadowOf(Looper.getMainLooper()).idle()
            t.join(5)
        }
        return out!!.getOrThrow()
    }

    private fun start(): AppViewModel = AppViewModel(app).also { models.put("app", it) }

    /** A profile on this phone, its app closed. */
    private fun startedOnce() {
        val vm = start()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready }
        until("its Inbox") { vm.states.value.inboxHere }
        stop()
    }

    private fun opened(): AppViewModel = start().also { vm -> until("ready again") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxHere } }

    /** Nothing kept of a crash quotes the panic. */
    private fun assertNothingQuoted(e: Throwable?) {
        val kept = File(app.filesDir, "last-crash.json").readText()
        for (text in listOfNotNull(kept, e?.stackTraceToString())) assertFalse(text, "Weber" in text)
    }

    @Test
    fun theOpenAppEndsWhenItsCoreDies() {
        opened()
        ReminderActions.live!!.send(PANIC)
        until("the app ended", 5) { ended.isNotEmpty() }
        val e = ended.poll()
        assertNothingQuoted(e)
        val note = JSONObject(File(app.filesDir, "last-crash.json").readText())
        assertEquals("app", note.getString("place"))
        assertTrue("$note", "faults.rs" in note.getJSONArray("frames").getString(0))
        // Once, however much still arrives.
        ReminderActions.live?.send(PANIC)
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(ended.poll(300, java.util.concurrent.TimeUnit.MILLISECONDS))
    }

    // @feature:reminders.snooze
    @Test
    fun aReminderButtonWhoseCoreDiesTriesAgainWithANewOneAndEndsAfterThreeTries() {
        offMain { PendingActions.add(app, PANIC) }
        val times = (1..PendingActions.MAX_TRIES + 1).map {
            val at = System.nanoTime()
            offMain { ReminderActions.write(app) }
            (System.nanoTime() - at) / 1_000_000
        }
        // Not kept waiting for an answer that can't come.
        assertTrue("$times", times.all { it < 3_000 })
        assertTrue(offMain { PendingActions.all(app) }.isEmpty())
        assertNothingQuoted(null)
        // The process goes on: it had no core the app needs.
        assertTrue(ended.isEmpty())
        // The store is whole: the app opens on it.
        opened()
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun aTaskTypedOverOtherAppsIsStillWrittenAfterACoreDied() {
        offMain { PendingActions.add(app, PANIC) }
        assertEquals(QuickAdds.Kept.Kept, offMain { QuickAdds.add(app, "Buy milk", "", "", System.currentTimeMillis()) })
        assertFalse(offMain { ReminderActions.write(app) })
        assertEquals(1, offMain { QuickAdds.waiting(app) }.size)
        offMain { PendingActions.clear(app) }
        assertTrue(offMain { ReminderActions.write(app) })
        assertTrue(offMain { QuickAdds.waiting(app) }.isEmpty())
    }

    @Test
    fun aBackgroundSyncWhoseCoreDiesFailsAtOnceAndTheNextRunSyncsWithANewOne() {
        val local = offMain { DeviceKeys(app).session() }!!
        BackgroundSync.session = { Session("https://sync.example", "a@example.com", local.userId, "token") }
        BackgroundSync.wake = { _, _ -> }
        var ran: BackgroundSync.Steps? = null
        var dies = true
        BackgroundSync.open = { c, _, deadline, stop ->
            val notes = ReminderActions.Notes(deadline, stop)
            ReminderActions.open(c, local, notes)?.let { d ->
                if (dies) d.send { PANIC }
                BackgroundSync.CoreSteps(c, d, notes, deadline).also { ran = it }
            }
        }
        val at = System.nanoTime()
        assertEquals(BackgroundSync.Outcome.Failed, offMain { BackgroundSync.run(app) { false } })
        assertTrue("it didn't wait for the dead core", System.nanoTime() - at < 5_000_000_000L)
        assertFalse(ran!!.ended)
        assertNothingQuoted(null)
        dies = false
        offMain { BackgroundSync.run(app) { false } }
        // No server in a test: the new core's sync ran to its end, offline.
        assertNotNull(ran)
        assertTrue(ran!!.ended)
        assertTrue(ended.isEmpty())
    }

    // Android writes what nobody catches to the log before our handler: so it's thrown without the message.
    @Test
    fun aPanicInACallWithoutACoreIsThrownWithoutItsMessage() {
        val thrown = runCatching { rust { throw InternalException("a bug at the task Call Dr. Weber") } }.exceptionOrNull()!!
        assertTrue("$thrown", thrown is CoreDied)
        assertFalse(thrown.stackTraceToString(), "Weber" in thrown.stackTraceToString())
    }

    // The store's lock was held as it died: every request after it is refused, so the core can't go on either.
    @Test
    fun aStoreThatDiesEndsItsCoreTooAndANewOneOpensTheSameFile() {
        val local = offMain { DeviceKeys(app).session() }!!
        offMain {
            val notes = ReminderActions.Notes(System.nanoTime() + 20_000_000_000L)
            val d = ReminderActions.open(app, local, notes)!!
            d.onStore { it.answer(PANIC.toString(), ByteArray(0)) }
            val at = System.nanoTime()
            assertNull(notes.await(10_000) { null })
            assertTrue(notes.died && d.dead)
            assertTrue(System.nanoTime() - at < 5_000_000_000L)
            assertFalse(d.send { PANIC })
            assertNull(d.screen("""{"screen":"browse"}"""))
            assertTrue("it still closes", d.closeAndWait(ReminderActions.closing))
        }
        assertNothingQuoted(null)
        opened()
    }

    private companion object {
        /** The event the debug core panics on, with a made-up name in the panic's message. */
        val PANIC: JSONObject get() = JSONObject().put("feature", "panicForTheTest")
    }
}
