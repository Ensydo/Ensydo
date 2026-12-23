package com.ensydo.nativeapp.core

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.reminders.ReminderActions
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import kotlin.concurrent.withLock
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The app's store is never open twice: a core opens over it only once the one before closed (m6z6i52m). */
@RunWith(RobolectricTestRunner::class)
class ClosingStoresTest {
    /** A store closing on its own thread (as [Driver.close]'s): closed after [ms]; [open] says whether it still is. */
    private class Closing(ms: Long, tryGate: Boolean = false) {
        val open = AtomicBoolean(true)
        val store = StoreClosed()
        /** Whether the gate was free while it closed (null: not tried). */
        val gateFree = AtomicReference<Boolean?>()

        init {
            thread {
                Thread.sleep(ms)
                // A close that needed the gate would find it held by whoever waits: it doesn't wait for it.
                if (tryGate) {
                    val got = ReminderActions.gate.tryLock(50, TimeUnit.MILLISECONDS)
                    if (got) ReminderActions.gate.unlock()
                    gateFree.set(got)
                }
                open.set(false)
                store.done()
            }
        }
    }

    private fun <T> offMain(work: () -> T): T {
        val out = AtomicReference<Result<T>>()
        val t = thread { out.set(runCatching(work)) }
        t.join(20_000)
        assertFalse("it never ended", t.isAlive)
        return out.get()!!.getOrThrow()
    }

    private fun later(ms: Long) = System.nanoTime() + ms * 1_000_000

    // The app's log-out or lock lets its core go before its store is closed: a reminder button's
    // core, taking the gate at once, waits for it before it opens the same file.
    @Test
    fun aCoreOpenedAfterTheAppsCloseWaitsForItsStore() {
        val closing = ClosingStores()
        val c = Closing(300)
        closing.add(c.store)
        val (closed, openWhenOpened) = offMain {
            ReminderActions.gate.withLock { closing.await(later(10_000)) to c.open.get() }
        }
        assertTrue(closed)
        assertFalse("the app's store was closed before another core opened it", openWhenOpened)
    }

    // The wait is bounded: past its deadline it says so, and the store still closing stays for
    // the next one to wait for.
    @Test
    fun theWaitEndsAtItsDeadline() {
        val closing = ClosingStores()
        val c = Closing(600)
        closing.add(c.store)
        assertFalse(offMain { closing.await(later(100)) })
        assertTrue(c.open.get())
        assertTrue(offMain { closing.await(later(10_000)) })
        assertFalse(c.open.get())
    }

    // The wait under the gate needs only the closing cores' threads, never the gate: with the
    // gate held by the one waiting, each close still ends, and each waiter passes only after
    // every close.
    @Test
    fun theWaitNeverNeedsTheGate() {
        val closing = ClosingStores()
        val a = Closing(200, tryGate = true)
        val b = Closing(400, tryGate = true)
        closing.add(a.store)
        closing.add(b.store)
        val seen = java.util.concurrent.ConcurrentHashMap<String, List<Boolean>>()
        val app = thread { ReminderActions.gate.withLock { if (closing.await(later(10_000))) seen["app"] = listOf(a.open.get(), b.open.get()) } }
        val action = thread { ReminderActions.gate.withLock { if (closing.await(later(10_000))) seen["action"] = listOf(a.open.get(), b.open.get()) } }
        app.join(15_000)
        action.join(15_000)
        assertFalse("a waiter never ended", app.isAlive || action.isAlive)
        assertEquals(listOf(false, false), seen["app"])
        assertEquals(listOf(false, false), seen["action"])
        // Both closes ran while a waiter held the gate, and ended all the same.
        assertEquals(false, a.gateFree.get())
        assertEquals(false, b.gateFree.get())
    }

    // The app lets its core go: the store is on the list before a reminder's button can find
    // the app's core gone (AppViewModel.closeDriver, closeUnclaimed).
    @Test
    fun theAppsStoreIsWaitedForBeforeItsCoreIsGone() {
        val mine = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
        }
        val liveWhenAdded = AtomicReference<Any?>()
        val closing = object : ClosingStores() {
            override fun add(s: StoreClosed) {
                liveWhenAdded.set(ReminderActions.live)
                super.add(s)
            }
        }
        ReminderActions.live = mine
        try {
            ReminderActions.appLetsGo(StoreClosed(), mine, closing)
            assertTrue(liveWhenAdded.get() === mine)
            assertNull(ReminderActions.live)
        } finally {
            ReminderActions.live = null
        }
    }

    // A reminder button's core waits for a store still closing only until its deadline (a
    // receiver's ~10 s): then it opens nothing, and the action waits on disk for the job.
    @Test
    fun aReminderButtonsCoreGivesUpAtItsDeadline() {
        val c: Context = ApplicationProvider.getApplicationContext()
        val stuck = StoreClosed()
        ReminderActions.closing.add(stuck)
        try {
            val session = Session("https://example.invalid", "a@example.invalid", "u1", "t")
            val start = System.nanoTime()
            val d = offMain { runCatching { ReminderActions.open(c, session, ReminderActions.Notes(later(300))) }.getOrNull() }
            assertNull(d)
            assertTrue("it waited for the store", (System.nanoTime() - start) / 1_000_000 >= 250)
        } finally {
            stuck.done()
            offMain { ReminderActions.closing.await(later(1_000)) }
        }
    }

    // The store's close is told only after [then] (deleting its file, say) ran: a core opened
    // next waits for both.
    @Test
    fun theCloseIsToldAfterThen() {
        val s = StoreClosed()
        val doneDuringThen = AtomicReference<Boolean>()
        offMain { s.doneAfter { doneDuringThen.set(s.await(0)) } }
        assertEquals(false, doneDuringThen.get())
        assertTrue(offMain { s.await(0) })
        // A [then] that throws still tells it.
        val t = StoreClosed()
        offMain { runCatching { t.doneAfter { error("x") } } }
        assertTrue(offMain { t.await(0) })
    }
}
