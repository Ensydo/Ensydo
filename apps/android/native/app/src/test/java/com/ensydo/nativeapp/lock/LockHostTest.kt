package com.ensydo.nativeapp.lock

import android.app.Activity
import android.app.Dialog
import android.app.KeyguardManager
import android.os.Looper
import android.view.View
import android.widget.EditText
import androidx.activity.ComponentActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Appearance
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** An activity as MainActivity uses [LockHost], with a field in place of the app. */
class LockedActivity : ComponentActivity() {
    val lock = next
    var opened = 0
    val host = LockHost(this, { opened++ }) { true }
    val field by lazy { EditText(this).apply { id = View.generateViewId() } }

    override fun onCreate(state: android.os.Bundle?) {
        super.onCreate(state)
        lock.came(this)
        setContentView(field)
        host.attach(lock, field, LockGate(lifecycle), CoverLook(MutableStateFlow(Appearance())) { _, _ -> })
    }

    override fun onStart() {
        lock.came(this)
        host.started()
        super.onStart()
    }

    override fun onResume() {
        super.onResume()
        lock.resumed()
        host.resumed()
    }

    override fun onStop() {
        lock.left(this)
        host.stopped()
        super.onStop()
    }

    companion object {
        lateinit var next: AppLock
    }
}

/**
 * The lock's cover over a window, and what opens it. On Android 9 the phone's own page asks (the
 * sheet of Android 11 on is the emulator's to check); its answer comes back as a result.
 */
