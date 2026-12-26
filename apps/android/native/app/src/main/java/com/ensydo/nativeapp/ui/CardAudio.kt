package com.ensydo.nativeapp.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.ensydo.nativeapp.AudioSource
import com.ensydo.nativeapp.AudioWave
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Pause
import com.ensydo.nativeapp.ui.lucide.Play
import com.ensydo.nativeapp.ui.tokens.Radii

/** The app's player; none: a recording keeps its row. */
val LocalAudio = staticCompositionLocalOf<AudioSource?> { null }

/** Whether [a] plays in place. */
internal fun isAudio(a: CardAttachment) = a.group == "audio"

/** The bars before a recording's waveform is made, or when it can't be. */
private val FLAT = List(AudioWave.BARS) { 0.3f }

private fun Context.changingConfigurations(): Boolean =
    generateSequence(this) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()?.isChangingConfigurations == true

/**
 * A recording played where it is (the web's AudioPlayer.svelte): play/pause, its waveform with the
 * played part tinted, tapped or dragged to a moment, the time. [small] in a comment: fewer bars,
 * no name. Leaving the screen (the card closed, the file removed) releases its player.
 */
// @feature:attachments.viewer
@Composable
internal fun AudioRow(item: String, a: CardAttachment, small: Boolean = false, onRemove: ((CardAttachment) -> Unit)? = null) {
    val audio = LocalAudio.current ?: return
    val c = LocalColors.current
    val context = LocalContext.current
    val all = audio.now.collectAsState()
    // Only its own: another's progress doesn't redraw this one.
    val mine by remember(a.id, audio) { derivedStateOf { all.value?.takeIf { it.id == a.id } } }
    var near by remember(a.id) { mutableStateOf(false) }
    // A comment's files have no card around them that provides the previews: the player's.
    val preview = rememberPreview(item, a, near, LocalPreviews.current ?: audio.previews)
    DisposableEffect(a.id, audio) {
        onDispose { if (!context.changingConfigurations()) audio.release(a.id) }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        if (!context.changingConfigurations()) audio.pause()
    }

    val duration = mine?.duration?.takeIf { it > 0 } ?: preview?.duration?.coerceAtMost(Int.MAX_VALUE.toLong())?.toInt() ?: 0
    var dragged by remember(a.id) { mutableStateOf<Float?>(null) }
    val position = dragged?.let { (it * duration).toInt() } ?: mine?.position ?: 0
    val at = dragged ?: if (duration > 0) position.toFloat() / duration else 0f
    val playing = mine?.playing == true
    val seek by rememberUpdatedState { f: Float -> audio.seek(item, a, f) }

    Box(Modifier.fillMaxWidth().nearScreen(near) { near = true }.testTag("attachment")) {
        Column(Modifier.fillMaxWidth().background(c.fillQuiet, RoundedCornerShape(Radii.radiusSurface)).testTag("audio-player")) {
            Row(
                Modifier.fillMaxWidth().padding(start = if (small) 6.dp else 8.dp, end = 12.dp, top = if (small) 6.dp else 8.dp, bottom = if (small) 6.dp else 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val press = stringResource(if (playing) R.string.audio_pause else R.string.audio_play, a.name)
                Box(
                    Modifier.size(if (small) 32.dp else 40.dp).background(c.primary, CircleShape)
                        .semantics { contentDescription = press }.tap { audio.toggle(item, a) }.testTag("audio-play"),
                    contentAlignment = Alignment.Center,
                ) {
                    when {
                        mine?.loading == true -> if (LocalMotion.current.reduced) {
                            CircularProgressIndicator({ 0.25f }, Modifier.size(16.dp), color = c.onPrimary, strokeWidth = 2.dp)
                        } else {
                            CircularProgressIndicator(Modifier.size(16.dp), color = c.onPrimary, strokeWidth = 2.dp)
                        }
                        playing -> Ico(LucidePaths.Pause, c.onPrimary, 16.dp, fillAlpha = 1f)
                        else -> Ico(LucidePaths.Play, c.onPrimary, 16.dp, fillAlpha = 1f, modifier = Modifier.padding(start = 2.dp))
                    }
                }
                Column(Modifier.weight(1f)) {
                    val peaks = preview?.peaks?.takeIf { it.isNotEmpty() } ?: FLAT
                    val bars = remember(peaks, small) { if (small) peaks.filterIndexed { i, _ -> i % 3 != 2 } else peaks }
                    val label = stringResource(R.string.audio_position, a.name)
                    val time = clock(position)
                    val source = remember { MutableInteractionSource() }
                    val played = c.state
                    val rest = c.mutedForeground.copy(alpha = 0.35f)
                    Canvas(
                        Modifier.fillMaxWidth().height(32.dp)
                            .semantics {
                                contentDescription = label
                                stateDescription = time
                                progressBarRangeInfo = ProgressBarRangeInfo(at.coerceIn(0f, 1f), 0f..1f)
                                setProgress { seek(it); true }
                            }
                            // A keyboard's arrows: five seconds back or on.
                            .onKeyEvent { e ->
                                val by = when (e.key) {
                                    Key.DirectionLeft -> -SEEK_MS
                                    Key.DirectionRight -> SEEK_MS
                                    else -> return@onKeyEvent false
                                }
                                if (duration <= 0) return@onKeyEvent false
                                if (e.type == KeyEventType.KeyDown) seek((at + by.toFloat() / duration).coerceIn(0f, 1f))
                                true
                            }
                            .indication(source, FocusRing)
                            .focusable(interactionSource = source)
                            .pointerInput(a.id) { detectTapGestures { seek(it.x / size.width) } }
                            // Sideways only: the card still scrolls under a finger on the bars.
                            .pointerInput(a.id) {
                                detectHorizontalDragGestures(
                                    onDragStart = { dragged = (it.x / size.width).coerceIn(0f, 1f) },
                                    onDragEnd = { dragged?.let { seek(it) }; dragged = null },
                                    onDragCancel = { dragged = null },
                                ) { change, _ ->
                                    change.consume()
                                    dragged = (change.position.x / size.width).coerceIn(0f, 1f)
                                }
                            }
                            .testTag("audio-wave"),
                    ) {
                        val gap = 1.dp.toPx()
                        val w = ((size.width - gap * (bars.size - 1)) / bars.size).coerceAtLeast(1f)
                        bars.forEachIndexed { i, v ->
                            val h = size.height * v.coerceIn(0.12f, 1f)
                            drawRoundRect(
                                if ((i + 0.5f) / bars.size <= at) played else rest,
                                Offset(i * (w + gap), (size.height - h) / 2),
                                Size(w, h),
                                CornerRadius(w / 2),
                            )
                        }
                    }
                    if (!small) Txt(a.name, Type.xs, c.mutedForeground)
                }
                val shown = if (playing || position > 0) clock(position) else if (duration > 0) clock(duration) else ""
                Txt(shown, Type.xs.copy(fontFeatureSettings = "tnum"), c.mutedForeground, Modifier.testTag("audio-time"))
            }
        }
        if (onRemove != null) RemoveDot(a.name, Modifier.align(Alignment.TopEnd).offset(10.dp, (-10).dp)) { onRemove(a) }
    }
    mine?.error?.let { Txt(stringResource(it), Type.xs, c.destructive, Modifier.padding(start = 4.dp).announced().testTag("audio-error"), maxLines = 3) }
}

/** How far one press of an arrow key goes. */
private const val SEEK_MS = 5000
