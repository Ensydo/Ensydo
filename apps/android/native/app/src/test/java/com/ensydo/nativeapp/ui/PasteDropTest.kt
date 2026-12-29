@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class, androidx.compose.ui.test.ExperimentalTestApi::class)

package com.ensydo.nativeapp.ui

import android.app.Application
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.core.content.FileProvider
import androidx.core.view.inputmethod.InputConnectionCompat
import androidx.core.view.inputmethod.InputContentInfoCompat
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.PastedCopies
import com.ensydo.nativeapp.PickedFile
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.testing.composeRule
import java.io.File
import java.io.FileNotFoundException
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** Pasted and dropped files go where picked ones do (F5Jo95EE); text stays the field's. */
// @feature:attachments.add
@RunWith(RobolectricTestRunner::class)
class PasteDropTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<Application>()
            shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val sent = mutableListOf<JSONObject>()
    private val comment = mutableListOf<Pair<String, List<PickedFile>>>()
    private val cache = Files.createTempDirectory(app.cacheDir.toPath(), "x").toFile()

    // FileProvider keeps the first test's cache directory, and Robolectric gives each test its own.
    @After
    fun forgetProviderPaths() {
        FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }.let { (it.get(null) as MutableMap<*, *>).clear() }
    }

    private val pasted = File(app.cacheDir, "pasted")

    private fun copies(max: Long = PastedCopies.MAX_BYTES) =
        PastedCopies(app.contentResolver, { pasted }, { f -> FileProvider.getUriForFile(app, "${app.packageName}.files", f) }, max = max)

    private fun actions(
        hub: FilesHub = FilesHub(),
        drafts: DraftFiles = DraftFiles(),
        copies: PastedCopies = copies(),
        forComment: (String, List<PickedFile>, String?) -> Unit = { task, files, _ -> comment += task to files },
    ) = AttachActions(
        app.contentResolver,
        hub,
        CoroutineScope(Dispatchers.Unconfined),
        TakenFiles(File(cache, "taken")),
        { f -> Uri.fromFile(f) },
        io = Dispatchers.Unconfined,
        drafts = drafts,
        forComment = forComment,
        copies = copies,
    ) { e -> synchronized(sent) { sent += e() }; true }

    /** The copies on disk. */
    private fun left() = pasted.listFiles().orEmpty().size

    /** A provider that says its file is 11 bytes, and counts the times it's opened. */
    class Sized : ContentProvider() {
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
            val columns = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
            return MatrixCursor(columns).apply { addRow(columns.map { if (it == OpenableColumns.SIZE) 11L else "big.png" }) }
        }
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            opened++
            throw FileNotFoundException()
        }
        override fun getType(uri: Uri) = "image/png"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0

        companion object {
            var opened = 0
        }
    }

    private fun other(name: String): Uri = Uri.parse("content://other.app/$name").also {
        shadowOf(app.contentResolver).registerInputStreamSupplier(it) { name.byteInputStream() }
    }

    private fun attached(n: Int): List<JSONObject> {
        val until = System.currentTimeMillis() + 5_000
        while (synchronized(sent) { sent.size } < n && System.currentTimeMillis() < until) Thread.sleep(10)
        return synchronized(sent) { sent.toList() }
    }

    @Test
    fun twoDroppedFilesAttachAsTheAppsOwnCopies() {
        var released = 0
        actions().pasted("t1", listOf(other("a.png"), other("b.pdf")), 1_000) { released++ }
        val all = attached(2)
        assertEquals(listOf("a.png", "b.pdf"), all.map { it.getString("name") }.sorted())
        assertEquals(listOf("attach", "attach"), all.map { it.getString("event") })
        assert(all.all { it.getString("source").startsWith("content://${app.packageName}.files/pasted/") })
        assertEquals(1, released)
    }

    @Test
    fun theCopyGoesOnceItsAttachedOrWontBe() {
        val hub = FilesHub()
        val actions = actions(hub)
        actions.pasted("t1", listOf(other("a.png"), other("b.pdf")), 1_000)
        val (a, b) = attached(2).map { it.getString("transfer") }
        assertEquals(2, left())
        hub.note(FilesNote.Done("attach", "t1", a, "f1", "attached", null, null, null, null, null))
        assertEquals(1, left())
        // Offline: its card offers it again, which reads the copy.
        hub.note(FilesNote.Done("attach", "t1", b, null, "failed", "unreachable", null, null, null, null))
        assertEquals(1, left())
        actions.discard(hub.kept.value.single().path)
        assertEquals(0, left())
        // Refused: not offered, and gone.
        actions.pasted("t1", listOf(other("c.pdf")), 1_000)
        val c = attached(3).last().getString("transfer")
        assertEquals(1, left())
        hub.note(FilesNote.Done("attach", "t1", c, null, "failed", "too_large", null, null, null, null))
        assertEquals(0, left())
    }

    @Test
    fun aCommentsOrANewCardsCopyGoesWhenTakenOff() {
        lateinit var actions: AttachActions
        val comments = CommentFiles({ "tr" }, gone = { actions.discardPasted(it.map(PickedFile::uri)) }) { true }
        val drafts = DraftFiles()
        actions = actions(drafts = drafts, forComment = comments::add)
        actions.pasted(CommentFiles.itemOf("t1"), listOf(other("a.png")), 1_000)
        assertEquals(1, left())
        comments.remove("t1", comments.pending.value["t1"]!!.files.single().uri)
        assertEquals(0, left())
        val key = drafts.open("u1")
        actions.pasted(key, listOf(other("b.pdf")), 1_000)
        assertEquals(1, left())
        actions.throwAway(key)
        assertEquals(0, left())
    }

    @Test
    fun aFileSaidTooBigIsntCopied() {
        Robolectric.buildContentProvider(Sized::class.java).create("sized.test")
        Sized.opened = 0
        val big = Uri.parse("content://sized.test/big.png")
        assertEquals(PastedCopies.Copy.TooBig, copies(max = 10).copy(big))
        // For a comment: its composer says so.
        val problems = mutableListOf<String?>()
        actions(copies = copies(max = 10), forComment = { _, _, p -> problems += p }).pasted(CommentFiles.itemOf("t1"), listOf(big), 1_000)
        assertEquals(listOf<String?>("too_large"), problems)
        assertEquals(0, Sized.opened)
        assertEquals(0, left())
    }

    @Test
    fun aCopyStopsAtTheLimitWhenItsSizeIsntSaid() {
        // 20 bytes, of no size said.
        assertEquals(PastedCopies.Copy.TooBig, copies(max = 19).copy(other("a-long-file-name.png")))
        assertEquals(0, left())
        assert(copies(max = 20).copy(other("a-long-file-name.png")) is PastedCopies.Copy.Own)
        assertEquals(1, left())
    }

    @Test
    fun aCommentsPasteWaitsInItsComposer() {
        actions().pasted(CommentFiles.itemOf("t1"), listOf(other("a.png")), 1_000)
        val (task, files) = comment.single()
        assertEquals("t1", task)
        assertEquals("a.png", files.single().name)
        assertEquals("image/png", files.single().kind)
        assertEquals(0, sent.size)
    }

    @Test
    fun onlyAnotherAppsContentIsTaken() {
        val clip = ClipData.newRawUri("", other("a.png")).apply {
            addItem(ClipData.Item(Uri.parse("file:///data/data/${app.packageName}/x")))
            addItem(ClipData.Item(Uri.parse("content://${app.packageName}.files/taken/x")))
            addItem(ClipData.Item(Uri.parse("content://0@${app.packageName}.files/taken/x")))
            addItem(ClipData.Item("words"))
        }
        assertEquals(listOf(Uri.parse("content://other.app/a.png")), clipFiles(app, clip))
    }

    @Test
    fun aDropOnTheComposerOrWhileWritingGoesWithTheComment() {
        val to = mutableListOf<String>()
        val paste = CardPaste({ "t1" }) { item, _, _ -> to += item }
        paste.composer = CommentFiles.itemOf("t1")
        paste.bounds = androidx.compose.ui.geometry.Rect(0f, 100f, 100f, 200f)
        val uris = listOf(other("a.png"))
        paste.take(uris, androidx.compose.ui.geometry.Offset(5f, 5f))
        paste.take(uris, androidx.compose.ui.geometry.Offset(5f, 150f))
        paste.writing = true
        paste.take(uris)
        assertEquals(listOf("t1", "comment:t1", "comment:t1"), to)
    }

    @Test
    fun theKeyboardsPictureIsAttachedAndItsTextTyped() {
        val got = mutableListOf<Pair<String, List<Uri>>>()
        var connection: InputConnection? = null
        var mimes: Array<String>? = null
        var text = ""
        compose.setContent {
            InterceptPlatformTextInput(interceptor = { request, _ ->
                val info = EditorInfo()
                connection = request.createInputConnection(info)
                mimes = androidx.core.view.inputmethod.EditorInfoCompat.getContentMimeTypes(info)
                awaitCancellation()
            }) {
                CardPasteArea("t1", { item, uris, done -> got += item to uris; done() }) {
                    var value by remember { mutableStateOf("") }
                    BasicTextField(value, { value = it; text = it }, Modifier.testTag("field"))
                }
            }
        }
        compose.onNodeWithTag("field").performClick()
        compose.waitForIdle()
        assert("image/*" in mimes!!)
        val uri = Uri.parse("content://keyboard.app/cat.gif")
        compose.runOnUiThread {
            val content = InputContentInfoCompat(uri, ClipDescription("gif", arrayOf("image/gif")), null)
            InputConnectionCompat.commitContent(connection!!, EditorInfo().apply { androidx.core.view.inputmethod.EditorInfoCompat.setContentMimeTypes(this, arrayOf("image/*")) }, content, 0, null)
            connection!!.commitText("hi", 1)
        }
        compose.waitForIdle()
        assertEquals(listOf("t1" to listOf(uri)), got)
        assertEquals("hi", text)
    }

    @Test
    fun ctrlVAttachesACopiedFile() {
        val got = mutableListOf<List<Uri>>()
        val uri = other("a.png")
        app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData(ClipDescription("", arrayOf("image/png")), ClipData.Item(uri)))
        compose.setContent {
            EnsydoTheme {
                CardPasteArea("t1", { _, uris, done -> got += uris; done() }) {
                    Column(Modifier.cardPaste()) { BasicTextField("", {}, Modifier.testTag("field")) }
                }
            }
        }
        compose.onNodeWithTag("field").performClick()
        compose.onNodeWithTag("field").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.V) } }
        assertEquals(listOf(listOf(uri)), got)
    }
}
