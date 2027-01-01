package com.ensydo.app

import android.app.AlarmManager
import android.app.Application
import android.app.NotificationManager
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.lock.LockFile
import com.ensydo.nativeapp.lock.LockSetting
import com.ensydo.nativeapp.reminders.AlarmReceiver
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlanceWatch
import com.ensydo.shared.Vault
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The Today widget: what it shows from what the core worked out, its taps, and that nobody else's tasks are ever kept. */
@RunWith(RobolectricTestRunner::class)
class TodayWidgetTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val today: LocalDate get() = LocalDate.now()
    private val sent = mutableListOf<JSONObject>()

    private val app = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) {
            synchronized(sent) { sent += event }
        }
    }

    @Before
    fun setUp() {
        newKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        // What another test class's core still had on its way.
        ReminderActions.liveClosed()
        off { Notices.clear(c) }
        signIn("anna")
        ReminderActions.live = app
    }

    @After
    fun tearDown() {
        ReminderActions.live = null
        ReminderActions.liveClosed()
        GlanceBook.signedIn = { DeviceKeys(it).session()?.userId }
    }

    private fun newKey() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun until(done: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!done()) {
            check(System.nanoTime() < end) { "timed out" }
            Thread.sleep(10)
        }
    }

    private fun signIn(user: String) = off { DeviceKeys(c).save(Session("https://example.com", "$user@example.com", user, "token")) }

    private fun logOut() = off {
        DeviceKeys(c).forget()
        AppViewModel.signedOutHere(c as Application, c.getSharedPreferences("widget-test", 0)) {}
    }

    private fun task(id: String, occ: String = "", priority: Int = 0, title: String = id) =
        JSONObject().put("id", id).put("title", title).put("priority", priority).put("occ", occ)

    private fun plain() = JSONObject().put("due", JSONObject.NULL).put("late", false)

    private fun due(date: LocalDate, days: Int, word: String, time: String? = null, late: Boolean = false) =
        JSONObject().put("due", JSONObject().put("date", "$date").put("time", time ?: JSONObject.NULL).put("days", days).put("word", word)).put("late", late)

    private fun day(date: LocalDate, vararg rows: JSONObject) = JSONObject().put("date", "$date").put("rows", JSONArray(rows.toList()))

    private fun glance(tasks: List<JSONObject>, vararg days: JSONObject) =
        JSONObject().put("screen", "glance").put("tasks", JSONArray(tasks)).put("days", JSONArray(days.toList())).put("timeFormat", "24").toString()

    /** Today's [tasks], with nothing to say of their dates. */
    private fun keep(vararg tasks: JSONObject, user: String = "anna") =
        off { GlanceBook.save(c, user, glance(tasks.toList(), day(today, *Array(tasks.size) { plain() }))) }

    private fun factory() = TodayWidgetService.Rows(c).also { f -> off { f.onDataSetChanged() } }

    private fun ids() = off { TodayWidget.shown(c) }?.rows?.map { it.id }

    private fun row(f: TodayWidgetService.Rows, at: Int): View = f.getViewAt(at).apply(c, FrameLayout(c))

    /** What a row says of its date, and whether it's overdue; null: nothing. */
    private fun said(row: View): Pair<String, Boolean>? {
        val on = listOf(R.id.row_due, R.id.row_due_late).map { row.findViewById<TextView>(it) }.filter { it.visibility == View.VISIBLE }
        assertTrue(on.size < 2)
        return on.firstOrNull()?.let { "${it.text}" to (it.id == R.id.row_due_late) }
    }

    /** A placed widget, as it's drawn now. */
    private val placed by lazy {
        shadowOf(AppWidgetManager.getInstance(c)).createWidget(TodayWidget::class.java, R.layout.widget_today).also {
            // Placing it has the system ask for a first draw, which the widgets' thread does: done before a test keeps more.
            val drawn = CountDownLatch(1)
            with(TodayWidget) { TodayWidget().later { drawn.countDown() } }
            assertTrue(drawn.await(5, TimeUnit.SECONDS))
        }
    }

    private fun drawn(id: Int): View {
        val widget = placed
        off { TodayWidget.update(c) }
        return shadowOf(AppWidgetManager.getInstance(c)).getViewFor(widget).findViewById(id)
    }

    private fun text(id: Int) = "${(drawn(id) as TextView).text}"

    private fun onDisk() = c.getSharedPreferences("ensydo-glance", 0).all.toString()

    // @feature:capture.today-widget
    @Test
    fun itShowsTodaysTasks() {
        val yesterday = today.minusDays(1)
        val tasks = listOf(task("a", "$yesterday", 3, "Pay the rent"), task("b", "$today", 1, "Call Ben"), task("c", title = ""))
        assertTrue(off { GlanceBook.save(c, "anna", glance(tasks, day(today, due(yesterday, -1, "yesterday", "09:05", late = true), due(today, 0, "today", "16:30"), plain()))) })
        val f = factory()
        assertEquals(3, f.count)
        assertEquals("b".hashCode().toLong(), f.getItemId(1))
        assertEquals(7L, f.getItemId(7))
        val rows = (0..2).map { row(f, it) }
        assertEquals(listOf("Pay the rent", "Call Ben", c.getString(R.string.untitled)), rows.map { "${it.findViewById<TextView>(R.id.row_title).text}" })
        assertEquals(listOf("Yesterday, 09:05" to true, "16:30" to false, null), rows.map(::said))
        assertEquals("3", text(R.id.widget_count))
        assertEquals("Today", text(R.id.widget_title))
    }

    /** The app's lock keeps the tasks out of it, those a launcher still had too; "Show tasks" brings them back. */
    // @feature:settings.app-lock
    @Test
    fun withTheAppsLockItShowsNoTasks() {
        keep(task("a", "$today", title = "Pay the rent"))
        val file = File(c.cacheDir, "app-lock-test.json")
        val lock = off { LockFile(file).write(LockSetting()); AppLock(LockFile(file)) }
        AppLock.replace(lock)
        try {
            assertNull(ids())
            assertEquals(0, factory().count)
            assertEquals(c.getString(R.string.app_lock_locked), text(R.id.widget_empty))
            TodayWidget.ticked(c, "a", "$today")
            Thread.sleep(200)
            assertTrue(off { PendingActions.done(c) }.isEmpty())
            off { LockFile(file).write(LockSetting(showsTasks = true)) }
            AppLock.replace(AppLock(LockFile(file)))
            assertEquals(listOf("a"), ids())
        } finally {
            AppLock.replace(null)
            file.delete()
        }
    }

    // @feature:capture.today-widget
    @Test
    fun aNewDayShowsItsOwnTasksWithTheAppClosed() {
        val yesterday = today.minusDays(1)
        val tasks = listOf(task("a", "$yesterday"), task("b", "$today"), task("c", "${today.plusDays(1)}"))
        // Worked out yesterday: today's rows are the second day's.
        off {
            GlanceBook.save(
                c, "anna",
                glance(tasks, day(yesterday, plain()), day(today, due(yesterday, -1, "yesterday", late = true), plain()), day(today.plusDays(1), plain(), plain(), plain())),
            )
        }
        assertEquals(listOf("a", "b"), ids())
        assertEquals("Yesterday" to true, said(row(factory(), 0)))
        drawn(R.id.widget_list)
        // Drawn again at the next midnight.
        val alarm = shadowOf(c.getSystemService(AlarmManager::class.java)).scheduledAlarms.single { shadowOf(it.operation).savedIntent.action == TodayWidget.DAY }
        assertEquals(today.plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(), alarm.triggerAtMs)
    }

    /** The last day worked out is over: its tasks stay, "yesterday" would be wrong. */
    @Test
    fun longAfterTheLastDayItSaysNoDates() {
        val old = today.minusDays(9)
        off { GlanceBook.save(c, "anna", glance(listOf(task("a", "${old.minusDays(1)}")), day(old, due(old.minusDays(1), -1, "yesterday", late = true)))) }
        assertEquals(listOf("a"), ids())
        assertNull(said(row(factory(), 0)))
    }

    // @feature:capture.today-widget
    @Test
    fun aTickHidesThatOccurrenceOnly() {
        keep(task("a", "2026-10-20"), task("b"))
        off { ReminderActions.run(c, done("a", "2026-10-21")) }
        assertEquals(listOf("a", "b"), ids())
        off { ReminderActions.run(c, done("a", "2026-10-20")) }
        assertEquals(listOf("b"), ids())
        assertEquals("1", text(R.id.widget_count))
    }

    /** Written, and the core's next model isn't here yet, or never comes (a killed process). */
    // @feature:capture.today-widget
    @Test
    fun aWrittenTicksRowDoesntComeBack() {
        off { GlanceBook.save(c, "anna", glance(listOf(task("a", "$today"), task("a2"), task("b")), day(today, plain(), plain()), day(today.plusDays(1), plain(), plain(), plain()))) }
        off { ReminderActions.run(c, done("a", "$today")) }
        ReminderActions.liveEnded(true)
        until { off { PendingActions.all(c) }.isEmpty() }
        assertEquals(listOf("a2"), ids())
        val model = off { GlanceBook.load(c) }!!
        assertEquals(listOf("a2", "b"), model.on("${today.plusDays(1)}").map { it.id })
    }

    /** The core can't write it: tried again, then the row is there to be ticked anew. */
    // @feature:capture.today-widget
    @Test
    fun aTickGivenUpOnBringsItsRowBack() {
        keep(task("a"), task("b"))
        assertEquals("2", text(R.id.widget_count))
        off { ReminderActions.run(c, done("a", "")) }
        repeat(PendingActions.MAX_TRIES) {
            assertEquals(listOf("b"), ids())
            ReminderActions.liveEnded(false)
            off { ReminderActions.write(c) }
        }
        ReminderActions.liveEnded(false)
        // Drawn again by itself.
        until { "${shadowOf(AppWidgetManager.getInstance(c)).getViewFor(placed).findViewById<TextView>(R.id.widget_count).text}" == "2" }
        assertEquals(listOf("a", "b"), ids())
    }

    /** The core's screens start before the unlock, and it tells of a model once. */
    // @feature:capture.today-widget
    @Test
    fun whatTheCoreSaidBeforeTheUnlockIsKeptAfterIt() {
        var told = {}
        val core = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
                told = onChange
                return AutoCloseable {}
            }

            override fun read(key: String) = glance(listOf(task("a")), day(today, plain()))

            override fun send(event: () -> JSONObject) = Unit
        }
        val unlocked = MutableStateFlow<Session?>(null)
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val watch = GlanceWatch(c, core, unlocked, scope) { off(it::run) }
        told()
        assertNull(ids())
        unlocked.value = off { DeviceKeys(c).session() }
        assertEquals(listOf("a"), ids())
        watch.close()
        scope.cancel()
    }

    private fun done(id: String, occ: String) = JSONObject().put("feature", "reminder").put("event", "done").put("now", 1L).put("id", id).put("occ", occ)

    // @feature:capture.today-widget
    @Test
    fun tickingInTheWidgetIsKeptAndSentToTheCore() {
        keep(task("a", "2026-10-20"), task("b"))
        val tick = Intent(c, WidgetAction::class.java).setAction(TodayWidget.TICK).putExtra(TodayWidget.ITEM, "a").putExtra(TodayWidget.OCC, "2026-10-20")
        val activity = Robolectric.buildActivity(WidgetAction::class.java, tick).create().get()
        assertTrue(activity.isFinishing)
        until { off { PendingActions.all(c) }.isNotEmpty() }
        val event = off { PendingActions.all(c) }.single().event
        assertEquals(listOf("reminder", "done", "a", "2026-10-20"), listOf("feature", "event", "id", "occ").map(event::getString))
        until { ids() == listOf("b") }
        // The receiver is told to write it, and does.
        val app = shadowOf(c as Application)
        until { app.broadcastIntents.any { it.action == AlarmReceiver.WRITE } }
        val write = app.broadcastIntents.single { it.action == AlarmReceiver.WRITE }
        assertEquals(AlarmReceiver::class.java.name, write.component?.className)
        off { AlarmReceiver.handle(c, write, AlarmReceiver.WRITE) }
        assertEquals("a", sent.single().getString("id"))
    }

    /** Its tick couldn't be written: a task of a list one may only look at has its place without a box. */
    // @feature:capture.today-widget
    @Test
    fun aTaskOnlyLookedAtHasNoBox() {
        keep(task("mine"), task("theirs").put("viewOnly", true), task("again"))
        val f = factory()
        val boxes = (0..2).map { row(f, it).findViewById<View>(R.id.row_check).visibility }
        assertEquals(listOf(View.VISIBLE, View.GONE, View.VISIBLE), boxes)
        assertEquals("theirs", (row(f, 1).findViewById<TextView>(R.id.row_title)).text.toString())
    }

    // @feature:capture.today-widget
    @Test
    fun aTapOnARowOpensItsTask() {
        val open = Intent(c, WidgetAction::class.java).setAction(TodayWidget.OPEN).putExtra(TodayWidget.ITEM, "0Ab9")
        val activity = Robolectric.buildActivity(WidgetAction::class.java, open).create().get()
        val next = shadowOf(activity).nextStartedActivity
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertEquals(OldIntents.Link("https://app.ensydo.com/t/0Ab9"), OldIntents.take(next))
        assertTrue(activity.isFinishing)
    }

    @Test
    fun itSaysWhyItsEmpty() {
        // Signed in, nothing worked out yet: it claims nothing.
        assertEquals("", text(R.id.widget_empty))
        keep()
        assertEquals("Nothing due today", text(R.id.widget_empty))
        assertEquals("", text(R.id.widget_count))
        logOut()
        assertEquals("Open the app to log in", text(R.id.widget_empty))
    }

    /** Right after the update in place: nobody is signed in until the old app's data is here, and nobody has to. */
    @Test
    fun whileTheOldAppsDataMovesItAsksNobodyToLogIn() {
        logOut()
        MoveGate.forget()
        File(MoveGate.dir(c), "done").delete()
        File(c.dataDir, "app_webview").mkdirs()
        MoveGate.successor = { true }
        try {
            assertEquals("", text(R.id.widget_empty))
            off { MoveGate.settle(c) }
            assertEquals("Open the app to log in", text(R.id.widget_empty))
        } finally {
            MoveGate.successor = { false }
            MoveGate.forget()
        }
    }

    /** The app isn't opened for it: the end of the move itself draws the widget placed under the old app. */
    // @feature:capture.today-widget
    @Test
    fun theEndOfTheMoveDrawsThePlacedWidget() {
        ReminderActions.live = null
        fun count() = "${shadowOf(AppWidgetManager.getInstance(c)).getViewFor(placed).findViewById<TextView>(R.id.widget_count).text}"
        assertEquals("", text(R.id.widget_count))
        keep(task("a"), task("b"))
        assertEquals("", count())
        off { ReminderActions.moved(c) }
        assertEquals("2", count())
    }

    /** Nor for the sync in the background and the quick-add notification: a day without opening it goes on as before. */
    // @feature:reminders.push-choice @feature:capture.quick-add-notification
    @Test
    fun theEndOfTheMoveStartsWhatRunsWithoutTheApp() {
        ReminderActions.live = null
        c.getSharedPreferences("ensydo-quick-add", Context.MODE_PRIVATE).edit().putBoolean("on", true).commit()
        val work = WorkManager.getInstance(c)
        assertEquals(0, work.getWorkInfosForUniqueWork("background-sync").get().size)
        off { ReminderActions.moved(c) }
        assertEquals(WorkInfo.State.ENQUEUED, work.getWorkInfosForUniqueWork("background-sync").get().single().state)
        // No folder was picked for backups.
        assertEquals(0, work.getWorkInfosForUniqueWork("backup-folder").get().size)
        assertTrue(c.getSystemService(NotificationManager::class.java).activeNotifications.any { it.id == QuickAddNotice.ID })
    }

    // @feature:account.logout
    @Test
    fun aLogOutLeavesNoTask() {
        keep(task("a", title = "Secret plans"))
        assertEquals("1", text(R.id.widget_count))
        logOut()
        // Drawn empty already, before anything asks for it.
        val view = shadowOf(AppWidgetManager.getInstance(c)).getViewFor(placed) as ViewGroup
        assertEquals("", "${view.findViewById<TextView>(R.id.widget_count).text}")
        assertEquals("{}", onDisk())
        assertEquals(0, factory().count)
    }

    /** A core worked it out while the account logged out: kept neither then nor for the next one. */
    @Test
    fun aSaveUnderWayAtLogOutKeepsNothing() {
        val asked = CountDownLatch(1)
        val gone = CountDownLatch(1)
        GlanceBook.signedIn = {
            asked.countDown()
            gone.await(2, TimeUnit.SECONDS)
            DeviceKeys(it).session()?.userId
        }
        val save = Thread { GlanceBook.save(c, "anna", glance(listOf(task("a")), day(today, plain()))) }.apply { start() }
        assertTrue(asked.await(5, TimeUnit.SECONDS))
        val leave = Thread {
            DeviceKeys(c).forget()
            gone.countDown()
            GlanceBook.clear(c)
        }.apply { start() }
        save.join()
        leave.join()
        assertEquals("{}", onDisk())
        // Late: after the log-out.
        assertFalse(keep(task("a")))
        signIn("ben")
        assertFalse(keep(task("a")))
        assertEquals("{}", onDisk())
    }

    @Test
    fun anotherAccountsTasksAreNeverShown() {
        assertTrue(keep(task("a")))
        signIn("ben")
        assertNull(off { TodayWidget.shown(c) })
        assertEquals(0, factory().count)
        assertEquals("", text(R.id.widget_empty))
    }

    @Test
    fun itsTasksAreSealedOrNotKept() {
        assertTrue(keep(task("a", title = "Secret plans")))
        assertFalse(onDisk().contains("Secret"))
        // The key's gone: nothing shown, no crash.
        newKey()
        assertNull(off { TodayWidget.shown(c) })
        off { GlanceBook.clear(c) }
        // It can't be sealed: not kept in the clear either.
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(3), "AES")
        assertFalse(keep(task("a", title = "Secret plans")))
        assertEquals("{}", onDisk())
        newKey()
    }

    /** A screen the core is still loading isn't kept over a good one. */
    @Test
    fun aLoadingScreenIsNotKept() {
        keep(task("a"))
        assertFalse(off { GlanceBook.save(c, "anna", """{"screen":"loading"}""") })
        assertEquals(listOf("a"), ids())
    }
}
