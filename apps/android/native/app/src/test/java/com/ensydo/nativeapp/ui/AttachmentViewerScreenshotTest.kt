package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAttachment
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The attachments' viewer: a picture full screen on black with its bar, a file that didn't load, and a row opening. */
// @feature:attachments.viewer
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AttachmentViewerScreenshotTest {
    /** A landscape picture: sky, a sun, a hill. */
    private fun landscape(): Bitmap = Bitmap.createBitmap(800, 500, Bitmap.Config.ARGB_8888).also { b ->
        val c = Canvas(b)
        c.drawColor(0xFF7FB8E6.toInt())
        c.drawCircle(600f, 140f, 70f, Paint().apply { color = 0xFFFFD25A.toInt(); isAntiAlias = true })
        c.drawCircle(300f, 900f, 600f, Paint().apply { color = 0xFF4E9A5B.toInt(); isAntiAlias = true })
    }

    @Composable
    private fun theme(content: @Composable () -> Unit) = EnsydoTheme(Appearance(animations = AnimationsChoice.Off), content = content)

    @Test
    @Config(qualifiers = "w412dp-h892dp-xxhdpi")
    fun picture() = captureRoboImage("screenshots/attachment-viewer-image.png") {
        theme { ImageViewerContent("Holiday.jpg", Loaded.Ok(landscape().asImageBitmap()), onClose = {}, actions = ViewerActions({}, {}, onRemove = {}, onEdit = {})) }
    }

    @Test
    @Config(qualifiers = "w412dp-h892dp-xxhdpi")
    fun failed() = captureRoboImage("screenshots/attachment-viewer-failed.png") {
        theme { ImageViewerContent("Holiday.jpg", Loaded.Failed, onClose = {}) }
    }

    @Test
    @Config(qualifiers = "w412dp-h300dp-xxhdpi")
    fun opening() = captureRoboImage("screenshots/card-attachment-opening.png") {
        theme {
            CardAttachments(
                listOf(
                    CardAttachment("a1", "Holiday.jpg", "image", "media", "JPG", "mb", "2.4"),
                    CardAttachment("a2", "Lease agreement.pdf", "pdf", "page", "PDF", "kb", "312"),
                ),
                emptyList(),
                onOpen = {},
                onRemove = null,
                opening = setOf("a2"),
                modifier = Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp),
            )
        }
    }

    @Test
    fun samplesPicturesDownToTheScreen() {
        assertEquals(1, sampleSize(1000, 800, 1080, 2340))
        assertEquals(2, sampleSize(4000, 3000, 1080, 2340))
        // Either side big enough to fill the screen keeps the sample.
        assertEquals(8, sampleSize(12000, 9000, 1080, 2340))
    }
}
