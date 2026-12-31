package com.ensydo.app

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.os.Bundle
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.lock.AppShade
import com.ensydo.nativeapp.lock.LockFile
import com.ensydo.nativeapp.lock.LockSetting
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.widget.WidgetPlaces
import com.ensydo.shared.Vault
import java.io.File
import java.time.Duration
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.After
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
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.util.ReflectionHelpers

/** The page that asks which list a widget shows names every list: the app's lock covers it. */
// @feature:capture.list-widget @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
class ListWidgetSetupLockTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val c get() = ApplicationProvider.getApplicationContext<Application>()
    private lateinit var lock: AppLock

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        off { DeviceKeys(c).save(Session("https://example.com", "anna@example.com", "anna", "token")) }
        shadowOf(c.getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(true)
        // The app is open: the lists come from it.
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit
        }
        // The strictest reading: the widgets show their tasks, the page is covered all the same.
        lock = off {
            val file = LockFile(File(dir.root, "app-lock.json"))
            file.write(LockSetting(showsTasks = true))
            AppLock(file)
        }
        AppLock.replace(lock)
        // (Else each frame moves the clock on to the next.)
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    @After
    fun tearDown() {
        AppLock.replace(null)
        ReminderActions.live = null
        ReminderActions.liveClosed()
    }

    private fun until(done: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!done()) {
            check(System.nanoTime() < end) { "timed out" }
            Thread.sleep(5)
            shadowOf(Looper.getMainLooper()).idleFor(20, TimeUnit.MILLISECONDS)
        }
    }

    private val Activity.cover: View? get() = findViewById(R.id.app_lock_cover)
    private val Activity.shade get() = findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as AppShade

    /** The test tags of what the page has drawn, seen or not. */
    private val Activity.drawn: List<String>
        get() = ((shade.getChildAt(0) as ViewGroup).getChildAt(0) as? ViewRootForTest)?.semanticsOwner?.getAllSemanticsNodes(mergingEnabled = false)
            .orEmpty().mapNotNull { it.config.getOrNull(SemanticsProperties.TestTag) }

    /** (One test, turn included: Compose's frames don't outlive the first test that draws with them.) */
    @Test
    fun itNamesNoListAndTakesNoChoiceBeforeItsOpen() {
        var at = Robolectric.buildActivity(ListWidgetSetup::class.java, ListWidgetSetup.intent(c, 7)).setup()
        var a = at.get()
        repeat(20) { shadowOf(Looper.getMainLooper()).idleFor(20, TimeUnit.MILLISECONDS) }
        assertNotNull(a.cover)
        assertTrue(a.shade.shut)
        assertEquals(emptyList<String>(), a.drawn)
        lock.open()
        until { a.cover == null && "slot-pick:upcoming" in a.drawn }
        assertFalse(a.shade.shut)
        // Turned in the middle of choosing, it's made anew: that isn't leaving, so it doesn't ask again.
        val kept = Bundle()
        ReflectionHelpers.setField(Activity::class.java, a, "mChangingConfigurations", true)
        at.pause().stop().saveInstanceState(kept).destroy()
        at = Robolectric.buildActivity(ListWidgetSetup::class.java, ListWidgetSetup.intent(c, 7)).setup(kept)
        a = at.get()
        assertFalse(lock.locked.value)
        assertNull(a.cover)
        until { "slot-pick:upcoming" in a.drawn }
        // Left and come back to: covered again, before its next frame.
        at.pause().stop()
        at.start().resume()
        assertNotNull(a.cover)
        assertTrue(a.shade.shut)
        // Back leaves it, and the widget isn't placed.
        a.onBackPressedDispatcher.onBackPressed()
        assertTrue(a.isFinishing)
        assertEquals(Activity.RESULT_CANCELED, shadowOf(a).resultCode)
        assertNull(off { WidgetPlaces.of(c, 7) })
        at.pause().stop().destroy()
    }

    /** Asked without a widget it goes at once, and the lock doesn't take it for the app in front. */
    @Test
    fun withoutAWidgetTheLockGoesOnAsItWas() {
        lock.open()
        val app = Any()
        lock.came(app)
        lock.left(app)
        assertTrue(Robolectric.buildActivity(ListWidgetSetup::class.java).create().get().isFinishing)
        assertFalse(lock.locked.value)
        lock.came(app)
        assertTrue(lock.locked.value)
    }
}
