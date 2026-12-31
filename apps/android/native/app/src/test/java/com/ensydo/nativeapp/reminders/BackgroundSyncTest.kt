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
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.StoreClosed
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.assertFalse
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.shared.Alarms
import com.ensydo.shared.Vault
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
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
import org.robolectric.shadows.ShadowLog

/**
 * Sync in the background (a1jkqT0O, step 1): one periodic job, kept across starts, that syncs
 * an account (never a local profile), tries a failed sync again with a backoff, and sets the
 * alarms again from what the sync brought.
 */
@RunWith(RobolectricTestRunner::class)
class BackgroundSyncTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    /** Taken once: read anew, the minute can turn between setting an alarm and expecting it. */
    private val now = System.currentTimeMillis() / 60_000L * 60_000L
    private val hour = 3_600_000L
    private val account = Session("https://sync.example", "a@example.com", "u1", "token")

    /** What the fake core was asked, in order. */
    private val asked = mutableListOf<String>()
    private var synced = true
    private var refusedBy401 = false
    private var overBy401 = false
    private var ranToItsEnd = false
    private var alarmsAfter: String? = null
    private var glanceAfter: String? = null
    private var invitationsAfter: Set<String>? = null

    /** What happens while the run asks for the invitations. */
    private var atInvitations: () -> Unit = {}

    /** The sessions whose wake subscription a run kept up. */
    private val wakes = mutableListOf<String>()

    private inner class FakeSteps : BackgroundSync.Steps {
        override fun sync(): Boolean = synced.also { asked += "sync" }

        override val refused get() = refusedBy401

        override val over get() = overBy401

        override val ended get() = ranToItsEnd

        override fun keys() {
            asked += "keys"
        }

        override fun upload() {
            asked += "upload"
        }

        override fun alarms(): String? = alarmsAfter.also { asked += "alarms" }

        override fun glance(): String? = glanceAfter

        override fun invitations(): Set<String>? {
            atInvitations()
            return invitationsAfter
        }

        override fun close() {
            asked += "close"
        }
    }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        // One an earlier class left behind would say the app is on screen: a wake then does nothing.
        ReminderActions.live = null
        BackgroundSync.session = { account }
        BackgroundSync.open = { _, _, _, _ -> FakeSteps().also { asked += "open" } }
        BackgroundSync.wake = { _, s -> wakes += s.userId }
        BackgroundSync.queue = java.util.concurrent.Executor { it.run() }
        switch(true)
        offMain {
            Notices.clear(c)
            AlarmBook.prefs(c).edit().putLong("since", now - hour).putString("sinceLocal", Alarms.wallClock(now - hour)).commit()
        }
    }

    @After
    fun tearDown() {
        BackgroundSync.session = { com.ensydo.nativeapp.core.DeviceKeys(it).session() }
        BackgroundSync.wake = { c, s -> com.ensydo.nativeapp.push.Wake.sync(c, s) }
        BackgroundSync.queue = java.util.concurrent.Executors.newSingleThreadExecutor()
        BackgroundSync.open = { c, s, d, stop -> realOpen(c, s, d, stop) }
        GlanceBook.signedIn = { com.ensydo.nativeapp.core.DeviceKeys(it).session()?.userId }
        ReminderActions.live = null
        ReminderActions.appWaiting.set(0)
        ReminderActions.actionWaiting.set(0)
    }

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

    private val realOpen = BackgroundSync.open

    /** The wakes' one-off runs in each state. */
    private fun nowRuns() = WorkManager.getInstance(c).getWorkInfosForUniqueWork(SyncWork.NOW).get().groupingBy { it.state }.eachCount()

    /** Runs the wake's run that waits, through WorkManager (as Android would once there's a network), to its end. */
    private fun runWaiting() {
        val wm = WorkManager.getInstance(c)
        val id = wm.getWorkInfosForUniqueWork(SyncWork.NOW).get().single { it.state == WorkInfo.State.ENQUEUED }.id
        offMain { WorkManagerTestInitHelper.getTestDriver(c)!!.setAllConstraintsMet(id) }
        val end = System.nanoTime() + 10_000_000_000L
        while (wm.getWorkInfoById(id).get()?.state?.isFinished != true) {
            check(System.nanoTime() < end) { "the run didn't end" }
            Thread.sleep(10)
        }
    }

    private fun work() = offMain { TestListenableWorkerBuilder<SyncWork>(c).build().startWork().get() }

    private fun jobs() = WorkManager.getInstance(c).getWorkInfosForUniqueWork(SyncWork.NAME).get()

    private fun alarms(vararg at: Long) = JSONObject().put("screen", "alarms").put(
        "reminders",
        JSONArray(at.map { JSONObject().put("id", "t1").put("at", it).put("source", "start").put("occ", "2026-12-23").put("local", Alarms.wallClock(it)).put("subject", JSONObject().put("title", "t1").put("habit", false).put("listName", "").put("inbox", true)) }),
    ).put("nudges", JSONArray()).toString()

    // @feature:reminders.device-health
    @Test
    fun theLastRunIsKeptForSettings() {
        fun runs() = offMain { Health.read(c) }.background
        offMain { SyncNotice.stop(c) }
        work()
        assertEquals("not set: nothing is said", null, runs())
        offMain { SyncWork.schedule(c) }
        assertEquals(BackgroundRuns(null), runs())
        val before = System.currentTimeMillis()
        work()
        assertEquals(BackgroundSync.Outcome.Synced, runs()!!.last!!.second)
        assertTrue(runs()!!.last!!.first in before..System.currentTimeMillis())
        synced = false
        work()
        assertEquals(BackgroundSync.Outcome.Failed, runs()!!.last!!.second)
        offMain { SyncWork.cancel(c) }
        assertEquals(null, runs())
    }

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

    // The Today widget shows what the sync brought, with the app closed.
    // @feature:capture.today-widget
    @Test
    fun theSyncKeepsTodaysTasksForTheWidget() {
        GlanceBook.signedIn = { account.userId }
        glanceAfter = """{"screen":"glance","tasks":[{"id":"t1","title":"Post","priority":0,"occ":""}],"days":[{"date":"2026-12-23","rows":[{"due":null,"late":false}]}],"timeFormat":"24"}"""
        work()
        assertEquals(listOf("t1"), offMain { GlanceBook.load(c) }!!.on("2026-12-23").map { it.id })
    }

    // A run that failed is one that ran (the server away for days is nothing to tell); one that hangs or is cut short isn't.
    @Test
    fun aRunThatFailedCountsAsRunAndOneCutShortDoesNot() {
        offMain { SyncWork.schedule(c) }
        fun syncedAt() = SyncNotice.prefs(c).getLong("syncedAt", 0)
        SyncNotice.prefs(c).edit().putLong("syncedAt", 1).commit()
        synced = false
        work()
        assertEquals(1, syncedAt())
        ranToItsEnd = true
        work()
        assertTrue(syncedAt() > 1)
    }

    // The app lets go of the account at its next start, also offline; a sync that works after all takes it back.
    // @feature:account.login
    @Test
    fun aSessionTheServerEndedIsNotedForTheNextStart() {
        val keys = com.ensydo.nativeapp.core.DeviceKeys(c)
        offMain { keys.save(account) }
        BackgroundSync.session = { com.ensydo.nativeapp.core.DeviceKeys(it).session() }
        synced = false
        refusedBy401 = true
        work()
        assertEquals(account, offMain { keys.session() })
        overBy401 = true
        work()
        assertEquals(account.copy(ended = true), offMain { keys.session() })
        synced = true
        work()
        assertEquals(account, offMain { keys.session() })
        offMain { keys.forget() }
    }

    @Test
    fun onlyTheServersOwnWordsEndASession() {
        assertTrue(BackgroundSync.endedSession("HTTP 401 unauthenticated"))
        for (e in listOf(null, "HTTP 401", "HTTP 401 invalid_credentials", "HTTP 403 unauthenticated", "HTTP 500", "offline")) assertEquals(e, false, BackgroundSync.endedSession(e))
    }

    // Set only for an account (sN06fpU9): not signed out, not a local profile, not while the start reads.
    // @feature:reminders.push-choice
    @Test
    fun theJobIsSetOnlyWhileAnAccountIsSignedIn() {
        assertEquals(null, SyncWork.wanted(com.ensydo.nativeapp.Phase.Starting, account))
        assertEquals(true, SyncWork.wanted(com.ensydo.nativeapp.Phase.Ready, account))
        assertEquals(false, SyncWork.wanted(com.ensydo.nativeapp.Phase.Ready, account.copy(local = true)))
        assertEquals(false, SyncWork.wanted(com.ensydo.nativeapp.Phase.SignedOut, null))
        offMain { SyncWork.follow(c, true) }
        assertEquals(WorkInfo.State.ENQUEUED, jobs().single().state)
        offMain { SyncWork.follow(c, false) }
        assertTrue(jobs().all { it.state == WorkInfo.State.CANCELLED })
    }

    /**
     * A profile on this phone moved into an account (Start syncing, a1jkqT0O): no job while it's a
     * local profile, while it leaves its store or between the leave and the log-in (the leave's
     * signedOutHere, which the app joins before the log-in, takes away nothing there is); set once
     * the account is signed in, while the question about its tasks is still open, and kept, the
     * same job, once they're in.
     */
    // @feature:sync.start
    @Test
    fun aProfileMovedIntoAnAccountGetsTheJobOnceSignedIn() {
        val profile = Session("", "", "profile-1", "", local = true)
        val counts = com.ensydo.nativeapp.core.LocalCounts(3, emptyList(), 0, 0)
        val seen = mutableListOf<List<WorkInfo.State>>()
        fun job() = jobs().map { it.state }
        val move = kotlinx.coroutines.flow.flow {
            emit(UiState(phase = Phase.Starting))
            seen += job()
            emit(UiState(phase = Phase.Ready, session = profile, spaceId = profile.userId))
            seen += job()
            // Start syncing: packed, leaving the store.
            emit(UiState(phase = Phase.Ready, session = profile, spaceId = profile.userId, localMoveBusy = true))
            seen += job()
            // Left (LocalMove.Host.left: forgetHere, joined).
            emit(UiState(phase = Phase.SignedOut, localMoving = true, localMoveBusy = true))
            AppViewModel.signedOutHere(c as android.app.Application, c.getSharedPreferences("forget-test", 0)) {}
            seen += job()
            // Signed in; the question about its tasks is on screen.
            emit(UiState(phase = Phase.Ready, session = account, spaceId = account.userId, localTasks = com.ensydo.nativeapp.core.LocalTasksAsk(counts)))
            seen += job()
            // Added: the move is over.
            emit(UiState(phase = Phase.Ready, session = account, spaceId = account.userId))
            seen += job()
        }
        offMain { kotlinx.coroutines.runBlocking { SyncWork.follow(c, true, move, kotlinx.coroutines.Dispatchers.Unconfined) } }
        val none = emptyList<WorkInfo.State>()
        assertEquals(listOf(none, none, none, none, listOf(WorkInfo.State.ENQUEUED), listOf(WorkInfo.State.ENQUEUED)), seen)
        val id = jobs().single().id
        // The next start (the account's, the move over) keeps that job.
        offMain { kotlinx.coroutines.runBlocking { SyncWork.follow(c, true, kotlinx.coroutines.flow.flowOf(UiState(phase = Phase.Ready, session = account))) } }
        assertEquals(id, jobs().single { it.state == WorkInfo.State.ENQUEUED }.id)
    }

    /**
     * A background run while a Start syncing's move is kept (a1jkqT0O) never opens the store over
     * the profile's tasks: not as the local profile (its store may be the one the move cleared),
     * not between the leave and the log-in (no session). Signed in to the account before the tasks
     * are in, it syncs the account's own store, and the move, the tasks' only copy, stays as it
     * was: only the app's LocalMove writes or deletes it.
     */
    // @feature:sync.start
    @Test
    fun aRunDuringAMoveNeverOpensTheProfilesStoreNorTouchesTheMove() {
        val keys = com.ensydo.nativeapp.core.DeviceKeys(c)
        val moves = com.ensydo.nativeapp.core.LocalMoves(keys.localMoveFile)
        val counts = com.ensydo.nativeapp.core.LocalCounts(3, emptyList(), 0, 0)
        offMain { moves.write(com.ensydo.nativeapp.core.PendingMove("{}", counts, "profile-1", added = false)) }
        val kept = keys.localMoveFile.readBytes()
        BackgroundSync.session = { Session("", "", "profile-1", "", local = true) }
        assertEquals(ListenableWorker.Result.success(), work())
        BackgroundSync.session = { null }
        assertEquals(ListenableWorker.Result.success(), work())
        assertTrue(asked.isEmpty())
        BackgroundSync.session = { account }
        assertEquals(ListenableWorker.Result.success(), work())
        assertEquals(listOf("open", "sync", "keys", "upload", "alarms", "close"), asked)
        assertTrue(kept.contentEquals(keys.localMoveFile.readBytes()))
        assertEquals(false, offMain { moves.read() }!!.added)
        offMain { moves.delete() }
    }

    // Logging out takes the job and a wake's waiting run away: nothing runs for an account that's gone.
    // @feature:account.logout
    @Test
    fun logOutTakesTheJobAway() {
        offMain { SyncWork.schedule(c) }
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        assertEquals(WorkInfo.State.ENQUEUED, jobs().single().state)
        offMain { com.ensydo.nativeapp.AppViewModel.signedOutHere(c as android.app.Application, c.getSharedPreferences("forget-test", 0)) {} }
        assertTrue(jobs().all { it.state == WorkInfo.State.CANCELLED })
        assertTrue(WorkManager.getInstance(c).getWorkInfosForUniqueWork(SyncWork.NOW).get().all { it.state.isFinished })
    }

    // @feature:reminders.push-choice
    @Test
    fun aWakeStartsTheBackgroundSyncAtOnce() {
        // As UnifiedPushService passes a wake on: only the work is enqueued on its thread.
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        val now = WorkManager.getInstance(c).getWorkInfosForUniqueWork(SyncWork.NOW).get().single()
        assertEquals(WorkInfo.State.ENQUEUED, now.state)
        assertEquals(null, now.periodicityInfo)
        assertEquals(NetworkType.CONNECTED, now.constraints.requiredNetworkType)
        // More wakes while one waits: nothing more queued (it hasn't started: it'll see them).
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        assertEquals(mapOf(WorkInfo.State.ENQUEUED to 1), nowRuns())
        // The run it starts, through WorkManager: syncs, sets the alarms, keeps the wake subscription up.
        runWaiting()
        assertEquals(listOf("open", "sync", "keys", "upload", "alarms", "close"), asked)
        assertEquals(listOf("u1"), wakes)
        assertEquals(mapOf(WorkInfo.State.SUCCEEDED to 1), nowRuns())
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        // The switch off takes the waiting one away too.
        offMain { SyncWork.cancel(c) }
        assertTrue(WorkManager.getInstance(c).getWorkInfosForUniqueWork(SyncWork.NOW).get().all { it.state.isFinished })
    }

    // @feature:reminders.push-choice
    @Test
    fun wakesDuringARunQueueOneMoreAfterItNeverMore() {
        // The run on a thread of its own, as on a phone: the wakes come while WorkManager has it running.
        WorkManagerTestInitHelper.initializeTestWorkManager(c, androidx.work.Configuration.Builder().setExecutor(java.util.concurrent.Executors.newSingleThreadExecutor()).build())
        var during = 2
        BackgroundSync.open = { _, _, _, _ ->
            object : BackgroundSync.Steps by FakeSteps() {
                override fun sync(): Boolean {
                    // Wakes while it runs: it may have missed what they're for.
                    repeat(during) { com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null) }
                    during = 0
                    asked += "sync"
                    return true
                }
            }
        }
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        runWaiting()
        // One more after it, none blocked behind that one.
        assertEquals(mapOf(WorkInfo.State.SUCCEEDED to 1, WorkInfo.State.ENQUEUED to 1), nowRuns())
        runWaiting()
        assertEquals(2, asked.count { it == "sync" })
        assertEquals(mapOf(WorkInfo.State.SUCCEEDED to 2), nowRuns())
    }

    // @feature:reminders.push-choice
    @Test
    fun aWakesRunThatFailedIsNotRetriedAndHoldsUpNoLaterWake() {
        synced = false
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        runWaiting()
        assertEquals(listOf("open", "sync", "close"), asked)
        // Done, not waiting out a backoff (the periodic job tries again).
        assertEquals(mapOf(WorkInfo.State.SUCCEEDED to 1), nowRuns())
        // The next wake runs at once, not behind it.
        synced = true
        com.ensydo.nativeapp.push.Wake.received(c, "unifiedpush", null)
        assertEquals(0, nowRuns()[WorkInfo.State.BLOCKED] ?: 0)
        runWaiting()
        assertEquals(listOf("open", "sync", "close", "open", "sync", "keys", "upload", "alarms", "close"), asked)
    }

    // @feature:reminders.push-choice
    @Test
    fun theWakeSubscriptionIsKeptUpByEveryRunButNotForALocalProfileOrTheAppsStart() {
        synced = false
        work()
        assertEquals(listOf("u1"), wakes)
        BackgroundSync.session = { account.copy(local = true) }
        work()
        assertEquals(listOf("u1"), wakes)
        // The app opening keeps it up itself, after its first sync.
        BackgroundSync.session = { account }
        ReminderActions.appWaiting.set(1)
        work()
        assertEquals(listOf("u1"), wakes)
    }

    // @feature:reminders.notifications
    @Test
    fun aRunTheServerRefusedSaysThatThePhoneIsSignedOutUntilOneWorks() {
        fun told() = c.getSystemService(android.app.NotificationManager::class.java).activeNotifications.count { it.tag == SyncNotice.TAG }
        offMain { SyncWork.schedule(c) }
        synced = false
        offMain { BackgroundSync.run(c) { false } }
        assertEquals("the server only didn't answer", 0, told())
        refusedBy401 = true
        offMain { BackgroundSync.run(c) { false } }
        assertEquals(1, told())
        synced = true
        offMain { BackgroundSync.run(c) { false } }
        assertEquals(0, told())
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
        assertEquals(listOf("open", "sync", "keys", "upload", "alarms", "close"), asked)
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

    // The lists' new keys come before the schedule, the alarms and the news, which then have what they brought.
    // @feature:share.live
    @Test
    fun theAppOpeningWhileTheKeysAreTakenEndsTheRun() {
        assertEquals(BackgroundSync.Outcome.Skipped, offMain { BackgroundSync.run(c) { "keys" in asked } })
        assertEquals(listOf("open", "sync", "keys", "close"), asked)
    }

    // @feature:share.live
    @Test
    fun anAnswerThatTheKeysWereTakenReachesTheRun() {
        val notes = ReminderActions.Notes(System.nanoTime() + 5_000_000_000L)
        // Another flow's end isn't it. The JSON is the core's (features/sharing `the_end_of_taking_keys_as_the_apps_read_it`).
        notes.onSharing("""{"effect":"sharing","op":"done","call":{"call":"refresh"},"result":{"outcome":"refreshed"}}""")
        notes.onSharing("""{"effect":"sharing","op":"done","call":{"call":"takeKeys"},"result":{"outcome":"keysTaken","lists":1}}""")
        val end = notes.await(1_000) { BackgroundSync.keysResult(it) }
        assertEquals(1, end?.getInt("lists"))
    }

    // @feature:share.invitation-notices
    @Test
    fun anInvitationThatCameWhileTheAppWasClosedIsTold() {
        val nm = c.getSystemService(android.app.NotificationManager::class.java)
        invitationsAfter = setOf("l1")
        offMain { BackgroundSync.run(c) { false } }
        assertEquals(listOf(InvitationNotices.TAG), nm.activeNotifications.filterNot { NoticeGroup.isSummary(it.notification) }.map { it.tag })
        // The server didn't answer: it stays.
        invitationsAfter = null
        offMain { BackgroundSync.run(c) { false } }
        assertEquals(1, nm.activeNotifications.count { it.tag == InvitationNotices.TAG })
        // Answered on another device: it goes.
        invitationsAfter = emptySet()
        offMain { BackgroundSync.run(c) { false } }
        assertEquals(0, nm.activeNotifications.size)
    }

    private fun nextAlarm() = AlarmBook.prefs(c).getLong("nextAlarm", 0)

    private fun invitationsTold() = c.getSystemService(android.app.NotificationManager::class.java)
        .activeNotifications.count { it.tag == InvitationNotices.TAG }

    // @feature:share.invitation-notices
    @Test
    fun askingForTheInvitationsHoldsUpNoReminderAndFailsNoRun() {
        alarmsAfter = alarms(now + hour)
        var armedBefore = 0L
        atInvitations = {
            armedBefore = nextAlarm()
            error("the core went away")
        }
        assertEquals(ListenableWorker.Result.success(), work())
        assertEquals("the alarms are set before it asks", now + hour, armedBefore)
        assertEquals(now + hour, nextAlarm())
        assertEquals(0, invitationsTold())
        assertEquals("the store is closed all the same", "close", asked.last())
        assertFalse(ReminderActions.gate.isLocked)
        // The next run tells it.
        atInvitations = {}
        invitationsAfter = setOf("l1")
        work()
        assertEquals(1, invitationsTold())
    }

    // The app opening first: it asks for them itself. The alarms the pull brought are set still.
    // @feature:share.invitation-notices
    @Test
    fun theAppOpeningBeforeTheInvitationsLeavesThemToIt() {
        alarmsAfter = alarms(now + hour)
        invitationsAfter = setOf("l1")
        var askedForThem = false
        atInvitations = { askedForThem = true }
        BackgroundSync.open = { _, _, _, _ ->
            val steps = FakeSteps()
            object : BackgroundSync.Steps by steps {
                override fun alarms() = steps.alarms().also { ReminderActions.appWaiting.incrementAndGet() }
            }
        }
        offMain { BackgroundSync.run(c) { false } }
        assertFalse(askedForThem)
        assertEquals(0, invitationsTold())
        assertEquals(now + hour, nextAlarm())
        assertFalse(ReminderActions.gate.isLocked)
    }

    // @feature:share.invitation-notices
    @Test
    fun signedOutOrWithALocalProfileNoInvitationIsAskedFor() {
        invitationsAfter = setOf("l1")
        var askedForThem = false
        atInvitations = { askedForThem = true }
        for (session in listOf(null, account.copy(local = true))) {
            BackgroundSync.session = { session }
            work()
        }
        assertFalse(askedForThem)
        assertEquals(0, invitationsTold())
    }

    // @feature:share.invitation-notices
    @Test
    fun theEndOfAskingForInvitationsReachesTheRun() {
        val notes = ReminderActions.Notes(System.nanoTime() + 5_000_000_000L)
        // The JSON is the core's (features/sharing `the_end_of_receiving_shares_as_the_apps_read_it`).
        notes.onSharing("""{"effect":"sharing","op":"done","call":{"call":"takeKeys"},"result":{"outcome":"keysTaken","lists":1}}""")
        notes.onSharing("""{"effect":"sharing","op":"done","call":{"call":"receiveShares","ask":0},"result":{"outcome":"received","joined":0,"gotKeys":false,"invitations":[],"groups":{}}}""")
        assertEquals("received", notes.await(1_000) { BackgroundSync.sharesResult(it) }?.getString("outcome"))
    }

    /** Steps whose sync waits for a note that never comes, on the core's own [ReminderActions.Notes] (its stop included). */
    private inner class WaitingSteps(private val notes: ReminderActions.Notes, private val syncing: CountDownLatch) : BackgroundSync.Steps {
        override fun sync(): Boolean {
            asked += "sync"
            syncing.countDown()
            return notes.await(60_000) { null } != null
        }

        override fun upload() {
            asked += "upload"
        }

        override fun alarms(): String? = null.also { asked += "alarms" }

        override fun close() {
            asked += "close"
        }
    }

    /** Starts a run whose sync waits; returns its outcome's holder and thread once the sync waits. */
    private fun waitingRun(): Pair<Array<BackgroundSync.Outcome?>, Thread> {
        val syncing = CountDownLatch(1)
        BackgroundSync.open = { _, _, deadline, stop -> WaitingSteps(ReminderActions.Notes(deadline, stop), syncing).also { asked += "open" } }
        val out = arrayOfNulls<BackgroundSync.Outcome>(1)
        val run = thread { out[0] = BackgroundSync.run(c) { false } }
        assertTrue("the sync waits", syncing.await(5, TimeUnit.SECONDS))
        return out to run
    }

    @Test
    fun theAppOpeningMidPullEndsTheWaitAndLetsTheGateGo() {
        val (out, run) = waitingRun()
        assertTrue(ReminderActions.gate.isLocked)
        // The app's start: it raises appWaiting, then waits for the gate.
        val started = System.nanoTime()
        ReminderActions.appWaiting.incrementAndGet()
        run.join(5_000)
        assertFalse("the run ended", run.isAlive)
        assertTrue("well before the sync's minute", System.nanoTime() - started < TimeUnit.SECONDS.toNanos(2))
        assertEquals(BackgroundSync.Outcome.Skipped, out[0])
        assertEquals(listOf("open", "sync", "close"), asked)
        assertFalse("the gate is free for the app", ReminderActions.gate.isLocked)
    }

    // The smoke run (smoke/lib.sh) waits for the run after one WorkManager stopped: it starts it again itself.
    // @feature:reminders.push-choice
    @Test
    fun aRunWorkManagerStoppedSaysSoInTheLog() {
        fun said() = ShadowLog.getLogsForTag("EnsydoSync").map { it.msg }.filter { it.startsWith("run ") }
        val worker = TestListenableWorkerBuilder<SyncWork>(c).build()
        val opens = BackgroundSync.open
        // Stopped while its core opens, as WorkManager does when it sets its jobs again.
        BackgroundSync.open = { _, _, _, stop ->
            worker.stop(WorkInfo.STOP_REASON_UNKNOWN)
            assertTrue(stop())
            null
        }
        offMain { worker.startWork().get() }
        assertEquals(listOf("run periodic: Skipped, stopped"), said())
        // Cut short by a reminder's button: Skipped, and nothing starts it again.
        BackgroundSync.open = { _, _, _, _ ->
            ReminderActions.actionWaiting.incrementAndGet()
            null
        }
        work()
        assertEquals("run periodic: Skipped", said().last())
        ReminderActions.actionWaiting.set(0)
        BackgroundSync.open = opens
        work()
        assertEquals("run periodic: Synced", said().last())
    }

    @Test
    fun aReminderActionWaitingForTheGateEndsTheRunToo() {
        val (out, run) = waitingRun()
        ReminderActions.actionWaiting.incrementAndGet()
        run.join(5_000)
        assertFalse(run.isAlive)
        assertEquals(BackgroundSync.Outcome.Skipped, out[0])
        assertFalse(ReminderActions.gate.isLocked)
    }

    @Test
    fun theGateIsHeldUntilTheStoreIsClosed() {
        // As Driver.closeAndWait: the store closes on the core's thread a moment after close is asked.
        val storeOpen = AtomicBoolean(false)
        val closing = CountDownLatch(1)
        BackgroundSync.open = { _, _, _, _ ->
            storeOpen.set(true)
            object : BackgroundSync.Steps {
                override fun sync() = true

                override fun upload() = Unit

                override fun alarms(): String? = null

                override fun close() {
                    val closed = StoreClosed()
                    thread {
                        Thread.sleep(300)
                        storeOpen.set(false)
                        closed.done()
                    }
                    closing.countDown()
                    assertTrue(closed.await(5_000))
                }
            }
        }
        val openWhenTaken = AtomicBoolean(true)
        val app = thread {
            closing.await(5, TimeUnit.SECONDS)
            // The app's start takes the gate as soon as it's free, and opens the store.
            ReminderActions.gate.lock()
            openWhenTaken.set(storeOpen.get())
            ReminderActions.gate.unlock()
        }
        assertEquals(BackgroundSync.Outcome.Synced, offMain { BackgroundSync.run(c) { false } })
        app.join(5_000)
        assertFalse("the store was closed before the app took the gate", openWhenTaken.get())
    }

    @Test
    fun aStoresCloseIsWaitedForAndTheWaitEnds() {
        val closed = StoreClosed()
        // Not closed: the wait ends when its time is up.
        assertFalse(offMain { closed.await(50) })
        thread {
            Thread.sleep(100)
            closed.done()
        }
        assertTrue(offMain { closed.await(5_000) })
    }
}
