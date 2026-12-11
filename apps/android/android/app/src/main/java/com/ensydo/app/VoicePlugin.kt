package com.ensydo.app

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import java.util.Locale

/**
 * Speaking a new task's title in the app (lib/voice.svelte.ts): Android's speech recognizer, as
 * the quick add's mic (QuickAddActivity). The page gets only text: "text" events with all that's
 * been heard in this go, "level" (0..1) while listening, "end" with why it ended.
 *
 * `info` says where the speech is turned into text, for the explanation before the first use:
 * on the phone when its on-device recognizer has the language installed (Android 13+ can say), else
 * the phone's usual recognizer, by name, whose settings decide. `start` uses the on-device one only
 * when asked to, so what was explained is what runs.
 */
@CapacitorPlugin(
    name = "Voice",
    permissions = [Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO])],
)
class VoicePlugin : Plugin() {

    private var recognizer: SpeechRecognizer? = null
    private var speechIntent: Intent? = null
    private var listening = false
    /** The parts already finished in this go (the recognizer starts again after each pause) */
    private var heard = ""
    private var silences = 0

    @PluginMethod
    fun info(call: PluginCall) {
        val language = call.getString("language") ?: Locale.getDefault().toLanguageTag()
        val ret = JSObject()
        ret.put("available", SpeechRecognizer.isRecognitionAvailable(context) || onDeviceAvailable())
        ret.put("service", serviceName())
        if (Build.VERSION.SDK_INT < 33 || !onDeviceAvailable()) {
            ret.put("onDevice", false)
            call.resolve(ret)
            return
        }
        activity.runOnUiThread {
            val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            r.checkRecognitionSupport(
                intent(language),
                context.mainExecutor,
                object : RecognitionSupportCallback {
                    override fun onSupportResult(support: RecognitionSupport) {
                        r.destroy()
                        val lang = Locale.forLanguageTag(language).language
                        ret.put(
                            "onDevice",
                            support.installedOnDeviceLanguages.any { Locale.forLanguageTag(it).language == lang },
                        )
                        call.resolve(ret)
                    }

                    override fun onError(error: Int) {
                        r.destroy()
                        ret.put("onDevice", false)
                        call.resolve(ret)
                    }
                },
            )
        }
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val language = call.getString("language") ?: Locale.getDefault().toLanguageTag()
        val onDevice = call.getBoolean("onDevice", false) == true && onDeviceAvailable()
        activity.runOnUiThread {
            destroy()
            recognizer = (if (onDevice) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else SpeechRecognizer.createSpeechRecognizer(context))
                .apply { setRecognitionListener(Listener()) }
            speechIntent = intent(language)
            heard = ""
            silences = 0
            listening = true
            recognizer?.startListening(speechIntent)
            call.resolve()
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        activity.runOnUiThread {
            if (listening) end("stopped")
            call.resolve()
        }
    }

    override fun handleOnPause() {
        // Leaving the app ends it: the mic isn't kept on in the background.
        if (listening) end("stopped")
        super.handleOnPause()
    }

    private fun onDeviceAvailable() =
        Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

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

    private fun intent(language: String) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)

    private fun end(reason: String) {
        listening = false
        destroy()
        notifyListeners("end", JSObject().put("reason", reason))
    }

    private fun destroy() {
        recognizer?.destroy()
        recognizer = null
    }

    private fun text(results: Bundle): String =
        results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()

    private fun send(part: String) {
        val all = listOf(heard, part).filter { it.isNotEmpty() }.joinToString(" ")
        notifyListeners("text", JSObject().put("text", all))
    }

    private inner class Listener : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}

        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rms: Float) {
            // About -2 dB in silence to 10 when speaking.
            if (listening) notifyListeners("level", JSObject().put("level", ((rms + 2f) / 12f).coerceIn(0f, 1f)))
        }

        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {}

        override fun onError(error: Int) {
            if (!listening) return
            val silence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
            // A pause doesn't end it, a while without a word does (as the quick add's tapped mic).
            if (silence && ++silences < MAX_SILENCES) {
                recognizer?.startListening(speechIntent)
                return
            }
            end(
                when {
                    silence -> "silence"
                    error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "denied"
                    error == ERROR_LANGUAGE_NOT_SUPPORTED || error == ERROR_LANGUAGE_UNAVAILABLE -> "language"
                    error == SpeechRecognizer.ERROR_CLIENT -> "stopped"
                    else -> "failed"
                },
            )
        }

        override fun onResults(results: Bundle) {
            if (!listening) return
            val part = text(results)
            send(part)
            if (part.isNotEmpty()) heard = listOf(heard, part).filter { it.isNotEmpty() }.joinToString(" ")
            recognizer?.startListening(speechIntent)
        }

        override fun onPartialResults(partial: Bundle) {
            if (listening) send(text(partial))
        }

        override fun onEvent(type: Int, params: Bundle?) {}
    }

    companion object {
        private const val MAX_SILENCES = 3
        /** SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED and ERROR_LANGUAGE_UNAVAILABLE (API 31). */
        private const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
        private const val ERROR_LANGUAGE_UNAVAILABLE = 13
    }
}
