package com.ensydo.nativeapp.reminders

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.BackoffPolicy
import androidx.work.ListenableWorker
import androidx.work.NetworkType
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.shared.Alarms
import com.ensydo.shared.Vault
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Sync in the background (a1jkqT0O, step 1): one periodic job, kept across starts, that syncs
 * an account (never a local profile), tries a failed sync again with a backoff, and sets the
 * alarms again from what the sync brought.
 */
@RunWith(RobolectricTestRunner::class)
class BackgroundSyncTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val now get() = System.currentTimeMillis() / 60_000L * 60_000L
    private val hour = 3_600_000L
    private val account = Session("https://sync.example", "a@example.com", "u1", "token")

    /** What the fake core was asked, in order. */
    private val asked = mutableListOf<String>()
    private var synced = true
    private var alarmsAfter: String? = null

    private inner class FakeSteps : BackgroundSync.Steps {
        override fun sync(): Boolean = synced.also { asked += "sync" }

        override fun upload() {
            asked += "upload"
        }

        override fun alarms(): String? = alarmsAfter.also { asked += "alarms" }

        override fun close() {
            asked += "close"
        }
    }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        BackgroundSync.session = { account }
        BackgroundSync.open = { _, _, _, _ -> FakeSteps().also { asked += "open" } }
        switch(true)
        offMain {
            Notices.clear(c)
            AlarmBook.prefs(c).edit().putLong("since", now - hour).putString("sinceLocal", Alarms.wallClock(now - hour)).commit()
        }
    }

    @After
    fun tearDown() {
        BackgroundSync.session = { com.ensydo.nativeapp.core.DeviceKeys(it).session() }
        ReminderActions.live = null
        ReminderActions.appWaiting.set(0)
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

    private fun work() = offMain { TestListenableWorkerBuilder<SyncWork>(c).build().startWork().get() }

    private fun jobs() = WorkManager.getInstance(c).getWorkInfosForUniqueWork(SyncWork.NAME).get()

    private fun alarms(vararg at: Long) = JSONObject().put("screen", "alarms").put(
        "reminders",
        JSONArray(at.map { JSONObject().put("id", "t1").put("at", it).put("source", "start").put("occ", "2026-12-23").put("local", Alarms.wallClock(it)).put("subject", JSONObject().put("title", "t1").put("habit", false).put("listName", "").put("inbox", true)) }),
    ).put("nudges", JSONArray()).toString()

    @Test
    fun theJobIsOneAndKeptAcrossStarts() {
        offMain { SyncWork.schedule(c) }
        val first = jobs().single()
        // The next start sets it again: the one there stays, its timing too.
        offMain { SyncWork.schedule(c) }
        val again = jobs().single()
        assertEquals(first.id, again.id)
        assertEquals(WorkInfo.State.ENQUEUED, again.state)
        assertEquals(TimeUnit.MINUTES.toMillis(15), again.periodicityInfo?.repeatIntervalMillis)
        // No wake-up without a network.
        assertEquals(NetworkType.CONNECTED, again.constraints.requiredNetworkType)
        // The switch off takes it away.
        offMain { SyncWork.cancel(c) }
        assertTrue(jobs().all { it.state == WorkInfo.State.CANCELLED })
    }

    @Test
    fun aFailedSyncIsTriedAgainWithABackoff() {
        synced = false
        assertEquals(ListenableWorker.Result.retry(), work())
        assertEquals(listOf("open", "sync", "close"), asked)
        val spec = SyncWork.request().workSpec
        assertEquals(BackoffPolicy.EXPONENTIAL, spec.backoffPolicy)
        assertEquals(TimeUnit.SECONDS.toMillis(SyncWork.BACKOFF_S), spec.backoffDelayDuration)
    }

    @Test
    fun aCoreThatDoesntOpenIsTriedAgain() {
        BackgroundSync.open = { _, _, _, _ -> null }
        assertEquals(ListenableWorker.Result.retry(), work())
    }

    @Test
    fun aLocalProfileIsLeftAlone() {
        BackgroundSync.session = { account.copy(local = true) }
        assertEquals(ListenableWorker.Result.success(), work())
        assertTrue(asked.isEmpty())
    }

    @Test
    fun signedOutOrTheSwitchOffDoNothing() {
        BackgroundSync.session = { null }
        assertEquals(ListenableWorker.Result.success(), work())
        BackgroundSync.session = { account }
        switch(false)
        assertEquals(ListenableWorker.Result.success(), work())
        assertTrue(asked.isEmpty())
    }

    @Test
    fun theAlarmsAreSetAgainAfterAPullThatChangedAReminder() {
        // Before: the reminder at 2 h; the pull moved it to 1 h.
        offMain { AlarmBook.save(c, alarms(now + 2 * hour)) }
        offMain { Notices.arm(c) }
        assertEquals(now + 2 * hour, AlarmBook.prefs(c).getLong("nextAlarm", 0))
        alarmsAfter = alarms(now + hour)
        assertEquals(BackgroundSync.Outcome.Synced, offMain { BackgroundSync.run(c) { false } })
        // Synced, the schedule sent after it, then the alarms read and armed.
        assertEquals(listOf("open", "sync", "upload", "alarms", "close"), asked)
        assertEquals(now + hour, AlarmBook.prefs(c).getLong("nextAlarm", 0))
    }

    @Test
    fun theAppsOpenCoreSyncsItself() {
        var syncs = 0
        ReminderActions.live = object : ReminderActions.Live {
            override fun reminder(event: JSONObject) = Unit

            override fun sync() {
                syncs++
            }
        }
        assertEquals(BackgroundSync.Outcome.Live, offMain { BackgroundSync.run(c) { false } })
        assertEquals(1, syncs)
        assertTrue(asked.isEmpty())
    }

    @Test
    fun theAppOpeningCutsTheRunShort() {
        ReminderActions.appWaiting.incrementAndGet()
        assertEquals(ListenableWorker.Result.success(), work())
        assertTrue(asked.isEmpty())
        // Stopped mid-sync (the app opening, or WorkManager): not a failure to retry.
        ReminderActions.appWaiting.set(0)
        synced = false
        assertEquals(BackgroundSync.Outcome.Skipped, offMain { BackgroundSync.run(c) { "sync" in asked } })
        assertEquals(listOf("open", "sync", "close"), asked)
    }
}
