package com.ensydo.app

import android.Manifest
import android.app.Application
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import android.speech.SpeechRecognizer
import android.view.View
import android.widget.EditText
import android.widget.ImageButton
import android.widget.TextView
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import java.util.concurrent.TimeUnit
import java.io.File
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowSpeechRecognizer
import org.robolectric.shadows.ShadowToast

@RunWith(RobolectricTestRunner::class)
class QuickAddActivityTest {
    private val c: Context get() = ApplicationProvider.getApplicationContext()

    /** Takes what's sent and never ends it: the task stays on disk, to be looked at. */
    private val app = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) = Unit
    }

    @Before
    fun signIn() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        offMain {
            QuickAdds.clear(c)
            DeviceKeys(c).forget()
            DeviceKeys(c).localProfile()
        }
        ReminderActions.live = app
    }

    @After
    fun signOut() {
        ReminderActions.live = null
        ReminderActions.liveClosed()
        QuickAdds.release()
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    /** The tasks kept for the core. */
    private fun queued(): List<JSONObject> = offMain { QuickAdds.waiting(c) }.map { it.event }

    /** Runs the main thread until [done] (the card keeps a task on a thread of its own). */
    private fun until(done: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!done()) {
            check(System.nanoTime() < end) { "timed out" }
            Thread.sleep(5)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    private fun open(intent: Intent = Intent()): QuickAddActivity =
        Robolectric.buildActivity(QuickAddActivity::class.java, intent.setClass(c, QuickAddActivity::class.java)).setup().get()

    private val QuickAddActivity.titleField get() = findViewById<EditText>(R.id.qa_title)
    private val QuickAddActivity.body get() = findViewById<EditText>(R.id.qa_body)
    private val QuickAddActivity.save get() = findViewById<ImageButton>(R.id.qa_save)

    // @feature:capture.quick-add-over-apps
    @Test
    fun emptyCardCantSave() {
        val a = open()
        assertEquals("", a.titleField.text.toString())
        assertFalse(a.save.isEnabled)
        assertEquals(View.GONE, a.findViewById<View>(R.id.qa_link_row).visibility)
        a.titleField.setText("Buy milk")
        assertTrue(a.save.isEnabled)
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun saveQueuesTheTaskAndCloses() {
        val a = open()
        a.titleField.setText("  Buy milk tomorrow ")
        a.save.performClick()
        until { a.isFinishing }
        val e = queued().single()
        assertEquals("add", e.getString("feature"))
        assertEquals("quick", e.getString("event"))
        assertEquals("Buy milk tomorrow", e.getString("title"))
        assertEquals("Task added", ShadowToast.getTextOfLatestToast())
        assertTrue(a.isFinishing)
    }

    // @feature:capture.quick-add-over-apps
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
        until { a.isFinishing }
        val e = queued().single()
        assertEquals("An article", e.getString("title"))
        assertEquals("worth reading", e.getString("body"))
        assertEquals("https://www.example.com/a", e.getString("link"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun removedLinkIsNotSaved() {
        val a = open(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "https://example.com/x"))
        assertEquals("example.com", a.titleField.text.toString())
        a.findViewById<ImageButton>(R.id.qa_link_remove).performClick()
        assertEquals(View.GONE, a.findViewById<View>(R.id.qa_link_row).visibility)
        a.save.performClick()
        until { a.isFinishing }
        assertFalse(queued().single().has("link"))
    }

    /** Turned with the link taken off: the shared text isn't read again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun aRemovedLinkStaysRemovedWhenThePhoneTurns() {
        val at = Robolectric.buildActivity(
            QuickAddActivity::class.java,
            Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "https://example.com/x").setClass(c, QuickAddActivity::class.java)
        ).setup()
        at.get().findViewById<ImageButton>(R.id.qa_link_remove).performClick()
        at.get().titleField.setText("Read this")
        val a = at.recreate().get()
        assertEquals("Read this", a.titleField.text.toString())
        assertEquals(View.GONE, a.findViewById<View>(R.id.qa_link_row).visibility)
    }

    /** While it's being kept, Open in app would hand over a second one. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun openInAppDoesNothingWhileSaving() {
        val a = open()
        a.titleField.setText("Buy milk")
        a.save.performClick()
        a.findViewById<ImageButton>(R.id.qa_expand).performClick()
        until { a.isFinishing }
        assertEquals(null, shadowOf(a).nextStartedActivity)
        assertEquals(1, queued().size)
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun selectedTextIsTheTitle() {
        val a = open(Intent(Intent.ACTION_PROCESS_TEXT).putExtra(Intent.EXTRA_PROCESS_TEXT, "Call the bank\nabout the card"))
        assertEquals("Call the bank", a.titleField.text.toString())
        assertEquals("about the card", a.body.text.toString())
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun openInAppHandsTheDraftOver() {
        val a = open()
        a.titleField.setText("half typed")
        a.findViewById<ImageButton>(R.id.qa_expand).performClick()
        val next = shadowOf(a).nextStartedActivity
        assertEquals(MainActivity::class.java.name, next.component!!.className)
        assertEquals("half typed", next.getStringExtra(OldIntents.DRAFT))
        assertTrue(queued().isEmpty())
    }

    // @feature:capture.quick-add-over-apps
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

    // @feature:capture.quick-add-over-apps
    @Test
    fun handsFreeFromTheNotificationSavesWhatItHears() {
        val a = speak(QuickAddActivity.HANDS_FREE)
        hear("Buy milk")
        until { a.isFinishing }
        assertEquals("Buy milk", queued().single().getString("title"))
        assertTrue(a.isFinishing)
    }

    // @feature:capture.quick-add-over-apps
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

    // @feature:capture.quick-add-over-apps
    @Test
    fun tapOutsideCloses() {
        val a = open()
        a.findViewById<View>(R.id.qa_root).performClick()
        assertTrue(a.isFinishing)
    }

    /** Nothing kept: it says so, and the card stays with what was typed, to try again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun notKeptTheCardStays() {
        val a = open()
        a.titleField.setText("Buy milk")
        // Start syncing takes the profile's tasks along: none may come after.
        offMain { QuickAdds.handOver(c, 0) }
        a.save.performClick()
        until { a.save.isEnabled }
        assertEquals("Couldn’t save it. Try again.", ShadowToast.getTextOfLatestToast())
        assertFalse(a.isFinishing)
        QuickAdds.release()
        offMain { DeviceKeys(c).forget() }
        a.save.performClick()
        until { a.save.isEnabled }
        assertEquals("Open the app to log in", ShadowToast.getTextOfLatestToast())
        assertEquals("Buy milk", a.titleField.text.toString())
        assertFalse(a.isFinishing)
    }

    /** Right after the update in place nobody is signed in yet, and nobody has to log in: it says so, and what was typed stays (hoEu9rUE). */
    // @feature:capture.quick-add-over-apps
    @Test
    fun whileTheOldAppsDataMovesItSaysSo() {
        offMain { DeviceKeys(c).forget() }
        MoveGate.forget()
        File(MoveGate.dir(c), "done").delete()
        File(c.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        try {
            val a = open()
            a.titleField.setText("Buy milk")
            a.save.performClick()
            until { a.save.isEnabled }
            assertEquals("Your tasks are still moving. Open Ensydo, then try again.", ShadowToast.getTextOfLatestToast())
            assertEquals("Buy milk", a.titleField.text.toString())
            assertFalse(a.isFinishing)
            offMain {
                MoveGate.settle(c)
                DeviceKeys(c).localProfile()
            }
            a.save.performClick()
            until { a.isFinishing }
            assertEquals("Buy milk", queued().single().getString("title"))
        } finally {
            MoveGate.successor = { false }
            MoveGate.forget()
        }
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun aSecondTapDoesntAddItTwice() {
        val a = open()
        a.titleField.setText("Buy milk")
        a.save.performClick()
        a.save.performClick()
        a.titleField.onEditorAction(android.view.inputmethod.EditorInfo.IME_ACTION_DONE)
        until { a.isFinishing }
        assertEquals(1, queued().size)
    }

    /** Over the lock screen only when opened there, and never with another app's text. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun overTheLockScreenOnlyWhenOpenedThere() {
        assertFalse(shadowOf(open()).showWhenLocked)
        shadowOf(c.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(true)
        assertTrue(shadowOf(open()).showWhenLocked)
        assertFalse(shadowOf(open(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "a"))).showWhenLocked)
        assertFalse(shadowOf(open(Intent(Intent.ACTION_PROCESS_TEXT).putExtra(Intent.EXTRA_PROCESS_TEXT, "a"))).showWhenLocked)
    }

    /** Unlocked with the card up: what's typed after that isn't shown at the next lock. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun unlockedItGoesUnderTheNextLock() {
        val lock = shadowOf(c.getSystemService(KeyguardManager::class.java))
        lock.setKeyguardLocked(true)
        val at = Robolectric.buildActivity(QuickAddActivity::class.java, Intent().setClass(c, QuickAddActivity::class.java)).setup()
        at.pause().resume()
        assertTrue("still locked", shadowOf(at.get()).showWhenLocked)
        at.pause()
        lock.setKeyguardLocked(false)
        at.resume()
        assertFalse(shadowOf(at.get()).showWhenLocked)
        lock.setKeyguardLocked(true)
        assertFalse(shadowOf(at.recreate().get()).showWhenLocked)
    }

    /** Unlocking with the card up resumes nothing (seen on the emulator): only Android's message says so. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun unlockedWithoutBeingResumedItGoesUnderTheNextLockToo() {
        val lock = shadowOf(c.getSystemService(KeyguardManager::class.java))
        lock.setKeyguardLocked(true)
        val card = open()
        assertTrue(shadowOf(card).showWhenLocked)
        // SystemUI sends it, which a receiver that isn't exported may never hear; here the app sends it to itself.
        val heard = shadowOf(c as Application).registeredReceivers.single { it.intentFilter.hasAction(Intent.ACTION_USER_PRESENT) }
        assertTrue(heard.flags and Context.RECEIVER_EXPORTED != 0)
        lock.setKeyguardLocked(false)
        c.sendBroadcast(Intent(Intent.ACTION_USER_PRESENT))
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse(shadowOf(card).showWhenLocked)
    }
}
