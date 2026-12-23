package com.ensydo.nativeapp.ui

import android.app.Application
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioManager
import android.os.Looper
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/** The viewer's players, text and other files' page, and the pictures' paging and PDF's zoom. */
// @feature:attachments.viewer
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w412dp-h892dp-xhdpi")
class ViewerMediaTest : NotesComposeTest() {
    @get:Rule val folder = TemporaryFolder()

    private val heard = mutableListOf<String>()

    private fun show(content: @Composable () -> Unit) = rule.setContent {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off), content = content)
    }

    private val actions = ViewerActions({ heard += "share" }, { heard += "download" })

    @Test
    fun aVideoHasPlayTheTimesAndTheBarsActions() {
        show { MediaViewerContent("clip.mp4", true, Playback(position = 5_000, duration = 72_000), {}, actions, { heard += "toggle" }, {}) { } }
        rule.onNodeWithTag("viewer-video").assertIsDisplayed()
        rule.onNodeWithTag("viewer-time").assertTextEquals("0:05 / 1:12")
        rule.onNodeWithTag("viewer-play").performClick()
        rule.onNodeWithTag("viewer-share").performClick()
        rule.onNodeWithTag("viewer-download").performClick()
        assertEquals(listOf("toggle", "share", "download"), heard)
    }

    @Test
    fun audioShowsItsName() {
        show { MediaViewerContent("memo.wav", false, Playback(), {}, actions, {}, {}) { error("no picture") } }
        rule.onNodeWithTag("viewer-audio").assertIsDisplayed()
        rule.onNodeWithTag("viewer-seek").assertIsDisplayed()
    }

    @Test
    fun jsonOnOneLineIsIndentedAndOtherTextStaysAsItIs() {
        val json = folder.newFile("a.plain").apply { writeText("""{"median":16,"u":"a/b"}""") }
        assertEquals(listOf("{", "  \"median\": 16,", "  \"u\": \"a/b\"", "}"), textPieces(json, "frames.json", "application/octet-stream"))
        val log = folder.newFile("b.plain").apply { writeText("{not json\n\nend") }
        assertEquals(listOf("{not json", "", "end"), textPieces(log, "x.json", ""))
        assertEquals(null, textPieces(File(folder.root, "gone"), "a.txt", "text/plain"))
    }

    @Test
    fun aTextShows() {
        show { TextViewerContent("notes.md", Loaded.Ok(listOf("# Title", "", "body")), {}, actions) }
        rule.onNodeWithText("# Title").assertIsDisplayed()
        rule.onNodeWithText("body").assertIsDisplayed()
    }

    @Test
    // @feature:attachments.download-share
    fun anotherFileOffersOpenWith() {
        show { OtherFileViewer("plan.docx", {}, actions) { heard += "open-with" } }
        rule.onNodeWithTag("viewer-open-with").performClick()
        rule.onNodeWithTag("viewer-download").performClick()
        assertEquals(listOf("open-with", "download"), heard)
    }

    @Test
    fun aSidewaysSwipePagesThePictures() {
        val image = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888).asImageBitmap()
        show { ImageViewerContent("a.jpg", Loaded.Ok(image), { heard += "close" }, actions) { heard += "page:$it" } }
        rule.onNodeWithTag("viewer-image").performTouchInput { swipeLeft() }
        rule.onNodeWithTag("viewer-image").performTouchInput { swipeRight() }
        assertEquals(listOf("page:1", "page:-1"), heard)
    }

    @Test
    fun aPdfSaysItsPageAndPinchesWider() {
        var width = 0
        show { PdfViewerContent("a.pdf", Loaded.Ok(3), {}, actions) { _, w -> width = w; androidx.compose.foundation.layout.Box(Modifier) } }
        rule.onNodeWithTag("viewer-page").assertIsDisplayed()
        rule.waitForIdle()
        val before = width
        rule.onNodeWithTag("viewer-pdf-zoom").performTouchInput {
            down(0, androidx.compose.ui.geometry.Offset(center.x - 50, center.y))
            down(1, androidx.compose.ui.geometry.Offset(center.x + 50, center.y))
            moveTo(0, androidx.compose.ui.geometry.Offset(center.x - 200, center.y))
            moveTo(1, androidx.compose.ui.geometry.Offset(center.x + 200, center.y))
            up(0)
            up(1)
        }
        rule.waitForIdle()
        assertTrue("$width > $before", width > before)
    }

    @Test
    fun aZoomedPictureDoesntPage() {
        val image = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888).asImageBitmap()
        show { ImageViewerContent("a.jpg", Loaded.Ok(image), { heard += "close" }, actions) { heard += "page:$it" } }
        rule.onNodeWithTag("viewer-image").performTouchInput { doubleClick() }
        rule.waitForIdle()
        rule.onNodeWithTag("viewer-image").performTouchInput { swipeLeft() }
        assertEquals(emptyList<String>(), heard)
    }

    @Test
    fun theZoomButtonsWidenThePdf() {
        var width = 0
        show { PdfViewerContent("a.pdf", Loaded.Ok(3), {}, actions) { _, w -> width = w; androidx.compose.foundation.layout.Box(Modifier) } }
        rule.waitForIdle()
        val fitted = width
        rule.onNodeWithTag("viewer-zoom-in").performClick()
        rule.waitForIdle()
        assertEquals((fitted * 1.25f).toInt(), width)
        rule.onNodeWithTag("viewer-zoom-out").performClick()
        rule.waitForIdle()
        assertEquals(fitted, width)
    }

    @Test
    fun aPageIsNeverDrawnBiggerThanACanvasTakes() {
        // Twice a landscape screen: an A4 page would be about 130 MB.
        val size = pdfRenderSize(4800, 595, 842)
        assertTrue("$size", size.width * size.height * 4L <= 30L * 1024 * 1024)
        assertEquals(842f / 595, size.height.toFloat() / size.width, 0.01f)
        assertEquals(IntSize(1080, 1528), pdfRenderSize(1080, 595, 842))
        // A very long page too.
        val long = pdfRenderSize(2400, 100, 14_400)
        assertTrue("$long", long.width * long.height * 4L <= 30L * 1024 * 1024)
    }

    @Test
    fun itStartsOnlyInFrontAndIfItWasPlaying() {
        assertTrue(startsNow(true, Lifecycle.State.RESUMED))
        assertFalse(startsNow(true, Lifecycle.State.STARTED))
        assertFalse(startsNow(true, Lifecycle.State.CREATED))
        assertFalse(startsNow(false, Lifecycle.State.RESUMED))
    }

    @Test
    fun losingTheSoundOrTheHeadphonesPauses() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val focus = PlaybackFocus(app) { heard += "pause" }
        focus.listen()
        assertTrue(focus.take())
        val request = shadowOf(app.getSystemService(AudioManager::class.java)).lastAudioFocusRequest
        request.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK)
        assertEquals(emptyList<String>(), heard)
        request.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_LOSS)
        app.sendBroadcast(Intent(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("pause", "pause"), heard)
        focus.close()
        app.sendBroadcast(Intent(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(2, heard.size)
    }
}

