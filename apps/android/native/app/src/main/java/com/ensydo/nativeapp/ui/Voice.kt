package com.ensydo.nativeapp.ui

import android.annotation.SuppressLint
import android.Manifest
import android.content.Context
import android.content.ComponentName
import android.provider.Settings
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.semantics.heading
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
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
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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

private val VOICE_BARS = floatArrayOf(0.55f, 1f, 0.75f)

/** A level bar's height in dp: 4 to 16 with the voice, a quarter up while it's quiet (the web's). */
fun voiceBar(level: Float, k: Float): Float = 4f + 12f * minOf(1f, level * k + if (level > 0f) 0f else 0.25f)

/** The note a go's end leaves (none: nothing to say), as `DraftVoice.svelte`'s `ended`. */
fun voiceNote(end: VoiceEnd, title: String): Int? = when {
    end == VoiceEnd.Denied -> R.string.voice_denied
    end == VoiceEnd.Language -> R.string.voice_language
    end == VoiceEnd.Failed || (end == VoiceEnd.Silence && title.isBlank()) -> R.string.voice_failed
    else -> null
}

/**
 * The pauses of a go: the recognizer stops at each, and listens again until [max] come in a row
 * with nothing heard between them; words heard start the count again.
 */
class VoicePauses(private val max: Int) {
    private var inARow = 0

    /** Words were heard. */
    fun heard() {
        inARow = 0
    }

