package com.ensydo.nativeapp.ui

import android.os.Looper
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import com.ensydo.nativeapp.AttachAudio
import com.ensydo.nativeapp.AttachPreviews
import com.ensydo.nativeapp.AudioNow
import com.ensydo.nativeapp.AudioSource
import com.ensydo.nativeapp.AudioWave
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.Preview
import com.ensydo.nativeapp.PreviewSource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.Sound
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.notes.NotesComposeTest
import java.io.File
import java.io.FileDescriptor
import java.util.Collections
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A recording on its card (the web's AudioPlayer.svelte): a player, not a row; the waveform taps
 * to a moment; one plays at a time; the opened file is gone as soon as the player has it.
 */
// @feature:attachments.viewer
@Config(qualifiers = "w360dp-h640dp")
class CardAudioTest : NotesComposeTest() {
    private val memo = CardAttachment("s1", "Memo.m4a", "audio", "audio", "M4A", "kb", "90", size = 90_000)
    private val song = CardAttachment("s2", "Song.mp3", "audio", "audio", "MP3", "mb", "3", size = 3_000_000)

    private class Player(initial: AudioNow? = null) : AudioSource {
        override val now = MutableStateFlow(initial)
        override val previews: PreviewSource? = null
        val calls: MutableList<String> = mutableListOf()
        val seeks: MutableList<Float> = mutableListOf()
        override fun toggle(item: String, a: CardAttachment) { calls += "toggle ${a.id}" }
        override fun seek(item: String, a: CardAttachment, fraction: Float) { seeks += fraction }
        override fun pause() { calls += "pause" }
        override fun release(id: String) { calls += "release $id" }
    }

    private val noPreviews = object : PreviewSource {
        override fun known(id: String) = if (id == "s1") Preview(duration = 72_000, peaks = List(AudioWave.BARS) { 0.5f }) else null
        override suspend fun preview(item: String, a: CardAttachment) = known(a.id)
        override fun knownLocal(transfer: String): Preview? = null
        override suspend fun local(transfer: String, source: String): Preview? = null
    }

    private var files by mutableStateOf(listOf<CardAttachment>())

    private fun show(player: Player, vararg attachments: CardAttachment) {
        files = attachments.toList()
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                CompositionLocalProvider(LocalAudio provides player) {
                    Column { CardAttachments(files, emptyList(), onOpen = {}, onRemove = {}, item = "task", previews = noPreviews) }
                }
            }
        }
    }

    private fun seen(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().size

    @Test
    fun aRecordingIsAPlayerNotARow() {
        val player = Player()
        show(player, memo)
        assertEquals(1, seen("audio-player"))
        assertEquals(0, seen("attachment-open"))
        rule.onNodeWithTag("audio-time", useUnmergedTree = true).assert(androidx.compose.ui.test.hasText("1:12"))
        rule.onNode(hasContentDescription("Play Memo.m4a")).performClick()
        assertEquals(listOf("toggle s1"), player.calls)
        player.now.value = AudioNow("s1", loading = false, playing = true, position = 5_000, duration = 72_000)
        rule.waitForIdle()
        rule.onNode(hasContentDescription("Pause Memo.m4a")).assertExists()
    }

    @Test
    fun tappingTheWaveformSeeksToThatFraction() {
        val player = Player()
        show(player, memo)
        rule.onNodeWithTag("audio-wave").performTouchInput { click(Offset(width * 0.25f, height / 2f)) }
        rule.waitForIdle()
        assertEquals(0.25f, player.seeks.single(), 0.01f)
        rule.onNodeWithTag("audio-wave").performTouchInput {
            down(Offset(width * 0.1f, height / 2f))
            moveTo(Offset(width * 0.5f, height / 2f))
            moveTo(Offset(width * 0.75f, height / 2f))
            up()
        }
        rule.waitForIdle()
        assertEquals(0.75f, player.seeks.last(), 0.01f)
    }

    @Test
    fun theWaveformIsASlider() {
        val player = Player(AudioNow("s1", loading = false, position = 18_000, duration = 72_000))
        show(player, memo)
        val node = rule.onNodeWithTag("audio-wave").fetchSemanticsNode()
        assertEquals(ProgressBarRangeInfo(0.25f, 0f..1f), node.config[SemanticsProperties.ProgressBarRangeInfo])
        assertEquals(listOf("Position in Memo.m4a"), node.config[SemanticsProperties.ContentDescription])
        rule.onNodeWithTag("audio-wave").performSemanticsAction(SemanticsActions.SetProgress) { it(0.5f) }
        assertEquals(listOf(0.5f), player.seeks)
    }

    /** Without a finger or TalkBack's slider: the arrows go five seconds back or on (eTJgNVCf). */
    @Test
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    fun theArrowsSeekFiveSeconds() {
        val player = Player(AudioNow("s1", loading = false, position = 18_000, duration = 72_000))
        show(player, memo)
        rule.onNodeWithTag("audio-wave").performSemanticsAction(SemanticsActions.RequestFocus)
        rule.onNodeWithTag("audio-wave").performKeyInput {
            pressKey(androidx.compose.ui.input.key.Key.DirectionRight)
            pressKey(androidx.compose.ui.input.key.Key.DirectionLeft)
        }
        rule.waitForIdle()
        assertEquals(2, player.seeks.size)
        assertEquals(23f / 72, player.seeks[0], 0.01f)
        assertEquals(13f / 72, player.seeks[1], 0.01f)
    }

    @Test
    fun aRemovedRecordingReleasesItsPlayer() {
        val player = Player()
        show(player, memo, song)
        files = listOf(song)
        rule.waitForIdle()
        assertEquals(listOf("release s1"), player.calls)
    }

    /** A real [AttachAudio] over a test's folder, with sounds that only note what's asked of them. */
    private class Real(val fails: Boolean = false) {
        class Fake(val fails: Boolean) : Sound {
            var playing = false
            var released = false
            var at = 0
            override var broken = false
            var stopped: () -> Unit = {}
            override fun load(file: FileDescriptor): Int = if (fails) error("can't") else 10_000
            override fun play(): Boolean { playing = true; return true }
            override fun pause() { playing = false }
            override fun seekTo(ms: Int) { at = ms }
            override val position get() = at
            override fun release() { released = true }
        }

        val files = FilesHub()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val dir = File("build/tmp/audio-${System.nanoTime()}").apply { mkdirs() }
        val opened: MutableList<Pair<String, String>> = Collections.synchronizedList(mutableListOf())
        val sounds = mutableListOf<Fake>()
        val audio = AttachAudio(
            files,
            resolve = { File(dir, it) },
            discard = { File(dir, it).delete() },
            open = { _, id, transfer -> opened += id to transfer; true },
            previews = null,
            newSound = { _, stop -> Fake(fails).also { it.stopped = stop; sounds += it } },
            scope = scope,
            io = Dispatchers.Unconfined,
        )

        fun end(i: Int = opened.lastIndex) {
            val (id, transfer) = opened[i]
            File(dir, "$transfer.plain").writeText("x")
            files.note(FilesNote.Done("open", "task", transfer, id, "opened", null, "$transfer.plain", null, null, null))
        }

        fun plain() = dir.listFiles()!!.size
    }

    @Test
    fun onlyOnePlaysAtATimeAndNoFileStaysOnDisk() {
        val r = Real()
        r.audio.toggle("task", memo)
        assertTrue(r.audio.now.value!!.loading)
        r.end()
        assertTrue(r.sounds[0].playing)
        assertEquals(0, r.plain())
        r.audio.toggle("task", song)
        assertFalse(r.sounds[0].playing)
        assertTrue(r.sounds[0].released)
        r.end()
        assertTrue(r.sounds[1].playing)
        assertEquals("s2", r.audio.now.value!!.id)
        assertEquals(0, r.plain())
        r.audio.toggle("task", song)
        assertFalse(r.sounds[1].playing)
        r.audio.release("s2")
        assertTrue(r.sounds[1].released)
        assertNull(r.audio.now.value)
        r.scope.cancel()
    }

    @Test
    fun aSeekBeforeItIsLoadedWaitsThereWithoutPlaying() {
        val r = Real()
        r.audio.seek("task", memo, 0.5f)
        r.end()
        assertEquals(5_000, r.sounds[0].at)
        assertFalse(r.sounds[0].playing)
        r.audio.seek("task", memo, 0.2f)
        assertEquals(2_000, r.audio.now.value!!.position)
        r.scope.cancel()
    }

    @Test
    fun aPlayerThatBreaksGoesAndATapLoadsItAgain() {
        val r = Real()
        r.audio.toggle("task", memo)
        r.end()
        assertTrue(r.sounds[0].playing)
        r.sounds[0].broken = true
        r.sounds[0].stopped()
        assertTrue(r.sounds[0].released)
        assertEquals(R.string.attachment_load_failed, r.audio.now.value!!.error)
        r.audio.toggle("task", memo)
        assertEquals(2, r.opened.size)
        r.end()
        assertTrue(r.sounds[1].playing)
        assertEquals(0, r.plain())
        r.scope.cancel()
    }

    @Test
    fun aPlayerLetGoAfterItsScopeEndedIsStillReleased() {
        val r = Real()
        r.audio.toggle("task", memo)
        r.end()
        r.scope.cancel()
        r.audio.reset()
        assertTrue(r.sounds[0].released)
    }

    @Test
    fun aFileThatCantPlayIsDeletedAndSaid() {
        val r = Real(fails = true)
        r.audio.toggle("task", memo)
        r.end()
        assertEquals(0, r.plain())
        assertTrue(r.sounds[0].released)
        assertEquals(R.string.attachment_load_failed, r.audio.now.value!!.error)
        r.scope.cancel()
    }

    @Test
    fun aFileThatArrivesAfterTheCardClosedIsDeleted() {
        val r = Real()
        r.audio.toggle("task", memo)
        r.audio.release("s1")
        r.end(0)
        assertEquals(0, r.plain())
        assertTrue(r.sounds.isEmpty())
        r.audio.toggle("task", song)
        r.audio.reset()
        r.end(1)
        assertEquals(0, r.plain())
        assertNull(r.audio.now.value)
        r.scope.cancel()
    }

    @Test
    fun goingToTheBackgroundStopsALoadingOneFromStarting() {
        val r = Real()
        r.audio.toggle("task", memo)
        r.audio.pause()
        r.end()
        assertFalse(r.sounds[0].playing)
        r.scope.cancel()
    }

    @Test
    fun theWaveformIsMadeOffTheMainThreadAndCached() = runBlocking {
        val files = FilesHub()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val dir = File("build/tmp/waves-${System.nanoTime()}").apply { mkdirs() }
        val opened = Collections.synchronizedList(mutableListOf<String>())
        var onMain: Boolean? = null
        val previews = AttachPreviews(
            files,
            resolve = { File(dir, it) },
            discard = { File(dir, it).delete() },
            open = { _, _, transfer -> opened += transfer; true },
            readLocal = { null },
            scope = scope,
            make = { kind, _ ->
                onMain = Looper.getMainLooper().isCurrentThread
                assertEquals("audio", kind)
                Preview(duration = 1_000, peaks = listOf(1f))
            },
        )
        val ask = scope.async { previews.preview("task", memo) }
        withTimeout(5_000) { while (opened.isEmpty()) delay(5) }
        File(dir, "${opened[0]}.plain").writeText("x")
        files.note(FilesNote.Done("open", "task", opened[0], "s1", "opened", null, "${opened[0]}.plain", null, null, null))
        assertNotNull(withTimeout(5_000) { ask.await() })
        assertEquals(false, onMain)
        assertEquals(listOf(1f), previews.known("s1")!!.peaks)
        assertNotNull(previews.preview("task", memo))
        assertEquals(1, opened.size)
        assertEquals(0, dir.listFiles()!!.size)
        scope.cancel()
    }

    @Test
    fun peaksAreTheLoudestOfEachStretch() {
        assertEquals(listOf(0.5f, 1f), AudioWave.peaks(floatArrayOf(0.1f, -0.4f, 0.8f, 0.2f), 2))
        assertEquals(listOf(0.5f, 0.5f, 1f, 1f), AudioWave.peaks(floatArrayOf(0.25f, 0.5f), 4))
        assertEquals(emptyList<Float>(), AudioWave.peaks(FloatArray(0), 4))
    }
}
