package com.ensydo.nativeapp.ui

import android.speech.SpeechRecognizer
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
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
            val v = androidx.compose.runtime.remember { VoiceInput(context) }
            voice = v
            EnsydoTheme { VoiceButton(v, title) { title = it } }
        }
        rule.onNodeWithTag("voice-speak").performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("voice-explain-where").assertExists()
        assertFalse(voice!!.listening)
        rule.onNodeWithTag("voice-explain-later").performClick()
        rule.waitForIdle()
        assertEquals(0, count("voice-explain"))
        assertFalse(voice!!.explained)
    }

    // The quick-add notification's Speak: the card's mic does as a tap does at once (here, the
    // explanation first), without a tap.
    // @feature:capture.quick-add-notification
    @Test
    fun askedItStartsAsATapDoes() {
        var voice: VoiceInput? = null
        rule.setContent {
            val context = LocalContext.current
            val v = androidx.compose.runtime.remember { VoiceInput(context).apply { asked = true } }
            voice = v
            EnsydoTheme { VoiceButton(v, "") {} }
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

    // The level's bars: a quarter up while quiet, up to 16 with the voice.
    // @feature:tasks.voice-add
    @Test
    fun levelBars() {
        assertEquals(7f, voiceBar(0f, 1f), 0.001f)
        assertEquals(16f, voiceBar(1f, 1f), 0.001f)
        assertEquals(10f, voiceBar(1f, 0.5f), 0.001f)
    }
}
