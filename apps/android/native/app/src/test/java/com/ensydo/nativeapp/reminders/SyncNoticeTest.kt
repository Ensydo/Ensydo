package com.ensydo.nativeapp.reminders

import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.NetworkInfo
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.shadows.ShadowNetworkInfo

/** The notice that nothing synced for days, or that the session ended, with the app closed (the Capacitor app's WatchdogTest). */
// @feature:reminders.notifications
@RunWith(RobolectricTestRunner::class)
class SyncNoticeTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val alarms get() = shadowOf(c.getSystemService(AlarmManager::class.java)).scheduledAlarms.size
    private val now get() = System.currentTimeMillis()
    private val hour = 60 * 60_000L
    private val day = 24 * hour

    @Before
    fun setUp() {
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        offMain { SyncNotice.stop(c) }
    }

    private fun offMain(work: () -> Unit) {
        var out: Result<Unit>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        out!!.getOrThrow()
    }

    private fun told() = nm.activeNotifications.filter { it.tag == SyncNotice.TAG }.map { it.notification.extras.getCharSequence("android.text").toString() }

    private fun kept(key: String, at: Long) = SyncNotice.prefs(c).edit().putLong(key, at).commit()

    private fun check(online: Boolean = true) = offMain { SyncNotice.check(c, online) }

    /** Watched, with the last good sync [days] days ago. */
    private fun syncedAgo(days: Int) {
        offMain { SyncWork.schedule(c) }
        kept("syncedAt", now - days * day - hour)
    }

    @Test
    fun daysWithoutASyncAreToldOnceADay() {
        syncedAgo(3)
        check()
        assertEquals("a sync gets its chance first: the phone may be back online only now", emptyList<String>(), told())
        check()
        assertTrue(told().single(), told().single().contains("3 days"))

        nm.cancelAll()
        check()
        assertEquals(emptyList<String>(), told())
        kept("staleTold", now - day - hour)
        check()
        assertEquals(1, told().size)
    }

    // @feature:sync.status
    @Test
    fun whenASyncLastWorkedIsKeptUntilLogOut() {
        fun good(): Long? {
            var at: Long? = null
            offMain { at = SyncNotice.lastGood(c) }
            return at
        }
        offMain { SyncNotice.synced(c) }
        assertNull("nothing is kept without an account", good())
        offMain { SyncWork.schedule(c) }
        assertNull("watched, but none yet", good())
        offMain { SyncNotice.ran(c) }
        assertNull("one that failed isn't it", good())
        val before = now
        offMain { SyncNotice.synced(c) }
        assertTrue(good()!! >= before)
        // Every one, not only one in ten minutes.
        kept("goodAt", 5)
        offMain { SyncNotice.synced(c) }
        assertTrue(good()!! >= before)
        offMain { SyncNotice.stop(c) }
        assertNull(good())
    }

    @Test
    fun aSyncThatWorksTakesItBack() {
        syncedAgo(3)
        check()
        check()
        assertEquals(1, told().size)
        offMain { SyncNotice.synced(c) }
        assertEquals(emptyList<String>(), told())
        check()
        check()
        assertEquals(emptyList<String>(), told())
    }

    /** A server that can't be reached is nothing to tell, as in the Capacitor app; that the session ended stays told. */
    @Test
    fun aSyncThatRanAndFailedStartsTheDaysAnewButLeavesTheEndedSession() {
        syncedAgo(3)
        check()
        check()
        assertEquals(1, told().size)
        offMain { SyncNotice.ran(c) }
        assertEquals(emptyList<String>(), told())
        repeat(3) { check() }
        assertEquals(emptyList<String>(), told())

        offMain { SyncNotice.refused(c) }
        val out = told()
        assertEquals(1, out.size)
        offMain { SyncNotice.ran(c) }
        assertEquals(out, told())
        offMain { SyncNotice.synced(c) }
        assertEquals(emptyList<String>(), told())
    }

    @Test
    fun nothingIsToldOfflineOrWithinTwoDays() {
        syncedAgo(3)
        repeat(3) { check(online = false) }
        assertEquals(emptyList<String>(), told())
        // Tried once, then offline for days: the first look back online tries again first.
        check()
        kept("tried", now - 2 * day)
        check()
        assertEquals(emptyList<String>(), told())
        syncedAgo(1)
        repeat(3) { check() }
        assertEquals(emptyList<String>(), told())
    }

    @Test
    fun theFirstLookSetsAStuckJobAnew() {
        syncedAgo(3)
        val wm = WorkManager.getInstance(c)
        fun job() = wm.getWorkInfosForUniqueWork(SyncWork.NAME).get().single { !it.state.isFinished }.id
        val before = job()
        check()
        val renewed = job()
        assertFalse(before == renewed)
        check()
        assertEquals("once, not at each look", renewed, job())
    }

    @Test
    fun aRefusedSessionIsToldOnceAWeekUntilASyncWorks() {
        offMain { SyncWork.schedule(c) }
        offMain { SyncNotice.refused(c) }
        assertTrue(told().single().startsWith("Reminders of tasks already on this phone still come."))
        nm.cancelAll()
        offMain { SyncNotice.refused(c) }
        assertEquals(emptyList<String>(), told())
        // Days later: signed out says it already.
        kept("syncedAt", now - 3 * day)
        check()
        check()
        assertEquals(emptyList<String>(), told())
        kept("signedOut", now - 8 * day)
        offMain { SyncNotice.refused(c) }
        assertEquals(1, told().size)

        offMain { SyncNotice.synced(c) }
        offMain { SyncNotice.refused(c) }
        assertEquals(1, told().size)
        offMain { SyncNotice.synced(c) }
        assertEquals(emptyList<String>(), told())
    }

    @Test
    fun aRefusedSessionIsToldOnceNotificationsAreAllowed() {
        offMain { SyncWork.schedule(c) }
        shadowOf(nm).setNotificationsEnabled(false)
        offMain { SyncNotice.refused(c) }
        nm.cancelAll()
        shadowOf(nm).setNotificationsEnabled(true)
        offMain { SyncNotice.refused(c) }
        assertEquals(1, told().size)
    }

    @Test
    fun theAlarmLooksAndSetsTheNextOne() {
        syncedAgo(3)
        kept("tried", now - hour)
        // As when it goes off: the alarm is gone, its intent isn't.
        c.getSystemService(AlarmManager::class.java).cancel(AlarmReceiver.syncCheckSet(c)!!)
        assertEquals(0, alarms)
        network(validated = true)
        offMain { AlarmReceiver.handle(c, android.content.Intent(), AlarmReceiver.SYNC_CHECK) }
        assertEquals(1, told().size)
        assertEquals(1, alarms)
    }

    private fun network(validated: Boolean) {
        val cm = c.getSystemService(ConnectivityManager::class.java)
        val caps = ShadowNetworkCapabilities.newInstance()
        if (validated) shadowOf(caps).addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        shadowOf(cm).setNetworkCapabilities(cm.activeNetwork, caps)
    }

    @Test
    @Suppress("DEPRECATION")
    fun aNetworkWithoutInternetIsNoneAndABlockedOneCounts() {
        val cm = c.getSystemService(ConnectivityManager::class.java)
        network(validated = false)
        assertFalse(SyncNotice.online(c))
        network(validated = true)
        assertTrue(SyncNotice.online(c))
        fun without(state: NetworkInfo.DetailedState) {
            shadowOf(cm).setDefaultNetworkActive(false)
            shadowOf(cm).setActiveNetworkInfo(ShadowNetworkInfo.newInstance(state, ConnectivityManager.TYPE_MOBILE, 0, true, NetworkInfo.State.DISCONNECTED))
        }
        without(NetworkInfo.DetailedState.DISCONNECTED)
        assertNull(cm.activeNetwork)
        assertFalse(SyncNotice.online(c))
        without(NetworkInfo.DetailedState.BLOCKED)
        assertNull(cm.activeNetwork)
        assertTrue(SyncNotice.online(c))
    }

    @Test
    fun loggedOutNothingIsWatchedOrTold() {
        syncedAgo(3)
        check()
        check()
        offMain { SyncNotice.refused(c) }
        assertEquals(2, told().size)
        assertEquals(1, alarms)

        offMain { SyncWork.cancel(c) }
        assertEquals(emptyList<String>(), told())
        assertEquals(0, alarms)
        assertNull(AlarmReceiver.syncCheckSet(c))
        // A run that was under way ends after it.
        offMain { SyncNotice.synced(c) }
        offMain { SyncNotice.refused(c) }
        check()
        offMain { SyncNotice.ensure(c) }
        assertEquals(emptyList<String>(), told())
        assertEquals(0, alarms)
    }

    @Test
    fun theAlarmIsSetAgainAfterARestartAndNotPutOffByEachStart() {
        offMain { SyncWork.schedule(c) }
        val at = shadowOf(c.getSystemService(AlarmManager::class.java)).scheduledAlarms.single().triggerAtMs
        Thread.sleep(5)
        offMain { SyncWork.schedule(c) }
        assertEquals(at, shadowOf(c.getSystemService(AlarmManager::class.java)).scheduledAlarms.single().triggerAtMs)

        val set = AlarmReceiver.syncCheckSet(c)!!
        c.getSystemService(AlarmManager::class.java).cancel(set)
        set.cancel()
        offMain { AlarmReceiver.handle(c, android.content.Intent(), android.content.Intent.ACTION_BOOT_COMPLETED) }
        assertNotNull(AlarmReceiver.syncCheckSet(c))
    }

    @Test
    fun whatA401LooksLike() {
        assertTrue(BackgroundSync.refusedSession("HTTP 401"))
        assertTrue(BackgroundSync.refusedSession("HTTP 401 unauthenticated"))
        assertFalse(BackgroundSync.refusedSession("HTTP 503"))
        assertFalse(BackgroundSync.refusedSession(null))
        // crates/ensydo-server/src/http.rs
        assertTrue(BackgroundSync.refusedUnlock("unauthenticated"))
        assertTrue(BackgroundSync.refusedUnlock("http_401"))
        assertFalse(BackgroundSync.refusedUnlock("unreachable"))
    }
}
