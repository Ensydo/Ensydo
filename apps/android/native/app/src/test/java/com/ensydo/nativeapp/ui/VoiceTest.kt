package com.ensydo.nativeapp.ui

import android.Manifest
import android.app.Application
import android.content.Context
import android.speech.SpeechRecognizer
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import androidx.compose.runtime.CompositionLocalProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import org.junit.Assert.assertNotEquals
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.test.runTest
import org.robolectric.Shadows.shadowOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

/** A new task spoken with its mic (`DraftVoice.svelte`). */
class VoiceTest : NotesComposeTest() {
    // The words go into the title as they come: with a capital first, after what was typed.
    // @feature:tasks.voice-add
    @Test
    fun heardWordsMakeTheTitle() {
        assertEquals("Buy milk", voiceTitle("", "buy milk", Locale.ENGLISH))
        assertEquals("Call mum tomorrow", voiceTitle("Call", "mum tomorrow", Locale.ENGLISH))
        assertEquals("Call", voiceTitle("Call", "", Locale.ENGLISH))
    }

    // A go ends after 3 pauses in a row with nothing heard, not after 3 in all.
    // @feature:tasks.voice-add
    @Test
    fun threePausesInARowEndIt() {
        val p = VoicePauses(3)
        assertTrue(p.pause())
        assertTrue(p.pause())
        p.heard()
        assertTrue(p.pause())
        assertTrue(p.pause())
        p.heard()
        assertTrue(p.pause())
        assertTrue(p.pause())
        assertFalse(p.pause())
    }

    // @feature:tasks.voice-add
    @Test
    fun howItEndedSaysWhatsWrong() {
        assertEquals(R.string.voice_denied, voiceNote(voiceEnd(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS), ""))
        assertEquals(R.string.voice_language, voiceNote(voiceEnd(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED), "x"))
        assertEquals(R.string.voice_failed, voiceNote(voiceEnd(SpeechRecognizer.ERROR_NO_MATCH), " "))
        assertNull(voiceNote(voiceEnd(SpeechRecognizer.ERROR_NO_MATCH), "Buy milk"))
        assertEquals(R.string.voice_failed, voiceNote(voiceEnd(SpeechRecognizer.ERROR_NETWORK), "Buy milk"))
        assertNull(voiceNote(VoiceEnd.Done, "Buy milk"))
    }

    // The first tap explains where it's turned into text, and nothing listens until Continue.
    // @feature:tasks.voice-add
    @Test
    fun theFirstTapExplainsFirst() {
        var voice: VoiceInput? = null
        var title by mutableStateOf("")
        rule.setContent {
            val context = LocalContext.current
            val v = androidx.compose.runtime.remember { voiceOf(context) { VoiceInfo(VoiceWhere.Phone) } }
            voice = v
            EnsydoTheme { VoiceButton(v, { title }) { title = it } }
        }
        rule.onNodeWithTag("voice-speak").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("voice-explain-where").assertExists()
        assertFalse(voice!!.listening)
        rule.onNodeWithTag("voice-explain-later").performClick()
        rule.waitForIdle()
        assertEquals(0, count("voice-explain"))
        assertNull(voice!!.explained)
    }

