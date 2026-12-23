package com.ensydo.nativeapp.push

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.BackgroundSync
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Instant sync's registration (reminders.push-choice, a1jkqT0O), against a fake server and a fake
 * UnifiedPush connector: the server's subscription follows the distributor's endpoint (sent once,
 * again when it changes or the server lost it), the choice and the developer switch register and
 * let go, logging out unsubscribes, and a wake starts the background sync.
 */
@RunWith(RobolectricTestRunner::class)
// @feature:reminders.push-choice
class WakeTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val account = Session("https://sync.example", "a@example.com", "u1", "token")
    private val ntfy = "io.heckel.ntfy"
    private val sunup = "org.unifiedpush.distributor.sunup"

    /** What the fake server was asked, in order ("info", "put <endpoint>", "delete"). */
    private val server = mutableListOf<String>()
    private var serverTransport: String? = null
    private var serverHasWake = true
    private var reachable = true

    /** What the fake connector was asked. */
    private val connector = mutableListOf<String>()
    private var installed = listOf(ntfy)
    private var saved: String? = null
    private var soon = 0

    private val api = object : Wake.Api {
        override fun info(): Wake.Info? {
            if (!reachable) throw java.io.IOException("offline")
            server += "info"
            return if (serverHasWake) Wake.Info("BVapid", null, serverTransport) else null
        }

        override fun put(subscription: JSONObject) {
            if (!reachable) throw java.io.IOException("offline")
            server += "put ${subscription.getString("endpoint")} ${subscription.getJSONObject("keys").getString("p256dh")}"
            serverTransport = subscription.getString("transport")
        }

        override fun delete() {
            if (!reachable) throw java.io.IOException("offline")
            server += "delete"
            serverTransport = null
        }
    }

    private val fake = object : Wake.Distributors {
        override fun all(c: Context) = installed

        override fun saved(c: Context) = saved

        override fun save(c: Context, pkg: String) {
            connector += "save $pkg"
            saved = pkg
        }

        override fun register(c: Context, vapid: String?) {
            connector += "register $vapid"
        }

        override fun unregister(c: Context) {
            connector += "unregister"
            saved = null
        }

        override fun label(c: Context, pkg: String) = if (pkg == ntfy) "ntfy" else "Sunup"
    }

    @Before
    fun setUp() {
        Wake.api = { api }
        Wake.up = fake
        Wake.soon = { soon++ }
        switch(true)
        c.getSharedPreferences("ensydo-wake", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @After
    fun tearDown() {
        Wake.soon = BackgroundSync::runSoon
    }

    private fun switch(on: Boolean) {
        val set = if (on) setOf(DevSwitches.BackgroundSync.name) else emptySet()
        c.getSharedPreferences(DevStore.PREFS, Context.MODE_PRIVATE).edit().putStringSet(DevStore.ON, set).commit()
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun sync() = offMain { Wake.sync(c, account) }

    private fun state() = offMain { Wake.state(c) }

    /** The distributor's endpoint arrives, as UnifiedPushService passes it on. */
    private fun endpoint(url: String, key: String = "p256") = Wake.upEndpoint(c, url, key, "auth")

    @Test
    fun theOnlyDistributorIsRegisteredAndItsEndpointSentOnce() {
        assertTrue(sync())
        assertEquals(listOf("save $ntfy", "register BVapid"), connector)
        // Registering: nothing to send yet.
        assertEquals(listOf("info"), server)
        assertEquals("unifiedpush", state()!!.transport)
        assertFalse(state()!!.ready)
        endpoint("https://push.example/up/1")
        // A new endpoint starts a background run, which sends it.
        assertEquals(1, soon)
        sync()
        assertEquals(listOf("info", "info", "put https://push.example/up/1 p256"), server)
        assertTrue(state()!!.ready)
        // Unchanged: no request but the info, and no new registration with the distributor.
        sync()
        assertEquals("info", server.last())
        assertEquals(2, connector.size)
    }

    @Test
    fun aNewEndpointIsSentAgain() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        endpoint("https://push.example/up/2", key = "p256b")
        assertEquals(2, soon)
        // The same one again (the distributor repeats itself): no run.
        endpoint("https://push.example/up/2", key = "p256b")
        assertEquals(2, soon)
        sync()
        assertEquals("put https://push.example/up/2 p256b", server.last())
    }

    @Test
    fun aSubscriptionTheServerLostIsSentAgain() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        // A 404 or 410 from the push service: the server dropped it.
        serverTransport = null
        sync()
        assertEquals(listOf("info", "info", "put https://push.example/up/1 p256", "info", "put https://push.example/up/1 p256"), server)
    }

    @Test
    fun offLetsTheDistributorGoAndTheServerStopsWaking() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        offMain { Wake.choose(c, "off", account) }
        assertEquals("unregister", connector.last())
        assertEquals("delete", server.last())
        val s = state()!!
        assertEquals("off", s.choice)
        assertNull(s.transport)
        // Off and nothing left: syncing again asks nothing.
        server.clear()
        sync()
        assertEquals(listOf("info"), server)
    }

    @Test
    fun aPickedDistributorAmongSeveral() {
        installed = listOf(ntfy, sunup)
        sync()
        // Two and none picked: none used, Settings asks to pick.
        assertTrue(connector.isEmpty())
        assertNull(state()!!.transport)
        assertEquals(listOf("auto", ntfy, sunup, "off"), state()!!.options)
        offMain { Wake.choose(c, sunup, account) }
        // Saved once; asked again for an endpoint while it has none (the distributor keeps one registration).
        assertEquals(listOf("save $sunup", "register BVapid"), connector.distinct())
        assertEquals("Sunup", state()!!.distributor!!.name)
        // A distributor taken away: the choice gives nothing until another is picked.
        installed = listOf(ntfy)
        assertNull(state()!!.transport)
    }

    @Test
    fun theSwitchOffLetsGoOnceAndNothingAsksWhileItsOff() {
        offMain { Wake.switched(c) { account } }
        endpoint("https://push.example/up/1")
        sync()
        switch(false)
        offMain { Wake.switched(c) { account } }
        assertEquals("unregister", connector.last())
        assertEquals("delete", server.last())
        assertNull(state())
        // Not again while it stays off; nothing reaches the server at all.
        server.clear()
        offMain { Wake.switched(c) { account } }
        sync()
        assertTrue(server.isEmpty())
    }

    @Test
    fun theSwitchOffOfflineLetsGoAtTheNextSync() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        switch(false)
        reachable = false
        offMain { Wake.switched(c) { account } }
        reachable = true
        server.clear()
        sync()
        assertEquals(listOf("info", "delete"), server)
    }

    @Test
    fun loggingOutUnsubscribesAndTheNextAccountSendsAgain() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        offMain { Wake.unsubscribe(c, account) }
        assertEquals("delete", server.last())
        // The registration stays: the next account sends the same endpoint at once.
        val next = account.copy(userId = "u2", token = "token2")
        offMain { Wake.sync(c, next) }
        assertEquals("put https://push.example/up/1 p256", server.last())
    }

    @Test
    fun aLocalProfileOrAServerWithoutWakesAsksNothing() {
        offMain { Wake.sync(c, Session.local()) }
        assertTrue(server.isEmpty())
        serverHasWake = false
        assertTrue(sync())
        assertTrue(connector.isEmpty())
    }

    @Test
    fun offlineIsAFailureLeftForTheNextRun() {
        reachable = false
        assertFalse(sync())
    }

    @Test
    fun aWakeIsNotedAndStartsTheBackgroundSync() {
        Wake.received(c, "unifiedpush", null)
        assertEquals(1, soon)
        val last = state()!!.lastWake!!
        assertEquals("unifiedpush", last.transport)
        assertNull(last.urgency)
    }

    @Test
    fun aFailedRegistrationIsShownAndKeepsWhatTheServerHas() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        Wake.upFailed(c, "NETWORK")
        val s = state()!!
        assertEquals("NETWORK", s.error)
        assertFalse(s.ready)
        server.clear()
        sync()
        assertEquals(listOf("info"), server)
    }
}
