package com.ensydo.nativeapp.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.core.content.ContextCompat
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Mic
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.delay
import java.util.Locale

/** How a go of listening ended (the web's `VoiceEnd`). */
enum class VoiceEnd { Done, Silence, Denied, Language, Failed }

/**
 * What a new task's title becomes with [heard] spoken after [before] (`DraftVoice.svelte`'s
 * `heard`): the recognizer doesn't capitalise, and a title starts with a capital as when typed.
 */
fun voiceTitle(before: String, heard: String, locale: Locale = Locale.getDefault()): String {
    if (heard.isEmpty()) return before
    if (before.isEmpty()) return heard.substring(0, 1).uppercase(locale) + heard.substring(1)
    return "$before $heard"
}

/** The note a go's end leaves (none: nothing to say), as `DraftVoice.svelte`'s `ended`. */
fun voiceNote(end: VoiceEnd, title: String): Int? = when {
    end == VoiceEnd.Denied -> R.string.voice_denied
    end == VoiceEnd.Language -> R.string.voice_language
    end == VoiceEnd.Failed || (end == VoiceEnd.Silence && title.isBlank()) -> R.string.voice_failed
    else -> null
}

/** The recognizer's error as a go's end. */
internal fun voiceEnd(error: Int): VoiceEnd = when (error) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> VoiceEnd.Denied
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> VoiceEnd.Language
    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> VoiceEnd.Silence
    SpeechRecognizer.ERROR_CLIENT -> VoiceEnd.Done
    else -> VoiceEnd.Failed
}

/**
 * A new task's mic (`DraftVoice.svelte`): explained once a device, then the microphone asked
 * for, then Android's speech recognizer listens and its words go into the title as they come.
 * The recognizer's calls must be made on the main thread (Android's requirement); it does its
 * work in its own service, so they're cheap.
 */
@Stable
class VoiceInput(private val context: Context) {
    var listening by mutableStateOf(false)
        private set
    var explaining by mutableStateOf(false)
    var note by mutableStateOf<Int?>(null)

    private var recognizer: SpeechRecognizer? = null
    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    val explained: Boolean get() = prefs.getBoolean(EXPLAINED, false)

    fun markExplained() = prefs.edit().putBoolean(EXPLAINED, true).apply()

