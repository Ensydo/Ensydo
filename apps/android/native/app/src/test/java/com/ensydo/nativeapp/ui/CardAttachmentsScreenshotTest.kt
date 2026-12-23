package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.Upload
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A task's files on its card: rows of each kind with their badge and size, and two on their way. */
// @feature:attachments.add
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CardAttachmentsScreenshotTest {
    private val attachments = listOf(
        CardAttachment("a1", "Holiday.jpg", "image", "media", "JPG", "mb", "2.4"),
        CardAttachment("a2", "Lease agreement.pdf", "pdf", "page", "PDF", "kb", "312"),
        CardAttachment("a3", "Budget 2027.xlsx", "sheet", "page", "XLSX", "kb", "48"),
        CardAttachment("a4", "Backup.zip", "zip", "row", "ZIP", "gb", "1.2"),
        CardAttachment("a5", "notes", "other", "row", "FILE", "bytes", "640"),
    )
    private val uploads = listOf(
        Upload("t1", "task", "Scan 12.pdf", sent = 420_000, total = 1_000_000),
        Upload("t2", "task", "Video.mp4"),
    )

    // Animations off: the spinners hold still, so the capture's wait for idle ends (an endless one never does).
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            CardAttachments(
                attachments,
                uploads,
                onOpen = {},
                onRemove = {},
                errors = listOf("Couldn't upload the file. Try again."),
                modifier = Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp),
            )
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h500dp-xxhdpi")
    fun light() = capture("card-attachments-light")

    @Test
    @Config(qualifiers = "w412dp-h500dp-night-xxhdpi")
    fun dark() = capture("card-attachments-dark")

    // A photo and a scan whose upload didn't succeed, kept with Try again, Save and Discard; the scan saved to Downloads.
    // @feature:attachments.camera-scan
    private fun captureKept(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            CardAttachments(
                attachments.take(1),
                emptyList(),
                onOpen = {},
                onRemove = {},
                errors = listOf("Attachments need a connection. Try again when you're online."),
                kept = listOf(
                    KeptFile("/taken/t1/Photo 2026-10-29 14.05.jpg", "task", "Photo 2026-10-29 14.05.jpg"),
                    KeptFile("/taken/t2/Scan 2026-10-29 14.07.pdf", "task", "Scan 2026-10-29 14.07.pdf", saved = true),
                ),
                onRetry = {},
                onSave = {},
                onDiscard = {},
                modifier = Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp),
            )
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h500dp-xxhdpi")
    fun keptLight() = captureKept("card-attachments-kept-light")

    @Test
    @Config(qualifiers = "w412dp-h500dp-night-xxhdpi")
    fun keptDark() = captureKept("card-attachments-kept-dark")

    // @feature:attachments.add
    @Test
    fun parsesTheCoresAttachments() {
        val card = JSONObject(
            """{"attachments":[{"id":"a1","name":"Report.pdf","type":"application/pdf","size":2048,"kind":"pdf","group":"page","label":"PDF","sizeWord":{"unit":"kb","n":"2"},"addedAt":"2026-01-02T03:04:05.006Z","unread":"text"},""" +
                """{"id":"a2","name":"x","type":"","size":null,"kind":"other","group":"row","label":"FILE","sizeWord":null,"addedAt":null}]}""",
        )
        assertEquals(
            listOf(
                CardAttachment("a1", "Report.pdf", "pdf", "page", "PDF", "kb", "2", addedAt = "2026-01-02T03:04:05.006Z", size = 2048, unread = "text"),
                CardAttachment("a2", "x", "other", "row", "FILE", null, null),
            ),
            CardAttachment.parseAll(card),
        )
        assertEquals(emptyList<CardAttachment>(), CardAttachment.parseAll(JSONObject("{}")))
    }
}