    /** A pause: whether to listen on (else the go ends). */
    fun pause(): Boolean = ++inARow < max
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
 * Where a go's speech is turned into text, as the explanation before the first use says it
 * (the web's `VoiceWhere` on Android): [Device] only when the on-device recognizer has the
 * language, and then that's the one that listens; else the phone's usual one, [Service] named.
 */
enum class VoiceWhere { Device, Service, Phone }

data class VoiceInfo(val where: VoiceWhere, val service: String? = null)

/** What the phone tells (Android 13's support check; the usual recognizer's name) as a [VoiceInfo]. */
fun voiceInfo(onDevice: Boolean, service: String?): VoiceInfo = when {
    onDevice -> VoiceInfo(VoiceWhere.Device)
    !service.isNullOrBlank() -> VoiceInfo(VoiceWhere.Service, service)
    else -> VoiceInfo(VoiceWhere.Phone)
}

/**
 * Whether the explanation must show (again) before listening, given what it last said
 * ([explained], null: never shown) and where it would be turned into text [now]: always the
 * first time, and again when it said the on-device recognizer and the phone's usual one would
 * listen now (another language, the model gone). The phone's usual one never listens unsaid.
 */
fun voiceNeedsExplaining(explained: VoiceWhere?, now: VoiceWhere): Boolean =
    explained == null || (explained == VoiceWhere.Device && now != VoiceWhere.Device)

/** The explanation's words for [info] (not looked yet: the phone's, which promises nothing). */
@Composable
fun voiceExplanation(info: VoiceInfo?): String = when (info?.where) {
    VoiceWhere.Device -> stringResource(R.string.voice_explain_device)
    VoiceWhere.Service -> stringResource(R.string.voice_explain_service, info.service.orEmpty())
    else -> stringResource(R.string.voice_explain_phone)
}

/**
 * A new task's mic (`DraftVoice.svelte`, its Android plugin `VoicePlugin.kt`): explained once a
 * device, then the microphone asked for, then Android's speech recognizer listens and its words
 * go into the title as they come. A pause doesn't end it, a while without a word does.
 * The recognizer's calls must be made on the main thread (Android's requirement); it does its
 * work in its own service, so they're cheap.
 */
@Stable
class VoiceInput(
    private val context: Context,
    /** Where a [language] would be turned into text (tests: a phone's answer, without its recognizer). */
    private val where: (suspend (language: String) -> VoiceInfo)? = null,
    /** The on-device recognizer has [language] (tests: one that never answers). */
    private val onDeviceHas: (suspend (language: String) -> Boolean)? = null,
    /** The phone still has an on-device recognizer (tests: it's gone). */
    private val hasOnDevice: () -> Boolean = { onDevice(context) },
    /** Where the settings and the package manager are read. */
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    var listening by mutableStateOf(false)
        private set
    var explaining by mutableStateOf(false)
    var note by mutableStateOf<Int?>(null)
    /** Asked to listen at once (the quick-add notification's Speak): its button does as a tap does. */
    var asked by mutableStateOf(false)
    /** The voice's level, 0 to 1 (0: quiet or not listening). */
    var level by mutableFloatStateOf(0f)
        private set
    /** Where it's turned into text (null until [look]ed). */
    var info by mutableStateOf<VoiceInfo?>(null)
        private set
    /** The language [info] was looked for. */
    private var lookedFor: String? = null
    private val looking = Mutex()

    private var recognizer: SpeechRecognizer? = null
    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /**
     * Where the explanation last said it's turned into text (null: never shown). From before it
     * was kept, only that it was shown: then taken as the on-device one, so the phone's usual one
     * is explained again before it listens.
     */
    val explained: VoiceWhere?
        get() = prefs.getString(EXPLAINED_WHERE, null)?.let { w -> VoiceWhere.entries.firstOrNull { it.name == w } }
            ?: VoiceWhere.Device.takeIf { prefs.getBoolean(EXPLAINED, false) }

    /** The explanation said [where]. */
    fun markExplained(where: VoiceWhere) = prefs.edit().putString(EXPLAINED_WHERE, where.name).apply()

    /** [now] can listen without the explanation showing first. */
    fun told(now: VoiceInfo): Boolean = !voiceNeedsExplaining(explained, now.where)

    val allowed: Boolean
        get() = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private val language: String get() = Locale.getDefault().toLanguageTag()

    /**
     * Looks where it would be turned into text: the on-device recognizer only when it has the
     * language (looked again after a change of language, or once the on-device one is gone).
     * The phone's support check that doesn't answer within [SUPPORT_WAIT_MS] counts as no: then
     * the usual recognizer is explained, never promised on-device.
     */
    suspend fun look(): VoiceInfo = looking.withLock {
        val lang = language
        info?.takeIf { lookedFor == lang && (it.where != VoiceWhere.Device || hasOnDevice()) }
            ?: (
                where?.invoke(lang) ?: voiceInfo(
                    withTimeoutOrNull(SUPPORT_WAIT_MS) { (onDeviceHas ?: ::supportHas)(lang) } ?: false,
                    withContext(io) { serviceName() },
                )
            ).also {
                // What was explained, read off the main thread once (later reads are from memory).
                withContext(io) { explained }
                info = it
                lookedFor = lang
            }
    }

    private suspend fun supportHas(language: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !onDevice(context)) return false
        return suspendCancellableCoroutine { k ->
            val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            fun done(has: Boolean) {
                r.destroy()
                if (k.isActive) k.resume(has)
            }
            k.invokeOnCancellation { r.destroy() }
            r.checkRecognitionSupport(
                intent(language),
                context.mainExecutor,
                object : RecognitionSupportCallback {
                    override fun onSupportResult(support: RecognitionSupport) {
                        val lang = Locale.forLanguageTag(language).language
                        done(support.installedOnDeviceLanguages.any { Locale.forLanguageTag(it).language == lang })
                    }

                    override fun onError(error: Int) = done(false)
                },
            )
        }
    }

    /** The name of the phone's usual recognizer (Settings › Voice input), if it has one. */
    private fun serviceName(): String? {
        val setting = Settings.Secure.getString(context.contentResolver, "voice_recognition_service")
        val component = setting?.let { ComponentName.unflattenFromString(it) } ?: return null
        return try {
            val pm = context.packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(component.packageName, 0)).toString()
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Listens: [onTitle] gets the title with what's heard after [before]. Only once [look]ed for
     * this language and [told]: else nothing listens (the mic's tap waits for [look] and explains).
     */
    @SuppressLint("NewApi") // Android 12's on-device recognizer only where `hasOnDevice` found one.
    fun start(before: String, onTitle: (String) -> Unit): Boolean {
        stop()
        note = null
        val now = info?.takeIf { lookedFor == language && told(it) } ?: return false
        if (now.where == VoiceWhere.Device && !hasOnDevice()) {
            // The on-device one is gone since: never the usual one in its place unsaid. Looked
            // again (and explained if need be) by the mic's next go.
            info = null
            return false
        }
        val start = before.trim()
        // The parts already finished in this go (the recognizer starts again after each pause).
        var heard = ""
        val pauses = VoicePauses(MAX_SILENCES)
        // Where it was explained: the on-device recognizer only when that's what was said.
        val device = now.where == VoiceWhere.Device
        val r = if (device) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else SpeechRecognizer.createSpeechRecognizer(context)
        val speech = intent(lookedFor ?: language)
        recognizer = r
        listening = true
        fun ended(end: VoiceEnd) {
            if (recognizer !== r) return
            recognizer = null
            listening = false
            level = 0f
            r.destroy()
            note = voiceNote(end, voiceTitle(start, heard))
        }
        fun words(results: Bundle?): String = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
        fun send(part: String) {
            val all = listOf(heard, part).filter { it.isNotEmpty() }.joinToString(" ")
            if (all.isNotEmpty()) onTitle(voiceTitle(start, all))
        }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) {
                // About -2 dB in silence to 10 when speaking.
                if (recognizer === r) level = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
            }
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit
            override fun onError(error: Int) {
                if (recognizer !== r) return
                val end = voiceEnd(error)
                if (end == VoiceEnd.Silence && pauses.pause()) {
                    r.startListening(speech)
                    return
                }
                ended(end)
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (recognizer !== r) return
                val part = words(partialResults)
                if (part.isNotEmpty()) pauses.heard()
                send(part)
            }
            override fun onResults(results: Bundle?) {
                if (recognizer !== r) return
                val part = words(results)
                send(part)
                if (part.isNotEmpty()) {
                    pauses.heard()
                    heard = listOf(heard, part).filter { it.isNotEmpty() }.joinToString(" ")
                }
                r.startListening(speech)
            }
        })
        r.startListening(speech)
        return true
    }

