package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.AudioNow
import com.ensydo.nativeapp.AudioSource
import com.ensydo.nativeapp.AudioWave
import kotlinx.coroutines.flow.MutableStateFlow
import androidx.compose.ui.graphics.asImageBitmap
import com.ensydo.nativeapp.Preview
import com.ensydo.nativeapp.PreviewSource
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

/**
 * A task's files on its card: pictures and videos as tiles with their previews (one still without),
 * documents as pages (a PDF's first page and page count, a text's lines, a drawn sheet), the others
 * as rows with their badge and size, and three on their way (a picture from its own bytes).
 */
// @feature:attachments.add
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CardAttachmentsScreenshotTest {
    private val attachments = listOf(
        CardAttachment("a1", "Holiday.jpg", "image", "media", "JPG", "mb", "2.4"),
        CardAttachment("a6", "Beach.mp4", "video", "media", "MP4", "mb", "24"),
        CardAttachment("a7", "Receipt.jpg", "image", "media", "JPG", "mb", "1.1"),
        CardAttachment("a2", "Lease agreement.pdf", "pdf", "page", "PDF", "kb", "312"),
        CardAttachment("a8", "Packing list.txt", "text", "page", "TXT", "bytes", "420"),
        CardAttachment("a3", "Budget 2027.xlsx", "sheet", "page", "XLSX", "kb", "48"),
        CardAttachment("a4", "Backup.zip", "zip", "row", "ZIP", "gb", "1.2"),
        CardAttachment("a5", "notes", "other", "row", "FILE", "bytes", "640"),
    )
    private val uploads = listOf(
        Upload("t1", "task", "Scan 12.pdf", sent = 420_000, total = 1_000_000),
        Upload("t2", "task", "Video.mp4"),
        Upload("t3", "task", "Sunset.jpg", sent = 700_000, total = 1_000_000, source = "content://picked/3"),
    )

    /** A picture: a sky over the sea, drawn (no file in a test). */
    private fun picture(top: Int, bottom: Int) = Bitmap.createBitmap(360, 270, Bitmap.Config.ARGB_8888).also { b ->
        val c = Canvas(b)
        c.drawColor(top)
        c.drawRect(0f, 170f, 360f, 270f, Paint().apply { color = bottom })
        c.drawCircle(250f, 90f, 36f, Paint().apply { color = 0xFFFFE08A.toInt() })
    }.asImageBitmap()

    /** A PDF's first page: white with a heading and lines. */
    private fun page() = Bitmap.createBitmap(360, 466, Bitmap.Config.ARGB_8888).also { b ->
        val c = Canvas(b)
        c.drawColor(0xFFFFFFFF.toInt())
        val ink = Paint().apply { color = 0xFF3F3F46.toInt() }
        c.drawRect(32f, 40f, 220f, 60f, ink)
        ink.color = 0xFFA1A1AA.toInt()
        for (i in 0 until 14) c.drawRect(32f, 90f + i * 24f, if (i % 4 == 3) 240f else 328f, 98f + i * 24f, ink)
    }.asImageBitmap()

    private val previews = object : PreviewSource {
        val known = mapOf(
            "a1" to Preview(picture(0xFF7DB9E8.toInt(), 0xFF2F6E9E.toInt())),
            "a6" to Preview(picture(0xFFF4A261.toInt(), 0xFF264653.toInt()), duration = 72_000),
            "a2" to Preview(page(), pages = 4),
            "a8" to Preview(lines = listOf("Passport", "Charger", "Sunscreen", "", "Swimsuit", "Book")),
        )
        override fun known(id: String) = known[id]
        override suspend fun preview(item: String, a: CardAttachment) = known[a.id]
        override fun knownLocal(transfer: String) = if (transfer == "t3") Preview(picture(0xFFE76F51.toInt(), 0xFF6D597A.toInt())) else null
        override suspend fun local(transfer: String, source: String) = knownLocal(transfer)
    }

    // Animations off: the spinners hold still, so the capture's wait for idle ends (an endless one never does).
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            CardAttachments(
                attachments,
                uploads,
                onOpen = {},
                onRemove = {},
                errors = listOf("Couldn't upload the file. Try again."),
                item = "task",
                previews = previews,
                modifier = Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp),
            )
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h900dp-xxhdpi")
    fun light() = capture("card-attachments-light")

    @Test
    @Config(qualifiers = "w412dp-h900dp-night-xxhdpi")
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

    /** Recordings: one playing part way, one not started, one without a waveform, one in a comment (small). */
    private val recordings = listOf(
        CardAttachment("s1", "Voice memo.m4a", "audio", "audio", "M4A", "kb", "90"),
        CardAttachment("s2", "Rehearsal.mp3", "audio", "audio", "MP3", "mb", "3.1"),
        CardAttachment("s3", "Old call.amr", "audio", "audio", "AMR", "kb", "40"),
    )

    private val waves = object : PreviewSource {
        val wave = List(AudioWave.BARS) { i -> 0.15f + 0.85f * kotlin.math.abs(kotlin.math.sin(i * 0.55f) * kotlin.math.cos(i * 0.17f)) }
        override fun known(id: String) = when (id) {
            "s1" -> Preview(duration = 72_000, peaks = wave)
            "s2" -> Preview(duration = 214_000, peaks = wave.reversed())
            else -> null
        }
        override suspend fun preview(item: String, a: CardAttachment) = known(a.id)
        override fun knownLocal(transfer: String): Preview? = null
        override suspend fun local(transfer: String, source: String): Preview? = null
    }

    private val player = object : AudioSource {
        override val now = MutableStateFlow<AudioNow?>(AudioNow("s1", loading = false, playing = true, position = 29_000, duration = 72_000))
        override val previews = waves
        override fun toggle(item: String, a: CardAttachment) = Unit
        override fun seek(item: String, a: CardAttachment, fraction: Float) = Unit
        override fun pause() = Unit
        override fun release(id: String) = Unit
    }

    // @feature:attachments.viewer
    private fun captureAudio(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            CompositionLocalProvider(LocalAudio provides player) {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    CardAttachments(recordings, emptyList(), onOpen = {}, onRemove = {}, item = "task", previews = waves)
                    AudioRow("comment", recordings[1].copy(id = "s2"), small = true)
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h500dp-xxhdpi")
    fun audioLight() = captureAudio("card-attachments-audio-light")

    @Test
    @Config(qualifiers = "w412dp-h500dp-night-xxhdpi")
    fun audioDark() = captureAudio("card-attachments-audio-dark")

    /** A new task's card, before it's added: its picked files from their own bytes (F5Jo95EE); a recording keeps its row. */
    // @feature:tasks.add-card-picks
    private fun captureNew(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            CompositionLocalProvider(LocalAudio provides player) {
                CardAttachments(
                    listOf(attachments[0], attachments[1], attachments[2], attachments[3], recordings[0]),
                    emptyList(),
                    onOpen = null,
                    onRemove = {},
                    item = "new:u1:card",
                    previews = previews,
                    modifier = Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp),
                )
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun newCardLight() = captureNew("card-attachments-new-light")

    @Test
    @Config(qualifiers = "w412dp-h700dp-night-xxhdpi")
    fun newCardDark() = captureNew("card-attachments-new-dark")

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
