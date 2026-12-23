package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachPreviews
import com.ensydo.nativeapp.AudioNow
import com.ensydo.nativeapp.AudioSource
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.Preview
import com.ensydo.nativeapp.PreviewSource
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.notes.NotesComposeTest
import java.io.File
import java.nio.file.Files
import java.util.Collections
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A new task's card shows its files as a task's card does (F5Jo95EE): pictures and videos as
 * tiles, documents as pages, from their own bytes on this device (no core, no upload); made only
 * near the screen; dropped when taken off, or at sign-out; carried to the upload and the
 * attachment when the task is added, so nothing is made again.
 */
// @feature:tasks.add-card-picks
@Config(qualifiers = "w360dp-h640dp")
class NewCardPreviewsTest : NotesComposeTest() {
    private val dir = Files.createTempDirectory("new-card").toFile()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val resolver get() = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver
    private val hub = FilesHub()
    private val drafts = DraftFiles()
    private val key = drafts.open("u1")

    /** The sources made from their own bytes, and the core's opens (none for a new card's files). */
    private val made: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private var opens = 0

    private fun image() = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).asImageBitmap()

    private fun previews(make: (String, String) -> Preview? = { kind, source -> AttachPreviews.localPreview(resolver, kind, source) }) =
        AttachPreviews(
            hub,
            resolve = { null },
            discard = {},
            open = { _, _, _ -> opens++; true },
            readLocal = { null },
            scope = scope,
            makeLocal = { kind, source -> made += source; make(kind, source) },
        )

    private fun staged(id: String, name: String, type: String, uri: Uri = Uri.parse("content://picked/$id")) = DraftFile(id, uri, name, 2_000, type)

    /** The card's row for [f], as the core gives it. */
    private fun row(f: DraftFile, kind: String, group: String, label: String) = CardAttachment(f.id, f.name, kind, group, label, "kb", "2", size = f.size)

    private fun show(rows: List<CardAttachment>, source: PreviewSource) = rule.setContent {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("scroll")) {
                CardAttachments(rows, emptyList(), onOpen = null, onRemove = {}, item = key, previews = source)
            }
        }
    }

    private fun source(p: AttachPreviews) = p.staged { id -> drafts.file(key, id) }

    private fun seen(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().size

    @After
    fun end() = scope.cancel()

    @Test
    fun aStagedPictureShowsAsATileFromItsOwnBytes() {
        val png = File(dir, "photo.png")
        png.outputStream().use { Bitmap.createBitmap(40, 30, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        val f = staged("s1", "Photo.png", "image/png", Uri.fromFile(png))
        drafts.add(key, listOf(f))
        show(listOf(row(f, "image", "media", "PNG")), source(previews()))
        await { seen("attachment-preview") == 1 }
        rule.onNode(hasTestTag("attachment") and hasAnyAncestor(hasTestTag("attachment-grid"))).assertExists()
        assertEquals(listOf(f.uri.toString()), made.toList())
        assertEquals(0, opens)
    }

    @Test
    fun aStagedTextShowsItsFirstLines() {
        val txt = File(dir, "list.txt").apply { writeText("Passport\nCharger\n") }
        val f = staged("s1", "List.txt", "text/plain", Uri.fromFile(txt))
        drafts.add(key, listOf(f))
        show(listOf(row(f, "text", "page", "TXT")), source(previews()))
        await { seen("attachment-lines") == 1 }
        rule.onNode(hasText("Charger"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aStagedVideoShowsItsFrameAndLengthAndAPdfItsPageAndPages() {
        val video = staged("v1", "Clip.mp4", "video/mp4")
        val pdf = staged("d1", "Lease.pdf", "application/pdf")
        drafts.add(key, listOf(video, pdf))
        val p = previews { kind, _ -> if (kind == "video") Preview(image(), duration = 72_000) else Preview(image(), pages = 3) }
        show(listOf(row(video, "video", "media", "MP4"), row(pdf, "pdf", "page", "PDF")), source(p))
        await { seen("attachment-preview") == 2 }
        rule.onNode(hasTestTag("attachment-duration") and hasText("1:12"), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag("attachment-under") and hasText("3 pages"), useUnmergedTree = true).assertExists()
        assertEquals(0, opens)
    }

    @Test
    fun aStagedRecordingKeepsItsRow() {
        val memo = staged("a1", "Memo.m4a", "audio/mp4")
        drafts.add(key, listOf(memo))
        val player = object : AudioSource {
            override val now = MutableStateFlow<AudioNow?>(null)
            override val previews: PreviewSource? = null
            override fun toggle(item: String, a: CardAttachment) = Unit
            override fun seek(item: String, a: CardAttachment, fraction: Float) = Unit
            override fun pause() = Unit
            override fun release(id: String) = Unit
        }
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                CompositionLocalProvider(LocalAudio provides player) {
                    CardAttachments(listOf(row(memo, "audio", "audio", "M4A")), emptyList(), onOpen = null, onRemove = {}, item = key, previews = source(previews()))
                }
            }
        }
        rule.waitForIdle()
        assertEquals(0, seen("audio-player"))
        assertEquals(1, seen("attachment"))
    }

    @Test
    fun onlyTheStagedFilesNearTheScreenAreMade() {
        val many = List(60) { staged("p$it", "Photo $it.jpg", "image/jpeg") }
        drafts.add(key, many)
        val p = previews { _, _ -> null }
        show(many.map { row(it, "image", "media", "JPG") }, source(p))
        await { made.isNotEmpty() }
        rule.waitForIdle()
        Thread.sleep(200)
        val first = made.toSet()
        assertTrue("made ${first.size} of 60", first.size < 40)
        assertTrue("content://picked/p59" !in first)
        // Scrolled down, the others are made as they near.
        rule.onNodeWithTag("scroll").performScrollToNode(hasContentDescription("Open Photo 59.jpg"))
        await { "content://picked/p59" in made }
    }

    /** The app's attach actions over a test's folder, with [p] as the cards' previews. */
    private fun actions(p: AttachPreviews, sent: MutableList<JSONObject>) = AttachActions(
        resolver,
        hub,
        CoroutineScope(Dispatchers.Unconfined),
        TakenFiles(File(dir, "taken")),
        { f -> Uri.fromFile(f) },
        drafts = drafts,
        io = Dispatchers.Unconfined,
        previews = { p },
    ) { e -> sent += e(); true }

    private fun att(f: DraftFile) = row(f, "image", "media", "JPG")

    @Test
    fun aStagedFileTakenOffOrThrownAwayDropsItsPreview() = runBlocking {
        val p = previews { _, _ -> Preview(image()) }
        val a = actions(p, mutableListOf())
        val off = staged("s1", "One.jpg", "image/jpeg")
        val thrown = staged("s2", "Two.jpg", "image/jpeg")
        drafts.add(key, listOf(off, thrown))
        val s = source(p)
        assertNotNull(s.preview(key, att(off)))
        assertNotNull(s.preview(key, att(thrown)))
        assertNotNull(s.known("s1"))
        a.unstage(key, "s1")
        assertNull(s.known("s1"))
        assertNotNull(s.known("s2"))
        a.throwAway(key)
        assertNull(s.known("s2"))
        // Asked for again once it's gone (a tile's last frame): nothing is made or kept.
        assertNull(s.preview(key, att(off)))
        assertNull(s.known("s1"))
    }

    @Test
    fun signingOutClearsTheStagedPreviews() = runBlocking {
        val p = previews { _, _ -> Preview(image()) }
        val f = staged("s1", "One.jpg", "image/jpeg")
        drafts.add(key, listOf(f))
        val s = source(p)
        assertNotNull(s.preview(key, att(f)))
        p.reset()
        assertNull(s.known("s1"))
        // One under way when the account goes keeps nothing.
        val hold = CompletableDeferred<Unit>()
        val slow = previews { _, _ -> runBlocking { hold.await() }; Preview(image()) }
        val late = scope.async { source(slow).preview(key, att(f)) }
        withTimeout(5_000) { while (made.size < 2) Thread.sleep(5) }
        slow.reset()
        hold.complete(Unit)
        runCatching { withTimeout(5_000) { late.await() } }
        assertNull(source(slow).known("s1"))
    }

    @Test
    fun addedAStagedPicturesPreviewIsItsUploadsThenItsAttachments() = runBlocking {
        val p = previews { _, _ -> Preview(image()) }
        val sent = mutableListOf<JSONObject>()
        val a = actions(p, sent)
        val f = staged("s1", "One.jpg", "image/jpeg")
        drafts.add(key, listOf(f))
        val made = source(p).preview(key, att(f))!!
        a.attachStaged("task-1", drafts.close(key, DraftFiles.Closed.Adding(CompletableDeferred("task-1"))), now = 3)
        val transfer = sent.single().getString("transfer")
        // The upload's tile shows it from its first frame; the card's is gone with the card.
        assertSame(made, p.knownLocal(transfer))
        assertNull(source(p).known("s1"))
        // The collector of ends runs on the scope: give it a moment to start.
        Thread.sleep(100)
        hub.note(FilesNote.Done("attach", "task-1", transfer, "att-1", "attached", null, null, null, null, null))
        withTimeout(5_000) { while (p.known("att-1") == null) Thread.sleep(5) }
        assertSame(made, p.preview("task-1", att(f).copy(id = "att-1")))
        assertEquals(0, opens)
    }
}
