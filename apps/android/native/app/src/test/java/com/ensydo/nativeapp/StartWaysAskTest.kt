package com.ensydo.nativeapp

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.screens.onboarding.StartWays
import java.time.Duration
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The start screen's ways with an account are decided once (V2tb0rPV): from the server's answer,
 * or Log in when it's late; nothing changes on the screen afterwards, under a finger.
 */
@RunWith(RobolectricTestRunner::class)
class StartWaysAskTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    /** Runs the main thread's posted work until [done], or fails after a while. */
    private fun until(done: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never decided" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    // @feature:onboarding.start-choice
    @Test
    fun theAnswerDecidesOnceAndForAll() {
        val vm = AppViewModel(app)
        var asked: String? = null
        vm.askStartWays("https://example.org") { asked = it; StartWays.LogInOrSignUp }
        until { vm.states.value.startWays != null }
        assertEquals("https://example.org", asked)
        assertEquals(StartWays.LogInOrSignUp, vm.states.value.startWays)
        // Shown again (a log-out): not asked again, the same ways.
        vm.askStartWays("https://example.org") { StartWays.SyncAndLogIn }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
        assertEquals(StartWays.LogInOrSignUp, vm.states.value.startWays)
    }

    /** Logged in and out again without the app closing: Log in is still there, though nothing asks again. */
    // @feature:onboarding.start-choice @feature:account.logout
    @Test
    fun theWaysAreStillOfferedAfterALogOut() {
        val vm = AppViewModel(app)
        vm.askStartWays("https://example.org") { StartWays.LogIn }
        until { vm.states.value.startWays != null }
        vm.forgetHere()
        vm.askStartWays("https://example.org") { StartWays.LogIn }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
        assertEquals(StartWays.LogIn, vm.states.value.startWays)
    }

    // @feature:onboarding.start-choice
    @Test
    fun aLateAnswerLeavesLogInAlone() {
        val vm = AppViewModel(app)
        val answer = CountDownLatch(1)
        val answered = CountDownLatch(1)
        vm.askStartWays("https://example.org") {
            answer.await(10, TimeUnit.SECONDS)
            StartWays.SyncAndLogIn.also { answered.countDown() }
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertNull("nothing decided before the wait", vm.states.value.startWays)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(AppViewModel.START_WAYS_WAIT + 100))
        until { vm.states.value.startWays != null }
        assertEquals(StartWays.LogIn, vm.states.value.startWays)
        // The answer that comes later changes nothing on the screen.
        answer.countDown()
        answered.await(10, TimeUnit.SECONDS)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2))
        assertEquals(StartWays.LogIn, vm.states.value.startWays)
    }
}
