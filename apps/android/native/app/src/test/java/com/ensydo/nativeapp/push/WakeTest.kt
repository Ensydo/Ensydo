package com.ensydo.nativeapp.push

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.BackgroundSync
import com.ensydo.nativeapp.ui.DevState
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
    private var vapid = "BVapid"
    private var project: String? = null

    /** The fake Google: where this phone has FCM (`fcm`), its token, and what it was asked. */
    private var fcm = false
    private var token: String? = "t1"
    private val asked = mutableListOf<String>()
    private var offline = false
    private val google = object : Wake.Google {
        override fun available(c: Context, project: String?) = fcm && project == "ensydo"

        override fun token(c: Context, done: (String?) -> Unit) {
            asked += "token"
            done(token)
        }

        override fun forget(c: Context) {
            asked += "forget"
            if (offline) throw java.io.IOException("offline")
            token = "t2"
        }
    }

    /** What the fake connector was asked. */
    private val connector = mutableListOf<String>()
    private var installed = listOf(ntfy)
    private var saved: String? = null
    private var soon = 0
    private var now = 1_800_000_000_000L
    private val hour = 3_600_000L

    private val api = object : Wake.Api {
        override fun info(): Wake.Info? {
            if (!reachable) throw java.io.IOException("offline")
            server += "info"
            return if (serverHasWake) Wake.Info(vapid, project, serverTransport) else null
        }

        override fun put(subscription: JSONObject) {
            if (!reachable) throw java.io.IOException("offline")
            server += if (subscription.getString("transport") == "fcm") "put fcm ${subscription.getString("token")}" else "put ${subscription.getString("endpoint")} ${subscription.getJSONObject("keys").getString("p256dh")}"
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
        // (A view model of another test class may have left its own: with an app on screen no wake syncs.)
        com.ensydo.nativeapp.reminders.ReminderActions.live = null
        Wake.api = { api }
        Wake.up = fake
        Wake.google = google
        Wake.soon = { soon++ }
        Wake.session = { account }
        Wake.clock = { now }
        switch(true)
        c.getSharedPreferences("ensydo-wake", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @After
    fun tearDown() {
        Wake.soon = BackgroundSync::runSoon
        Wake.session = { com.ensydo.nativeapp.core.DeviceKeys(it).session() }
        Wake.clock = System::currentTimeMillis
        Wake.api = real.first
        Wake.up = real.second
        Wake.google = Fcm
    }

    /** Wake's own, as the app has them. */
    private val real = Wake.api to Wake.up

    /** What the distributor was asked to register. */
    private fun registrations() = connector.count { it.startsWith("register") }

    /** On: as on a phone where it was never touched (on for everyone); off: turned off in Developer. */
    private fun switch(on: Boolean) {
        val dev = c.getSharedPreferences(DevStore.PREFS, Context.MODE_PRIVATE).edit()
        if (on) dev.remove(DevStore.ON) else dev.putStringSet(DevStore.ON, DevState().with(DevSwitches.BackgroundSync, false).on)
        dev.commit()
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
    fun automaticIsFcmWhereItWorksAndItsTokenIsSentOnce() {
        fcm = true
        project = "ensydo"
        assertTrue(sync())
        assertEquals("put fcm t1", server.last())
        assertTrue("no distributor beside it", connector.isEmpty())
        val st = state()!!
        assertEquals("fcm", st.transport)
        assertTrue(st.ready)
        assertEquals(listOf("auto", "fcm", ntfy, "off"), st.options)
        server.clear()
        sync()
        assertEquals(listOf("info"), server)
        // Google changed it: a run sends the new one.
        val runs = soon
        Wake.fcmToken(c, "t9")
        assertEquals(runs + 1, soon)
        token = "t9"
        sync()
        assertEquals("put fcm t9", server.last())
    }

    @Test
    fun fcmIsNotOfferedWhereTheServerOrThePhoneHasNone() {
        fcm = true
        project = "another"
        sync()
        assertFalse(state()!!.fcmAvailable)
        assertEquals("unifiedpush", state()!!.transport)
        assertTrue(asked.isEmpty())
    }

    @Test
    fun fcmPickedWhereItNoLongerWorksIsAutomatics() {
        fcm = true
        project = "ensydo"
        sync()
        offMain { Wake.choose(c, "fcm", account) }
        fcm = false
        assertEquals(ntfy, state()!!.distributor!!.id)
    }

    @Test
    fun aDistributorPickedInsteadOfFcmTakesOver() {
        fcm = true
        project = "ensydo"
        sync()
        offMain { Wake.choose(c, ntfy, account) }
        assertEquals("register BVapid", connector.last())
        endpoint("https://push.example/up/1")
        sync()
        assertEquals("put https://push.example/up/1 p256", server.last())
        // And back: the distributor is let go.
        offMain { Wake.choose(c, "fcm", account) }
        assertEquals("unregister", connector.last())
        assertEquals("put fcm t1", server.last())
    }

    @Test
    fun aTokenTheServerDroppedOrOfAnAccountLoggedOutIsMadeInvalid() {
        fcm = true
        project = "ensydo"
        sync()
        // Google called it gone, and the server dropped it: a new one, not the same again.
        serverTransport = null
        sync()
        assertEquals("put fcm t2", server.last())
        asked.clear()
        offMain { Wake.unsubscribe(c, account) }
        offMain { Wake.loggedOut(c) }
        assertEquals(listOf("forget"), asked)
    }

    @Test
    fun aTokenLetGoOfflineIsMadeInvalidAtTheNextStart() {
        fcm = true
        project = "ensydo"
        sync()
        offline = true
        offMain { Wake.loggedOut(c) }
        asked.clear()
        // Still offline: the next account isn't given the old one's token.
        sync()
        assertEquals(listOf("forget"), asked)
        offline = false
        offMain { Wake.switched(c) { null } }
        asked.clear()
        offMain { Wake.switched(c) { null } }
        assertEquals(emptyList<String>(), asked)
        sync()
        assertEquals("put fcm t2", server.last())
    }

    @Test
    fun withoutATokenYetWhatTheServerHasStays() {
        fcm = true
        project = "ensydo"
        token = null
        assertTrue(sync())
        assertEquals(listOf("info"), server)
        assertFalse(state()!!.ready)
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
    fun aSubscriptionTheServerDroppedIsRegisteredAnewNotSentAgain() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        connector.clear()
        server.clear()
        // A 404 or 410 from the push service: the server dropped it. The same endpoint would
        // only be dropped again: the distributor is asked for a new one.
        serverTransport = null
        sync()
        assertEquals(listOf("unregister", "save $ntfy", "register BVapid"), connector)
        assertEquals(listOf("info"), server)
        endpoint("https://push.example/up/2", key = "p256b")
        sync()
        assertEquals("put https://push.example/up/2 p256b", server.last())
    }

    @Test
    fun anotherServersKeyDoesntGetTheOldEndpoint() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        server.clear()
        vapid = "BOther"
        sync()
        // Asked again for the new key; nothing sent until its endpoint comes.
        assertEquals("register BOther", connector.last())
        assertEquals(listOf("info"), server)
        assertFalse(state()!!.ready)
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
        // Saved and asked once: the sync after the pick doesn't ask again while the answer comes.
        assertEquals(listOf("save $sunup", "register BVapid"), connector)
        assertEquals("Sunup", state()!!.distributor!!.name)
        // A distributor taken away: Automatic's, as Settings shows it (the only one left).
        installed = listOf(ntfy)
        assertEquals(ntfy, state()!!.distributor!!.id)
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
    fun theCapacitorAppsRegistrationIsLeftAloneWhileTheSwitchIsOff() {
        // This app as its update: the connector still has the distributor that app registered with.
        switch(false)
        saved = sunup
        installed = listOf(ntfy, sunup)
        offMain { Wake.switched(c) { account } }
        sync()
        assertTrue(connector.isEmpty())
        assertEquals(sunup, saved)
        // Switched on, it's this app's: Automatic goes on with it, and off lets it go.
        switch(true)
        offMain { Wake.switched(c) { account } }
        assertEquals(listOf("register BVapid"), connector)
        switch(false)
        offMain { Wake.switched(c) { account } }
        assertEquals("unregister", connector.last())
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
    fun loggingOutUnsubscribesAndTheNextAccountRegistersAnew() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        offMain { Wake.unsubscribe(c, account) }
        assertEquals("delete", server.last())
        offMain { Wake.loggedOut(c) }
        // The registration goes: the old endpoint wakes nothing any more.
        assertEquals("unregister", connector.last())
        val next = account.copy(userId = "u2", token = "token2")
        Wake.session = { next }
        offMain { Wake.sync(c, next) }
        assertEquals(listOf("save $ntfy", "register BVapid"), connector.takeLast(2))
        endpoint("https://push.example/up/2", key = "p256b")
        offMain { Wake.sync(c, next) }
        assertEquals("put https://push.example/up/2 p256b", server.last())
    }

    @Test
    fun loggingOutOfflineStillEndsTheOldAccountsWakes() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        reachable = false
        offMain { Wake.unsubscribe(c, account) }
        offMain { Wake.loggedOut(c) }
        // The server kept the subscription, but its endpoint is gone: 404/410, and it drops it.
        assertEquals("unregister", connector.last())
    }

    /** A run that read the session before the log-out finished: its late sync asks nothing (security review). */
    @Test
    fun aLateSyncForALoggedOutSessionAsksNothing() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        offMain { Wake.unsubscribe(c, account) }
        offMain { Wake.loggedOut(c) }
        Wake.session = { null }
        server.clear()
        connector.clear()
        assertTrue(offMain { Wake.sync(c, account) })
        assertTrue(server.isEmpty())
        assertTrue(connector.isEmpty())
        // Nor once another account is signed in here.
        Wake.session = { account.copy(userId = "u2", token = "token2") }
        offMain { Wake.sync(c, account) }
        assertTrue(server.isEmpty())
        assertTrue(connector.isEmpty())
    }

    @Test
    fun unsubscribingWithNothingSentAsksNothing() {
        sync()
        server.clear()
        offMain { Wake.unsubscribe(c, account) }
        assertTrue(server.isEmpty())
    }

    @Test
    fun aWakeWhileTheAppIsOnScreenStartsNoRun() {
        com.ensydo.nativeapp.reminders.ReminderActions.live = object : com.ensydo.nativeapp.reminders.ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit

            override fun shown() = true
        }
        try {
            Wake.received(c, "unifiedpush", null)
            assertEquals(0, soon)
            assertEquals("unifiedpush", state()!!.lastWake!!.transport)
        } finally {
            com.ensydo.nativeapp.reminders.ReminderActions.live = null
        }
    }

    @Test
    fun onlyAMessageDecryptedWithThisRegistrationsKeysIsAWake() {
        val service = org.robolectric.Robolectric.buildService(UnifiedPushService::class.java).create().get()
        service.onMessage(org.unifiedpush.android.connector.data.PushMessage("{}".toByteArray(), false), "default")
        assertEquals(0, soon)
        service.onMessage(org.unifiedpush.android.connector.data.PushMessage("{\"t\":\"wake\"}".toByteArray(), true), "default")
        assertEquals(1, soon)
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

    @Test
    fun aRefusalIsNotAskedAgainByTheRunsItStartsOnlyAnHourOn() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        // Days later the distributor refuses (ACTION_REQUIRED, its own server down).
        now += 48 * hour
        Wake.upFailed(c, "ACTION_REQUIRED")
        // The server has a subscription from here: one run to keep it in step.
        assertEquals(2, soon)
        repeat(3) { sync() }
        assertEquals(1, registrations())
        assertEquals("ACTION_REQUIRED", state()!!.error)
        now += 61 * 60_000L
        sync()
        assertEquals(2, registrations())
        sync()
        assertEquals(2, registrations())
    }

    @Test
    fun unregisteredIsAskedAgainAnHourOnOrAtOnceOnTheUsersPick() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        now += 48 * hour
        // Ensydo taken out of the distributor, or the distributor reset or updated.
        Wake.upFailed(c, "UNREGISTERED")
        sync()
        assertEquals(1, registrations())
        assertEquals("UNREGISTERED", state()!!.error)
        offMain { Wake.choose(c, "auto", account) }
        assertEquals(2, registrations())
        assertNull(state()!!.error)
        // Refused again: an hour on, by itself.
        Wake.upFailed(c, "UNREGISTERED")
        sync()
        assertEquals(2, registrations())
        now += 61 * 60_000L
        sync()
        assertEquals(3, registrations())
    }

    @Test
    fun theSwitchFlippedAsksAgainAtOnce() {
        sync()
        Wake.upFailed(c, "NETWORK")
        switch(false)
        offMain { Wake.switched(c) { account } }
        switch(true)
        offMain { Wake.switched(c) { account } }
        assertEquals(2, registrations())
    }

    @Test
    fun aRefusalBeforeAnythingWasSentStartsNoRun() {
        sync()
        Wake.upFailed(c, "VAPID_REQUIRED")
        Wake.upFailed(c, "UNREGISTERED")
        assertEquals(0, soon)
    }

    @Test
    fun aLocalProfileOrSignedOutRegistersNothingAndShowsNothing() {
        val local = Session.local()
        Wake.session = { local }
        offMain { Wake.choose(c, ntfy, local) }
        offMain { Wake.switched(c) { local } }
        offMain { Wake.sync(c, local) }
        assertTrue(connector.isEmpty())
        assertTrue(server.isEmpty())
        assertNull(state())
        Wake.session = { null }
        offMain { Wake.choose(c, "auto", null) }
        assertTrue(connector.isEmpty())
        assertNull(state())
        // A registration from an account goes once only a local profile is left.
        Wake.session = { account }
        sync()
        assertEquals(1, registrations())
        offMain { Wake.sync(c, local) }
        assertEquals("unregister", connector.last())
    }

    /**
     * The whole round with the real background queue (no stubbed run): a refusal starts one run,
     * whose sync doesn't ask the distributor again, so nothing more is queued.
     */
    @Test
    fun aRefusalEndsAfterOneRunWithTheRealQueue() {
        androidx.work.testing.WorkManagerTestInitHelper.initializeTestWorkManager(c)
        Wake.soon = BackgroundSync::runSoon
        val queue = BackgroundSync.queue
        BackgroundSync.queue = java.util.concurrent.Executor { it.run() }
        BackgroundSync.session = { account }
        BackgroundSync.open = { _, _, _, _ ->
            object : BackgroundSync.Steps {
                override fun sync() = true

                override fun upload() = Unit

                override fun alarms(): String? = null

                override fun close() = Unit
            }
        }
        val wm = androidx.work.WorkManager.getInstance(c)
        fun waiting() = wm.getWorkInfosForUniqueWork(com.ensydo.nativeapp.reminders.SyncWork.NOW).get().filter { !it.state.isFinished }
        fun runAll(): Int {
            var runs = 0
            while (runs < 10) {
                val w = waiting().firstOrNull { it.state == androidx.work.WorkInfo.State.ENQUEUED } ?: break
                offMain { androidx.work.testing.WorkManagerTestInitHelper.getTestDriver(c)!!.setAllConstraintsMet(w.id) }
                runs++
            }
            return runs
        }
        try {
            sync()
            endpoint("https://push.example/up/1")
            // The run the endpoint started sends it.
            assertEquals(1, runAll())
            assertEquals("put https://push.example/up/1 p256", server.last())
            // The distributor refuses: one run, which asks it nothing, and nothing after it.
            now += 48 * hour
            Wake.upFailed(c, "ACTION_REQUIRED")
            assertEquals(1, runAll())
            assertTrue(waiting().isEmpty())
            assertEquals(1, registrations())
        } finally {
            BackgroundSync.queue = queue
            BackgroundSync.session = { com.ensydo.nativeapp.core.DeviceKeys(it).session() }
            BackgroundSync.open = realOpen
        }
    }

    private val realOpen = BackgroundSync.open

    @Test
    fun automaticKeepsItsDistributorWhenASecondIsInstalledAndTheRegistrationWentAway() {
        sync()
        endpoint("https://push.example/up/1")
        sync()
        // Another push app installed later; then a log-out lets the registration (and the saved one) go.
        installed = listOf(ntfy, sunup)
        offMain { Wake.loggedOut(c) }
        assertNull(saved)
        connector.clear()
        sync()
        // Automatic goes on with the one it had, not silently none.
        assertEquals(listOf("save $ntfy", "register BVapid"), connector)
        assertEquals(ntfy, state()!!.distributor!!.id)
    }
}
