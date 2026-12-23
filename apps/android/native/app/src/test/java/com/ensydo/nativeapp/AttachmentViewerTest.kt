package com.ensydo.nativeapp

import android.net.Uri
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.ui.attachErrorWord
import java.io.File
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The attachments' viewer's state: opening, shown, handed on, discarded. */
// @feature:attachments.viewer
@RunWith(RobolectricTestRunner::class)
class AttachmentViewerTest {
    private val dir = File("/transfers")
    private val discarded = mutableListOf<String>()
    private val sent = mutableListOf<Triple<String, String, String>>()
    private var takes = true
    private val cancelled = mutableListOf<String>()
    private var n = 0
    private val viewer = AttachmentViewer(
        resolve = { name -> File(dir, name) },
        discard = { discarded += it },
        transferName = { "t${++n}" },
        send = { item, id, transfer -> sent += Triple(item, id, transfer); takes },
        cancel = { cancelled += it },
        work = TestScope(),
    )

    private fun attachment(id: String, kind: String) = CardAttachment(id, "$id.x", kind, "row", "FILE", null, null)

    private fun opened(transfer: String, kind: String = "image/jpeg") =
        FilesNote.Done("open", "task", transfer, null, "opened", null, "$transfer.plain", "Holiday.jpg", kind, 12)

    private fun failed(transfer: String?, code: String) = FilesNote.Done("open", "task", transfer, null, "failed", code, null, null, null, null)

