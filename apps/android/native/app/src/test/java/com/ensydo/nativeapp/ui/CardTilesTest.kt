package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.AttachPreviews
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.Preview
import com.ensydo.nativeapp.PreviewSource
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.Upload
import com.ensydo.nativeapp.notes.NotesComposeTest
import java.io.File
import java.util.Collections
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The card's files shown the way they're used (AttachmentList.svelte): pictures and videos as
 * tiles, documents as pages, the others as rows; previews asked for only near the screen, swapped
 * in when they come; a picture on its way shown from its own bytes (hb4sVXgG).
 */
// @feature:attachments.add
@Config(qualifiers = "w360dp-h640dp")
class CardTilesTest : NotesComposeTest() {
    private fun pic(i: Int) = CardAttachment("p$i", "Photo $i.jpg", "image", "media", "JPG", "mb", "2.4", size = 2_400_000)

    private val video = CardAttachment("v1", "Clip.mp4", "video", "media", "MP4", "mb", "12", size = 12_000_000)
    private val pdf = CardAttachment("d1", "Lease.pdf", "pdf", "page", "PDF", "kb", "312", size = 312_000)
    private val zip = CardAttachment("z1", "Backup.zip", "zip", "row", "ZIP", "gb", "1.2")

    private fun image() = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).asImageBitmap()

    /** A test's previews: what's [ready] in memory, [later] for the ones that come when asked, and who asked. */
    private inner class Fake(
        val ready: Map<String, Preview> = emptyMap(),
        val later: Map<String, CompletableDeferred<Preview?>> = emptyMap(),
        val localOf: Map<String, Preview> = emptyMap(),
    ) : PreviewSource {
        val asked: MutableList<String> = Collections.synchronizedList(mutableListOf())

        override fun known(id: String) = ready[id]

        override suspend fun preview(item: String, a: CardAttachment): Preview? {
            asked += a.id
            return ready[a.id] ?: later[a.id]?.await()
        }

        override fun knownLocal(transfer: String): Preview? = null

        override suspend fun local(transfer: String, source: String): Preview? = localOf[source]
    }

    private lateinit var view: View

    private fun show(attachments: List<CardAttachment>, source: PreviewSource, uploads: List<Upload> = emptyList(), onOpen: (CardAttachment) -> Unit = {}) =
        rule.setContent {
            view = LocalView.current
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("scroll")) {
                    CardAttachments(attachments, uploads, onOpen = onOpen, onRemove = {}, item = "task", previews = source)
                }
            }
        }

    // A tile's preview is in its tap's merged node: looked for in the tree unmerged.
    private fun seen(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().size

    private fun scrolled() = rule.onNodeWithTag("scroll").fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    private fun open(name: String) = hasContentDescription("Open $name")

    @Test
    fun picturesAndVideosAreTilesDocumentsPagesTheOthersRows() {
        show(listOf(pic(1), video, pdf, zip), Fake())
        rule.onNode(open("Photo 1.jpg") and hasAnyAncestor(hasTestTag("attachment-grid"))).assertExists()
        rule.onNode(open("Clip.mp4") and hasAnyAncestor(hasTestTag("attachment-grid"))).assertExists()
        rule.onNode(open("Lease.pdf") and hasAnyAncestor(hasTestTag("attachment-pages"))).assertExists()
        rule.onNode(open("Backup.zip") and !hasAnyAncestor(hasTestTag("attachment-grid")) and !hasAnyAncestor(hasTestTag("attachment-pages"))).assertExists()
    }

    @Test
    fun aPreviewInMemoryShowsInTheFirstFrame() {
        rule.mainClock.autoAdvance = false
        show(listOf(pic(1)), Fake(ready = mapOf("p1" to Preview(image()))))
        assertEquals(1, seen("attachment-preview"))
    }

    @Test
    fun aPreviewThatComesLaterSwapsIn() {
        val later = CompletableDeferred<Preview?>()
        val fake = Fake(later = mapOf("p1" to later))
        show(listOf(pic(1)), fake)
        await { fake.asked.isNotEmpty() }
        assertEquals(1, seen("attachment-placeholder"))
        assertEquals(0, seen("attachment-preview"))
        later.complete(Preview(image()))
        await { seen("attachment-preview") == 1 }
        assertEquals(0, seen("attachment-placeholder"))
    }

    @Test
    fun aVideoShowsItsFrameAndLength() {
        show(listOf(video), Fake(ready = mapOf("v1" to Preview(image(), duration = 72_000))))
        assertEquals(1, seen("attachment-preview"))
        rule.onNode(hasTestTag("attachment-duration") and androidx.compose.ui.test.hasText("1:12"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aPdfShowsItsFirstPageAndPageCount() {
        show(listOf(pdf), Fake(ready = mapOf("d1" to Preview(image(), pages = 3))))
        assertEquals(1, seen("attachment-preview"))
        rule.onNode(hasTestTag("attachment-under") and androidx.compose.ui.test.hasText("3 pages"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aPictureOnItsWayShowsItsOwnBytes() {
        val uploads = listOf(
            Upload("t1", "task", "Photo.jpg", sent = 10, total = 100, source = "content://picked/1"),
            Upload("t2", "task", "Notes.txt"),
        )
        show(emptyList(), Fake(localOf = mapOf("content://picked/1" to Preview(image()))), uploads)
        await { seen("attachment-local") == 1 }
        rule.onNode(hasTestTag("attachment-uploading") and hasAnyAncestor(hasTestTag("attachment-grid"))).assertExists()
        // A file that isn't a picture keeps its row.
        rule.onNode(hasTestTag("attachment-uploading") and !hasAnyAncestor(hasTestTag("attachment-grid"))).assertExists()
    }

    @Test
    fun manyPicturesAskOnlyForTheOnesNearTheScreen() {
        val many = List(60) { pic(it) }
        val fake = Fake(later = many.associate { it.id to CompletableDeferred() })
        show(many, fake)
        await { fake.asked.isNotEmpty() }
        rule.waitForIdle()
        val first = fake.asked.toSet()
        assertTrue("p0" in first)
        assertTrue("asked for ${first.size} of 60", first.size < 40)
        assertTrue("p59" !in first)
        // Scrolled down, the others are asked for as they near.
        rule.onNodeWithTag("scroll").performScrollToNode(open("Photo 59.jpg"))
        await { "p59" in fake.asked }
    }

    /**
     * A swipe over the pictures scrolls them and opens none, also when the app was too busy to see
     * any of it before the finger was up: its moves then come as one, the finger's lift right behind.
     */
    @Test
    fun aSwipeSeenOnlyOnceItsOverOpensNoPicture() {
        val opened = mutableListOf<String>()
        show(List(60) { pic(it) }, Fake(), onOpen = { opened += it.id })
        val from = rule.onNode(open("Photo 9.jpg")).fetchSemanticsNode().boundsInRoot.center
        val down = SystemClock.uptimeMillis()
        fun at(action: Int, ms: Long, up: Float) = MotionEvent.obtain(down, down + ms, action, from.x, from.y - up, 0)
        rule.runOnUiThread {
            val swipe = at(MotionEvent.ACTION_MOVE, 16, 30f)
            for (i in 2..9) swipe.addBatch(down + 16L * i, from.x, from.y - 30f * i, 1f, 1f, 0)
            listOf(at(MotionEvent.ACTION_DOWN, 0, 0f), swipe, at(MotionEvent.ACTION_UP, 150, 270f)).forEach(view::dispatchTouchEvent)
        }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), opened)
        assertTrue("not scrolled", scrolled() > 0f)
        // A tap there does open one.
        rule.onNodeWithTag("scroll").performTouchInput { click(center) }
        rule.waitForIdle()
        assertEquals(1, opened.size)
    }

    @Test
    fun atMostTwoPreviewsAreMadeAtOnce() = runBlocking {
        val files = FilesHub()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val opened = Collections.synchronizedList(mutableListOf<Pair<String, String>>())
        val dir = File("build/tmp/previews").apply { mkdirs() }
        val previews = AttachPreviews(
            files,
            resolve = { name -> File(dir, name) },
            discard = { name -> File(dir, name).delete() },
            open = { _, id, transfer -> opened += id to transfer; true },
            readLocal = { null },
            scope = scope,
            make = { _, _ -> Preview(image()) },
        )
        val pictures = List(5) { pic(it) }
        val asks = pictures.map { a -> scope.async { previews.preview("task", a) } }
        fun openedNow() = synchronized(opened) { opened.toList() }
        withTimeout(5_000) { while (openedNow().size < 2) Thread.sleep(5) }
        Thread.sleep(100)
        assertEquals(2, openedNow().size)
        // Each one done lets the next start; never more than two open.
        var done = 0
        while (done < 5) {
            val (id, transfer) = withTimeout(5_000) {
                while (openedNow().size <= done) Thread.sleep(5)
                openedNow()[done]
            }
            File(dir, "$transfer.plain").writeText("x")
            files.note(FilesNote.Done("open", "task", transfer, id, "opened", null, "$transfer.plain", null, null, null))
            done++
            Thread.sleep(20)
            assertTrue(openedNow().size - done <= 2)
        }
        asks.awaitAll().forEach { assertNotNull(it) }
        // Made once: in memory now, and the decrypted files are gone.
        pictures.forEach { assertNotNull(previews.known(it.id)) }
        assertEquals(0, dir.listFiles()!!.count { it.name.endsWith(".plain") })
        scope.cancel()
    }

    @Test
    fun aPictureAttachedFromHereKeepsItsOwnThumbnail() = runBlocking {
        val files = FilesHub()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val local = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888)
        var opens = 0
        val previews = AttachPreviews(files, { null }, {}, { _, _, _ -> opens++; true }, readLocal = { local }, scope = scope)
        files.started(Upload("t1", "task", "Photo.jpg", source = "content://picked/1"))
        assertNotNull(previews.local("t1", "content://picked/1"))
        // The collector of ends runs on the scope: give it a moment to start.
        Thread.sleep(100)
        files.note(FilesNote.Done("attach", "task", "t1", "p1", "attached", null, null, null, null, null))
        withTimeout(5_000) { while (previews.known("p1") == null) Thread.sleep(5) }
        assertNotNull(previews.preview("task", pic(1)))
        assertEquals(0, opens)
        scope.cancel()
    }

    /** A real [AttachPreviews] over a test's folder: what it opened (id, transfer), and the core's end for each. */
    private inner class Real(
        make: (String, File) -> Preview? = { _, _ -> Preview(image()) },
        metered: () -> Boolean = { false },
    ) {
        val files = FilesHub()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val dir = File("build/tmp/previews-${System.nanoTime()}").apply { mkdirs() }
        val opened: MutableList<Pair<String, String>> = Collections.synchronizedList(mutableListOf())
        val previews = AttachPreviews(
            files,
            resolve = { name -> File(dir, name) },
            discard = { name -> File(dir, name).delete() },
            open = { _, id, transfer -> opened += id to transfer; true },
            readLocal = { Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888) },
            scope = scope,
            make = make,
            metered = metered,
        )

        fun openedNow() = synchronized(opened) { opened.toList() }

        suspend fun opens(n: Int) = withTimeout(5_000) { while (openedNow().size < n) delay(5) }

        /** The core's end of the [i]th open: its decrypted file, on disk until it's discarded. */
        fun end(i: Int) {
            val (id, transfer) = openedNow()[i]
            File(dir, "$transfer.plain").writeText("x")
            files.note(FilesNote.Done("open", "task", transfer, id, "opened", null, "$transfer.plain", null, null, null))
        }

        fun plain() = dir.listFiles()!!.count { it.name.endsWith(".plain") }

        /** Waits until no decrypted file is left (a cancelled preview discards its file as it ends, on its own thread). */
        suspend fun noneLeft() = withTimeout(5_000) { while (plain() > 0) delay(5) }
    }

    @Test
    fun aCancelledOpenWhoseEndComesLateStillDeletesItsFile() = runBlocking {
        val r = Real()
        val ask = r.scope.async { r.previews.preview("task", pic(1)) }
        r.opens(1)
        ask.cancelAndJoin()
        r.end(0)
        r.noneLeft()
        assertNull(r.previews.known("p1"))
        r.scope.cancel()
    }

    @Test
    fun theLastTileLeavingCancelsItsPreviewAndFreesItsSlot() = runBlocking {
        val r = Real()
        // Both tiles wait for the one preview before either leaves: started undispatched, each has
        // joined it when its async returns (dispatched, the second could join only after the first
        // left, and start a preview of its own: a second open the test took for the later tile's).
        val first = r.scope.async(start = CoroutineStart.UNDISPATCHED) { r.previews.preview("task", pic(1)) }
        val second = r.scope.async(start = CoroutineStart.UNDISPATCHED) { r.previews.preview("task", pic(1)) }
        r.opens(1)
        // One tile still waits: the preview goes on.
        first.cancelAndJoin()
        delay(50)
        assertTrue(second.isActive)
        // The last one leaves: cancelled, so a later tile asks afresh.
        second.cancelAndJoin()
        val again = r.scope.async { r.previews.preview("task", pic(1)) }
        r.opens(2)
        r.end(1)
        assertNotNull(withTimeout(5_000) { again.await() })
        // The first open's late end: its file goes too.
        r.end(0)
        r.noneLeft()
        r.scope.cancel()
    }

    @Test
    fun aPreviewThatFailsToMakeStillDeletesItsFileAndIsntTriedAgain() = runBlocking {
        val r = Real(make = { _, _ -> error("not a picture") })
        val ask = r.scope.async { r.previews.preview("task", pic(1)) }
        r.opens(1)
        r.end(0)
        assertNull(withTimeout(5_000) { ask.await() })
        assertEquals(0, r.plain())
        assertNull(r.previews.preview("task", pic(1)))
        assertEquals(1, r.openedNow().size)
        r.scope.cancel()
    }

    @Test
    fun resetForgetsEverythingAndKeepsNothingMadeAfter() = runBlocking {
        val r = Real()
        val ask = r.scope.async { r.previews.preview("task", pic(1)) }
        r.opens(1)
        r.end(0)
        assertNotNull(withTimeout(5_000) { ask.await() })
        r.files.started(Upload("t1", "task", "Photo.jpg", source = "content://picked/1"))
        assertNotNull(r.previews.local("t1", "content://picked/1"))
        r.previews.reset()
        assertNull(r.previews.known("p1"))
        assertNull(r.previews.knownLocal("t1"))
        // A preview under way when the account goes: its end comes later, and nothing of it stays.
        val late = r.scope.async { r.previews.preview("task", pic(2)) }
        r.opens(2)
        r.previews.reset()
        r.end(1)
        runCatching { withTimeout(5_000) { late.await() } }
        r.noneLeft()
        assertNull(r.previews.known("p2"))
        r.scope.cancel()
    }

    @Test
    fun aPictureWhoseUploadEndedFirstIsntKept() = runBlocking {
        val r = Real()
        assertNotNull(r.previews.local("t9", "content://picked/9"))
        assertNull(r.previews.knownLocal("t9"))
        r.scope.cancel()
    }

    @Test
    fun onMobileDataALargeFileWaitsForAnotherNetwork() = runBlocking {
        var metered = true
        val r = Real(metered = { metered })
        assertNull(r.previews.preview("task", video))
        assertEquals(0, r.openedNow().size)
        // A small one is still made.
        val small = r.scope.async { r.previews.preview("task", pic(1)) }
        r.opens(1)
        r.end(0)
        assertNotNull(withTimeout(5_000) { small.await() })
        // Not kept as having none: tried again off mobile data.
        metered = false
        val later = r.scope.async { r.previews.preview("task", video) }
        r.opens(2)
        r.end(1)
        assertNotNull(withTimeout(5_000) { later.await() })
        r.scope.cancel()
    }
}
