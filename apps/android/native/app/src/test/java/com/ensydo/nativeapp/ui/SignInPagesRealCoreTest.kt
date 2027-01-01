package com.ensydo.nativeapp.ui

import android.app.Activity
import android.app.Application
import android.os.Looper
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.test.espresso.Espresso
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoverAsk
import com.ensydo.nativeapp.core.AccountNote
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
import java.util.concurrent.CountDownLatch
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.Shadows

/** The pages in the app itself, with Android's Back: one step back each, on the real core (`-PrustLib`, skipped without it). */
class SignInPagesRealCoreTest : NotesComposeTest() {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()
    private lateinit var vm: AppViewModel
    private var open by mutableStateOf(false)

    /** Signed in, and the recovery key is asked for. */
    private var keyAsked by mutableStateOf(false)
    private lateinit var activity: Activity

    @Before
    fun setUp() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        vm = AppViewModel(app).also { store.put("vm", it) }
        await { vm.states.value.phase == Phase.SignedOut }
        rule.setContent {
            activity = LocalActivity.current!!
            val state by vm.states.collectAsState()
            EnsydoTheme {
                SignInPages(vm, if (keyAsked) state.copy(recoverKey = RecoverAsk(false)) else state, visible = true, open = open, onOpen = { open = it }) {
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

    /** The key's page keeps the window out of screenshots, and leaving it doesn't end that for the app's lock. */
    // @feature:account.unlock-recovery-key
    // @feature:settings.app-lock
    @Test
    fun leavingTheRecoveryKeyKeepsTheLocksFlag() {
        fun secret() = activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        open = true
        shows("login-page")
        assertFalse(secret())
        keyAsked = true
        shows("recover-page")
        assertTrue(secret())
        rule.runOnUiThread { SecretWindow.set(activity.window, "lock", true) }
        keyAsked = false
        await { count("recover-page") == 0 }
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue(secret())
        // Only the lock's reason is left: the page's own went with it.
        rule.runOnUiThread { SecretWindow.set(activity.window, "lock", false) }
        assertFalse(secret())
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

    /** An Ensydo server that says [answers] times what it offers and then keeps everyone waiting, until [close]; the [first] answer once it may. */
    private class SlowServer(answers: Int = 1, private val first: CountDownLatch = CountDownLatch(0)) : AutoCloseable {
        private val socket = ServerSocket(0)
        private val waiting = CopyOnWriteArrayList<Socket>()
        val held get() = waiting.size
        val url = "http://127.0.0.1:${socket.localPort}"

        init {
            thread(isDaemon = true) {
                runCatching {
                    repeat(answers) {
                        socket.accept().use { s ->
                            s.getInputStream().bufferedReader().run { while (!readLine().isNullOrEmpty()) Unit }
                            first.await()
                            val body = "{\"signup\":true}"
                            s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body".toByteArray())
                        }
                    }
                    while (true) {
                        val s = socket.accept()
                        waiting += s
                        // Taken just as [close] went through those waiting: closed here, or its asker waits for its own limit.
                        if (socket.isClosed) s.close()
                    }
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
        val server = SlowServer(answers = 2)
        server.use {
            open = true
            use(server.url)
            tap("signin-mode")
            shows("signup-page")
            await { !vm.states.value.signingIn }
            rule.onNodeWithTag("signin-email").performTextInput("ada@example.com")
            rule.onNodeWithTag("signin-password").performTextInput("secret words")
            tap("signup-submit")
            assertTrue(vm.states.value.signingIn)
            Espresso.pressBack()
            rule.waitForIdle()
            shows("signup-page")
        }
        await { count("signin-error") == 1 }
        Espresso.pressBack()
        await { count("signup-page") == 0 }
        shows("login-page")
    }

    /** Only asked what it offers, a server that never answers keeps nobody: Back gives the question up. */
    // @feature:account.sign-up
    // @feature:account.forgot-password
    @Test
    fun backGivesUpAskingTheServer() = SlowServer().use { server ->
        open = true
        use(server.url)
        tap("signin-mode")
        shows("signup-page")
        // (The server has the question: given up before it's out, it's never sent, and the server holds one less below.)
        await { vm.states.value.askingSignUp && server.held == 1 }
        Espresso.pressBack()
        await { count("signup-page") == 0 }
        shows("login-page")
        assertFalse(vm.states.value.signingIn)
        // And the next thing works: here the other question, given up as well.
        tap("login-forgot")
        assertTrue(vm.states.value.signingIn)
        await { server.held == 2 }
        Espresso.pressBack()
        await { !open && !vm.states.value.signingIn }
    }

    /** A second tap on the arrow of a page that slides away isn't the next page's back. */
    // @feature:account.login
    @Test
    fun aDoubleTapOnTheArrowGoesOnePageBack() {
        open = true
        tap("signin-more")
        tap("signin-server-open")
        shows("server-page")
        rule.waitForIdle()
        val arrow = rule.onNode(hasTestTag("page-back") and hasAnyAncestor(hasTestTag("server-page")))
        rule.mainClock.autoAdvance = false
        arrow.performClick()
        rule.mainClock.advanceTimeBy(80)
        // (Still there, on its way out.)
        arrow.performSemanticsAction(SemanticsActions.OnClick)
        rule.mainClock.advanceTimeBy(1_000)
        rule.mainClock.autoAdvance = true
        await { count("server-page") == 0 }
        assertTrue(open)
        shows("login-page")
    }

    /** Back from the server's page was quicker than its answer: it isn't used. */
    // @feature:account.login
    @Test
    fun anAnswerAfterBackChangesNoServer() {
        val may = CountDownLatch(1)
        SlowServer(first = may).use { server ->
            open = true
            tap("signin-more")
            tap("signin-server-open")
            await { count("signin-server") == 1 }
            rule.onNodeWithTag("signin-server").performTextInput(server.url)
            rule.mainClock.autoAdvance = false
            rule.onNodeWithTag("signin-server-use").performScrollTo().performClick()
            rule.mainClock.advanceTimeBy(50)
            rule.onNode(hasTestTag("page-back") and hasAnyAncestor(hasTestTag("server-page"))).performClick()
            rule.mainClock.advanceTimeBy(50)
            may.countDown()
            // The answer comes while the page is still sliding.
            val end = System.currentTimeMillis() + 1_000
            while (System.currentTimeMillis() < end) {
                Shadows.shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(5)
            }
            assertEquals(1, count("server-page"))
            rule.mainClock.advanceTimeBy(1_000)
            rule.mainClock.autoAdvance = true
            await { count("server-page") == 0 }
            assertEquals(0, count("signin-server-line"))
        }
    }

    /** Back while the second step's code is still checked: the app goes on without that sign-in. */
    // @feature:account.login-two-step
    // @feature:onboarding.start-choice
    @Test
    fun getStartedWorksAfterACodeWasGivenUp() {
        rule.runOnIdle {
            vm.signedIn(AppViewModel.Flow.SignIn("https://tasks.example.org", "ada@example.com"), AccountNote.TwoStep("c"))
            // (The log-in's page isn't open, so no core is: nothing answers this one.)
            vm.signInCode("123456")
            assertTrue(vm.states.value.signingIn)
            vm.cancelTwoStep()
            assertFalse(vm.states.value.signingIn)
            vm.getStarted()
        }
        await { vm.states.value.phase == Phase.Ready }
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
