package com.ensydo.nativeapp.lock

import android.app.KeyguardManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.view.View
import androidx.lifecycle.ViewModelProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.shared.Vault
import java.io.File
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController

/** The app's own activity, started while it's locked: any app can start it, so nothing it asks for happens behind the cover. */
// @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
class MainActivityLockTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val app get() = RuntimeEnvironment.getApplication()
    private lateinit var lock: AppLock

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        Thread { MoveGate.settle(app) }.apply { start() }.join()
        shadowOf(app.getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(true)
        val file = LockFile(File(dir.root, "app-lock.json")).also { it.write(LockSetting()) }
        lock = AppLock(file)
        AppLock.replace(lock)
    }

    @After
    fun tearDown() = AppLock.replace(null)

    private fun settle() = repeat(10) {
        Thread.sleep(5)
        shadowOf(Looper.getMainLooper()).idleFor(20, TimeUnit.MILLISECONDS)
    }

    private fun link(at: String) = Intent(Intent.ACTION_VIEW, Uri.parse("https://app.ensydo.com/$at"), app, MainActivity::class.java)

    private fun held(at: ActivityController<MainActivity>) = Bundle().also(at::saveInstanceState)

    @Test
    fun aLinkWaitsBehindTheCover() {
        val at = Robolectric.buildActivity(MainActivity::class.java, link("today")).setup()
        settle()
        val a = at.get()
        assertTrue(lock.locked.value)
        assertNotNull(a.findViewById<View>(R.id.app_lock_cover))
        // It isn't written down (it may be a log-in's code); that it waits is.
        val state = held(at)
        assertTrue(state.getBoolean("link-waits"))
        assertEquals(0, state.getParcelableArrayList("held", Intent::class.java)!!.size)
        // Another one meanwhile waits as well.
        at.newIntent(Intent("com.ensydo.app.SOMETHING").setClass(app, MainActivity::class.java))
        settle()
        assertEquals("com.ensydo.app.SOMETHING", held(at).getParcelableArrayList("held", Intent::class.java)!!.single().action)
        at.pause().stop().destroy()
    }

    /** What another app shared is kept at once: Cancel on the lock, or the process ended, loses none of it. */
    @Test
    fun aSharedTextIsKeptWhileItsLocked() {
        val share = Intent(Intent.ACTION_SEND).setClass(app, MainActivity::class.java).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Buy oat milk")
        val at = Robolectric.buildActivity(MainActivity::class.java, share).setup()
        settle()
        assertTrue(lock.locked.value)
        assertEquals(false, held(at).containsKey("held"))
        assertNotNull(ViewModelProvider(at.get())[AppViewModel::class.java].shareTarget)
        at.pause().stop().destroy()
    }
}
