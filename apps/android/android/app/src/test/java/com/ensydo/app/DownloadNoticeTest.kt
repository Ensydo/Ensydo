package com.ensydo.app

import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class DownloadNoticeTest : AppTest() {

    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val uri = Uri.parse("content://media/external/downloads/42")

    private fun notice() = shadowOf(nm).allNotifications.single { it.channelId == "downloads" }

    /** An app that opens PDFs, as a phone has. */
    private fun pdfViewer() {
        val viewer = ComponentName("org.example.pdf", "org.example.pdf.View")
        val pm = shadowOf(c.packageManager)
        pm.addActivityIfNotPresent(viewer)
        pm.addIntentFilterForActivity(
            viewer,
            IntentFilter(Intent.ACTION_VIEW).apply {
                addCategory(Intent.CATEGORY_DEFAULT)
                addDataType("application/pdf")
            },
        )
    }

    @Test
    fun aTapOpensTheFile() {
        pdfViewer()
        DownloadNotice.show(c, uri, "Invoice.pdf", "application/pdf")
        val n = notice()
        assertEquals("Invoice.pdf", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Saved to Downloads · tap to open", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
        val i = shadowOf(n.contentIntent).savedIntent
        assertTrue(shadowOf(n.contentIntent).isActivityIntent)
        assertEquals(Intent.ACTION_VIEW, i.action)
        assertEquals(uri, i.data)
        assertEquals("application/pdf", i.type)
        // The viewer may read it.
        assertTrue(i.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(NoticeGroup.GROUP, n.group)
    }

    @Test
    fun withoutAnAppForItsTypeTheTapOpensDownloads() {
        DownloadNotice.show(c, uri, "data.xyz", "application/x-xyz")
        assertEquals(DownloadManager.ACTION_VIEW_DOWNLOADS, shadowOf(notice().contentIntent).savedIntent.action)
    }

    @Test
    fun theLockScreenShowsNoFileName() {
        DownloadNotice.show(c, uri, "Medical report.pdf", "application/pdf")
        val n = notice()
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("Download complete", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        assertNull(n.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT))
    }

    @Test
    fun quietAndInTheAppsLanguage() {
        snapshot("locale" to "de")
        DownloadNotice.show(c, uri, "a.pdf", "application/pdf")
        val ch = nm.getNotificationChannel("downloads")
        assertEquals(NotificationManager.IMPORTANCE_LOW, ch.importance)
        assertEquals("Download abgeschlossen", notice().publicVersion.extras.getString(Notification.EXTRA_TITLE))
    }

    @Test
    fun eachFileHasItsOwn() {
        DownloadNotice.show(c, uri, "a.pdf", "application/pdf")
        DownloadNotice.show(c, Uri.parse("content://media/external/downloads/43"), "b.pdf", "application/pdf")
        assertEquals(2, shadowOf(nm).allNotifications.count { it.channelId == "downloads" })
    }
}
