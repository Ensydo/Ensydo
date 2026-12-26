package com.ensydo.nativeapp.ui

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.IntentFilter
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.ui.lucide.Pause
import com.ensydo.nativeapp.ui.lucide.Play
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.File
import java.io.FileInputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The viewer's other kinds (ViewerFrame, pulled to close like a picture): a video or a recording
// played with the platform's MediaPlayer, a text, and a file the app can't show.

/** Content that doesn't scroll, pulled up or down to close. */
@Composable
private fun PullToClose(swipe: ViewerSwipe, onClose: () -> Unit, modifier: Modifier, content: @Composable () -> Unit) {
    val list = rememberLazyListState()
    // @feature:attachments.viewer-swipe-close
    LazyColumn(modifier.pdfSwipe(swipe, list, onClose).closeAction(stringResource(R.string.viewer_close), onClose), state = list) {
        item {
            Box(Modifier.fillParentMaxSize().graphicsLayer { translationY = swipe.y }, contentAlignment = Alignment.Center) { content() }
        }
    }
}

/** Where a player is. */
internal data class Playback(val playing: Boolean = false, val position: Int = 0, val duration: Int = 0, /** A video's width over height, once known. */ val ratio: Float = 0f)

/** Whether a player that's ready starts: it was playing, and the app is in front. */
internal fun startsNow(wanted: Boolean, at: Lifecycle.State): Boolean = wanted && at.isAtLeast(Lifecycle.State.RESUMED)

/**
 * The audio focus a playing file holds: [onLoss] when another app takes it, or when the headphones
 * go (a private voice memo must not carry on over the speaker).
 */
