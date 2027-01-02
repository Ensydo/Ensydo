package com.ensydo.nativeapp.ui.account

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.io.Closeable
import java.io.File
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread
import kotlin.concurrent.withLock
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The passkey the log-in page offers by itself: nobody asked for it, so nothing is said when it doesn't
 * come, and it's never in the way of what is tapped. On the real core (`-PrustLib`, skipped without it),
 * at a server that hangs up on everyone, or one that answers where requests are counted.
 */
@RunWith(RobolectricTestRunner::class)
class PasskeyOfferRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()
    private val asked = AtomicInteger()
    private val socket = ServerSocket(0)
    private val server = "http://127.0.0.1:${socket.localPort}"

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        thread(isDaemon = true) {
            runCatching {
                while (true) {
                    socket.accept().close()
                    asked.incrementAndGet()
                }
            }
        }
    }

    @After
    fun done() {
        store.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        socket.close()
        Vault.testKey = null
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    private fun signedOut(): AppViewModel {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("vm", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        return vm
    }

    /** What an offer left by now has nothing more to say: its answers get the time to come. */
    private fun quiet(vm: AppViewModel) {
        val end = System.currentTimeMillis() + 1_500
        while (System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            assertNull(vm.states.value.signInError)
            assertFalse(vm.states.value.signingIn)
            Thread.sleep(5)
        }
    }

    // @feature:account.login-passkey
    @Test
    fun anOfferThatFailsSaysNothingATappedPasskeyDoes() {
        val vm = signedOut()
        vm.offerPasskey(server)
        until("the server was asked") { asked.get() > 0 }
        quiet(vm)
        vm.signInWithPasskey(server)
        until("it said so") { vm.states.value.signInError != null && !vm.states.value.signingIn }
    }

    // @feature:account.login-passkey
    // @feature:account.login
    @Test
    fun thePasswordGoesOnWhileAPasskeyIsOffered() {
        val vm = signedOut()
        vm.offerPasskey(server)
        vm.signIn(server, "ada@example.com", "secret words")
        until("the password's own answer") { vm.states.value.signInError == "unreachable" && !vm.states.value.signingIn }
    }

    /**
     * The log-in left and opened again before the first offer's core was there: only the second one asks.
     * Counted in requests, at a server that answers: a connection closed without an answer may be tried
     * again by HttpURLConnection, so one request could open two.
     */
    // @feature:account.login-passkey
    @Test
    fun anOfferLeftAtOnceNeverRunsBesideTheNext() {
        val vm = signedOut()
        AnsweringServer().use { answering ->
            // The first one's core is held while it opens: on a busy machine it was there, and asking, before the offer was left.
            fun leftWhileOpening() {
                vm.offerPasskey(answering.url)
                until("its core is opening") { ReminderActions.appWaiting.get() > 0 }
                vm.dropOffer()
            }
            // Left for good, it asks nothing, however long it gets.
            ReminderActions.gate.withLock { leftWhileOpening() }
            quiet(vm)
            assertEquals(emptyList<String>(), answering.requests.toList())
            ReminderActions.gate.withLock {
                leftWhileOpening()
                vm.offerPasskey(answering.url)
            }
            until("the server was asked") { answering.requests.isNotEmpty() }
            quiet(vm)
            assertEquals(listOf("POST /api/auth/passkey/options"), answering.requests.toList())
        }
    }

    /** The store whose key this phone lost stays in its place until somebody logs in: an offer moves nothing. */
    // @feature:account.login-passkey
    // @feature:app.lost-key
    @Test
    fun anOfferNeverMovesAStoreAside() {
        val vm = signedOut()
        val lost = File(app.noBackupFilesDir, AppViewModel.DB).apply { writeText("sealed") }
        val aside = File(app.noBackupFilesDir, "aside")
        vm.offerPasskey(server)
        quiet(vm)
        assertEquals(0, asked.get())
        assertEquals("sealed", lost.readText())
        assertFalse(aside.exists())
        vm.signInWithPasskey(server)
        until("it said so") { vm.states.value.signInError != null && !vm.states.value.signingIn }
        assertEquals("sealed", File(aside, "1/${AppViewModel.DB}").readText())
    }

    // @feature:account.login-passkey
    @Test
    fun anOfferIsGoneOnceSomethingIsTyped() {
        val vm = signedOut()
        vm.offerPasskey(server)
        vm.dropOffer()
        quiet(vm)
        // The next one starts from nothing.
        vm.signInWithPasskey(server)
        until("it said so") { vm.states.value.signInError != null && !vm.states.value.signingIn }
    }

    /** Reads each request in full and answers it with an error; [requests]: the method and path of each. */
    private class AnsweringServer : Closeable {
        private val socket = ServerSocket(0)
        val requests = CopyOnWriteArrayList<String>()
        val url = "http://127.0.0.1:${socket.localPort}"

        init {
            thread(isDaemon = true) {
                while (!socket.isClosed) {
                    runCatching { socket.accept().use(::answer) }
                }
            }
        }

        private fun answer(s: Socket) {
            val input = s.getInputStream().buffered()
            val head = StringBuilder()
            while (!head.endsWith("\r\n\r\n")) {
                val c = input.read()
                if (c < 0) return
                head.append(c.toChar())
            }
            val lines = head.lines()
            val length = lines.firstOrNull { it.startsWith("Content-Length:", ignoreCase = true) }?.substringAfter(":")?.trim()?.toInt() ?: 0
            repeat(length) { if (input.read() < 0) return }
            requests += lines.first().substringBeforeLast(" ")
            s.getOutputStream().write("HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
        }

        override fun close() = socket.close()
    }
}
