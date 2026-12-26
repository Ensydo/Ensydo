package com.ensydo.nativeapp.reminders

import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.Downloads
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.io.File

/** A saved attachment is told in a notification that opens it (the Capacitor app's `DownloadNotice`). */
// @feature:attachments.download-share
@RunWith(RobolectricTestRunner::class)
class DownloadNoticeTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val uri = Uri.parse("content://media/external/downloads/7")

    private fun offMain(work: () -> Unit) {
        var out: Result<Unit>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        out!!.getOrThrow()
    }

    private fun told(): List<Notification> = nm.activeNotifications.filter { it.tag == DownloadNotice.TAG }.map { it.notification }

    private fun title(n: Notification) = n.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()

    @Test
    fun aTapOpensTheFileAndTheLockScreenDoesntNameIt() {
        val viewer = ComponentName("pdf.app", "pdf.app.View")
        shadowOf(c.packageManager).apply {
            addActivityIfNotPresent(viewer)
            addIntentFilterForActivity(viewer, IntentFilter(Intent.ACTION_VIEW).apply {
                addCategory(Intent.CATEGORY_DEFAULT)
                addDataScheme("content")
                addDataType("application/pdf")
            })
        }
        offMain { DownloadNotice.show(c, uri, "Lease.pdf", "application/pdf", DownloadNotice.turn()) }
        val n = told().single()
        assertEquals("Lease.pdf", title(n))
        assertEquals("Download complete", title(n.publicVersion))
        val tap = shadowOf(n.contentIntent).savedIntent
        assertEquals(Intent.ACTION_VIEW to uri, tap.action to tap.data)

        // Logging out takes the name away with the account.
        offMain { Notices.clear(c) }
        assertEquals(emptyList<Notification>(), told())
    }

    @Test
    fun aSaveThatEndsAfterLoggingOutIsntTold() {
        val turn = DownloadNotice.turn()
        offMain { Notices.clear(c) }
        offMain { DownloadNotice.show(c, uri, "Lease.pdf", "application/pdf", turn) }
        assertEquals(emptyList<Notification>(), nm.activeNotifications.map { it.notification })
    }

    @Test
    fun withItsChannelOffNothingShowsNotEvenTheSummary() {
        nm.createNotificationChannel(NotificationChannel(DownloadNotice.CHANNEL, "Downloads", NotificationManager.IMPORTANCE_NONE))
        offMain { DownloadNotice.show(c, uri, "Lease.pdf", "application/pdf", DownloadNotice.turn()) }
        assertEquals(emptyList<Notification>(), nm.activeNotifications.map { it.notification })
    }

    @Test
    fun withoutAnAppForItATapOpensDownloads() {
        assertEquals(DownloadManager.ACTION_VIEW_DOWNLOADS, DownloadNotice.open(c, uri, "application/x-odd").action)
    }

    @Test
    fun onlyASavedFileIsTold() {
        val file = File(c.cacheDir, "a.txt").apply { writeText("hello") }
        offMain { assertNull(Downloads.save(c, File(c.cacheDir, "gone"), "gone.txt", "text/plain")) }
        assertEquals(emptyList<Notification>(), told())
        offMain { assertNotNull(Downloads.save(c, file, "Notes.txt", "text/plain")) }
        assertEquals(listOf("Notes.txt"), told().map(::title))
    }
}
