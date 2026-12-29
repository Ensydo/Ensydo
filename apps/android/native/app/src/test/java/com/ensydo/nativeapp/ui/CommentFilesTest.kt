package com.ensydo.nativeapp.ui

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.AttachSources
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.CommentFilesState
import com.ensydo.nativeapp.PickedFile
import com.ensydo.nativeapp.Preview
import com.ensydo.nativeapp.PreviewSource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.screens.CardModel
import com.github.takahirom.roborazzi.captureScreenRoboImage
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Robolectric
import org.robolectric.annotation.Config

/**
 * Files with a comment (comments.add, mRBdsDZS): picked into the composer (Photos or Files, not
 * the task's own attachments), taken off, sent with the comment by the core's `files` `comment`
 * event with the text kept until it's written, how far it is and why it failed; and a comment's
 * files under its text, which open in the viewer.
 */
// @feature:comments.add
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CommentFilesTest : NotesComposeTest() {
    private val heard = mutableListOf<String>()
    private val sent = mutableListOf<JSONObject>()

    private val a = PickedFile("content://picked/a", "Tickets.pdf", 2_000, "application/pdf")
    private val b = PickedFile("content://picked/b", "Map.png", 6_000, "image/png")

    private val went = mutableListOf<PickedFile>()

    private fun hub(takes: Boolean = true) = CommentFiles({ "t1" }, gone = { went += it }) { e -> if (takes) sent += e(); takes }

    private fun done(outcome: String, code: String? = null, transfer: String = "t1") =
        FilesNote.Done("comment", null, transfer, "c9".takeIf { outcome == "commented" }, outcome, code, null, null, null, null)

    @Test
    fun pickedFilesGoWithTheCommentAndStayUntilItsWritten() {
        val files = hub()
        files.add("task-1", listOf(a))
        files.add("task-1", listOf(b))
        files.remove("task-1", a.uri)
        files.add("task-1", listOf(a))
        assertEquals(listOf(b, a), files.pending.value["task-1"]?.files)
        // What's taken off is gone (a pasted copy of it goes).
        assertEquals(listOf(a), went)
        assertTrue(files.send("task-1", " Look ", 1_000))
        // The core's event: the files in the order picked, the text as typed (the core trims it).
        val e = sent.single()
        assertEquals("files" to "comment", e.getString("feature") to e.getString("event"))
        assertEquals("task-1" to "t1", e.getString("taskId") to e.getString("transfer"))
        assertEquals(" Look " to 1_000L, e.getString("body") to e.getLong("now"))
        val picked = e.getJSONArray("files")
        assertEquals(listOf("Map.png", "Tickets.pdf"), List(picked.length()) { picked.getJSONObject(it).getString("name") })
        assertEquals("content://picked/b", picked.getJSONObject(0).getString("source"))
        assertEquals(6_000L to "image/png", picked.getJSONObject(0).getLong("size") to picked.getJSONObject(0).getString("kind"))
        // Sending: nothing more goes or changes until it ends.
        assertFalse(files.send("task-1", "again", 2_000))
        files.add("task-1", listOf(a))
        files.remove("task-1", b.uri)
        assertEquals(listOf(b, a), files.pending.value["task-1"]?.files)
        // How far the core is.
        assertNull(files.note(FilesNote.Sent("t1", 3_020, 6_040)))
        assertEquals(3_000L, files.pending.value["task-1"]!!.done)
        // Written: the task's draft goes, and so do its files.
        assertEquals("task-1", files.note(done("commented")))
        assertNull(files.pending.value["task-1"])
        assertEquals(1, sent.size)
        // The one added while sending wasn't taken, and the sent ones aren't needed any more.
        assertEquals(listOf(a, a, b, a), went)
    }

    // @feature:tasks.move
    @Test
    fun theFilesPickedUnderAnEarlierIdOfTheTaskAreItsOwn() {
        val files = hub()
        files.add("first", listOf(a))
        files.add("other", listOf(a))
        var former by mutableStateOf(emptyList<String>())
        rule.setContent { FollowCommentFiles(files, "now", former) }
        rule.waitForIdle()
        assertNull(files.pending.value["now"])
        // The card is read: it says which ids it had.
        former = listOf("second", "first")
        rule.waitForIdle()
        assertEquals(listOf(a), files.pending.value["now"]?.files)
        // A photo taken for it, back only after the move.
        rule.runOnIdle { files.add("second", listOf(b)) }
        rule.waitForIdle()
        assertEquals("the earlier one first", listOf(b, a), files.pending.value["now"]?.files)
        // One that couldn't be read: it's said here.
        rule.runOnIdle { files.add("second", emptyList(), "file_io") }
        rule.waitForIdle()
        assertEquals("file_io", files.pending.value["now"]?.problem)
        assertEquals(setOf("now", "other"), files.pending.value.keys)
        // One on its way isn't changed; it ends as it was sent.
        assertTrue(files.send("now", "Look", 1))
        rule.runOnIdle { files.add("first", listOf(b)) }
        rule.waitForIdle()
        assertEquals(2, files.pending.value["now"]?.files?.size)
        rule.runOnIdle { assertEquals("now", files.note(done("commented"))) }
        rule.waitForIdle()
        assertEquals(listOf(b), files.pending.value["now"]?.files)
    }

    @Test
    fun theBarCountsTheBytesUpOverAllTheFiles() {
        val files = hub()
        files.add("task-1", listOf(b, a))
        files.send("task-1", "", 1)
        fun done() = files.pending.value["task-1"]!!.done
        // Sealing isn't going up: the bar waits for the network, as an attachment's row does.
        files.note(FilesNote.Sealed("t1", 6_000, 8_000))
        assertEquals(0L, done())
        // The first file's sealed bytes going up count at its size.
        files.note(FilesNote.Sent("t1", 0, 6_040))
        files.note(FilesNote.Sent("t1", 3_020, 6_040))
        assertEquals(3_000L, done())
        files.note(FilesNote.Sent("t1", 6_040, 6_040))
        assertEquals(6_000L, done())
        // The next file's count starts again, after the first.
        files.note(FilesNote.Sent("t1", 1_010, 2_020))
        assertEquals(7_000L, done())
        // Another send's bytes aren't this one's.
        files.note(FilesNote.Sent("t9", 2_020, 2_020))
        assertEquals(7_000L, done())
        files.note(FilesNote.Sent("t1", 2_020, 2_020))
        assertEquals(1f, files.pending.value["task-1"]!!.fraction)
    }

    @Test
    fun aFailedSendKeepsTheFilesAndSaysWhy() {
        val files = hub()
        files.add("task-1", listOf(a))
        files.send("task-1", "", 1)
        // Another flow's end isn't this one's.
        assertNull(files.note(FilesNote.Done("attach", "task-1", "t1", null, "failed", "quota", null, null, null, null)))
        assertNull(files.note(done("failed", "quota")))
        val s = files.pending.value["task-1"]!!
        assertEquals(listOf(a), s.files)
        assertFalse(s.sending)
        assertEquals("quota", s.problem)
        assertEquals(R.string.attachment_too_big, attachFailedWord(s.problem))
        assertNull(attachFailedWord("cancelled"))
        // A new pick clears what it said.
        files.add("task-1", listOf(b))
        assertNull(files.pending.value["task-1"]!!.problem)
        // No core: it says so, and nothing's under way.
        val none = hub(takes = false)
        none.add("task-2", listOf(a))
        assertFalse(none.send("task-2", "", 1))
        assertEquals(CommentFilesState(listOf(a), problem = "not_open"), none.pending.value["task-2"])
        none.forget()
        assertTrue(none.pending.value.isEmpty())
    }

    /** Two picked documents, as a picker's provider answers for them. */
    class Picked : ContentProvider() {
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor? {
            if (uri.lastPathSegment == "gone") return null
            return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf<Any>("${uri.lastPathSegment}.txt", 5L)) }
        }
        override fun getType(uri: Uri) = "text/plain"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    @Test
    fun filesPickedForACommentWaitInItsComposerAndAttachToNothing() {
        Robolectric.buildContentProvider(Picked::class.java).create("picked.test")
        val dir = File(Files.createTempDirectory("transfers").toFile(), "taken").apply { mkdirs() }
        val got = mutableListOf<Triple<String, List<PickedFile>, String?>>()
        val core = mutableListOf<JSONObject>()
        val actions = AttachActions(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver,
            FilesHub(),
            CoroutineScope(Dispatchers.Unconfined),
            TakenFiles(dir),
            { f -> Uri.fromFile(f) },
            io = Dispatchers.Unconfined,
            forComment = { task, files, problem -> got += Triple(task, files, problem) },
        ) { e -> core += e(); true }
        assertTrue(runBlocking { actions.expect(CommentFiles.itemOf("task-1"), TakenFiles.Pending.Kind.Files, 1) } != null)
        actions.picked(false, listOf(Uri.parse("content://picked.test/notes"), Uri.parse("content://picked.test/gone")), 2)
        val (task, files, problem) = got.single()
        assertEquals("task-1", task)
        assertEquals(listOf(PickedFile("content://picked.test/notes", "notes.txt", 5, "text/plain")), files)
        assertEquals("file_io", problem)
        // Nothing attached to a task.
        assertTrue(core.isEmpty())
        // The pick is over: nothing waits for it any more.
        assertNull(TakenFiles(dir).pending())
    }

    private val notes = """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":TEXT,"spans":[],"links":[]}]}"""
    private val core = object : NotesCore {
        override fun open(markdown: String) = notes.replace("TEXT", JSONObject.quote(markdown))
        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }

    /** The core's card: Ann's comment with two files, the user's with none. */
    private val card = JSONObject(
        """{"row":{"id":"t1","title":"Plan the trip","done":false},"body":"",
           "comments":[
             {"id":"c1","author":"u2","body":"The tickets","createdAt":"2026-12-16T10:00:00.000Z","editedAt":null,"attachments":2,
              "files":[
                {"id":"f1","name":"Tickets.pdf","type":"application/pdf","size":2000,"kind":"pdf","group":"page","label":"PDF","sizeWord":{"unit":"kb","n":"2"},"addedAt":"2026-12-16T10:00:00.000Z"},
                {"id":"f2","name":"Map.png","type":"image/png","size":6000,"kind":"image","group":"media","label":"PNG","sizeWord":{"unit":"kb","n":"6"},"addedAt":"2026-12-16T10:00:00.001Z"}
              ],
              "code":"c1","own":false,"name":"Ann","avatar":{"picture":null,"color":"blue","letters":"A"},"unread":false,"ago":{"count":2,"unit":"hour"}},
             {"id":"c2","author":"u1","body":"Thanks","createdAt":"2026-12-16T11:00:00.000Z","editedAt":null,"attachments":0,"files":[],
              "code":"c2","own":true,"name":"","avatar":{"picture":null,"color":"green","letters":"ME"},"unread":false,"ago":null}
           ]}""".trimIndent(),
    )

    private fun show(state: CommentFilesState, draft: String = "", taking: AttachTaking? = null, sources: AttachSources = AttachSources(), hub: FilesHub? = null, own: Boolean = false, previews: PreviewSource? = null, look: Appearance = Appearance()) = rule.setContent {
        val comments = CardModel.parse(if (own) JSONObject(card.toString().replace("\"own\":false", "\"own\":true")) else card).comments
        val actions = CommentActions(
            onDraft = { heard += "draft:$it" },
            onSend = { heard += "send:$it" },
            onEdit = { _, _, _ -> },
            onDelete = {},
            onRead = {},
            files = CommentFileActions(
                taking = taking,
                sources = sources,
                ended = hub?.ended,
                onUnpick = { heard += "unpick:$it" },
                onOpen = { comment, file, _, own -> heard += "open:$comment:${file.id}" + if (own) ":own" else "" },
            ),
        )
        EnsydoTheme(look) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background).padding(16.dp)) {
                CompositionLocalProvider(LocalPreviews provides previews) {
                    CardCommentsSection("t1", comments, draft, actions, core, files = state, opening = setOf("f2"))
                }
            }
        }
    }

    /** The composer's fields one can type in. */
    private fun typable() = rule.onAllNodes(hasSetTextAction() and hasAnyAncestor(hasTestTag("comment-composer"))).fetchSemanticsNodes().size

    @Test
    fun theCoresCardGivesEachCommentsFiles() {
        val (ann, mine) = CardModel.parse(card).comments.comments
        assertEquals(listOf("f1", "f2"), ann.files.map(CardAttachment::id))
        assertEquals(listOf("pdf", "PDF", "kb", "2"), ann.files.first().let { listOf(it.kind, it.label, it.sizeUnit, it.sizeN) })
        assertTrue(mine.files.isEmpty())
    }

    @Test
    fun aCommentsFilesShowUnderItAndOpen() {
        show(CommentFilesState())
        await { count("comment-composer") == 1 }
        rule.onNodeWithTag("comment-attachments-c1").assertExists()
        rule.onNodeWithTag("comment-attachments-c2").assertDoesNotExist()
        rule.onNodeWithText("Tickets.pdf").performClick()
        // The one opening has its spinner.
        rule.onNodeWithTag("attachment-opening").assertExists()
        // No ✕ on a comment's file.
        rule.onNodeWithTag("attachment-remove").assertDoesNotExist()
        assertEquals(listOf("open:c1:f1"), heard)
    }

    /** The files' previews: a plain picture for the picture, lines for the document. */
    private val previews = object : PreviewSource {
        override fun known(id: String) = if (id == "f2") Preview(picture()) else Preview(lines = listOf("Berlin - Lisbon", "Seat 14A"))
        override suspend fun preview(item: String, a: CardAttachment): Preview? = known(a.id)
        override fun knownLocal(transfer: String): Preview? = null
        override suspend fun local(transfer: String, source: String): Preview? = null
    }

    private fun picture() = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(90, 140, 110)) }.asImageBitmap()

    /** As on the web: its picture a tile, its document a page, both open on a tap, neither with a ✕. */
    @Test
    fun aCommentsPictureIsATileAndItsDocumentAPage() {
        show(CommentFilesState(), previews = previews)
        await { count("comment-composer") == 1 }
        rule.onNode(hasContentDescription("Opening Map.png…") and hasAnyAncestor(hasTestTag("attachment-grid"))).assertExists().performClick()
        rule.onNode(hasContentDescription("Open Tickets.pdf") and hasAnyAncestor(hasTestTag("attachment-pages"))).assertExists().performClick()
        rule.onNodeWithTag("attachment-remove").assertDoesNotExist()
        assertEquals(listOf("open:c1:f2", "open:c1:f1"), heard)
    }

    /** The user's own comment's files open as theirs: their pictures can be edited. */
    @Test
    fun theUsersOwnCommentsFilesOpenAsTheirs() {
        show(CommentFilesState(), own = true)
        await { count("comment-composer") == 1 }
        rule.onNodeWithText("Tickets.pdf").performClick()
        assertEquals(listOf("open:c1:f1:own"), heard)
    }

    @Test
    fun aCommentsFileOpensInTheViewerWithoutRemove() {
        var n = 0
        val transfers = File(androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>().cacheDir, "transfers")
        val viewer = AttachmentViewer(
            resolve = { File(transfers, it) },
            discard = {},
            transferName = { "t${++n}" },
            send = { _, _, _ -> true },
            cancel = {},
            work = TestScope(),
        )
        val removed = mutableListOf<String>()
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                AttachmentViewerHost(viewer, onNoApp = {}, onRemove = { item, id -> removed += "$item:$id" }, onEdited = {})
            }
        }
        val photo = CardAttachment("f1", "Holiday.jpg", "image", "media", "JPG", "mb", "2.4")
        // A picture to show (the core's opened file).
        fun opened(item: String) = File(transfers.apply { mkdirs() }, "t$n.plain").outputStream().use {
            android.graphics.Bitmap.createBitmap(40, 30, android.graphics.Bitmap.Config.ARGB_8888).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }.let { viewer.ended(FilesNote.Done("open", item, "t$n", "f1", "opened", null, "t$n.plain", "Holiday.jpg", "image/png", 12)) }
        // A comment's file (as its row opens it): no Remove, a comment's files stay with it.
        viewer.open("c1", photo, removable = false)
        opened("c1")
        await { count("viewer-close") == 1 }
        rule.onNodeWithTag("viewer-share").assertExists()
        rule.onNodeWithTag("viewer-remove").assertDoesNotExist()
        // Someone else's comment: its picture isn't edited either.
        rule.onNodeWithTag("viewer-edit").assertDoesNotExist()
        rule.onNodeWithTag("viewer-close").performClick()
        await { count("viewer-close") == 0 }
        // The user's own comment: its picture can be edited (the web's `onedit`), still without Remove.
        viewer.open("c2", photo, removable = false, editable = true)
        opened("c2")
        await { count("viewer-close") == 1 }
        rule.onNodeWithTag("viewer-edit").assertExists()
        rule.onNodeWithTag("viewer-remove").assertDoesNotExist()
        rule.onNodeWithTag("viewer-close").performClick()
        await { count("viewer-close") == 0 }
        // The same viewer for a task's attachment offers it.
        viewer.open("task", photo)
        opened("task")
        await { count("viewer-close") == 1 }
        rule.onNodeWithTag("viewer-remove").performClick()
        assertEquals(listOf("task:f1"), removed)
    }

    @Test
    fun pickedFilesWaitUnderTheFieldAndSendWithoutText() {
        val taken = mutableListOf<String>()
        show(CommentFilesState(listOf(a, b)), taking = AttachTaking({ taken += "photo" }, { taken += "photos" }, { taken += "files" }, { taken += "scan" }), sources = AttachSources(camera = true, scan = true))
        // The editor's field comes a frame after the composer: wait for it rather than look at once.
        await { count("comment-composer") == 1 && count("comment-file") == 2 && typable() == 1 }
        rule.onNode(hasTestTag("comment-file") and hasAnyDescendant(hasText("Map.png"))).assertExists()
        // The paperclip offers what the card's does, in its order: Take a photo, Photos, Files, Scan a document.
        rule.onNodeWithTag("comment-attach").performClick()
        await { count("menu-attach-files") == 1 }
        val entries = rule.onAllNodes(hasClickAction()).fetchSemanticsNodes()
            .mapNotNull { it.config.getOrNull(SemanticsProperties.TestTag) }.filter { it.startsWith("menu-attach-") }
        assertEquals(listOf("menu-attach-camera", "menu-attach-photos", "menu-attach-files", "menu-attach-scan"), entries)
        rule.onNodeWithTag("menu-attach-camera").performClick()
        await { count("menu-attach-files") == 0 }
        rule.onNodeWithTag("comment-attach").performClick()
        await { count("menu-attach-scan") == 1 }
        rule.onNodeWithTag("menu-attach-scan").performClick()
        await { count("menu-attach-files") == 0 }
        rule.onNodeWithTag("comment-attach").performClick()
        await { count("menu-attach-files") == 1 }
        rule.onNodeWithTag("menu-attach-files").performClick()
        assertEquals(listOf("photo", "scan", "files"), taken)
        rule.onAllNodes(hasTestTag("comment-file-remove"))[0].performClick()
        // Files alone are something to send.
        rule.onNodeWithTag("comment-send").assertIsEnabled().performClick()
        assertEquals(listOf("unpick:${a.uri}", "send:"), heard)
    }

    @Test
    fun whileSendingItSaysHowFarAndNothingChanges() {
        show(CommentFilesState(listOf(a, b), transfer = "t1", done = 2_000, total = 8_000), draft = "Look")
        await { count("comment-composer") == 1 }
        rule.onNodeWithTag("comment-upload-progress").assertExists()
        rule.onNode(hasText("25%")).assertExists()
        // The text goes with the files: nothing typed now could be lost. The read-only field shows it.
        await { count("comment-field") == 1 && rule.onAllNodes(hasText("Look", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(0, typable())
        rule.onNodeWithTag("comment-file-remove").assertDoesNotExist()
        rule.onNodeWithTag("comment-attach").assertDoesNotExist()
        rule.onNodeWithTag("comment-send").assertIsNotEnabled()
    }

    @Test
    fun aFailedSendSaysWhy() {
        show(CommentFilesState(listOf(a), problem = "unreachable"))
        await { count("comment-composer") == 1 }
        rule.onNodeWithTag("comment-error").assertExists()
        rule.onNodeWithText("Attachments need a connection. Try again when you're online.").assertExists()
    }

    @Test
    fun aCameraOrScannerThatGaveNothingSaysSoUnderTheField() {
        val hub = FilesHub()
        show(CommentFilesState(), hub = hub)
        await { count("comment-composer") == 1 }
        // Another task's, or the task's own attachments': not this composer's.
        hub.takeFailed("t2", FilesHub.SCAN_FAILED)
        hub.takeFailed(CommentFiles.itemOf("t2"), FilesHub.SCAN_FAILED)
        hub.takeFailed(CommentFiles.itemOf("t1"), FilesHub.CAMERA_FAILED)
        await { count("comment-error") == 1 }
        rule.onNodeWithText("The camera didn't take a photo").assertExists()
    }

    @Test
    fun screenshot() = shot("light", Appearance())

    @Test
    fun screenshotDark() = shot("dark", Appearance(theme = ThemeChoice.DARK))

    private fun shot(name: String, look: Appearance) {
        show(CommentFilesState(listOf(a, b), transfer = "t1", done = 2_000, total = 8_000), draft = "Look", previews = previews, look = look)
        // The comments' words come from the core a moment after their rows.
        await { count("comment-composer") == 1 && listOf("The tickets", "Look").all { rule.onAllNodes(hasText(it, substring = true)).fetchSemanticsNodes().isNotEmpty() } }
        captureScreenRoboImage("screenshots/task-card-comment-files-$name.png")
    }
}
