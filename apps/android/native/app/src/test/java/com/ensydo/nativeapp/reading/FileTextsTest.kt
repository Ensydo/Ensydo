package com.ensydo.nativeapp.reading

import android.content.Context
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** The attachments' text read for search: which files, once, quietly, and nothing left behind. */
// @feature:attachments.text-search
@RunWith(RobolectricTestRunner::class)
class FileTextsTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val hub = FilesHub()
    private val opens = mutableListOf<Triple<String, String, String>>()
    private val written = mutableListOf<Triple<String, String, String>>()
    private var takes = true
    private var metered = false
    private val prefs = RuntimeEnvironment.getApplication().getSharedPreferences("texts", Context.MODE_PRIVATE)
    private val trying = FileTexts.Trying { prefs }

    private fun TestScope.texts(pdf: ((File) -> FileTexts.Words)? = { FileTexts.Words("pdf words", whole = true) }) = FileTexts(
        hub,
        resolve = { File(tmp.root, it) },
        discard = { File(tmp.root, it).delete() },
        open = { item, id, transfer -> opens += Triple(item, id, transfer); takes },
        write = { item, id, text -> written += Triple(item, id, text.text) },
        trying = trying,
        metered = { metered },
        scope = CoroutineScope(StandardTestDispatcher(testScheduler)),
        io = StandardTestDispatcher(testScheduler),
        pdf = pdf,
    )

    private fun file(id: String, kind: String = "text", unread: String? = "text", size: Long = 5) =
        CardAttachment(id, "$id.x", kind, "row", "FILE", null, null, size = size, unread = unread)

    /** The core's answer to the open of [id]: its [plain] text, or a failure. */
    private fun answer(id: String, plain: String?) {
        val transfer = opens.last { it.second == id }.third
        if (plain != null) File(tmp.root, "$transfer.plain").writeText(plain)
        hub.note(
            if (plain != null) FilesNote.Done("open", "t", transfer, id, "opened", null, "$transfer.plain", "n", "", 1)
            else FilesNote.Done("open", "t", transfer, id, "failed", "unreachable", null, null, null, null),
        )
    }

    private fun left() = tmp.root.list().orEmpty().toList()

    @Test
    fun anUnreadFileIsReadOnceAndNothingOfItStays() = runTest {
        val texts = texts()
        texts.read("t", listOf(file("a"), file("b", unread = null), file("c", kind = "image", unread = "ocr")))
        advanceUntilIdle()
        assertEquals(listOf("a"), opens.map { it.second })
        answer("a", "Hello")
        advanceUntilIdle()
        assertEquals(listOf(Triple("t", "a", "Hello")), written)
        assertEquals(emptyList<String>(), left())
        texts.read("t", listOf(file("a")))
        advanceUntilIdle()
        assertEquals(1, opens.size)
    }

    @Test
    fun neitherTheViewerNorTheCardHearsOfIt() = runTest {
        val heard = mutableListOf<FilesNote.Done>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler), CoroutineStart.UNDISPATCHED) { hub.ended.collect { heard += it } }
        texts().read("t", listOf(file("a")))
        advanceUntilIdle()
        answer("a", null)
        // One the user tapped still is.
        hub.note(FilesNote.Done("open", "t", "mine", "a", "failed", "unreachable", null, null, null, null))
        advanceUntilIdle()
        assertEquals(listOf("mine"), heard.map { it.transfer })
    }

    @Test
    fun oneNotFetchedIsTriedAgainWhenShownAgain() = runTest {
        val texts = texts()
        texts.read("t", listOf(file("a")))
        advanceUntilIdle()
        answer("a", null)
        advanceUntilIdle()
        takes = false
        texts.read("t", listOf(file("a")))
        advanceUntilIdle()
        takes = true
        texts.read("t", listOf(file("a")))
        advanceUntilIdle()
        assertEquals(3, opens.size)
        answer("a", "Now")
        advanceUntilIdle()
        assertEquals(listOf("Now"), written.map { it.third })
    }

    @Test
    fun oneFileAtATimeLeavesTheUsersTransfersASlot() = runTest {
        texts().read("t", listOf(file("p", "pdf"), file("a")))
        advanceUntilIdle()
        assertEquals(listOf("p"), opens.map { it.second })
        answer("p", "%PDF")
        advanceUntilIdle()
        assertEquals(listOf("p", "a"), opens.map { it.second })
        assertEquals(listOf("pdf words"), written.map { it.third })
    }

    @Test
    fun aFileThatIsGoneIsNotFetchedAtEveryOpening() = runTest {
        val texts = texts()
        texts.read("t", listOf(file("a")))
        advanceUntilIdle()
        hub.note(FilesNote.Done("open", "t", opens.last().third, "a", "failed", "corrupt", null, null, null, null))
        advanceUntilIdle()
        texts.read("t", listOf(file("a")))
        advanceUntilIdle()
        assertEquals(1, opens.size)
        assertTrue(written.isEmpty())
    }

    @Test
    fun aPdfThatEndedTheAppIsNotTriedAgain() = runTest {
        trying.start("p")
        texts(pdf = { assertTrue(trying.has("q")); FileTexts.Words("ok") }).read("t", listOf(file("p", "pdf"), file("q", "pdf")))
        advanceUntilIdle()
        assertEquals(listOf("q"), opens.map { it.second })
        answer("q", "%PDF")
        advanceUntilIdle()
        assertEquals(listOf("ok"), written.map { it.third })
        assertFalse(trying.has("q"))
        assertTrue(trying.has("p"))
    }

    @Test
    fun aPdfIsLeftToOtherDevicesWhereThePlatformCannotReadIt() = runTest {
        texts(pdf = null).read("t", listOf(file("p", "pdf")))
        advanceUntilIdle()
        assertTrue(opens.isEmpty())
    }

    @Test
    fun aDamagedFileHasNoTextAndIsNotTriedAgain() = runTest {
        texts(pdf = { error("damaged") }).read("t", listOf(file("p", "pdf"), file("d", "drawing")))
        advanceUntilIdle()
        answer("p", "junk")
        advanceUntilIdle()
        answer("d", "junk")
        advanceUntilIdle()
        assertEquals(setOf("p" to "", "d" to ""), written.map { it.second to it.third }.toSet())
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun aLargeFileWaitsForANetworkThatDoesNotCost() = runTest {
        val texts = texts()
        val shown = listOf(file("big", "pdf", size = FileTexts.METERED_MAX + 1), file("small"))
        metered = true
        texts.read("t", shown)
        advanceUntilIdle()
        assertEquals(listOf("small"), opens.map { it.second })
        answer("small", "words")
        advanceUntilIdle()
        metered = false
        texts.read("t", shown)
        advanceUntilIdle()
        assertEquals(listOf("small", "big"), opens.map { it.second })
    }

    @Test
    fun afterTheAccountWentAnOpenedFileIsOnlyDeleted() = runTest {
        val texts = texts()
        texts.read("t", listOf(file("a"), file("b")))
        advanceUntilIdle()
        texts.reset()
        advanceUntilIdle()
        answer("a", "secret")
        advanceUntilIdle()
        assertTrue(written.isEmpty())
        assertEquals(emptyList<String>(), left())
        assertEquals(1, opens.size)
    }

    @Test
    fun aTextFilesStartIsReadAndABinaryOneIsNot() {
        fun start(bytes: ByteArray) = FileTexts.startOf(tmp.newFile().apply { writeBytes(bytes) })
        assertEquals("Grüße", start("\uFEFFGrüße".toByteArray()))
        assertEquals("", start(byteArrayOf(65, 0, 66)))
        assertEquals("", start(ByteArray(0)))
        // "ü" takes two bytes: the one cut in half at the end goes.
        val long = start(("a" + "ü".repeat(FileTexts.ENOUGH * 2)).toByteArray())
        assertEquals(FileTexts.ENOUGH, long.length)
        assertFalse('\uFFFD' in long)
    }

    @Test
    fun aDrawingsWordsAreItsTextsInOrder() {
        val scene = """{"type":"excalidraw","files":{"x":{"dataURL":"data:"}},"elements":[
            {"type":"text","text":" One "},{"type":"rectangle","text":"no"},null,
            {"isDeleted":true,"type":"text","text":"gone"},{"type":"text","text":null},{"type":"text","text":"  "},
            {"text":"Two\nlines","points":[[1,2]],"type":"text","isDeleted":false}]}"""
        assertEquals("One\nTwo\nlines", FileTexts.drawingWords(tmp.newFile().apply { writeText(scene) }))
    }

    @Test
    fun aPdfsPagesAreJoinedWithoutScannedOnesUntilEnough() {
        val pages = listOf(" The first page has words. ", "  3 ", "And so does the third page.")
        val read = PdfWords.join(3) { pages[it] }
        assertEquals("The first page has words.\n\nAnd so does the third page.", read.text)
        assertFalse(read.whole)
        assertTrue(PdfWords.join(1) { pages[0] }.whole)
        var asked = 0
        PdfWords.join(100) { asked++; "x".repeat(FileTexts.ENOUGH / 2) }
        assertEquals(2, asked)
    }

    @Test
    fun theCardSaysWhatIsUnread() {
        val files = CardAttachment.parseList(JSONArray("""[{"id":"a","size":7,"unread":"text"},{"id":"b","size":null,"unread":null}]"""))
        assertEquals("text", files[0].unread)
        assertEquals(7L, files[0].size)
        assertNull(files[1].unread)
        assertNull(files[1].size)
    }
}
