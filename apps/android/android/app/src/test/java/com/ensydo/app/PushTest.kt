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
        try {
            UnifiedPush.removeDistributor(c)
        } catch (_: Exception) {
            // nothing saved
        }
    }

    /** A UnifiedPush distributor app on the phone (its REGISTER receiver). */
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