    val allowed: Boolean
        get() = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** Listens: [onTitle] gets the title with what's heard after [before]. */
    fun start(before: String, onTitle: (String) -> Unit) {
        stop()
        note = null
        val start = before.trim()
        var heard = ""
        val r = SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = r
        listening = true
        fun ended(end: VoiceEnd) {
            if (recognizer !== r) return
            recognizer = null
            listening = false
            r.destroy()
            note = voiceNote(end, voiceTitle(start, heard))
        }
        fun words(results: Bundle?): String? = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit
            override fun onError(error: Int) = ended(voiceEnd(error))
            override fun onPartialResults(partialResults: Bundle?) {
                val w = words(partialResults)?.takeIf { it.isNotEmpty() } ?: return
                heard = w
                onTitle(voiceTitle(start, w))
            }
            override fun onResults(results: Bundle?) {
                words(results)?.takeIf { it.isNotEmpty() }?.let {
                    heard = it
                    onTitle(voiceTitle(start, it))
                }
                ended(if (heard.isEmpty()) VoiceEnd.Silence else VoiceEnd.Done)
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        r.startListening(intent)
    }

    /** Stops listening: what was heard so far stays. */
    fun stop() {
        val r = recognizer ?: return
        recognizer = null
        listening = false
        r.destroy()
    }

    companion object {
        private const val PREFS = "ensydo.voice"
        private const val EXPLAINED = "explained"

        /** A recognizer this device has (none: no mic, ✓ as before, the web's Brave). */
        fun available(context: Context): Boolean = SpeechRecognizer.isRecognitionAvailable(context)

        /** The recognizer runs on the phone (Android 12's on-device one): what's said doesn't leave it. */
        fun onDevice(context: Context): Boolean =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
    }
}

/** A new task's [VoiceInput], while its card is there; null where the device has no recognizer. */
@Composable
fun rememberVoiceInput(): VoiceInput? {
    val context = LocalContext.current
    val voice = remember(context) { if (VoiceInput.available(context)) VoiceInput(context) else null }
    DisposableEffect(voice) { onDispose { voice?.stop() } }
    return voice
}

/**
 * The mic in place of ✓ on a new task's card with nothing written (listening: its stop), and
 * the explanation before its first use. [title]: the title now; [onTitle] sets it.
 */
// @feature:tasks.voice-add
@Composable
fun VoiceButton(voice: VoiceInput, title: String, onTitle: (String) -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current
    val density = LocalDensity.current
    val current by rememberUpdatedState(title)
    val set by rememberUpdatedState(onTitle)
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) voice.start(current, set) else voice.note = R.string.voice_denied
    }
    fun go() = if (voice.allowed) voice.start(current, set) else ask.launch(Manifest.permission.RECORD_AUDIO)
    val label = stringResource(if (voice.listening) R.string.voice_stop else R.string.voice_speak)
    Box {
        PressBox(
            onClick = {
                when {
                    voice.listening -> voice.stop()
                    !voice.explained -> voice.explaining = true
                    else -> go()
                }
            },
            modifier = Modifier
                .size(42.dp)
                .testTag(if (voice.listening) "voice-stop" else "voice-speak")
                .semantics { contentDescription = label },
            shape = CircleShape,
            fill = if (voice.listening) c.destructive else c.primary,
            pressed = Ok.mix(Color.Black, c.primary, 0.12f),
        ) {
            Ico(LucidePaths.Mic, c.onPrimary, 22.dp)
        }
        val note = voice.note
        if (note != null) {
            LaunchedEffect(note) {
                delay(4000)
                voice.note = null
            }
            Popup(alignment = Alignment.BottomEnd, offset = IntOffset(0, with(density) { (-52).dp.roundToPx() })) {
                Txt(
                    stringResource(note),
                    Type.row,
                    c.foreground,
                    Modifier
                        .background(c.popover, RoundedCornerShape(Radii.radiusLg))
                        .padding(horizontal = 12.dp, vertical = 8.dp)
                        .testTag("voice-note"),
                )
            }
        }
    }
    VoiceExplain(voice.explaining, VoiceInput.onDevice(context), onLater = { voice.explaining = false }) {
        voice.markExplained()
        voice.explaining = false
        go()
    }
}

/** Before the first use (`voice-explain`): where what's said is turned into text, and that the mic is asked for next. */
@Composable
private fun VoiceExplain(visible: Boolean, onDevice: Boolean, onLater: () -> Unit, onGo: () -> Unit) {
    EnsydoSheet(visible = visible, onDismiss = onLater) {
        val c = LocalColors.current
        val pad = Modifier.padding(horizontal = 20.dp)
        Txt(stringResource(R.string.voice_explain_title), Type.section, c.foreground, pad.padding(top = 8.dp, bottom = 8.dp))
        Txt(
            stringResource(if (onDevice) R.string.voice_explain_device else R.string.voice_explain_phone) + " " + stringResource(R.string.voice_explain_text_only),
            Type.row,
            c.mutedForeground,
            pad.padding(bottom = 8.dp).testTag("voice-explain-where"),
        )
        Txt(stringResource(R.string.voice_explain_next), Type.row, c.mutedForeground, pad.padding(bottom = 16.dp))
        Row(pad.fillMaxWidth().padding(bottom = 16.dp).testTag("voice-explain"), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            TextButton(onLater, Modifier.testTag("voice-explain-later")) { Text(stringResource(R.string.voice_explain_later)) }
            Button(onGo, Modifier.testTag("voice-explain-go")) { Text(stringResource(R.string.voice_explain_go)) }
        }
    }
}
