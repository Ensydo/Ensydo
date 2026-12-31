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
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.lock.LockFile
import com.ensydo.nativeapp.lock.LockSetting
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
            QuickAdds.clear(c, all = true)
            QuickAdds.restarted()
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

    /** Turned while it's being kept, and saved again on the new card: one task. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun savedAgainAfterARotationItsOneTask() {
        val at = Robolectric.buildActivity(QuickAddActivity::class.java, Intent().setClass(c, QuickAddActivity::class.java)).setup()
        at.get().titleField.setText("Buy milk")
        at.get().save.performClick()
        val a = at.recreate().get()
        a.save.performClick()
        until { a.isFinishing }
        assertEquals(1, queued().size)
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

    /** Right after the update in place nobody is signed in yet, and nobody has to log in: what was typed is kept for after the move (hoEu9rUE). */
    // @feature:capture.quick-add-over-apps
    @Test
    fun whileTheOldAppsDataMovesItsKeptForLater() = moving {
        val a = open()
        a.titleField.setText("Buy milk")
        a.save.performClick()
        until { a.isFinishing }
        assertEquals("Saved. It’s added once your tasks have moved.", ShadowToast.getTextOfLatestToast())
        assertEquals(0, queued().size)
        offMain {
            MoveGate.settle(c, owner = "local")
            DeviceKeys(c).save(Session("", "", "local", "", local = true))
        }
        assertEquals("Buy milk", queued().single().getString("title"))
    }

    /** One nothing says whose it is, after the move: its id. */
    private fun offered(link: String = ""): String {
        val said = java.util.concurrent.SynchronousQueue<QuickAdds.Kept>()
        QuickAdds.save(c, "Buy milk", "", link, then = said::put)
        assertEquals(QuickAdds.Kept.Later, said.poll(10, TimeUnit.SECONDS))
        offMain {
            MoveGate.settle(c)
            DeviceKeys(c).localProfile()
        }
        return offMain { QuickAdds.offer(c) }!!
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun anOfferedOneFillsTheCardAndSaveAddsIt() = moving {
        val id = offered("https://example.com/a")
        val intent = QuickAddActivity.offer(c, id)
        assertFalse(intent.extras.toString().contains("milk"))
        // Never over the lock.
        shadowOf(c.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(true)
        // Its text isn't there yet (the store is busy): nothing is typed now that would be lost under it.
        val a = synchronized(QuickAdds) { open(intent).also { assertFalse(it.titleField.isEnabled || it.save.isEnabled) } }
        assertFalse(shadowOf(a).showWhenLocked)
        until { a.titleField.text.isNotEmpty() }
        assertTrue(a.titleField.isEnabled && a.save.isEnabled)
        assertEquals("Buy milk", a.titleField.text.toString())
        assertEquals(View.VISIBLE, a.findViewById<View>(R.id.qa_link_row).visibility)
        // The app would have the only copy, in memory.
        assertEquals(View.GONE, a.findViewById<View>(R.id.qa_expand).visibility)
        a.save.performClick()
        until { a.isFinishing }
        val e = queued().single()
        assertEquals(id, e.getString("id"))
        assertEquals("https://example.com/a", e.getString("link"))
        assertEquals(null, offMain { QuickAdds.offer(c) })
    }

    /** Back is a no; leaving the app, turning the phone or a tap beside the card isn't. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun anOfferedOneGoesOnlyWithBack() = moving {
        val id = offered()
        val at = Robolectric.buildActivity(QuickAddActivity::class.java, QuickAddActivity.offer(c, id)).setup()
        until { at.get().titleField.text.isNotEmpty() }
        at.get().titleField.setText("Buy oat milk")
        val a = at.recreate().get()
        assertEquals("Buy oat milk", a.titleField.text.toString())
        at.pause().stop().destroy()
        assertEquals(id, offMain { QuickAdds.offer(c) })
        val again = open(QuickAddActivity.offer(c, id))
        until { again.titleField.text.isNotEmpty() }
        again.findViewById<View>(R.id.qa_root).performClick()
        assertTrue(again.isFinishing)
        // Not again at once, but at the app's next start.
        assertEquals(null, offMain { QuickAdds.offer(c) })
        QuickAdds.restarted()
        assertEquals(id, offMain { QuickAdds.offer(c) })
        val last = open(QuickAddActivity.offer(c, id))
        until { last.titleField.text.isNotEmpty() }
        @Suppress("DEPRECATION")
        last.onBackPressed()
        assertTrue(last.isFinishing)
        offMain { QuickAdds.offer(c) }
        QuickAdds.restarted()
        assertEquals(null, offMain { QuickAdds.offer(c) })
        assertEquals(0, queued().size)
    }

    /** Any app can ask for an offered one's card: while the app's lock is closed its text doesn't show, and it's asked again later. */
    // @feature:settings.app-lock
    @Test
    fun whileTheAppIsLockedAnOfferedOneDoesntShow() = moving {
        val id = offered()
        val file = java.io.File(c.cacheDir, "app-lock-test.json")
        val lock = offMain { LockFile(file).write(LockSetting()); AppLock(LockFile(file)) }
        AppLock.replace(lock)
        try {
            val a = open(QuickAddActivity.offer(c, id))
            assertTrue(a.isFinishing)
            assertEquals("", a.findViewById<EditText>(R.id.qa_title)?.text?.toString().orEmpty())
            QuickAdds.restarted()
            assertEquals(id, offMain { QuickAdds.offer(c) })
            // One that shows as the lock closes goes too.
            lock.open()
            val at = Robolectric.buildActivity(QuickAddActivity::class.java, QuickAddActivity.offer(c, id)).setup()
            until { at.get().titleField.text.isNotEmpty() }
            at.pause().stop()
            lock.screenOff()
            at.start()
            assertTrue(at.get().isFinishing)
            // A new task needs no unlocking.
            val new = open()
            assertFalse(new.isFinishing)
            // Handed to the app, what was typed goes as a share, which is kept before the unlocking.
            new.titleField.setText("half typed")
            new.findViewById<ImageButton>(R.id.qa_expand).performClick()
            val next = shadowOf(new).nextStartedActivity
            assertEquals(Intent.ACTION_SEND, next.action)
            assertEquals("half typed", next.getStringExtra(Intent.EXTRA_SUBJECT))
        } finally {
            AppLock.replace(null)
            file.delete()
        }
    }

    /** An id that's nobody's (or another app's guess): nothing to show. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun aCardForNothingCloses() {
        val a = open(QuickAddActivity.offer(c, "nothing"))
        until { a.isFinishing }
    }

    /** No key to seal it with: the card stays, with what was typed, and says why. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun whileTheDataMovesOneThatCantBeSealedStaysOnTheCard() = moving {
        val key = Vault.testKey
        Vault.testKey = null
        try {
            val a = open()
            a.titleField.setText("Buy milk")
            a.save.performClick()
            until { a.save.isEnabled }
            assertEquals("Your tasks are still moving. Open Ensydo, then try again.", ShadowToast.getTextOfLatestToast())
            assertEquals("Buy milk", a.titleField.text.toString())
            assertFalse(a.isFinishing)
        } finally {
            Vault.testKey = key
        }
    }

    /** As right after the update in place: the old app's data is there and not moved yet. */
    private fun moving(then: () -> Unit) {
        offMain { DeviceKeys(c).forget() }
        MoveGate.forget()
        File(MoveGate.dir(c), "done").delete()
        File(c.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        try {
            then()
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
