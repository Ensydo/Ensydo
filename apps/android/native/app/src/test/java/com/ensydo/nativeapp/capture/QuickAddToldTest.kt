package com.ensydo.nativeapp.capture

import com.ensydo.nativeapp.AddEnds
import com.ensydo.nativeapp.quickAdd
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The quick-add notification's title on the app's core, told as it is (YAFjltcK): written only
 * once the core's add ended with the task, failed only when nothing was or will be written, and
 * never kept in memory for an unlock that comes after its time.
 */
class QuickAddToldTest {
    private fun soon(ms: Long) = System.nanoTime() + ms * 1_000_000

    // @feature:capture.quick-add-notification
    @Test
    fun notUnlockedInTimeIsFailedAndNeverSentLater() = runBlocking {
        val ends = AddEnds()
        val unlock = CompletableDeferred<Unit>()
        var sent = 0
        val told = ends.quickAdd(soon(50), { unlock.await() }) { sent++; true }
        assertEquals(false, told)
        // The app unlocks afterwards: the title isn't added then (it was told as failed).
        unlock.complete(Unit)
        delay(50)
        assertEquals(0, sent)
    }

    // @feature:capture.quick-add-notification
    @Test
    fun writtenOnlyOnceTheCoreEndedItsAdd() = runBlocking {
        val ends = AddEnds()
        val told = async(start = CoroutineStart.UNDISPATCHED) { ends.quickAdd(soon(5_000), {}) { ends.sent(); true } }
        yield()
        ends.ended("t1")
        assertEquals(true, told.await())
    }

    // @feature:capture.quick-add-notification
    @Test
    fun theCoresFailedAddIsFailed() = runBlocking {
        val ends = AddEnds()
        val told = async(start = CoroutineStart.UNDISPATCHED) { ends.quickAdd(soon(5_000), {}) { ends.sent(); true } }
        yield()
        ends.ended(null)
        assertEquals(false, told.await())
        // Not sent at all (closing): failed at once.
        assertEquals(false, ends.quickAdd(soon(5_000), {}) { false })
    }

    // Sent, its end not come in time: it may still be written, so it's not told as failed.
    // @feature:capture.quick-add-notification
    @Test
    fun sentWithoutAnEndIsNotFailed() = runBlocking {
        val ends = AddEnds()
        val told = ends.quickAdd(soon(50), {}) { ends.sent(); true }
        assertNull(told)
        assertFalse(told == false)
    }

    // An event that isn't an add failed as one: the count is off from then on, the id isn't.
    // @feature:capture.quick-add-over-apps
    @Test
    fun aTaskNamedByTheShellIsKnownByItsId() = runBlocking {
        val ends = AddEnds()
        ends.ended(null)
        val told = async(start = CoroutineStart.UNDISPATCHED) { ends.written("t1") }
        ends.sent()
        ends.ended("other")
        yield()
        assertFalse(told.isCompleted)
        ends.ended("t1")
        assertEquals(true, told.await())
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun oneTheCoreFailedIsNotWritten() = runBlocking {
        val ends = AddEnds()
        val told = async(start = CoroutineStart.UNDISPATCHED) { ends.written("t1") }
        ends.sent()
        ends.ended(null)
        assertEquals(false, told.await())
    }
}