    // The quick-add notification's Speak: the card's mic does as a tap does at once (here, the
    // explanation first), without a tap.
    // @feature:capture.quick-add-notification
    @Test
    fun askedItStartsAsATapDoes() {
        var voice: VoiceInput? = null
        rule.setContent {
            val context = LocalContext.current
            val v = androidx.compose.runtime.remember { voiceOf(context) { VoiceInfo(VoiceWhere.Phone) }.apply { asked = true } }
            voice = v
            EnsydoTheme { VoiceButton(v, { "" }) {} }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("voice-explain-where").assertExists()
        assertFalse(voice!!.asked)
        assertFalse(voice!!.listening)
    }

    // Only the on-device recognizer that has the language says nothing leaves the phone; the
    // phone's usual one never promises it (the web's `voice.info`).
    // @feature:tasks.voice-add
    @Test
    fun theExplanationPromisesOnlyWhatsTrue() {
        assertEquals(VoiceInfo(VoiceWhere.Device), voiceInfo(onDevice = true, service = "Google"))
        assertEquals(VoiceInfo(VoiceWhere.Service, "Google"), voiceInfo(onDevice = false, service = "Google"))
        assertEquals(VoiceInfo(VoiceWhere.Phone), voiceInfo(onDevice = false, service = null))
        var said = ""
        rule.setContent {
            EnsydoTheme {
                said = voiceExplanation(null) + "|" + voiceExplanation(VoiceInfo(VoiceWhere.Phone)) + "|" + voiceExplanation(VoiceInfo(VoiceWhere.Service, "Speech"))
            }
        }
        rule.waitForIdle()
        assertFalse("leave" in said)
        assertTrue("(Speech)" in said)
    }

    // What was explained is kept: the on-device one explained, the phone's usual one is
    // explained again before it listens (another language, the model gone); not the other way.
    // @feature:tasks.voice-add
    @Test
    fun theUsualRecognizerIsExplainedAgainAfterTheOnDeviceOne() {
        assertTrue(voiceNeedsExplaining(null, VoiceWhere.Device))
        assertTrue(voiceNeedsExplaining(VoiceWhere.Device, VoiceWhere.Service))
        assertTrue(voiceNeedsExplaining(VoiceWhere.Device, VoiceWhere.Phone))
        assertFalse(voiceNeedsExplaining(VoiceWhere.Device, VoiceWhere.Device))
        assertFalse(voiceNeedsExplaining(VoiceWhere.Service, VoiceWhere.Device))
        assertFalse(voiceNeedsExplaining(VoiceWhere.Phone, VoiceWhere.Service))

        grantMic()
        val voice = voiceOf(app) { VoiceInfo(VoiceWhere.Service, "Speech") }
        // Said on-device before (in another language): the usual one listens now.
        voice.markExplained(VoiceWhere.Device)
        rule.setContent { EnsydoTheme { VoiceButton(voice, { "" }) {} } }
        rule.onNodeWithTag("voice-speak").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("voice-explain-where").assertExists()
        assertFalse(voice.listening)
    }

    // A tap before the phone said where it'd listen waits for it, then explains: the usual
    // recognizer doesn't listen in the meantime.
    // @feature:tasks.voice-add
    @Test
    fun aTapBeforeTheLookWaitsForIt() {
        grantMic()
        val answer = CompletableDeferred<VoiceInfo>()
        val voice = voiceOf(app) { answer.await() }
        // An app from before what was explained was kept: taken as the on-device one.
        app.getSharedPreferences("ensydo.voice", Context.MODE_PRIVATE).edit().putBoolean("explained", true).commit()
        assertEquals(VoiceWhere.Device, voice.explained)
        rule.setContent { EnsydoTheme { VoiceButton(voice, { "" }) {} } }
        rule.onNodeWithTag("voice-speak").performClick()
        rule.waitForIdle()
        assertFalse(voice.listening)
        assertEquals(0, count("voice-explain"))
        answer.complete(VoiceInfo(VoiceWhere.Phone))
        rule.waitForIdle()
        rule.onNodeWithTag("voice-explain-where").assertExists()
        assertFalse(voice.listening)
    }

    // Nothing listens before it's looked where, nor with a recognizer that wasn't explained.
    // @feature:tasks.voice-add
    @Test
    fun nothingListensUnlookedOrUnexplained() = runTest {
        grantMic()
        val voice = voiceOf(app) { VoiceInfo(VoiceWhere.Phone) }
        voice.markExplained(VoiceWhere.Device)
        voice.start("") {}
        assertFalse(voice.listening)
        voice.look()
        voice.start("") {}
        assertFalse(voice.listening)
        voice.markExplained(VoiceWhere.Phone)
        voice.start("") {}
        assertTrue(voice.listening)
        voice.stop()
    }

    // The on-device recognizer gone since it was looked (its model, the phone's setting): it's
    // looked again and explained, never the usual one listening in its place unsaid.
    // @feature:tasks.voice-add
    @Test
    fun theOnDeviceOneGoneIsLookedAgainAndExplained() {
        grantMic()
        var device = true
        val answers = ArrayDeque(listOf(VoiceInfo(VoiceWhere.Device), VoiceInfo(VoiceWhere.Service, "Speech")))
        val voice = VoiceInput(app, where = { answers.removeFirst() }, hasOnDevice = { device }, io = Dispatchers.Unconfined)
        voice.markExplained(VoiceWhere.Device)
        rule.setContent { EnsydoTheme { VoiceButton(voice, { "" }) {} } }
        rule.waitForIdle()
        assertEquals(VoiceWhere.Device, voice.info?.where)
        device = false
        // start() on its own: nothing listens, and the on-device answer is dropped.
        assertFalse(voice.start("") {})
        assertFalse(voice.listening)
        assertNull(voice.info)
        rule.onNodeWithTag("voice-speak").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("voice-explain-where").assertExists()
        assertEquals(VoiceWhere.Service, voice.info?.where)
        assertFalse(voice.listening)
    }

    // A tap still looking when the app is left doesn't turn the mic on in the background.
    // @feature:tasks.voice-add
    @Test
    fun aTapLeftWhileLookingDoesntListen() {
        grantMic()
        val answer = CompletableDeferred<VoiceInfo>()
        val voice = voiceOf(app) { answer.await() }
        voice.markExplained(VoiceWhere.Phone)
        val owner = object : LifecycleOwner {
            val registry = LifecycleRegistry(this)
            override val lifecycle: Lifecycle get() = registry
        }
        owner.registry.currentState = Lifecycle.State.RESUMED
        rule.setContent { CompositionLocalProvider(LocalLifecycleOwner provides owner) { EnsydoTheme { VoiceButton(voice, { "" }) {} } } }
        rule.onNodeWithTag("voice-speak").performClick()
        rule.waitForIdle()
        owner.registry.currentState = Lifecycle.State.STARTED
        answer.complete(VoiceInfo(VoiceWhere.Phone))
        rule.waitForIdle()
        assertFalse(voice.listening)
    }

    // TalkBack hears that it listens, as the web's status says; its button's name is what a tap does.
    // @feature:tasks.voice-add
    @Test
    fun listeningIsSaidToTalkBack() {
        grantMic()
        val voice = voiceOf(app) { VoiceInfo(VoiceWhere.Phone) }
        voice.markExplained(VoiceWhere.Phone)
        rule.setContent { EnsydoTheme { VoiceButton(voice, { "" }) {} } }
        rule.onNodeWithTag("voice-speak").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.StateDescription)).performClick()
        rule.waitForIdle()
        assertTrue(voice.listening)
        rule.onNodeWithTag("voice-stop")
            .assertContentDescriptionEquals("Stop listening")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Listening"))
    }

    // A support check that never answers counts as not on-device: the mic still works, and
    // explains the usual recognizer.
    // @feature:tasks.voice-add
    @Test
    fun aSupportCheckThatNeverAnswersIsNotOnDevice() = runTest(timeout = 20.seconds) {
        val voice = VoiceInput(app, onDeviceHas = { awaitCancellation() }, io = Dispatchers.Unconfined)
        assertNotEquals(VoiceWhere.Device, voice.look().where)
    }

    private fun voiceOf(context: Context, where: suspend (String) -> VoiceInfo) =
        VoiceInput(context, where = where, hasOnDevice = { false }, io = Dispatchers.Unconfined)

    private val app: Context get() = ApplicationProvider.getApplicationContext()

    private fun grantMic() = shadowOf(ApplicationProvider.getApplicationContext<Application>()).grantPermissions(Manifest.permission.RECORD_AUDIO)

    // The level's bars: a quarter up while quiet, up to 16 with the voice.
    // @feature:tasks.voice-add
    @Test
    fun levelBars() {
        assertEquals(7f, voiceBar(0f, 1f), 0.001f)
        assertEquals(16f, voiceBar(1f, 1f), 0.001f)
        assertEquals(10f, voiceBar(1f, 0.5f), 0.001f)
    }
}