    private fun intent(language: String) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)

    /** Stops listening: what was heard so far stays. */
    fun stop() {
        val r = recognizer ?: return
        recognizer = null
        listening = false
        level = 0f
        r.destroy()
    }

    companion object {
        private const val PREFS = "ensydo.voice"
        private const val EXPLAINED = "explained"
        private const val EXPLAINED_WHERE = "explained-where"
        private const val MAX_SILENCES = 3

        /** How long the phone's on-device support check may take; no answer by then counts as no. */
        private const val SUPPORT_WAIT_MS = 3_000L

        /** A recognizer this device has (none: no mic, ✓ as before, the web's Brave). */
        fun available(context: Context): Boolean = SpeechRecognizer.isRecognitionAvailable(context) || onDevice(context)

        /** The phone has an on-device recognizer (Android 12's): what it hears doesn't leave the phone. */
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
    // Leaving the app ends it: the mic isn't kept on in the background.
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { voice?.stop() }
    return voice
}

/**
 * The mic in place of ✓ on a new task's card with nothing written (listening: its stop), and
 * the explanation before its first use. [title] reads the title now; [onTitle] sets it.
 */
// @feature:tasks.voice-add
@Composable
fun VoiceButton(voice: VoiceInput, title: () -> String, onTitle: (String) -> Unit) {
    val c = LocalColors.current
    val density = LocalDensity.current
    val current by rememberUpdatedState(title)
    val set by rememberUpdatedState(onTitle)
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // A tap: waits for where it'd listen (looked again after a change of language, or once the
    // on-device one is gone), explains first unless that's what was said, then listens.
    lateinit var tap: (again: Boolean) -> Unit
    // Listens; the on-device one gone since it was looked: looked again (once), explained if need be.
    fun listen(again: Boolean) {
        if (!voice.start(current(), set) && again) tap(false)
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) listen(true) else voice.note = R.string.voice_denied
    }
    fun go(again: Boolean = true) = if (voice.allowed) listen(again) else ask.launch(Manifest.permission.RECORD_AUDIO)
    tap = { again ->
        scope.launch {
            val now = voice.look()
            // Left while it looked (the app paused): the mic isn't turned on in the background.
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return@launch
            if (voice.told(now)) go(again) else voice.explaining = true
        }
    }
    val label = stringResource(if (voice.listening) R.string.voice_stop else R.string.voice_speak)
    // Where it'd be turned into text, looked before the explanation can show.
    LaunchedEffect(voice) { voice.look() }
    // @feature:capture.quick-add-notification
    LaunchedEffect(voice.asked) {
        if (!voice.asked) return@LaunchedEffect
        voice.asked = false
        if (!voice.listening) tap(true)
    }
    Box {
        PressBox(
            onClick = {
                if (voice.listening) {
                    voice.stop()
                } else {
                    tap(true)
                }
            },
            modifier = Modifier
                .height(42.dp)
                .widthIn(min = 42.dp)
                .testTag(if (voice.listening) "voice-stop" else "voice-speak")
                .semantics { contentDescription = label },
            shape = CircleShape,
            fill = if (voice.listening) c.destructive else c.primary,
            pressed = Ok.mix(Color.Black, if (voice.listening) c.destructive else c.primary, 0.12f),
        ) {
            if (voice.listening) {
                // Listening (the web's red pill): a stop square and the voice's level in three bars.
                Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.size(14.dp).background(c.onPrimary, RoundedCornerShape(4.dp)))
                    Row(Modifier.height(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        for (k in VOICE_BARS) {
                            Box(Modifier.width(3.dp).height(voiceBar(voice.level, k).dp).background(c.onPrimary, CircleShape))
                        }
                    }
                }
            } else {
                Ico(LucidePaths.Mic, c.onPrimary, 22.dp)
            }
        }
        val note = voice.note
        if (note != null) {
            val time = LocalAccessibilityManager.current?.calculateRecommendedTimeoutMillis(4000, containsText = true) ?: 4000
            LaunchedEffect(note) {
                delay(time)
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
                        .announced()
                        .testTag("voice-note"),
                    maxLines = atLarge(),
                )
            }
        }
    }
    VoiceExplain(voice.explaining, voice.info, onLater = { voice.explaining = false }) {
        voice.info?.let { voice.markExplained(it.where) }
        voice.explaining = false
        go()
    }
}

