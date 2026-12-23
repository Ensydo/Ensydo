package com.ensydo.app

import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ResolveInfo
import androidx.work.WorkInfo
import androidx.work.WorkManager
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.unifiedpush.android.connector.UnifiedPush

@RunWith(RobolectricTestRunner::class)
class PushTest : AppTest() {

    private val vapid = "B" + "A".repeat(86)

    /** The connector keeps its database in a singleton, which outlives Robolectric's app. */
    @Before
    fun forgetDistributor() {
        Push.upRegister = { _, _ -> asked++ }
        try {
            UnifiedPush.removeDistributor(c)
        } catch (_: Exception) {
            // nothing saved
        }
    }

    /** A UnifiedPush distributor app on the phone (its REGISTER receiver). */
    @After
    fun realConnector() {
        Push.upRegister = { c, vapid -> UnifiedPush.register(c, messageForDistributor = "Ensydo", vapid = vapid) }
    }

    private fun installDistributor(pkg: String) {
        val info = ResolveInfo().apply {
            activityInfo = ActivityInfo().apply {
                packageName = pkg
                name = "$pkg.RegisterBroadcastReceiver"
                exported = true
            }
        }
        shadowOf(c.packageManager).addResolveInfoForIntent(Intent("org.unifiedpush.android.distributor.REGISTER"), info)
    }

    private fun state(): JSONObject = Push.wake(c, vapid, null)

    @Test
    fun noPushServiceMeansNoTransport() {
        val s = state()
        assertTrue(s.isNull("transport"))
        assertEquals(0, s.getJSONArray("distributors").length())
        assertFalse(s.getBoolean("fcmAvailable"))
    }

    @Test
    fun noFcmWithoutTheServersFirebaseProject() {
        // Even the Play build: this test app has no google-services.json, and the server none.
        assertFalse(Push.wake(c, vapid, "some-project").getBoolean("fcmAvailable"))
    }

    @Test
    fun theOnlyDistributorIsUsed() {
        installDistributor("io.heckel.ntfy")
        val s = state()
        assertEquals("unifiedpush", s.getString("transport"))
        assertEquals("io.heckel.ntfy", s.getJSONObject("distributor").getString("id"))
        // Registered, no endpoint yet: nothing to send the server.
        assertFalse(s.has("endpoint"))
    }

    @Test
    fun theEndpointIsSentOnceItComes() {
        installDistributor("io.heckel.ntfy")
        state()
        Push.upEndpoint(c, "https://ntfy.sh/upABC", "BPkey", "authsecret")
        val s = Push.state(c)
        assertEquals("https://ntfy.sh/upABC", s.getString("endpoint"))
        assertEquals("BPkey", s.getJSONObject("keys").getString("p256dh"))
        assertEquals("authsecret", s.getJSONObject("keys").getString("auth"))
        // The app isn't in front: a background run sends it to the server.
        assertTrue(nowWork().isNotEmpty())
    }

    @Test
    fun severalDistributorsWaitForTheUsersPick() {
        installDistributor("io.heckel.ntfy")
        installDistributor("org.unifiedpush.distributor.nextpush")
        val s = state()
        assertEquals(s.toString(), 2, s.getJSONArray("distributors").length())
        assertTrue(s.toString(), s.isNull("transport"))
        Push.choose(c, "org.unifiedpush.distributor.nextpush")
        assertEquals("org.unifiedpush.distributor.nextpush", Push.state(c).getJSONObject("distributor").getString("id"))
    }

    @Test
    fun offMeansNone() {
        installDistributor("io.heckel.ntfy")
        Push.choose(c, "off")
        val s = state()
        assertTrue(s.isNull("transport"))
        assertEquals("off", s.getString("choice"))
    }

    @Test
    fun aFailedRegistrationShowsItsReason() {
        installDistributor("io.heckel.ntfy")
        state()
        Push.upEndpoint(c, "https://ntfy.sh/upABC", "BPkey", "authsecret")
        Push.upFailed(c, "ACTION_REQUIRED")
        val s = Push.state(c)
        assertFalse(s.has("endpoint"))
        assertEquals("ACTION_REQUIRED", s.getString("error"))
    }

    /**
     * A distributor that keeps refusing (ACTION_REQUIRED, or the user took Ensydo out of it) isn't
     * asked again by the run its refusal starts: before, each refusal started a run (or, in front,
     * the web's `wake` listener), whose syncWake registered again, refused again, without end.
     */
    @Test
    fun aRefusedRegistrationIsNotAskedAgainByTheRunItStarts() {
        installDistributor("io.heckel.ntfy")
        state()
        assertEquals(1, registrations())
        Push.upFailed(c, "ACTION_REQUIRED")
        // The background run the refusal started syncs and calls syncWake: no new registration.
        state()
        state()
        assertEquals(1, registrations())
        assertEquals("ACTION_REQUIRED", Push.state(c).getString("error"))
        // An hour on, a run tries once more (a refusal can pass: the distributor's network).
        Push.clock = { System.currentTimeMillis() + 61 * 60_000L }
        try {
            state()
            assertEquals(2, registrations())
            state()
            assertEquals(2, registrations())
        } finally {
            Push.clock = System::currentTimeMillis
        }
    }

    /**
     * UNREGISTERED (Ensydo taken out of the distributor, or the distributor reset or updated):
     * shown, not asked again by the run it starts, tried again an hour on so a reset doesn't end
     * instant updates for good, and at once when the user picks in Settings.
     */
    @Test
    fun anUnregisteredDistributorIsAskedAgainAnHourOnOrWhenTheUserPicks() {
        installDistributor("io.heckel.ntfy")
        state()
        Push.upEndpoint(c, "https://ntfy.sh/upABC", "BPkey", "authsecret")
        val day = 24 * 3_600_000L
        // A day after the ask, the distributor sends UNREGISTERED: the hour counts from now.
        Push.clock = { System.currentTimeMillis() + day }
        try {
            Push.upFailed(c, "UNREGISTERED")
            state()
            assertEquals(1, registrations())
            assertEquals("UNREGISTERED", Push.state(c).getString("error"))
            Push.clock = { System.currentTimeMillis() + day + 30 * 60_000L }
            state()
            assertEquals(1, registrations())
            Push.clock = { System.currentTimeMillis() + day + 61 * 60_000L }
            state()
            assertEquals(2, registrations())
        } finally {
            Push.clock = System::currentTimeMillis
        }
        // The user's pick in Settings asks again at once.
        Push.choose(c, "io.heckel.ntfy")
        assertEquals(3, registrations())
        assertFalse(Push.state(c).has("error"))
    }

    /** Registrations asked of a distributor so far. */
    private var asked = 0

    private fun registrations() = asked

    @Test
    fun aWakeStartsABackgroundRunAndIsRecorded() {
        Push.received(c, "fcm", "high")
        val w = Push.state(c).getJSONObject("lastWake")
        assertEquals("fcm", w.getString("transport"))
        assertEquals("high", w.getString("urgency"))
        assertTrue(nowWork().isNotEmpty())
    }

    private fun nowWork(): List<WorkInfo> =
        WorkManager.getInstance(c).getWorkInfosForUniqueWork("ensydo-now").get()
}
