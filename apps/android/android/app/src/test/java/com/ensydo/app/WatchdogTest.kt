package com.ensydo.app

import android.app.NotificationManager
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class WatchdogTest : AppTest() {

    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val now get() = System.currentTimeMillis()
    private val hour = 60 * 60 * 1000L
    private val day = 24 * hour

    private fun problems() = shadowOf(nm).allNotifications.filter { it.channelId == "problems" }

    private fun lastRun(at: Long) = Store.prefs(c).edit().putString("lastRun", JSONObject().put("at", at).toString()).apply()

    private fun renewed(at: Long) = Store.prefs(c).edit().putLong("workRenewed", at).apply()

    private fun loggedIn() = snapshot("today" to JSONArray(), "lists" to JSONArray())

    // stalled()

    @Test
    fun stalledWithoutAnyRun() {
        assertTrue(Watchdog.stalled(c))
    }

    @Test
    fun notStalledAfterARecentRun() {
        lastRun(now - hour)
        assertFalse(Watchdog.stalled(c))
    }

    @Test
    fun stalledAfterSixHoursWithoutARun() {
        lastRun(now - 7 * hour)
        assertTrue(Watchdog.stalled(c))
    }

    @Test
    fun stalledWhenTheLastRunLiesInTheFuture() {
        lastRun(now + 2 * hour)
        assertTrue(Watchdog.stalled(c))
    }

    @Test
    fun notStalledWhenRenewedRecently() {
        lastRun(now - 7 * hour)
        renewed(now - hour)
        assertFalse(Watchdog.stalled(c))
        // A renewal "in the future" (the clock went back) doesn't count.
        renewed(now + hour)
        assertTrue(Watchdog.stalled(c))
    }

    // check()

    @Test
    fun aStaleSnapshotIsToldOnceADay() {
        loggedIn()
        Store.prefs(c).edit().putLong("snapshotAt", now - 3 * day).apply()
        Watchdog.check(c)
        val n = problems().single()
        assertTrue(n.extras.getCharSequence("android.text").toString().contains("3"))

        nm.cancelAll()
        Watchdog.check(c)
        assertEquals(0, problems().size)

        // A day later it's told again.
        Store.prefs(c).edit().putLong("staleTold", now - day - hour).apply()
        Watchdog.check(c)
        assertEquals(1, problems().size)
    }

    @Test
    fun aFreshSnapshotTakesTheNoticeBack() {
        loggedIn()
        Store.prefs(c).edit().putLong("snapshotAt", now - 3 * day).apply()
        Watchdog.check(c)
        assertEquals(1, problems().size)
        loggedIn()
        assertEquals(0, problems().size)
        Watchdog.check(c)
        assertEquals(0, problems().size)
    }

    @Test
    fun nothingToldWhenLoggedOut() {
        Store.prefs(c).edit().putLong("snapshotAt", now - 3 * day).apply()
        Watchdog.check(c)
        assertEquals(0, problems().size)
    }

    @Test
    fun checkRenewsAStalledBackgroundRun() {
        Store.prefs(c).edit().putInt("workVersion", 99).putLong("workRenewed", 0).apply()
        Watchdog.check(c)
        assertNotEquals(0L, Store.prefs(c).getLong("workRenewed", 0))

        // Not stalled: left as it is.
        lastRun(now)
        renewed(1)
        Watchdog.check(c)
        assertEquals(1L, Store.prefs(c).getLong("workRenewed", 0))
    }

    // signedOut()

    @Test
    fun signedOutIsToldOnceUntilASyncWorks() {
        Watchdog.signedOut(c, true)
        assertEquals(1, problems().size)
        nm.cancelAll()
        Watchdog.signedOut(c, true)
        assertEquals(0, problems().size)

        Watchdog.signedOut(c, false)
        Watchdog.signedOut(c, true)
        assertEquals(1, problems().size)
        Watchdog.signedOut(c, false)
        assertEquals(0, problems().size)
    }

    @Test
    fun loggingOutCancelsTheNotices() {
        Watchdog.signedOut(c, true)
        Store.clear(c)
        assertEquals(0, problems().size)
    }
}
