package com.ensydo.nativeapp.reading

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.media.ExifInterface
import androidx.core.graphics.createBitmap
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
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
import org.robolectric.annotation.GraphicsMode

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

    private val braked = RuntimeEnvironment.getApplication().getSharedPreferences("brake", Context.MODE_PRIVATE)
    private var version = 1

    /** Every write, with whether it leaves nothing for OCR. */
    private val whole = mutableListOf<Boolean>()

    /** Reads a picture as [words] (null: took too long), after [wait]. */
    private class Pictures(private val words: String? = "from the picture", private val wait: Long = 0, var starts: Boolean = true) : PictureText {
        var loaded = false
        var running = 0
        var most = 0
        var asked = 0

        override suspend fun start() = starts.also { asked++; loaded = it }

        override suspend fun read(picture: Bitmap): String? {
            assertTrue(loaded)
            most = maxOf(most, ++running)
            try {
                delay(wait)
            } finally {
                running--
            }
            return words
        }

        override fun close() {
            loaded = false
        }
    }

    private val small = createBitmap(2, 2)

    private fun TestScope.texts(
        pictures: PictureText? = null,
        picture: (File) -> Bitmap? = { small },
        pdf: PdfReader? = PdfReader { _, _ -> FileTexts.Words("pdf words", whole = true) },
    ) = FileTexts(
        hub,
        resolve = { File(tmp.root, it) },
        discard = { File(tmp.root, it).delete() },
        open = { item, id, transfer -> opens += Triple(item, id, transfer); takes },
        write = { item, id, text -> written += Triple(item, id, text.text); whole += text.whole },
        trying = trying,
        brake = Brake(version) { braked },
        metered = { metered },
        scope = CoroutineScope(StandardTestDispatcher(testScheduler)),
        io = StandardTestDispatcher(testScheduler),
        pdf = pdf,
        pictures = pictures,
        picture = picture,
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
        texts(pdf = { _, _ -> assertTrue(trying.has("q")); FileTexts.Words("ok") }).read("t", listOf(file("p", "pdf"), file("q", "pdf")))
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
        texts(pdf = { _, _ -> error("damaged") }).read("t", listOf(file("p", "pdf"), file("d", "drawing")))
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
    fun aPdfsPagesAreJoinedWithoutScannedOnesUntilEnough() = runTest {
        val pages = listOf(" The first page has words. ", "  3 ", "And so does the third page.")
        val read = PdfWords.join(3, null) { pages[it] }
        assertEquals("The first page has words.\n\nAnd so does the third page.", read.text)
        assertFalse(read.whole)
        assertTrue(PdfWords.join(1, null) { pages[0] }.whole)
        var asked = 0
        PdfWords.join(100, null) { asked++; "x".repeat(FileTexts.ENOUGH / 2) }
        assertEquals(2, asked)
    }

    @Test
    fun aPicturesWordsAreReadAndTheMemoryIsGivenBack() = runTest {
        val pictures = Pictures()
        texts(pictures).read("t", listOf(file("i", "image", "ocr")))
        advanceTimeBy(FileTexts.SETTLE_MS + 1)
        answer("i", "png")
        advanceTimeBy(FileTexts.IDLE_MS - 1)
        assertEquals(listOf(Triple("t", "i", "from the picture")), written)
        assertEquals(listOf(true), whole)
        assertEquals(emptyList<String>(), left())
        assertFalse(trying.has("ocr:i"))
        assertTrue(pictures.loaded)
        advanceUntilIdle()
        assertFalse(pictures.loaded)
    }

    @Test
    fun picturesWaitForOneAnotherAndATextFileForNone() = runTest {
        val pictures = Pictures(wait = 10_000)
        texts(pictures).read("t", listOf(file("i", "image", "ocr"), file("j", "image", "ocr"), file("a")))
        advanceTimeBy(FileTexts.SETTLE_MS + 1)
        answer("i", "png")
        runCurrent()
        answer("a", "Hello")
        runCurrent()
        assertEquals(listOf("a"), written.map { it.second })
        assertEquals(1, pictures.running)
        advanceTimeBy(10_001)
        answer("j", "png")
        advanceUntilIdle()
        assertEquals(listOf("a", "i", "j"), written.map { it.second })
        assertEquals(1, pictures.most)
    }

    @Test
    fun aPictureThisPhoneCannotReadStaysUnreadForAnotherDevice() = runTest {
        // No library or too little memory: not even downloaded.
        texts(Pictures(starts = false)).read("t", listOf(file("i", "image", "ocr")))
        advanceUntilIdle()
        assertTrue(opens.isEmpty())
        // A format it can't show.
        texts(Pictures(), picture = { null }).read("t", listOf(file("i", "image", "ocr")))
        advanceUntilIdle()
        answer("i", "avif")
        advanceUntilIdle()
        assertTrue(written.isEmpty())
        assertEquals(emptyList<String>(), left())
        assertEquals(1, trying.count("ocr:i"))
    }

    @Test
    fun oneThatTakesTooLongStaysUnreadAndIsTriedOnceMore() = runTest {
        repeat(FileTexts.TRIES + 1) {
            texts(Pictures(words = null)).read("t", listOf(file("i", "image", "ocr")))
            advanceUntilIdle()
            if (it < FileTexts.TRIES) answer("i", "png")
            advanceUntilIdle()
        }
        assertEquals(FileTexts.TRIES, opens.size)
        assertTrue(written.isEmpty())
        assertEquals(emptyList<String>(), left())
    }

    /** Shows a card with [f] in a new run, and answers its download when there is one; whether there was. */
    private fun TestScope.shown(f: CardAttachment, pictures: PictureText, pdf: PdfReader = PdfReader { _, scans -> FileTexts.Words(scans?.read(small) ?: error("lost"), whole = true) }): Boolean {
        val before = opens.size
        texts(pictures, pdf = pdf).read("t", listOf(f))
        advanceUntilIdle()
        if (opens.size == before) return false
        answer(f.id, "png")
        advanceUntilIdle()
        return true
    }

    @Test
    fun afterThreeFilesThatBrokeTheReaderNoPictureIsReadUntilTheAppIsUpdated() = runTest {
        val breaks = Pictures(words = null)
        assertTrue(shown(file("a", "image", "ocr"), breaks))
        // The same one again counts once.
        assertTrue(shown(file("a", "image", "ocr"), breaks))
        assertTrue(shown(file("b", "pdf", "ocr"), breaks))
        assertTrue(shown(file("good", "image", "ocr"), Pictures()))
        assertTrue(shown(file("c", "image", "ocr"), breaks))
        assertEquals(listOf("good"), written.map { it.second })
        val works = Pictures()
        assertFalse(shown(file("d", "image", "ocr"), works))
        assertEquals(0, works.asked)
        // Files with words of their own go on.
        assertTrue(shown(file("text"), works))
        assertEquals(listOf("good", "text"), written.map { it.second })
        version = 2
        assertTrue(shown(file("d", "image", "ocr"), works))
        assertEquals(listOf("good", "text", "d"), written.map { it.second })
    }

    @Test
    fun onlyWhatBrokeTheReaderStopsIt() = runTest {
        // Locked PDFs and formats this phone can't show say nothing about the reader.
        repeat(Brake.STUCK) { assertTrue(shown(file("p$it", "pdf", "ocr"), Pictures(), pdf = { _, _ -> error("password") })) }
        assertTrue(shown(file("b", "image", "ocr"), Pictures(words = null)))
        // Its second try works.
        assertTrue(shown(file("b", "image", "ocr"), Pictures()))
        assertTrue(braked.all.values.all { (it as Set<*>).isEmpty() })
    }

    @Test
    fun aPdfThatEndsTheAppIsNotedBeforeItsPagesAreDrawn() = runTest {
        var noted: Any? = null
        shown(file("p", "pdf", "ocr"), Pictures(), pdf = { _, _ -> noted = braked.all.values.single(); FileTexts.Words("ok", whole = true) })
        assertEquals(setOf("p"), noted)
        assertEquals(listOf("p"), written.map { it.second })
        assertTrue(braked.all.values.all { (it as Set<*>).isEmpty() })
    }

    @Test
    fun aPdfThatCannotBeReadIsNotFetchedInEveryRun() = runTest {
        repeat(FileTexts.TRIES + 1) {
            texts(Pictures(), pdf = { _, _ -> error("password") }).read("t", listOf(file("p", "pdf", "ocr")))
            advanceUntilIdle()
            if (it < FileTexts.TRIES) answer("p", "%PDF")
            advanceUntilIdle()
        }
        assertEquals(FileTexts.TRIES, opens.size)
        assertTrue(written.isEmpty())
    }

    @Test
    fun aPictureTheAppEndedAtIsTriedOnceMore() = runTest {
        trying.start("ocr:once")
        repeat(FileTexts.TRIES) { trying.start("ocr:twice") }
        texts(Pictures()).read("t", listOf(file("once", "image", "ocr"), file("twice", "image", "ocr")))
        advanceUntilIdle()
        answer("once", "png")
        advanceUntilIdle()
        assertEquals(listOf("once"), written.map { it.second })
        assertEquals(1, opens.size)
        assertFalse(trying.has("ocr:once"))
    }

    @Test
    fun aScannedPdfHasItsOwnTextFirstAndItsPagesLater() = runTest {
        val pdf = PdfReader { _, scans -> if (scans == null) FileTexts.Words("layer") else FileTexts.Words("layer " + scans.read(small), whole = true) }
        texts(Pictures(), pdf = pdf).read("t", listOf(file("p", "pdf"), file("q", "pdf", "ocr")))
        advanceTimeBy(FileTexts.SETTLE_MS + 1)
        answer("p", "%PDF")
        runCurrent()
        // Another device read q's text layer: only its pages are left.
        assertEquals(listOf(Triple("t", "p", "layer")), written)
        assertEquals(listOf(false), whole)
        repeat(2) {
            answer(opens.last().second, "%PDF")
            advanceUntilIdle()
        }
        assertEquals(setOf("p" to "layer from the picture", "q" to "layer from the picture"), written.drop(1).map { it.second to it.third }.toSet())
        assertEquals(listOf(false, true, true), whole)
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun aPictureBeingReadWhenTheAccountGoesIsNotWritten() = runTest {
        val texts = texts(Pictures(wait = 10_000))
        texts.read("t", listOf(file("i", "image", "ocr")))
        advanceTimeBy(FileTexts.SETTLE_MS + 1)
        answer("i", "png")
        runCurrent()
        texts.reset()
        advanceUntilIdle()
        assertTrue(written.isEmpty())
        assertEquals(emptyList<String>(), left())
        assertFalse(trying.has("ocr:i"))
    }

    @Test
    fun aPdfsScannedPagesAreReadInTheirPlaceUpToALimit() = runTest {
        val pages = listOf("The first page has words.", "  3 ", "And so does the third page.")
        val read = PdfWords.join(3, { "Scan of $it" }) { pages[it] }
        assertEquals("The first page has words.\n\nScan of 1\n\nAnd so does the third page.", read.text)
        assertTrue(read.whole)
        var scanned = 0
        assertTrue(PdfWords.join(100, { scanned++; "x" }) { "" }.whole)
        assertEquals(PdfWords.SCANS, scanned)
        // One that takes too long is the last (the others would too), and leaves pages to other devices.
        scanned = 0
        val part = PdfWords.join(5, { if (scanned++ == 0) "a" else null }) { "" }
        assertEquals("a", part.text)
        assertFalse(part.whole)
        assertEquals(2, scanned)
    }

    @Test
    fun aPdfsOwnTextIsNeverLostToItsScannedPages() = runTest {
        val own = "The last page has words of its own."
        val read = PdfWords.join(3, { "ü".repeat(FileTexts.ENOUGH) }) { if (it == 2) own else "" }
        assertTrue(read.text.endsWith("\n\n$own"))
        assertTrue(read.text.encodeToByteArray().size <= FileTexts.ENOUGH)
        assertFalse('\uFFFD' in read.text)
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun aPictureIsReadUprightOnWhiteAndNoLargerThanNeeded() {
        fun saved(from: Bitmap, format: Bitmap.CompressFormat) = tmp.newFile().apply { outputStream().use { from.compress(format, 100, it) } }
        val clear = PictureText.picture(saved(createBitmap(30, 20), Bitmap.CompressFormat.PNG))!!
        assertEquals(30 to 20, clear.width to clear.height)
        assertEquals(Color.WHITE, clear.getPixel(5, 5))
        val turned = saved(createBitmap(6000, 100).apply { eraseColor(Color.BLACK) }, Bitmap.CompressFormat.JPEG)
        ExifInterface(turned.path).apply {
            setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
            saveAttributes()
        }
        val upright = PictureText.picture(turned)!!
        assertEquals(PictureText.MAX_SIDE, upright.height)
        assertEquals(43, upright.width)
        assertNull(PictureText.picture(tmp.newFile().apply { writeText("no picture") }))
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
