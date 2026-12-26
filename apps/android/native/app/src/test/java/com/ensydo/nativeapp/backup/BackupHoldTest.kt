package com.ensydo.nativeapp.backup

import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.provider.DocumentsContract
import androidx.test.core.app.ApplicationProvider
import androidx.work.ListenableWorker.Result
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.workDataOf
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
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

/** A long backup's job (SOqbKiwX): it runs as long as the backup, and only it shows the progress. */
// @feature:backup.auto-folder
@RunWith(RobolectricTestRunner::class)
class BackupHoldTest {
    private val c: Application = ApplicationProvider.getApplicationContext()
    private val nm = c.getSystemService(NotificationManager::class.java)
    private val clock = AtomicLong(1_000)

    private val tree = DocumentsContract.buildTreeDocumentUri("com.ensydo.test.folder", "root")

    @Before
    fun aFolder() {
        BackupFolder.chosen(c, tree, "ada")
    }

    @After
    fun over() {
        BackupHold.run?.let(BackupHold::end)
    }

    private fun shown(tag: String) = nm.activeNotifications.firstOrNull { it.tag == tag }?.notification
    private val bar get() = shown(BackupNotice.PROGRESS_TAG)
    private val result get() = shown(BackupNotice.TAG)
    private fun Notification.text(key: String) = extras.getCharSequence(key)?.toString()

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            Thread.sleep(10)
        }
    }

    private fun work(r: BackupHold.Run) =
        TestListenableWorkerBuilder<BackupHoldWork>(c).setInputData(workDataOf(BackupHoldWork.RUN to r.id)).build()

    private fun tell(r: BackupHold.Run, bytes: Long?) = Thread { BackupHold.tell(c, r, "ada", bytes) }.apply { start() }.join()

    @Test
    fun aLongOneShowsHowFarItIsAndThatItsSaved() {
        val r = BackupHold.start(notify = true, clock::get)
        clock.addAndGet(BackupHold.SHOW_AFTER_MS)
        val job = work(r).startWork()
        until("shown") { bar != null }
        assertEquals("Backing up…", bar!!.text(Notification.EXTRA_TITLE))
        assertTrue(bar!!.extras.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE))
        assertTrue(bar!!.flags and Notification.FLAG_ONGOING_EVENT != 0)
        r.at(1, 200_000_000)
        clock.addAndGet(BackupHold.STEP_MS)
        r.at(50_000_000, 200_000_000)
        until("moved on") { bar?.extras?.getInt(Notification.EXTRA_PROGRESS) == 250 }
        assertEquals("50 MB of 200 MB", bar!!.text(Notification.EXTRA_SUB_TEXT))
        assertFalse(job.isDone)

        BackupHold.end(r)
        assertEquals(Result.success(), job.get(10, TimeUnit.SECONDS))
        assertNull(bar)
        tell(r, 200_000_000)
        assertEquals("Backup saved", result!!.text(Notification.EXTRA_TITLE))
        // Android takes it away by itself: no summary of the app's group stays behind it.
        assertTrue(result!!.timeoutAfter > 0)
        assertEquals(1, nm.activeNotifications.size)
    }

    @Test
    fun nothingAboutThemStaysOrComesOnceTheFolderIsLetGo() {
        val r = BackupHold.start(notify = true, clock::get)
        tell(r, null)
        assertEquals("Backup failed", result!!.text(Notification.EXTRA_TITLE))
        // A log-out, or Stop backing up.
        BackupFolder.forget(c)
        assertEquals(0, nm.activeNotifications.size)
        tell(r, null)
        clock.addAndGet(BackupHold.SHOW_AFTER_MS)
        tell(r, 200)
        assertEquals(0, nm.activeNotifications.size)
    }

    @Test
    fun aQuickOneSaysNothingUnlessItFailed() {
        val r = BackupHold.start(notify = true, clock::get)
        val job = work(r).startWork()
        r.at(1, 2)
        Thread.sleep(100)
        assertNull(bar)
        BackupHold.end(r)
        job.get(10, TimeUnit.SECONDS)
        tell(r, null)
        assertEquals("Backup failed", result!!.text(Notification.EXTRA_TITLE))
        // The next one saved takes that away.
        tell(BackupHold.start(notify = true, clock::get), 2)
        assertNull(result)
    }

    // wyfdUidW, the Capacitor app's: its progress was posted on after Android ended the service.
    @Test
    fun endedByAndroidItsProgressGoesAndStaysAway() {
        val r = BackupHold.start(notify = true, clock::get)
        clock.addAndGet(BackupHold.SHOW_AFTER_MS)
        val job = work(r).startWork()
        until("shown") { bar != null }
        job.cancel(true)
        until("gone") { bar == null }
        r.at(1, 2)
        clock.addAndGet(1_000)
        r.at(1, 2)
        Thread.sleep(2 * BackupHold.STEP_MS)
        assertNull(bar)
        // Started again by Android, with the backup still running: shown again.
        val again = work(r).startWork()
        until("shown again") { bar != null }
        BackupHold.end(r)
        again.get(10, TimeUnit.SECONDS)
        assertNull(bar)
    }

    @Test
    fun theAppEndedMeanwhileLeavesNoNotificationBehind() {
        val r = BackupHold.start(notify = true, clock::get)
        Thread { BackupNotice.progress(c, null) }.apply { start() }.join()
        assertNotNull(bar)
        // A new process: nothing runs.
        BackupHold.end(r)
        assertEquals(Result.success(), work(r).startWork().get(10, TimeUnit.SECONDS))
        assertNull(bar)
    }

    // @feature:backup.download
    @Test
    fun aDownloadIsKeptGoingWithoutANotification() {
        val r = BackupHold.start(notify = false, clock::get)
        clock.addAndGet(BackupHold.SHOW_AFTER_MS)
        val job = work(r).startWork()
        Thread.sleep(100)
        assertFalse(job.isDone)
        assertNull(bar)
        BackupHold.end(r)
        job.get(10, TimeUnit.SECONDS)
        tell(r, null)
        assertNull(result)
    }

    @Test
    fun theFileSaysHowMuchOfItIsWritten() {
        val dir = File(c.cacheDir, "hold").apply { mkdirs() }
        val manifest = File(dir, "m").apply { writeBytes(ByteArray(10)) }
        val records = File(dir, "r").apply { writeBytes(ByteArray(300_000)) }
        val at = mutableListOf<Long>()
        val written = BackupZip.write(ByteArrayOutputStream(), manifest, records, 1_797_332_400_000L) { at += it }
        assertEquals(at.sorted(), at)
        assertTrue(at.count { it in 10..300_000 } > 2)
        assertTrue(at.last() in 300_010..written.bytes)
        // Moved on every half a second, and never past the end; a quick one says nothing.
        val r = BackupHold.start(notify = true, clock::get)
        r.at(1, 100)
        r.at(2, 100)
        assertNull(r.progress.value)
        clock.addAndGet(BackupHold.STEP_MS)
        r.at(3, 100)
        r.at(4, 100)
        assertEquals(BackupProgress(3, 100), r.progress.value)
        clock.addAndGet(BackupHold.STEP_MS)
        r.at(140, 100)
        assertEquals(BackupProgress(100, 100), r.progress.value)
    }
}