internal class PlaybackFocus(private val context: Context, private val onLoss: () -> Unit) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
        .setOnAudioFocusChangeListener { change ->
            // Ducking is the system's own doing.
            if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) onLoss()
        }
        .build()
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) = onLoss()
    }

    fun listen() {
        ContextCompat.registerReceiver(context, noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    /** False when it isn't given (a call is on): don't play then. */
    fun take(): Boolean = audio.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED

    fun drop() {
        audio.abandonAudioFocusRequest(request)
    }

    fun close() {
        drop()
        runCatching { context.unregisterReceiver(noisy) }
    }
}

/**
 * Plays [v] from the app's own copy; it starts by itself, and pauses when the app goes, another
 * app takes the sound or the headphones are pulled. A rotation carries on where it was.
 */
// @feature:attachments.viewer
@Composable
internal fun MediaViewer(v: Viewing.Media, work: CoroutineScope, onClose: () -> Unit, actions: ViewerActions, onCannotShow: () -> Unit) {
    val player = remember { MediaPlayer() }
    val cannot by rememberUpdatedState(onCannotShow)
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var ready by remember { mutableStateOf(false) }
    var state by remember { mutableStateOf(Playback(position = v.position)) }
    fun pause() {
        v.playing = false
        if (ready && state.playing) {
            player.pause()
            state = state.copy(playing = false)
        }
    }
    val focus = remember { PlaybackFocus(context.applicationContext) { pause() } }
    fun play() {
        if (!focus.take()) return
        player.start()
        v.playing = true
        state = state.copy(playing = true)
    }
    DisposableEffect(player) {
        focus.listen()
        onDispose {
            if (ready) runCatching { v.position = player.currentPosition }
            ready = false
            focus.close()
            work.launch(Dispatchers.IO) { runCatching { player.release() } }
        }
    }
    LaunchedEffect(player) {
        player.setOnPreparedListener {
            ready = true
            state = state.copy(duration = it.duration.coerceAtLeast(0))
            if (v.position > 0) it.seekTo(v.position)
            // Gone to the background meanwhile: ready, and paused.
            if (startsNow(v.playing, lifecycle.currentState)) play() else v.playing = false
        }
        player.setOnCompletionListener {
            focus.drop()
            v.playing = false
            v.position = state.duration
            state = state.copy(playing = false, position = state.duration)
        }
        player.setOnVideoSizeChangedListener { _, w, h -> if (w > 0 && h > 0) state = state.copy(ratio = w.toFloat() / h) }
        player.setOnErrorListener { _, _, _ -> cannot(); true }
        val set = withContext(Dispatchers.IO) { runCatching { FileInputStream(v.file).use { player.setDataSource(it.fd) } }.isSuccess }
        if (!set || runCatching { player.prepareAsync() }.isFailure) cannot()
    }
    LaunchedEffect(state.playing) {
        while (state.playing && ready) {
            v.position = player.currentPosition
            state = state.copy(position = v.position)
            delay(POSITION_EVERY_MS)
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        // A rotation stops the activity too: it plays on in the next one.
        // (The dialog's context wraps the activity's.)
        val activity = generateSequence(context) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()
        if (activity?.isChangingConfigurations != true) pause()
    }
    MediaViewerContent(
        v.name, v.video, state, onClose, actions,
        onToggle = {
            if (ready) {
                if (state.playing) {
                    pause()
                    focus.drop()
                } else {
                    play()
                }
            }
        },
        onSeek = { to ->
            if (ready) {
                player.seekTo(to)
                v.position = to
                state = state.copy(position = to)
            }
        },
    ) { modifier ->
        AndroidView(
            factory = { context ->
                TextureView(context).apply {
                    surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                        var surface: Surface? = null
                        override fun onSurfaceTextureAvailable(t: SurfaceTexture, width: Int, height: Int) {
                            surface = Surface(t).also { runCatching { player.setSurface(it) } }
                        }
                        override fun onSurfaceTextureSizeChanged(t: SurfaceTexture, width: Int, height: Int) = Unit
                        override fun onSurfaceTextureDestroyed(t: SurfaceTexture): Boolean {
                            runCatching { player.setSurface(null) }
                            surface?.release()
                            return true
                        }
                        override fun onSurfaceTextureUpdated(t: SurfaceTexture) = Unit
                    }
                }
            },
            modifier = modifier,
        )
    }
}

/** The player, drawn: the video ([surface]), and under it Play or Pause, the position and the times. */
@Composable
internal fun MediaViewerContent(
    name: String,
    video: Boolean,
    state: Playback,
    onClose: () -> Unit,
    actions: ViewerActions? = null,
    onToggle: () -> Unit,
    onSeek: (Int) -> Unit,
    surface: @Composable (Modifier) -> Unit,
) {
    val swipe = rememberViewerSwipe()
    ViewerFrame(name, onClose, actions, swipe, fades = true) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(top = 64.dp)) {
            PullToClose(swipe, onClose, Modifier.weight(1f).fillMaxWidth().testTag(if (video) "viewer-video" else "viewer-audio")) {
                if (video) {
                    surface(if (state.ratio > 0f) Modifier.aspectRatio(state.ratio) else Modifier.fillMaxSize())
                } else {
                    Txt(name, Type.body, LocalColors.current.foreground, Modifier.padding(24.dp), maxLines = 3)
                }
            }
            val label = stringResource(if (state.playing) R.string.audio_pause else R.string.audio_play, name)
            val position = stringResource(R.string.audio_position, name)
            // Dragged, the thumb is the finger's; the player seeks when it's let go.
            var dragged by remember { mutableFloatStateOf(-1f) }
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IconButton(onClick = onToggle, modifier = Modifier.testTag("viewer-play").semantics { contentDescription = label }) {
                    Ico(if (state.playing) LucidePaths.Pause else LucidePaths.Play, LocalColors.current.foreground)
                }
                Slider(
                    value = if (dragged >= 0f) dragged else state.position.toFloat(),
                    onValueChange = { dragged = it },
                    onValueChangeFinished = {
                        if (dragged >= 0f) onSeek(dragged.toInt())
                        dragged = -1f
                    },
                    valueRange = 0f..state.duration.coerceAtLeast(1).toFloat(),
                    modifier = Modifier.weight(1f).testTag("viewer-seek").semantics { contentDescription = position },
                )
                Txt("${clock(state.position)} / ${clock(state.duration)}", Type.body, LocalColors.current.foreground, Modifier.testTag("viewer-time"))
            }
        }
    }
}

