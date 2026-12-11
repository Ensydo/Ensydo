package com.ensydo.app

import android.Manifest
import android.app.Application
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import android.speech.SpeechRecognizer
import android.view.View
import android.widget.EditText
import android.widget.ImageButton
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowSpeechRecognizer
import org.robolectric.shadows.ShadowToast

@RunWith(RobolectricTestRunner::class)
class QuickAddActivityTest : AppTest() {

    private fun open(intent: Intent = Intent()): QuickAddActivity =
        Robolectric.buildActivity(QuickAddActivity::class.java, intent.setClass(c, QuickAddActivity::class.java)).setup().get()

    private val QuickAddActivity.titleField get() = findViewById<EditText>(R.id.qa_title)
    private val QuickAddActivity.body get() = findViewById<EditText>(R.id.qa_body)
    private val QuickAddActivity.save get() = findViewById<ImageButton>(R.id.qa_save)

    @Test
    fun emptyCardCantSave() {
        val a = open()
        assertEquals("", a.titleField.text.toString())
        assertFalse(a.save.isEnabled)
        assertEquals(View.GONE, a.findViewById<View>(R.id.qa_link_row).visibility)
        a.titleField.setText("Buy milk")
        assertTrue(a.save.isEnabled)
    }

    @Test
    fun saveQueuesTheTaskAndCloses() {
        val a = open()
        a.titleField.setText("  Buy milk tomorrow ")
        a.save.performClick()
        val e = queued().single()
        assertEquals("add", e.getString("type"))
        assertEquals("Buy milk tomorrow", e.getString("title"))
        assertEquals("Task added", ShadowToast.getTextOfLatestToast())
        assertTrue(a.isFinishing)
    }

    @Test
    fun sharedLinkFillsTheCard() {
        val a = open(
            Intent(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_SUBJECT, "An article")
                .putExtra(Intent.EXTRA_TEXT, "https://www.example.com/a\nworth reading")
        )
        assertEquals("An article", a.titleField.text.toString())
        assertEquals("worth reading", a.body.text.toString())
        assertEquals(View.VISIBLE, a.findViewById<View>(R.id.qa_link_row).visibility)
        assertEquals("example.com/a", a.findViewById<TextView>(R.id.qa_link).text.toString())

        a.save.performClick()
        val e = queued().single()
        assertEquals("An article", e.getString("title"))
        assertEquals("worth reading", e.getString("body"))
        assertEquals("https://www.example.com/a", e.getString("link"))
    }

    @Test
    fun removedLinkIsNotSaved() {
        val a = open(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "https://example.com/x"))
        assertEquals("example.com", a.titleField.text.toString())
        a.findViewById<ImageButton>(R.id.qa_link_remove).performClick()
        assertEquals(View.GONE, a.findViewById<View>(R.id.qa_link_row).visibility)
        a.save.performClick()
        assertFalse(queued().single().has("link"))
    }

    @Test
    fun selectedTextIsTheTitle() {
        val a = open(Intent(Intent.ACTION_PROCESS_TEXT).putExtra(Intent.EXTRA_PROCESS_TEXT, "Call the bank\nabout the card"))
        assertEquals("Call the bank", a.titleField.text.toString())
        assertEquals("about the card", a.body.text.toString())
    }

    @Test
    fun openInAppHandsTheDraftOver() {
        val a = open()
        a.titleField.setText("half typed")
        a.findViewById<ImageButton>(R.id.qa_expand).performClick()
        val next = shadowOf(a).nextStartedActivity
        assertEquals(MainActivity::class.java.name, next.component!!.className)
        assertEquals("half typed", next.getStringExtra(MainActivity.EXTRA_DRAFT))
        assertTrue(queued().isEmpty())
    }

    @Test
    fun openInAppWithALinkSharesIt() {
        val a = open(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SUBJECT, "Page").putExtra(Intent.EXTRA_TEXT, "https://example.com/p more"))
        a.findViewById<ImageButton>(R.id.qa_expand).performClick()
        val next = shadowOf(a).nextStartedActivity
        assertEquals(Intent.ACTION_SEND, next.action)
        assertEquals("Page", next.getStringExtra(Intent.EXTRA_SUBJECT))
        assertEquals("https://example.com/p\n\nmore", next.getStringExtra(Intent.EXTRA_TEXT))
    }

    /** "Speak" with hands-free on, sent to `component`; the mic allowed and the recognizer there. */
    private fun speak(component: String): QuickAddActivity {
        shadowOf(c as Application).grantPermissions(Manifest.permission.RECORD_AUDIO)
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        val i = Intent(QuickAddActivity.ACTION_SPEAK).putExtra(QuickAddActivity.EXTRA_HANDS_FREE, true)
        return Robolectric.buildActivity(QuickAddActivity::class.java, i.setClassName(c, component)).setup().get()
    }

    /** The recognizer hears `text` and the speaking stops. */
    private fun hear(text: String) {
        val results = Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(text)) }
        Shadow.extract<ShadowSpeechRecognizer>(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).triggerOnResults(results)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun handsFreeFromTheNotificationSavesWhatItHears() {
        val a = speak(QuickAddActivity.HANDS_FREE)
        hear("Buy milk")
        assertEquals("Buy milk", queued().single().getString("title"))
        assertTrue(a.isFinishing)
    }

    @Test
    fun anotherAppCantStartHandsFree() {
        // The activity is exported (shortcuts, share sheet): anyone can send it "Speak" with
        // hands-free on. It listens, but what it hears waits for a tap.
        val a = speak(QuickAddActivity::class.java.name)
        hear("Buy milk")
        assertEquals("Buy milk", a.titleField.text.toString())
        assertTrue(queued().isEmpty())
        assertFalse(a.isFinishing)
    }

    @Test
    fun tapOutsideCloses() {
        val a = open()
        a.findViewById<View>(R.id.qa_root).performClick()
        assertTrue(a.isFinishing)
    }
}
