package com.ensydo.nativeapp.core

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * A store's close as another thread waits for it ([Driver.closeAndWait]): [done] once the store
 * is closed (any thread), [await] blocks until then or [await]'s time is up.
 */
class StoreClosed {
    private val latch = CountDownLatch(1)

    fun done() = latch.countDown()

    /** Off the main thread: true once [done], false when [ms] went by first. */
    fun await(ms: Long): Boolean {
        OffMain.check("StoreClosed.await")
        return latch.await(ms, TimeUnit.MILLISECONDS)
    }

    /** Runs [then] (deleting the store's file, say), then [done]: one waiting for the close waits for both. */
    fun doneAfter(then: (() -> Unit)?) {
        try {
            then?.invoke()
        } finally {
            done()
        }
    }
}

/**
 * Cores over the app's store that are closing on their own thread ([Driver.close]: the app's
 * log-out, a lock, a view model cleared; a reminder button's core that took longer than its
 * wait): a core opened over the same file next (the app's, a reminder button's, a background
 * sync's, all under [com.ensydo.nativeapp.reminders.ReminderActions.gate]) first [await]s them,
 * so the store is never open twice. The wait needs only the closing core's own thread, never
 * the gate: no deadlock with whoever holds it.
 */
open class ClosingStores {
    private val closing = java.util.concurrent.ConcurrentLinkedQueue<StoreClosed>()

    /** [s] is closing (any thread, before the gate can be taken by another core). */
    open fun add(s: StoreClosed) {
        closing.add(s)
    }

    /**
     * Off the main thread: true once every store [add]ed is closed, false when [deadline]
     * ([System.nanoTime]) came first (those still open stay, for the next one to wait for).
     */
    fun await(deadline: Long): Boolean {
        for (s in closing) {
            val left = (deadline - System.nanoTime()) / 1_000_000
            if (left <= 0 || !s.await(left)) return false
            closing.remove(s)
        }
        return true
    }
}