/** [ms] as "1:12" or "1:02:03" (`attachment-kind.ts` `clock`). */
internal fun clock(ms: Int): String {
    val s = (ms / 1000).coerceAtLeast(0)
    val rest = (s % 60).toString().padStart(2, '0')
    return if (s >= 3600) "${s / 3600}:${(s / 60 % 60).toString().padStart(2, '0')}:$rest" else "${s / 60}:$rest"
}

/**
 * [file]'s text in pieces to draw as they scroll in, JSON indented (vTZ504EZ); null when it can't
 * be read. Blocking: off the main thread.
 */
internal fun textPieces(file: File, name: String, mime: String): List<String>? {
    val text = runCatching { file.readText() }.getOrNull() ?: return null
    val json = mime.endsWith("json") || name.endsWith(".json", ignoreCase = true)
    val shown = if (json && text.length <= 200_000) indented(text) else text
    return shown.lines().flatMap { line -> if (line.isEmpty()) listOf("") else line.chunked(2000) }
}

/** [text] indented when it's a JSON object or array, else as it is. */
private fun indented(text: String): String = runCatching {
    val tokens = JSONTokener(text)
    val value = tokens.nextValue()
    val all = tokens.nextClean() == 0.toChar()
    when {
        all && value is JSONObject -> value.toString(2)
        all && value is JSONArray -> value.toString(2)
        else -> null
    }?.replace("\\/", "/")
}.getOrNull() ?: text

// @feature:attachments.viewer
@Composable
internal fun TextViewer(v: Viewing.Text, onClose: () -> Unit, actions: ViewerActions, onCannotShow: () -> Unit) {
    val text by produceState<Loaded<List<String>>>(Loaded.Loading, v.file) {
        value = withContext(Dispatchers.IO) { textPieces(v.file, v.name, v.mime) }?.let { Loaded.Ok(it) } ?: Loaded.Failed
    }
    LaunchedEffect(text) { if (text == Loaded.Failed) onCannotShow() }
    TextViewerContent(v.name, text, onClose, actions)
}

@Composable
internal fun TextViewerContent(name: String, text: Loaded<List<String>>, onClose: () -> Unit, actions: ViewerActions? = null) {
    val swipe = rememberViewerSwipe()
    ViewerFrame(name, onClose, actions, swipe, fades = false) {
        when (text) {
            is Loaded.Ok -> SelectionContainer {
                val list = rememberLazyListState()
                val insets = WindowInsets.safeDrawing.asPaddingValues()
                // @feature:attachments.viewer-swipe-close
                LazyColumn(
                    Modifier.fillMaxSize().scrollKeys(list).pdfSwipe(swipe, list, onClose).closeAction(stringResource(R.string.viewer_close), onClose).testTag("viewer-text"),
                    state = list,
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = insets.calculateTopPadding() + 64.dp, bottom = insets.calculateBottomPadding() + 16.dp),
                ) {
                    items(text.value.size) { i -> Text(text.value[i], color = LocalColors.current.foreground, modifier = Modifier.graphicsLayer { translationY = swipe.y }) }
                }
            }
            Loaded.Failed -> LoadFailed()
            Loaded.Loading -> Unit
        }
    }
}

/** A file the app can't show: its name and "Open with", under the bar's Share and Download. */
// @feature:attachments.download-share
@Composable
internal fun OtherFileViewer(name: String, onClose: () -> Unit, actions: ViewerActions? = null, onOpenWith: () -> Unit) {
    val swipe = rememberViewerSwipe()
    ViewerFrame(name, onClose, actions, swipe, fades = true) {
        PullToClose(swipe, onClose, Modifier.fillMaxSize().testTag("viewer-file")) {
            Column(Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Txt(name, Type.body, LocalColors.current.foreground, maxLines = 3)
                FilledTonalButton(onClick = onOpenWith, modifier = Modifier.testTag("viewer-open-with")) {
                    Text(stringResource(R.string.attachment_open_with))
                }
            }
        }
    }
}

/** How often the player's position is read. */
private const val POSITION_EVERY_MS = 250L
