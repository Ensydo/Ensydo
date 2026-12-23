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
}
