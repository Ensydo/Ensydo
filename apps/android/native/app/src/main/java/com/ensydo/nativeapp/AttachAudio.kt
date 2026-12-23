package com.ensydo.nativeapp

import android.content.Context
import android.media.MediaPlayer
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.ui.PlaybackFocus
import java.io.File
import java.io.FileDescriptor
import java.io.FileInputStream
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** One loaded recording ([AndroidSound]; a test's own). */
interface Sound {
    /** Reads [file] (blocking: off the main thread) and gets ready; its length in ms. Throws when it can't be played. */
    fun load(file: FileDescriptor): Int

    /** False when the phone's sound isn't given (a call is on). */
    fun play(): Boolean
    fun pause()
    fun seekTo(ms: Int)
    val position: Int
    fun release()

    /** True once the player broke (it can't play or seek any more; a new one is made). */
    val broken: Boolean get() = false
}

/** The recording that's loading, playing or paused. */
@Immutable
data class AudioNow(
    val id: String,
    val loading: Boolean = true,
    val playing: Boolean = false,
    /** In ms. */
    val position: Int = 0,
    val duration: Int = 0,
    /** Why it didn't play (a string resource). */
    val error: Int? = null,
)

/** What a card's players talk to ([AttachAudio]). */
interface AudioSource {
    val now: StateFlow<AudioNow?>

    /** Where the waveforms and lengths come from. */
    val previews: PreviewSource?

    /** Plays [a] (a file of [item]), or pauses it when it plays. */
    fun toggle(item: String, a: CardAttachment)

    /** Jumps to [fraction] of [a]; one not loaded yet is loaded and waits there. */
    fun seek(item: String, a: CardAttachment, fraction: Float)

    /** The app went to the background: nothing sounds, and nothing under way starts. */
    fun pause()

    /** [id]'s player goes (its card closed, or it was removed). */
    fun release(id: String)
}

/**
 * The recordings played on the cards (the web's AudioPlayer.svelte): one at a time, from the file
 * the core opens and decrypts ([open], quietly, as [AttachPreviews] does). The player takes the
 * opened file's descriptor and the file is deleted right then, so no plaintext is left on disk
 * while it plays, or after whatever ends it. Called on the main thread.
 */
// @feature:attachments.viewer
class AttachAudio(
    private val files: FilesHub,
    /** An opened file's name to its file; null when it isn't one. */
    private val resolve: (String) -> File?,
    /** Deletes an opened file. */
    private val discard: (String) -> Unit,
    /** Sends the core's `open`; false when no core took it. */
    private val open: (item: String, id: String, transfer: String) -> Boolean,
    override val previews: PreviewSource?,
    /** A player: [ended] when it played to the end, [stopped] when something else takes the sound or it breaks. */
    private val newSound: (ended: () -> Unit, stopped: () -> Unit) -> Sound,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : AudioSource {
    private val state = MutableStateFlow<AudioNow?>(null)
    override val now = state.asStateFlow()

    private var sound: Sound? = null
    private var loading: Job? = null
    private var ticking: Job? = null

    /** What to do once it's loaded. */
    private var autoPlay = false
    private var startAt: Float? = null

    override fun toggle(item: String, a: CardAttachment) {
        val n = state.value
        when {
            n?.id != a.id || n.error != null -> start(item, a, play = true, at = null)
            n.loading -> drop()
            n.playing -> pause()
            else -> play()
        }
    }

    override fun seek(item: String, a: CardAttachment, fraction: Float) {
        val f = fraction.coerceIn(0f, 1f)
        val n = state.value
        if (n?.id != a.id || n.error != null) return start(item, a, play = false, at = f)
        val s = sound
        if (s == null) {
            startAt = f
            return
        }
        if (s.broken) return broke(s)
        val to = (f * n.duration).toInt()
        s.seekTo(to)
        state.value = n.copy(position = to)
    }

    override fun pause() {
        autoPlay = false
        val s = sound ?: return
        val n = state.value ?: return
        if (!n.playing) return
        ticking?.cancel()
        s.pause()
        state.value = n.copy(playing = false, position = s.position)
    }

    override fun release(id: String) {
        if (state.value?.id == id) drop()
    }

    /** The account goes. */
    fun reset() = drop()

    private fun drop() {
        loading?.cancel()
        loading = null
        ticking?.cancel()
        sound?.let(::free)
        sound = null
        state.value = null
    }

    /** Silent at once, released off the main thread (here when the scope is gone: nothing else would). */
    private fun free(s: Sound) {
        runCatching { s.pause() }
        if (scope.isActive) scope.launch(io) { runCatching { s.release() } } else runCatching { s.release() }
    }

    /** [s] broke: it goes, and the card says so (a tap loads it again). */
    private fun broke(s: Sound) {
        if (sound !== s) return
        val id = state.value?.id
        drop()
        if (id != null) state.value = AudioNow(id, loading = false, error = R.string.attachment_load_failed)
    }

    private fun play() {
        val s = sound ?: return
        val n = state.value ?: return
        if (s.broken) return broke(s)
        if (!s.play()) return
        state.value = n.copy(playing = true)
        ticking?.cancel()
        ticking = scope.launch {
            while (true) {
                delay(TICK_MS)
                state.value = state.value?.takeIf { it.playing }?.copy(position = s.position) ?: break
            }
        }
    }

    private fun ended(s: Sound) {
        if (sound !== s) return
        ticking?.cancel()
        s.pause()
        s.seekTo(0)
        state.value = state.value?.copy(playing = false, position = 0)
    }

    private fun start(item: String, a: CardAttachment, play: Boolean, at: Float?) {
        drop()
        autoPlay = play
        startAt = at
        state.value = AudioNow(a.id)
        // Lazy: [loading] is set before it runs.
        val job = scope.launch(start = CoroutineStart.LAZY) { load(item, a) }
        loading = job
        job.start()
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun load(item: String, a: CardAttachment) {
        fun failed(error: Int) {
            state.value = AudioNow(a.id, loading = false, error = error)
        }
        val transfer = files.transferName()
        val end = CompletableDeferred<FilesNote.Done>()
        // Nobody waits for it any more: its plaintext goes.
        files.openQuietly(transfer) { e -> if (!end.complete(e)) e.file?.let(discard) }
        var made: Sound? = null
        try {
            if (!open(item, a.id, transfer)) {
                files.dropQuiet(transfer)
                return failed(R.string.attachment_load_failed)
            }
            val e = withTimeoutOrNull(AttachPreviews.OPEN_WAIT_MS) { end.await() } ?: return failed(R.string.attachment_load_failed)
            val file = e.file?.takeIf { e.outcome == "opened" }?.let(resolve)
            if (file == null) {
                if (e.code == "cancelled") state.value = null
                else failed(if (e.code == "unreachable") R.string.attachment_offline else R.string.attachment_load_failed)
                return
            }
            lateinit var s: Sound
            s = newSound({ ended(s) }, { if (sound === s) { if (s.broken) broke(s) else pause() } })
            made = s
            val duration = withContext(io) { runCatching { FileInputStream(file).use { s.load(it.fd) } }.getOrNull() }
            currentCoroutineContext().ensureActive()
            if (duration == null) return failed(R.string.attachment_load_failed)
            sound = s
            made = null
            val to = ((startAt ?: 0f) * duration).toInt()
            if (to > 0) s.seekTo(to)
            state.value = AudioNow(a.id, loading = false, position = to, duration = duration.coerceAtLeast(0))
            if (autoPlay) play()
        } finally {
            // The player holds its own descriptor by now; on every other way out nothing needs it.
            end.cancel()
            if (!end.isCancelled) end.getCompleted().file?.let(discard)
            made?.let(::free)
        }
    }

    private companion object {
        /** How often the played part moves (ms). */
        const val TICK_MS = 200L
    }
}

/** [Sound] with the platform's MediaPlayer, holding the audio focus while it plays. Made on the main thread. */
class AndroidSound(context: Context, ended: () -> Unit, private val stopped: () -> Unit) : Sound {
    private val player = MediaPlayer()
    private val focus = PlaybackFocus(context.applicationContext) { stopped() }

    init {
        player.setOnCompletionListener { ended() }
        player.setOnErrorListener { _, _, _ ->
            broken = true
            stopped()
            true
        }
        focus.listen()
    }

    override fun load(file: FileDescriptor): Int {
        player.setDataSource(file)
        player.prepare()
        return player.duration
    }

    override var broken = false
        private set

    override fun play(): Boolean {
        if (broken || !focus.take()) return false
        if (runCatching { player.start() }.isFailure) {
            broken = true
            focus.drop()
            return false
        }
        return true
    }

    override fun pause() {
        focus.drop()
        if (!broken) runCatching { if (player.isPlaying) player.pause() }
    }

    override fun seekTo(ms: Int) {
        if (!broken && runCatching { player.seekTo(ms) }.isFailure) broken = true
    }

    override val position: Int get() = if (broken) 0 else runCatching { player.currentPosition }.getOrDefault(0)

    override fun release() {
        focus.close()
        player.release()
    }
}