    @Test
    fun anOpenedPictureShowsAndClosingDiscardsIt() {
        viewer.open("task", attachment("a1", "image"))
        assertEquals(listOf(Triple("task", "a1", "t1")), sent)
        assertEquals(setOf("a1"), viewer.opening.value.values.map { it.id }.toSet())
        // A second tap while it opens starts nothing.
        viewer.open("task", attachment("a1", "image"))
        assertEquals(1, sent.size)

        viewer.ended(opened("t1"))
        val shown = viewer.shown.value
        assertTrue(shown is Viewing.Image)
        assertEquals("Holiday.jpg", shown!!.name)
        assertEquals(File(dir, "t1.plain"), shown.file)
        assertTrue(viewer.opening.value.isEmpty())
        assertTrue(discarded.isEmpty())

        viewer.close()
        assertNull(viewer.shown.value)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun aPdfShowsInTheAppAndReplacesTheFileShownBefore() {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(opened("t1"))
        viewer.open("task", attachment("a2", "pdf"))
        viewer.ended(opened("t2", "application/pdf"))
        assertTrue(viewer.shown.value is Viewing.Pdf)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun eachKindShowsInTheApp() {
        fun shown(kind: String, n: Int): Viewing {
            viewer.open("task", attachment("a$n", kind))
            viewer.ended(opened("t$n", ""))
            return viewer.shown.value!!
        }
        val video = shown("video", 1) as Viewing.Media
        assertTrue(video.video)
        // Without a type from the core: any.
        assertEquals("application/octet-stream", video.mime)
        assertFalse((shown("audio", 2) as Viewing.Media).video)
        assertTrue(shown("text", 3) is Viewing.Text)
        assertTrue(shown("sheet", 4) is Viewing.Other)
        assertTrue(shown("zip", 5) is Viewing.Other)
        // Each replaced the one before, whose file went.
        assertEquals(listOf("t1.plain", "t2.plain", "t3.plain", "t4.plain"), discarded)
    }

    @Test
    fun aVideoThatDoesntPlayGetsTheOtherFilesPage() {
        viewer.open("task", attachment("a1", "video"))
        viewer.ended(opened("t1", "video/x-unknown"))
        viewer.cannotShow(viewer.shown.value!!)
        assertTrue(viewer.shown.value is Viewing.Other)
        assertTrue(discarded.isEmpty())
        viewer.close()
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    // @feature:attachments.download-share
    fun openWithHandsTheFileOnAndKeepsItShown() = runTest {
        viewer.open("task", attachment("a1", "doc"))
        viewer.ended(opened("t1", "application/msword"))
        val v = viewer.shown.value!!
        viewer.openWith(v)
        val h = viewer.handOffs.first()
        assertEquals(Hand.View, h.hand)
        viewer.handedOff(h)
        assertEquals(v, viewer.shown.value)
        // The other app may still read it: it goes at the next open.
        viewer.close()
        assertTrue(discarded.isEmpty())
        viewer.open("task", attachment("a2", "doc"))
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    // @feature:attachments.download-share
    fun openWithWithNoAppSaysSoAndSavesNothing() = runTest {
        viewer.open("task", attachment("a1", "zip"))
        viewer.ended(opened("t1", "application/zip"))
        viewer.openWith(viewer.shown.value!!)
        viewer.unhandled(viewer.handOffs.first())
        assertEquals(Notice.NoApp, viewer.notices.first())
        assertNull(withTimeoutOrNull(1_000) { viewer.handOffs.first() })
        viewer.close()
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun picturesPageAmongTheOnesListedWithThem() {
        val among = listOf(attachment("a1", "image"), attachment("p", "pdf"), attachment("a2", "image"))
        viewer.open("task", among[0], among = among)
        viewer.ended(opened("t1"))
        assertTrue(viewer.pages("a1"))
        val first = viewer.shown.value!!
        viewer.page(first, -1)
        assertEquals(1, sent.size)
        viewer.page(first, 1)
        // Once, and past the PDF.
        viewer.page(first, 1)
        assertEquals(listOf("a1", "a2"), sent.map { it.second })
        assertEquals(first, viewer.shown.value)
        viewer.ended(opened("t2"))
        assertEquals("a2", viewer.shown.value!!.id)
        assertEquals(listOf("t1.plain"), discarded)
        // Closed with a page on its way: it never pops up.
        viewer.page(viewer.shown.value!!, -1)
        viewer.close()
        assertEquals(listOf("t3"), cancelled)
        viewer.ended(opened("t3"))
        assertNull(viewer.shown.value)
    }

    @Test
    fun aFailedOpenEndsItsSpinnerAndSaysWhy() {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(failed("t1", "unreachable"))
        assertTrue(viewer.opening.value.isEmpty())
        assertNull(viewer.shown.value)
        assertEquals(R.string.attachment_offline, attachErrorWord(failed("t1", "unreachable")))
        assertEquals(R.string.attachment_load_failed, attachErrorWord(failed("t1", "corrupt")))
        assertEquals(R.string.attachment_no_app, attachErrorWord(failed(null, FilesHub.NO_APP)))
        assertNull(attachErrorWord(failed("t1", "cancelled")))
        assertNull(attachErrorWord(opened("t1")))
    }

    @Test
    // @feature:attachments.download-share
    fun aPictureNoAppCanShowIsKeptInDownloadsThenDiscarded() = runTest {
        viewer.open("task", attachment("a3", "image"))
        viewer.ended(opened("t1", "image/svg+xml"))
        viewer.cannotShow(viewer.shown.value!!)
        viewer.unhandled(viewer.handOffs.first())
        // The web downloads what it can't show: so does this.
        val save = viewer.handOffs.first()
        assertEquals(Hand.Save, save.hand)
        assertEquals("t1.plain", save.plain)
        assertTrue(save.fallback)
        assertTrue(discarded.isEmpty())
        viewer.saveEnded(save, null, picked = false)
        assertEquals(listOf("t1.plain"), discarded)
        // It failed: the card says no app can open it.
        val n = viewer.notices.first() as Notice.SaveFailed
        assertEquals("task", n.item)
        assertTrue(n.fallback)
    }

    @Test
    // @feature:attachments.download-share
    fun theShownFileSharesAndSavesAndStaysShown() = runTest {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(opened("t1"))
        val v = viewer.shown.value!!
        viewer.save(v)
        val save = viewer.handOffs.first()
        assertEquals(Hand.Save, save.hand)
        assertEquals("Holiday.jpg", save.name)
        viewer.saveEnded(save, Uri.parse("content://downloads/1"), picked = false)
        assertTrue(discarded.isEmpty())
        assertEquals(v, viewer.shown.value)
        val n = viewer.notices.first() as Notice.Saved
        assertEquals("Holiday.jpg", n.name)
        assertEquals("content://downloads/1", n.uri.toString())

        viewer.share(v)
        val share = viewer.handOffs.first()
        assertEquals(Hand.Share, share.hand)
        viewer.handedOff(share)
        // Shared: the other app may still read it after the viewer closes, so it goes at the next open.
        viewer.close()
        assertTrue(discarded.isEmpty())
        viewer.open("task", attachment("a2", "image"))
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    // @feature:attachments.download-share
    fun aSaveUnderWayKeepsTheFileWhenTheViewerCloses() = runTest {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(opened("t1"))
        viewer.save(viewer.shown.value!!)
        val save = viewer.handOffs.first()
        viewer.close()
        assertTrue(discarded.isEmpty())
        viewer.saveEnded(save, Uri.parse("content://downloads/1"), picked = false)
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    // @feature:attachments.download-share
    fun beforeAndroid10OneSaveAsksWhereAtATime() = runTest {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(opened("t1"))
        val v = viewer.shown.value!!
        viewer.save(v)
        viewer.save(v)
        val first = viewer.handOffs.first()
        val second = viewer.handOffs.first()
        assertTrue(viewer.askWhere(first))
        assertFalse(viewer.askWhere(second))
        assertEquals(first, viewer.answered())
        assertNull(viewer.answered())
        viewer.saveEnded(first, null, picked = true, cancelled = true)
        viewer.close()
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    // @feature:attachments.download-share
    fun aShareNobodyTookKeepsTheShownFileUntilItCloses() = runTest {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(opened("t1"))
        val v = viewer.shown.value!!
        viewer.share(v)
        viewer.unhandled(viewer.handOffs.first())
        assertTrue(viewer.notices.first() is Notice.ShareFailed)
        assertTrue(discarded.isEmpty())
        viewer.close()
        assertEquals(listOf("t1.plain"), discarded)
        // Closed: nothing more is shared or saved from it.
        viewer.share(v)
        viewer.save(v)
        assertNull(withTimeoutOrNull(1_000) { viewer.handOffs.first() })
    }

    @Test
    fun aPictureThisDeviceCantDrawGoesToAnotherApp() = runTest {
        viewer.open("task", attachment("a1", "image"))
        viewer.ended(opened("t1", "image/svg+xml"))
        val v = viewer.shown.value!!
        viewer.cannotShow(v)
        assertNull(viewer.shown.value)
        val h = viewer.handOffs.first()
        assertEquals("image/svg+xml", h.mime)
        assertEquals("t1.plain", h.plain)
        assertTrue(discarded.isEmpty())
    }

    @Test
    fun aCardThatClosesCancelsItsOpensAndTheirFilesNeverShow() {
        viewer.open("taskA", attachment("a1", "image"))
        viewer.open("taskB", attachment("b1", "image"))
        viewer.cardIs("taskB")
        assertEquals(listOf("t1"), cancelled)
        assertEquals(setOf("b1"), viewer.opening.value.values.map { it.id }.toSet())
        // A's file came anyway: discarded, not shown over B.
        viewer.ended(opened("t1"))
        assertNull(viewer.shown.value)
        assertEquals(listOf("t1.plain"), discarded)
        viewer.cardIs(null)
        assertEquals(listOf("t1", "t2"), cancelled)
        assertTrue(viewer.opening.value.isEmpty())
        // And it can be opened again.
        viewer.open("taskA", attachment("a1", "image"))
        assertEquals(3, sent.size)
    }

    @Test
    fun theAccountGoingLeavesNothingShownOpeningOrOnDisk() = runTest {
        val among = listOf(attachment("a1", "image"), attachment("a2", "image"))
        viewer.open("task", among[0], among = among)
        viewer.ended(opened("t1"))
        viewer.open("task", attachment("a2", "image"))
        // Given to another app, with no open from a card after it.
        viewer.openWith(viewer.shown.value!!)
        viewer.handedOff(viewer.handOffs.first())
        viewer.ended(opened("t2"))
        // Waiting to be shared, and shown.
        viewer.share(viewer.shown.value!!)
        viewer.page(viewer.shown.value!!, -1)
        assertTrue(discarded.isEmpty())

        viewer.reset()
        assertNull(viewer.shown.value)
        assertTrue(viewer.opening.value.isEmpty())
        assertFalse(viewer.pages("a1"))
        assertEquals(setOf("t1.plain", "t2.plain"), discarded.toSet())
        // The open under way: its file, if it comes, isn't shown.
        viewer.ended(opened("t3"))
        assertNull(viewer.shown.value)
        assertTrue("t3.plain" in discarded)
    }

    @Test
    // @feature:attachments.download-share
    fun pagingKeepsAFileGivenToAnotherApp() = runTest {
        val among = listOf(attachment("a1", "image"), attachment("a2", "image"))
        viewer.open("task", among[0], among = among)
        viewer.ended(opened("t1"))
        viewer.share(viewer.shown.value!!)
        viewer.handedOff(viewer.handOffs.first())
        viewer.page(viewer.shown.value!!, 1)
        viewer.ended(opened("t2"))
        assertTrue(discarded.isEmpty())
        // The next open from a card takes it.
        viewer.open("task", attachment("a3", "image"))
        assertEquals(listOf("t1.plain"), discarded)
    }

    @Test
    fun aTextUpToTheLimitShowsAndABiggerOneGetsTheOtherFilesPage() {
        val temp = kotlin.io.path.createTempDirectory("viewer").toFile()
        val texts = AttachmentViewer({ File(temp, it) }, {}, { "t${++n}" }, { _, _, _ -> true }, {}, TestScope())
        fun shown(size: Long): Viewing {
            val transfer = "t${n + 1}"
            java.io.RandomAccessFile(File(temp, "$transfer.plain"), "rw").use { it.setLength(size) }
            texts.open("task", attachment("a$size", "text"))
            texts.ended(opened(transfer, "text/plain"))
            return texts.shown.value!!
        }
        assertTrue(shown(AttachmentViewer.TEXT_VIEW_MAX) is Viewing.Text)
        assertTrue(shown(AttachmentViewer.TEXT_VIEW_MAX + 1) is Viewing.Other)
        temp.deleteRecursively()
    }

    @Test
    fun anOpenNoCoreTookEndsAtOnce() {
        takes = false
        viewer.open("task", attachment("a1", "image"))
        assertTrue(viewer.opening.value.isEmpty())
    }

    @Test
    fun anOpenedFileNobodyAskedForIsDiscarded() {
        viewer.ended(opened("t9"))
        assertNull(viewer.shown.value)
        assertEquals(listOf("t9.plain"), discarded)
        // Other flows' ends aren't the viewer's.
        viewer.ended(FilesNote.Done("attach", "task", "t8", "a1", "attached", null, null, null, null, null))
        assertEquals(listOf("t9.plain"), discarded)
    }
}
