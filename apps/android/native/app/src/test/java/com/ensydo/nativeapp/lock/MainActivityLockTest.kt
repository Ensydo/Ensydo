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
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import java.net.ServerSocket
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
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
import org.robolectric.shadows.ShadowChoreographer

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

    private fun waiting(a: MainActivity) = ViewModelProvider(a)[HeldIntents::class.java].all.mapNotNull { it.intent.data?.path }

    private fun held(at: ActivityController<MainActivity>) = Bundle().also(at::saveInstanceState)

    @Test
    fun aLinkWaitsBehindTheCover() {
        val at = Robolectric.buildActivity(MainActivity::class.java, link("api/auth/app-callback?code=1")).setup()
        settle()
        val a = at.get()
        assertTrue(lock.locked.value)
        assertNotNull(a.findViewById<View>(R.id.app_lock_cover))
        // It isn't written down (it may be a log-in's code); that it waits is.
        val state = held(at)
        assertTrue(state.getBoolean("link-waits"))
        assertEquals(0, state.getParcelableArrayList("held", Intent::class.java)!!.size)
        // Another one with a code isn't either, and that one can only be opened again.
        at.newIntent(link("join#key"))
        settle()
        assertEquals(0, held(at).getParcelableArrayList("held", Intent::class.java)!!.size)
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
        assertEquals(1, ViewModelProvider(at.get())[AppViewModel::class.java].shareTarget.waiting.value)
        at.pause().stop().destroy()
    }

    /** A tapped notice is gone: what it opens is still known if the process ends before the unlocking, or the activity is made anew. */
    @Test
    fun aNoticesLinkOutlivesTheProcess() {
        val at = Robolectric.buildActivity(MainActivity::class.java, Intent(app, MainActivity::class.java)).setup()
        settle()
        at.newIntent(link("t/0Ab9"))
        settle()
        val state = held(at)
        assertEquals(listOf("/t/0Ab9"), state.getParcelableArrayList("held", Intent::class.java)!!.mapNotNull { it.data?.path })
        at.newIntent(link("join#key"))
        at.recreate()
        settle()
        assertEquals(listOf("/t/0Ab9", "/join"), waiting(at.get()))
        at.pause().stop().destroy()
        val next = Robolectric.buildActivity(MainActivity::class.java, Intent(app, MainActivity::class.java)).setup(state)
        settle()
        assertEquals(listOf("/t/0Ab9"), waiting(next.get()))
        next.pause().stop().destroy()
    }

    /** What a notice, a shortcut or quick add asked for while it was locked happens once it's open, and once only. */
    @Test
    fun whatWaitedGoesOnOnceItsOpen() {
        val at = Robolectric.buildActivity(MainActivity::class.java, Intent(app, MainActivity::class.java)).setup()
        settle()
        at.newIntent(Intent(app, MainActivity::class.java).putExtra(OldIntents.DRAFT, "Buy oat milk"))
        settle()
        val vm = ViewModelProvider(at.get())[AppViewModel::class.java]
        assertNull(vm.quickAddAsk.value)
        // (Else each frame of the app moves the clock on to the next.)
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        lock.open()
        settle()
        assertEquals("Buy oat milk", vm.quickAddAsk.value?.text)
        assertEquals(false, held(at).containsKey("held"))
        at.pause().stop().destroy()
    }

    private fun until(what: String, test: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!test()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            settle()
        }
    }

    /** A server that keeps what it was asked and knows no code. */
    private class Asked : AutoCloseable {
        private val socket = ServerSocket(0)
        val url = "http://127.0.0.1:${socket.localPort}"
        val posts = CopyOnWriteArrayList<String>()

        init {
            thread(isDaemon = true) {
                runCatching {
                    while (true) socket.accept().use { s ->
                        val from = s.getInputStream().bufferedReader()
                        val head = generateSequence { from.readLine()?.ifEmpty { null } }.toList()
                        val length = head.firstNotNullOfOrNull { Regex("content-length: *(\\d+)", RegexOption.IGNORE_CASE).matchEntire(it) }?.groupValues?.get(1)?.toInt() ?: 0
                        val body = CharArray(length).also { var n = 0; while (n < length) n += from.read(it, n, length - n).also { r -> check(r > 0) } }
                        if (head.first().startsWith("POST")) posts += "${head.first().split(' ')[1]} ${String(body)}"
                        s.getOutputStream().write("HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".toByteArray())
                    }
                }
            }
        }

        override fun close() = socket.close()
    }

    /**
     * Signing in through the browser with this phone's tasks waiting and the lock on at once: the way
     * back is behind the lock, which asks first; then the sign-in that was started goes on.
     */
    // @feature:account.app-handoff
    @Test
    fun aBrowserSignInGoesOnOnceItsOpen() = Asked().use { server ->
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        val at = Robolectric.buildActivity(MainActivity::class.java, Intent(app, MainActivity::class.java)).setup()
        lock.open()
        val vm = ViewModelProvider(at.get())[AppViewModel::class.java]
        val now = { vm.states.value }
        until("signed out") { now().phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { now().phase == Phase.Ready && now().inboxId != null }
        vm.startSyncing()
        until("the tasks aside") { now().phase == Phase.SignedOut && now().localMoving && !now().signingIn && !now().localMoveBusy }

        vm.signInWithBrowser(server.url)
        var page: Uri? = null
        until("the browser") {
            generateSequence { shadowOf(app).nextStartedActivity }.mapNotNull { it.data }.firstOrNull { it.path == "/app-signin" }?.let { page = it }
            page != null
        }
        val state = Uri.parse("https://x/?${page!!.encodedFragment}").getQueryParameter("s")
        at.pause().stop()
        settle()

        at.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("com.ensydo.app://auth?code=c1&state=$state"), app, MainActivity::class.java))
        at.restart().start().resume()
        settle()
        assertTrue(lock.locked.value)
        assertEquals(emptyList<String>(), server.posts.filter { it.startsWith("/api/auth/app-token") })
        assertTrue(now().browserAsked)

        lock.open()
        until("the code sent") { server.posts.any { it.startsWith("/api/auth/app-token") && "\"c1\"" in it } }
        // (This server knows no code: said on the sign-in, not that none was waiting.)
        until("answered") { !now().signingIn }
        assertEquals("expired", now().signInError)
        assertTrue(now().localMoving)
        assertEquals(1, server.posts.count { it.startsWith("/api/auth/app-token") })
        at.pause().stop().destroy()
        Unit
    }
}
