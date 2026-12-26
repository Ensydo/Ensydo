package com.ensydo.nativeapp.store

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.LinkAsk
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URLEncoder
import java.time.Duration
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The first start of the app installed from a Play link, from Play's answer to what the sign-in shows. */
@RunWith(RobolectricTestRunner::class)
class PlayFirstStartTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val before = InstallReferrer.source

    @After
    fun putBack() {
        InstallReferrer.source = before
    }

    private fun installedFrom(referrer: String) {
        InstallReferrer.source = InstallReferrer.Source { _, done -> done(InstallReferrer.Result.Ok(referrer)) }
    }

    private fun until(vm: AppViewModel, what: String, done: (UiState) -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done(vm.states.value)) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    private fun settle() = repeat(40) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        Thread.sleep(5)
    }

    // @feature:account.app-handoff
    @Test
    fun aSignedInBrowsersLinkOffersTheBrowserFirst() {
        installedFrom("ensydo_from=web&server=https%3A%2F%2Fapp.ensydo.com")
        val vm = AppViewModel(app)
        until(vm, "the browser's way") { it.fromBrowser != null }
        assertEquals("https://app.ensydo.com", vm.states.value.fromBrowser)
        assertNull(vm.states.value.linkAsk)
    }

    // @feature:account.app-handoff
    @Test
    fun anotherServerIsAskedAboutFirstAndANoStays() {
        installedFrom("ensydo_from=web&server=https%3A%2F%2Ftasks.example")
        val vm = AppViewModel(app)
        until(vm, "the question") { it.linkAsk != null }
        assertEquals(LinkAsk("https://tasks.example", login = true), vm.states.value.linkAsk)
        assertNull(vm.states.value.fromBrowser)
        vm.answerLink(false)
        settle()
        assertNull(vm.states.value.fromBrowser)
        // The next start doesn't ask again.
        val next = AppViewModel(app)
        until(next, "signed out") { it.phase == Phase.SignedOut }
        settle()
        assertNull(next.states.value.linkAsk)
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun aLateClaimNeverReplacesAnInvitationOpenedMeanwhile() {
        ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).use { server ->
            val asked = CountDownLatch(1)
            val answer = CountDownLatch(1)
            val answered = CountDownLatch(1)
            thread(isDaemon = true) {
                while (true) {
                    val socket = try {
                        server.accept()
                    } catch (_: IOException) {
                        return@thread
                    }
                    thread(isDaemon = true) {
                        socket.use {
                            val input = it.getInputStream().bufferedReader()
                            val first = input.readLine().orEmpty()
                            var length = 0
                            while (true) {
                                val line = input.readLine().orEmpty()
                                if (line.isEmpty()) break
                                if (line.startsWith("content-length:", ignoreCase = true)) length = line.substringAfter(':').trim().toInt()
                            }
                            repeat(length) { input.read() }
                            val claim = "/auth/invitation/claim" in first
                            if (claim) {
                                asked.countDown()
                                answer.await(20, TimeUnit.SECONDS)
                            }
                            val body = if (claim) """{"token":"from-play"}""" else "{}"
                            val status = if (claim) "200 OK" else "404 Not Found"
                            it.getOutputStream().write("HTTP/1.1 $status\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n$body".toByteArray())
                            if (claim) answered.countDown()
                        }
                    }
                }
            }
            val origin = "http://127.0.0.1:${server.localPort}"
            val encoded = URLEncoder.encode(origin, "UTF-8")
            installedFrom("ensydo_invite=${"h".repeat(43)}&server=$encoded")
            val vm = AppViewModel(app)
            until(vm, "the question about Play's server") { it.linkAsk != null }
            vm.answerLink(true)
            until(vm, "the claim") { asked.count == 0L }

            vm.openLink("com.ensydo.app://join?server=$encoded&token=opened-meanwhile")
            until(vm, "the question about the link's server") { it.linkAsk != null }
            vm.answerLink(true)
            until(vm, "the link's sign-up") { it.join != null && !it.signingIn }

            answer.countDown()
            until(vm, "the claim's answer") { answered.count == 0L }
            settle()
            assertEquals("opened-meanwhile", vm.states.value.join?.token)
        }
    }
}
