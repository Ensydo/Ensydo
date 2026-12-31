package com.ensydo.nativeapp.reminders

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.shared.Alarms
import com.ensydo.shared.Vault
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
 * A reminder's button outlives the process (x9r0Vqk6): the tap is on disk before anything else,
 * the next alarm is armed from the alarms kept at once (less the occurrence just done), and a job
 * writes what a killed run left.
 */
@RunWith(RobolectricTestRunner::class)
class ReminderActionsTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    /** Taken once: read anew, the minute can turn between setting an alarm and expecting it. */
    private val now = System.currentTimeMillis() / 60_000L * 60_000L
    private val minute = 60_000L
    private val hour = 60 * minute
    private val sent = mutableListOf<JSONObject>()

    private val recorder = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) {
            synchronized(sent) { sent += event }
        }
    }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        // What another test class's core still had on its way.
        ReminderActions.liveClosed()
        offMain {
            Notices.clear(c)
            AlarmBook.prefs(c).edit().putLong("since", now - hour).putString("sinceLocal", Alarms.wallClock(now - hour)).commit()
        }
    }

    @After
    fun tearDown() {
        ReminderActions.live = null
        ReminderActions.liveClosed()
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun await(until: () -> Boolean) {
        val end = System.currentTimeMillis() + 5_000
        while (!until()) {
            check(System.currentTimeMillis() < end) { "timed out" }
            Thread.sleep(10)
        }
    }

    private fun alarm(id: String, at: Long, occ: String, source: String = "start", habit: Boolean = false) =
        JSONObject().put("id", id).put("at", at).put("source", source).put("occ", occ).put("local", Alarms.wallClock(at))
            .put("subject", JSONObject().put("title", id).put("habit", habit).put("listName", "").put("inbox", true))

    private fun keep(vararg alarms: JSONObject) = offMain {
        AlarmBook.save(c, JSONObject().put("screen", "alarms").put("reminders", JSONArray(alarms.toList())).put("nudges", JSONArray()).toString())
    }

    private fun done(id: String, occ: String) = JSONObject().put("feature", "reminder").put("event", "done").put("now", now).put("id", id).put("occ", occ)

    private fun pending() = offMain { PendingActions.all(c) }

    private fun nextAlarm() = AlarmBook.prefs(c).getLong("nextAlarm", 0)

    private fun job() = WorkManager.getInstance(c).getWorkInfosForUniqueWork("reminder-actions").get().singleOrNull()

    @Test
    fun theDoneIsOnDiskUntilTheCoreWroteIt() {
        ReminderActions.live = recorder
        offMain { ReminderActions.run(c, done("t1", "2026-12-22")) }
        assertEquals("done", sent.single().getString("event"))
        // Sent, not written yet: a kill now leaves it on disk for the job.
        assertEquals("t1", pending().single().event.getString("id"))
        assertEquals(WorkInfo.State.ENQUEUED, job()?.state)
        ReminderActions.liveEnded(true)
        await { pending().isEmpty() }
    }

    @Test
    fun aDoneTheCoreFailedStaysAndIsSentAgain() {
        ReminderActions.live = recorder
        offMain { ReminderActions.run(c, done("t1", "2026-12-22")) }
        ReminderActions.liveEnded(false)
        Thread.sleep(50)
        assertEquals(1, pending().size)
        // The app's next core (or the job) sends what's still on disk.
        ReminderActions.liveClosed()
        offMain { ReminderActions.write(c) }
        assertEquals(2, sent.size)
        // Not twice while it's on its way.
        offMain { ReminderActions.write(c) }
        assertEquals(2, sent.size)
    }

    @Test
    fun theNextAlarmIsArmedFromWhatsKeptBeforeTheWrite() {
        // Today's fired and shows; its deadline reminder is later today, tomorrow's the next day.
        val tomorrow = now + 24 * hour
        keep(
            alarm("t1", now - minute, "2026-12-22"),
            alarm("t1", now + hour, "2026-12-22", source = "deadline"),
            alarm("t1", tomorrow, "2026-12-23"),
        )
        offMain { Notices.arm(c) }
        assertEquals(now + hour, nextAlarm())
        // Done with no core to write it (signed out here: the write fails): the occurrence is
        // settled on the phone at once, and the alarm is tomorrow's.
        offMain { ReminderActions.run(c, done("t1", "2026-12-22")) }
        assertEquals(tomorrow, nextAlarm())
        assertEquals(1, pending().size)
        assertEquals(WorkInfo.State.ENQUEUED, job()?.state)
    }

    /** Put off with no core to write it yet: it's quiet for the hour, but the task's own next reminder comes. */
    // @feature:reminders.ask-until-done
    @Test
    fun onePutOffDoesntAskAgainBeforeTheWrite() {
        fun asking(at: Long, times: Int) = alarm("t1", at, "2026-12-22").put("asked", JSONObject().put("times", times).put("first", "08:00").put("now", "08:00"))
        val book = AlarmsModel.parse(
            JSONObject().put("screen", "alarms").put(
                "reminders",
                JSONArray().put(asking(now + hour / 6, 2)).put(asking(now + hour / 2, 1)).put(asking(now + hour, 5)),
            ),
        )!!
        val snooze = JSONObject().put("feature", "reminder").put("event", "snooze").put("now", now).put("id", "t1").put("until", "hour")
        assertEquals(listOf(1, 5), PendingActions.unsettled(book, listOf(PendingActions.Entry("q", snooze, 0))).map { it.asked?.times })
    }

    @Test
    fun aRoutinesDoneDoesntSettleItsOtherTimes() {
        val later = alarm("h1", now + hour, "2026-12-22", source = "habit", habit = true)
        val pending = listOf(PendingActions.Entry("q", done("h1", "2026-12-22"), 0))
        val book = AlarmsModel.parse(JSONObject().put("screen", "alarms").put("reminders", JSONArray().put(later).put(alarm("t1", now + hour, "2026-12-22"))))!!
        assertEquals(listOf("h1"), PendingActions.unsettled(book, pending + PendingActions.Entry("r", done("t1", "2026-12-22"), 0)).map { it.id })
    }

    @Test
    fun theJobSendsWhatAKilledRunLeft() {
        offMain { PendingActions.add(c, done("t1", "2026-12-22")) }
        ReminderActions.live = recorder
        fun run() = offMain { TestListenableWorkerBuilder<ReminderWork>(c).build().startWork().get() }
        // The app's core only has it: that may fail, so the job comes back until it's written.
        assertEquals(ListenableWorker.Result.retry(), run())
        ReminderActions.liveEnded(false)
        assertEquals(ListenableWorker.Result.retry(), run())
        assertEquals(listOf("t1", "t1"), sent.map { it.getString("id") })
        ReminderActions.liveEnded(true)
        await { pending().isEmpty() }
        assertEquals(ListenableWorker.Result.success(), run())
    }

    @Test
    fun nothingWaitingTheJobEndsAtOnce() {
        val result = offMain { TestListenableWorkerBuilder<ReminderWork>(c).build().startWork().get() }
        assertEquals(ListenableWorker.Result.success(), result)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun oneACoreKeepsFailingIsDropped() {
        val e = offMain { PendingActions.add(c, done("t1", "2026-12-22")) }
        repeat(PendingActions.MAX_TRIES) { offMain { PendingActions.tried(c, e.qid) } }
        assertEquals(1, pending().size)
        // One the app's opening cut short doesn't count.
        offMain { PendingActions.untried(c, e.qid) }
        offMain { PendingActions.tried(c, e.qid) }
        assertEquals(1, pending().size)
        offMain { PendingActions.tried(c, e.qid) }
        assertTrue(pending().isEmpty())
    }

    @Test
    fun signingOutDropsWhatsWaiting() {
        offMain { PendingActions.add(c, done("t1", "2026-12-22")) }
        offMain { Notices.clear(c) }
        assertTrue(pending().isEmpty())
    }

    @Test
    fun aNotificationsDoneDoesntWaitLongBehindAHeldGate() {
        // A background sync's core holds the store (and doesn't end: the worst case).
        val holding = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val holder = Thread {
            ReminderActions.gate.lock()
            holding.countDown()
            release.await(30, java.util.concurrent.TimeUnit.SECONDS)
            ReminderActions.gate.unlock()
        }.apply { start() }
        holding.await(5, java.util.concurrent.TimeUnit.SECONDS)
        try {
            var waiting = false
            val watcher = Thread {
                // The run sees a reminder's action waiting: its stop.
                val end = System.currentTimeMillis() + 5_000
                while (!waiting && System.currentTimeMillis() < end) {
                    waiting = ReminderActions.actionWaiting.get() > 0
                    Thread.sleep(5)
                }
            }.apply { start() }
            val started = System.currentTimeMillis()
            offMain { ReminderActions.run(c, done("t1", "2026-12-22")) }
            val took = System.currentTimeMillis() - started
            watcher.join()
            assertTrue("a background sync holding the gate is asked to end", waiting)
            // Well inside the receiver's ~10 s, the Done kept on disk for the job.
            assertTrue("took $took ms", took < 5_000)
            assertEquals("t1", pending().single().event.getString("id"))
            assertEquals(WorkInfo.State.ENQUEUED, job()?.state)
            assertEquals(0, ReminderActions.actionWaiting.get())
        } finally {
            release.countDown()
            holder.join()
        }
    }

    /**
     * Which local profile's store a core of the reminders' own may open while a Start syncing's
     * move is kept ([ReminderActions.ownStore], round 5): with none kept, or the profile's own
     * added back (only what didn't open kept); not over one that can't be read, one not added
     * back yet, or another profile's.
     */
    // @feature:sync.start
    @Test
    fun aCoreOfItsOwnOpensOnlyAProfilesOwnStore() {
        val keys = com.ensydo.nativeapp.core.DeviceKeys(c)
        val profile = com.ensydo.nativeapp.core.Session("", "", "profile-1", "", local = true)
        val moves = com.ensydo.nativeapp.core.LocalMoves(keys.localMoveFile)
        fun keep(userId: String, added: Boolean) = offMain {
            moves.write(com.ensydo.nativeapp.core.PendingMove("{}", com.ensydo.nativeapp.core.LocalCounts(1, emptyList(), 0, 0), userId, added = added))
        }
        fun own() = offMain { ReminderActions.ownStore(keys, profile) }
        offMain { moves.delete() }
        assertTrue("no move kept", own())
        keep("profile-1", added = true)
        assertTrue("its own, added back", own())
        keep("profile-1", added = false)
        assertEquals("its own, not back yet", false, own())
        keep("profile-2", added = true)
        assertEquals("another profile's", false, own())
        offMain { keys.localMoveFile.writeText("not sealed") }
        assertEquals("one that can't be read", false, own())
        offMain { moves.delete() }
    }
}