/** Before the first use (`voice-explain`): where what's said is turned into text, and that the mic is asked for next. */
@Composable
private fun VoiceExplain(visible: Boolean, info: VoiceInfo?, onLater: () -> Unit, onGo: () -> Unit) {
    EnsydoSheet(visible = visible, onDismiss = onLater) { SheetForm { VoiceExplainBody(info, onLater, onGo) } }
}

@Composable
internal fun VoiceExplainBody(info: VoiceInfo?, onLater: () -> Unit, onGo: () -> Unit) {
    val c = LocalColors.current
    val pad = Modifier.padding(horizontal = 20.dp)
    Txt(stringResource(R.string.voice_explain_title), Type.section, c.foreground, pad.padding(top = 8.dp, bottom = 8.dp).semantics { heading() }, maxLines = atLarge())
    Txt(
        voiceExplanation(info) + " " + stringResource(R.string.voice_explain_text_only),
        Type.row,
        c.mutedForeground,
        pad.padding(bottom = 8.dp).testTag("voice-explain-where"),
        maxLines = Int.MAX_VALUE,
    )
    Txt(stringResource(R.string.voice_explain_next), Type.row, c.mutedForeground, pad.padding(bottom = 16.dp), maxLines = Int.MAX_VALUE)
    FlowRow(pad.fillMaxWidth().padding(bottom = 16.dp).testTag("voice-explain"), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        TextButton(onLater, Modifier.testTag("voice-explain-later")) { Text(stringResource(R.string.voice_explain_later)) }
        Button(onGo, Modifier.testTag("voice-explain-go")) { Text(stringResource(R.string.voice_explain_go)) }
    }
}