// @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class LockHostTest {
    @get:Rule
    val dir = TemporaryFolder()

    private var now = 1L
    private val file by lazy { LockFile(File(dir.root, "app-lock.json")) }

    @Before
    fun setUp() = phoneLock(true)

    private fun phoneLock(on: Boolean) = shadowOf(org.robolectric.RuntimeEnvironment.getApplication().getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(on)

    private fun start(s: LockSetting? = LockSetting()) = run {
        s?.let(file::write)
        LockedActivity.next = AppLock(file) { now }
        Robolectric.buildActivity(LockedActivity::class.java).setup().also { settle() }
    }

    private fun settle() = repeat(10) {
        Thread.sleep(5)
        shadowOf(Looper.getMainLooper()).idleFor(20, TimeUnit.MILLISECONDS)
    }

    private fun until(done: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!done()) {
            check(System.nanoTime() < end) { "timed out" }
            settle()
        }
    }

    private val LockedActivity.cover: View? get() = findViewById(R.id.app_lock_cover)

    /** The phone's page that was started since the last look; null: none. */
    private fun LockedActivity.page() = shadowOf(this).nextStartedActivityForResult

    private fun LockedActivity.answers(of: org.robolectric.shadows.ShadowActivity.IntentForResult, code: Int) {
        shadowOf(this).receiveResult(of.intent, code, null)
        settle()
    }

    @Test
    fun aLockedStartShowsTheCoverAndNothingOfTheApp() {
        val a = start().get()
        assertNotNull(a.cover)
        assertEquals(View.INVISIBLE, a.field.visibility)
        assertEquals(0, a.opened)
        a.answers(a.page(), Activity.RESULT_OK)
        until { a.cover == null }
        assertEquals(View.VISIBLE, a.field.visibility)
        assertEquals(1, a.opened)
        assertFalse(a.lock.locked.value)
    }

    @Test
    fun aNoLeavesItLockedAndAsksOnlyOnTheNextWayBack() {
        val at = start()
        val a = at.get()
        // The page stops us; its no isn't followed by another page.
        val page = a.page()
        at.pause().stop()
        shadowOf(a).receiveResult(page.intent, Activity.RESULT_CANCELED, null)
        at.start().resume()
        settle()
        assertTrue(a.lock.locked.value)
        assertNull(a.page())
        // Left and come back to: asked again.
        at.pause().stop().start().resume()
        settle()
        assertNotNull(a.page())
    }

    /** Its answer comes only after the start, as in some versions of Android: no other page either. */
    @Test
    fun aNoThatComesAfterTheStartIsntAskedAgain() {
        val at = start()
        val a = at.get()
        val page = a.page()
        at.pause().stop().start()
        a.answers(page, Activity.RESULT_CANCELED)
        at.resume()
        settle()
        assertTrue(a.lock.locked.value)
        assertNull(a.page())
    }

    /** "At once", and the page stops the activity: its yes opens the app all the same. */
    @Test
    fun thePhonesOwnPageIsntLeavingTheApp() {
        val at = start()
        val a = at.get()
        val page = a.page()
        at.pause().stop()
        now += 60_000
        shadowOf(a).receiveResult(page.intent, Activity.RESULT_OK, null)
        at.start().resume()
        until { a.cover == null }
        assertFalse(a.lock.locked.value)
        assertNull(a.page())
    }

    @Test
    fun whatWasTypedIsThereAgain() {
        val at = start(null)
        val a = at.get()
        assertNull(a.cover)
        a.field.setText("Buy oat mi")
        runBlocking { a.lock.set(LockSetting()) {} }
        settle()
        at.pause().stop()
        now += 1
        at.start()
        // Before a frame of the app is drawn.
        assertNotNull(a.cover)
        assertEquals(View.INVISIBLE, a.field.visibility)
        at.resume()
        settle()
        a.answers(a.page(), Activity.RESULT_OK)
        until { a.cover == null }
        assertEquals("Buy oat mi", a.field.text.toString())
        assertEquals(View.VISIBLE, a.field.visibility)
    }

    /** Sheets, menus and viewers are windows of their own, above the activity's. */
    @Test
    @Config(sdk = [28, 34])
    fun aDialogIsHiddenTooAndOneThatComesUpMeanwhile() {
        val a = start(null).get()
        val open = Dialog(a).apply { setContentView(View(a)); show() }
        settle()
        runBlocking { a.lock.set(LockSetting()) {} }
        a.lock.screenOff()
        settle()
        val late = Dialog(a).apply { setContentView(View(a)); show() }
        a.host.focusChanged()
        assertEquals(listOf(View.INVISIBLE, View.INVISIBLE), listOf(open, late).map { it.window!!.decorView.visibility })
        a.lock.open()
        until { a.cover == null }
        assertEquals(listOf(View.VISIBLE, View.VISIBLE), listOf(open, late).map { it.window!!.decorView.visibility })
        assertTrue(open.isShowing && late.isShowing)
        open.dismiss()
        late.dismiss()
    }

    @Test
    fun backLeavesTheAppAndDoesntOpenIt() {
        val a = start().get()
        a.onBackPressedDispatcher.onBackPressed()
        settle()
        assertFalse(a.isFinishing)
        assertTrue(a.lock.locked.value)
        assertNotNull(a.cover)
    }

    /** Nobody is locked out: without a screen lock on the phone there's nothing to ask for. */
    @Test
    fun aPhoneThatLostItsScreenLockOpensTheApp() {
        phoneLock(false)
        val a = start().get()
        until { a.cover == null }
        assertNull(a.page())
        // Still on: it asks again once the phone has a lock again.
        assertEquals(LockSetting(), a.lock.setting.value)
    }

    @Test
    fun itsSwitchedOnOnlyByThePhonesOwner() {
        val a = start(null).get()
        a.host.control.set(LockSetting())
        settle()
        assertTrue(a.host.control.state.value.busy)
        a.answers(a.page(), Activity.RESULT_CANCELED)
        until { !a.host.control.state.value.busy }
        assertNull(a.lock.setting.value)
        a.host.control.set(LockSetting())
        settle()
        a.answers(a.page(), Activity.RESULT_OK)
        until { a.lock.setting.value != null && !a.host.control.state.value.busy }
        assertNull(a.cover)
        // Off is the owner's too.
        a.host.control.set(null)
        settle()
        a.answers(a.page(), Activity.RESULT_CANCELED)
        until { !a.host.control.state.value.busy }
        assertEquals(LockSetting(), a.lock.setting.value)
    }

    @Test
    fun withoutAScreenLockItCantBeSwitchedOnButOff() {
        phoneLock(false)
        val a = start(null).get()
        assertEquals(false, a.host.control.state.value.secure)
        a.host.control.set(LockSetting())
        until { !a.host.control.state.value.busy }
        assertNull(a.lock.setting.value)
        val on = start().get()
        until { on.cover == null }
        on.host.control.set(null)
        until { on.lock.setting.value == null }
        assertFalse(file.exists())
    }
}
