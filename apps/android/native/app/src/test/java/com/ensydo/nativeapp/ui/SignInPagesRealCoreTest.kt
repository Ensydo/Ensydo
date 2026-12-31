package com.ensydo.nativeapp.ui

import android.app.Application
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.test.espresso.Espresso
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.onboarding.StartActions
import com.ensydo.nativeapp.screens.onboarding.StartScreen
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/** The pages in the app itself, with Android's Back: one step back each, on the real core (`-PrustLib`, skipped without it). */
class SignInPagesRealCoreTest : NotesComposeTest() {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()
    private lateinit var vm: AppViewModel
    private var open by mutableStateOf(false)

    @Before
    fun setUp() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        vm = AppViewModel(app).also { store.put("vm", it) }
        await { vm.states.value.phase == Phase.SignedOut }
        rule.setContent {
            val state by vm.states.collectAsState()
            EnsydoTheme {
                SignInPages(vm, state, visible = true, open = open, onOpen = { open = it }) {
                    StartScreen(busy = false, error = null, actions = StartActions(onStart = {}, onSync = {}, onLogin = { open = true }))
                }
            }
        }
    }

    @After
    fun done() {
        store.clear()
        Tips.detach()
        Guide.detach()
        Vault.testKey = null
    }

    private fun tap(tag: String) {
        await { count(tag) == 1 }
        rule.onNodeWithTag(tag).performScrollTo().performClick()
    }

    private fun shows(page: String) {
        await { count(page) == 1 }
        rule.onNodeWithTag(page).assertIsDisplayed()
    }

    // @feature:account.login
    @Test
    fun backGoesOnePageBackAndKeepsWhatWasTyped() {
        open = true
        shows("login-page")
        rule.onNodeWithTag("signin-email").performTextInput("ada@example.com")
        tap("signin-more")
        tap("signin-server-open")
        shows("server-page")
        Espresso.pressBack()
        await { count("server-page") == 0 }
        rule.onNodeWithTag("signin-email").assertTextContains("ada@example.com")
        Espresso.pressBack()
        await { !open }
        await { count("login-page") == 0 }
        shows("start-go")
    }

    // @feature:account.forgot-password
    @Test
    fun aForgottenPasswordLeadsBackToTheLogIn() {
        open = true
        tap("login-forgot")
        shows("forgot-page")
        Espresso.pressBack()
        await { count("forgot-page") == 0 }
        shows("login-page")
        assertNull(vm.states.value.forgot)
    }

    /** An Ensydo server that says once what it offers and then keeps everyone waiting, until [close]. */
    private class SlowServer : AutoCloseable {
        private val socket = ServerSocket(0)
        private val waiting = CopyOnWriteArrayList<Socket>()
        val url = "http://127.0.0.1:${socket.localPort}"

        init {
            thread(isDaemon = true) {
                runCatching {
                    socket.accept().use { s ->
                        s.getInputStream().bufferedReader().run { while (!readLine().isNullOrEmpty()) Unit }
                        val body = "{\"signup\":true}"
                        s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body".toByteArray())
                    }
                    while (true) waiting += socket.accept()
                }
            }
        }

        override fun close() {
            socket.close()
            waiting.forEach { it.close() }
        }
    }

    private fun use(server: String) {
        tap("signin-more")
        tap("signin-server-open")
        await { count("signin-server") == 1 }
        rule.onNodeWithTag("signin-server").performTextInput(server)
        tap("signin-server-use")
        await { count("server-page") == 0 }
        rule.onNodeWithTag("signin-server-line").assertExists()
    }

    /** Back while the server is still asked does nothing, and works once it answered. */
    // @feature:account.sign-up
    @Test
    fun backWorksAgainAfterItWasPressedTooEarly() {
        val server = SlowServer()
        server.use {
            open = true
            use(server.url)
            tap("signin-mode")
            shows("signup-page")
            assertTrue(vm.states.value.signingIn)
            Espresso.pressBack()
            rule.waitForIdle()
            shows("signup-page")
        }
        await { !vm.states.value.signingIn }
        Espresso.pressBack()
        await { count("signup-page") == 0 }
        shows("login-page")
    }

    /** The password is gone with the log-in; the address isn't secret. */
    // @feature:account.login
    @Test
    fun thePasswordGoesWithTheLogIn() {
        open = true
        shows("login-page")
        rule.onNodeWithTag("signin-email").performTextInput("ada@example.com")
        rule.onNodeWithTag("signin-password").performTextInput("secret words")
        rule.onNodeWithTag("signin-submit").assertIsEnabled()
        Espresso.pressBack()
        await { count("login-page") == 0 }
        // (Its page has slid away by then.)
        rule.mainClock.advanceTimeBy(1_000)
        open = true
        shows("login-page")
        rule.onNodeWithTag("signin-email").assertTextContains("ada@example.com")
        rule.onNodeWithTag("signin-submit").assertIsNotEnabled()
    }

    /** A reset's link opened over the server's page: back from it is the log-in. */
    // @feature:account.forgot-password
    @Test
    fun backFromAResetIsTheLogIn() {
        val nobody = ServerSocket(0).use { it.localPort }
        open = true
        tap("signin-more")
        tap("signin-server-open")
        shows("server-page")
        vm.openLink("https://127.0.0.1:$nobody/reset-password#token=t&email=a%40example.org")
        await { vm.states.value.linkAsk != null }
        vm.answerLink(true)
        await { vm.states.value.reset != null && !vm.states.value.signingIn }
        await { count("server-page") == 0 }
        Espresso.pressBack()
        await { vm.states.value.reset == null }
        shows("login-page")
        assertEquals(0, count("server-page"))
    }

    /** One that doesn't answer isn't taken; the log-in goes on with the one it had. */
    // @feature:account.login
    @Test
    fun aServerNobodyAnswersAtIsNotTaken() {
        val nobody = ServerSocket(0).use { it.localPort }
        open = true
        tap("signin-more")
        tap("signin-server-open")
        await { count("signin-server") == 1 }
        rule.onNodeWithTag("signin-server").performTextInput("http://127.0.0.1:$nobody")
        tap("signin-server-use")
        await { count("signin-server-error") == 1 }
        Espresso.pressBack()
        await { count("server-page") == 0 }
        assertEquals(0, count("signin-server-line"))
    }
}
