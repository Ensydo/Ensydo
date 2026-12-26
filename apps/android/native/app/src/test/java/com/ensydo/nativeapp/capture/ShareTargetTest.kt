package com.ensydo.nativeapp.capture

import android.app.Application
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AddEnds
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Shares saved as tasks, and the files of a new task's card that went without it (Eg4Ckg3E). */
// @feature:capture.share-target
@RunWith(RobolectricTestRunner::class)
class ShareTargetTest {
    private val unlocked = CompletableDeferred<Unit>()
    private val ends = AddEnds()
    private val sent = CopyOnWriteArrayList<JSONObject>()
    private val attached = CopyOnWriteArrayList<Pair<String, List<Uri>>>()
    private val opened = CopyOnWriteArrayList<String>()
    private val target = ShareTarget(
        CoroutineScope(Dispatchers.Unconfined),
        ApplicationProvider.getApplicationContext<Application>().contentResolver,
        ready = { unlocked.await() },
        addEnds = ends,
        send = { e -> sent += e(); true },
        attach = { task, files, _ -> attached += task to files },
        open = { opened += it },
    )
    private val file = Uri.parse("content://shared/scan.pdf")
    private val share = SharedIn("", "", listOf(file), 5)

    /** The files' names are read off the test's thread: at most 5 s until [what]. */
    private fun waitFor(what: () -> Boolean) {
        val until = System.nanoTime() + 5_000_000_000
        while (!what()) {
            check(System.nanoTime() < until) { "not in 5 s" }
            Thread.sleep(5)
        }
    }

    @Test
    fun aShareBecomesATaskWithItsFilesAndOpens() {
        target.take(share)
        assertEquals("nothing before it's unlocked", 0, sent.size)
        unlocked.complete(Unit)
        waitFor { sent.isNotEmpty() }
        assertEquals("shared", sent.single().getString("event"))
        assertEquals("scan.pdf", sent.single().getJSONArray("files").getString(0))
        ends.ended("task-1")
        waitFor { opened.isNotEmpty() }
        assertEquals(listOf("task-1" to listOf(file)), attached)
        assertEquals(listOf("task-1"), opened)
    }

    // The app says a share waits until each is saved or let go of.
    @Test
    fun aShareCountsAsUnsavedUntilItsTaskIsThere() {
        target.take(share)
        target.takeFiles(share, mine = { false }) {}
        assertEquals(2, target.waiting.value)
        assertEquals("both only in memory", 2, target.unkept.value)
        unlocked.complete(Unit)
        waitFor { sent.isNotEmpty() }
        assertEquals("sent, not saved yet", 2, target.waiting.value)
        ends.ended("task-1")
        waitFor { target.waiting.value == 0 }
        assertEquals(1, sent.size)
    }

    @Test
    fun filesOfAnotherAccountAreNotSavedInThisOne() {
        var account = "u1"
        target.takeFiles(share, mine = { account == "u1" }) {}
        account = "u2"
        unlocked.complete(Unit)
        // The next share is saved: the one before it was let go of, not held.
        target.take(SharedIn("Mine", "", emptyList(), 6))
        waitFor { sent.isNotEmpty() }
        assertEquals(listOf("Mine"), sent.map { it.getString("title") })
    }

    @Test
    fun filesWithoutTheirCardGoTheirOwnWayAndOpenNothing() {
        val went = CopyOnWriteArrayList<String>()
        unlocked.complete(Unit)
        target.takeFiles(share, mine = { true }) { went += it }
        waitFor { sent.isNotEmpty() }
        ends.ended("task-1")
        waitFor { went.isNotEmpty() }
        assertEquals(listOf("task-1"), went)
        assertEquals(emptyList<String>(), opened)
        assertEquals(emptyList<Any>(), attached)
    }
}
