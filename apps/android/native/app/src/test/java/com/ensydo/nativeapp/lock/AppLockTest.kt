package com.ensydo.nativeapp.lock

import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private const val MINUTE = 60_000L

/** When the app's lock is closed, on a clock of the test's own; and what's left of its setting on disk. */
// @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
class AppLockTest {
    @get:Rule
    val dir = TemporaryFolder()

    private var now = 1_000L
    private val file by lazy { File(dir.root, "app-lock.json") }
    private val window = Any()

    /** The app's process: a new one each time, with what's on disk. */
    private fun process() = AppLock(LockFile(file)) { now }

    private fun AppLock.turn(to: LockSetting?, redraw: () -> Unit = {}) = runBlocking { set(to, redraw) }

    private fun on(after: LockAfter = LockAfter.AtOnce, showsTasks: Boolean = false): AppLock = process().also {
        // (One from before it was on: closed till now.)
        it.open()
        it.came(window)
        assertTrue(it.turn(LockSetting(after, showsTasks)))
    }

    /** Leaves for so long and comes back; whether it's locked then. */
    private fun AppLock.away(ms: Long): Boolean {
        left(window)
        now += ms
        came(window)
        return locked.value.also { resumed() }
    }

    @Test
    fun offItNeverCloses() {
        val lock = process()
        lock.came(window)
        assertFalse(lock.away(100 * MINUTE))
        lock.screenOff()
        lock.screenOn()
        assertFalse(lock.locked.value || lock.shut())
        assertNull(lock.load())
        assertFalse(lock.hidesTasks())
    }

    @Test
    fun switchedOnItStaysOpenUntilTheAppIsLeft() {
        val lock = on()
        assertFalse(lock.locked.value)
        assertTrue(lock.away(0))
    }

    @Test
    fun itAsksOnlyAfterTheTimeChosen() {
        val lock = on(LockAfter.FiveMinutes)
        assertFalse(lock.away(5 * MINUTE - 1))
        assertTrue(lock.away(5 * MINUTE))
    }

    /** However long the time chosen is: that it's open is known in memory alone. */
    @Test
    fun aNewProcessAsks() {
        on(LockAfter.OneHour)
        val again = process()
        assertTrue(again.locked.value)
        again.came(window)
        again.load()
        assertTrue(again.locked.value)
        again.open()
        assertFalse(again.away(59 * MINUTE))
    }

    @Test
    fun aFileThatCantBeReadAsksAndHidesTheTasks() {
        for (broken in listOf("", "{", "{\"after\":\"Never\",\"showsTasks\":true}", "{\"after\":\"OneHour\"}")) {
            file.writeText(broken)
            val lock = process()
            assertTrue(lock.locked.value)
            assertTrue(lock.hidesTasks())
            assertEquals(LockSetting.Strictest, lock.load())
        }
    }

    @Test
    fun theSettingIsReadBackAsItWasSet() {
        for (after in LockAfter.entries) for (shows in listOf(true, false)) {
            on(after, shows)
            assertEquals(LockSetting(after, shows), process().load())
            assertEquals(!shows, process().hidesTasks())
        }
        assertEquals(listOf("app-lock.json"), dir.root.list()!!.toList())
        assertTrue(process().turn(null))
        assertFalse(file.exists() || process().locked.value)
    }

    /** Half a file never counts: it's put in place whole. */
    @Test
    fun aSettingThatCantBeKeptChangesNothing() {
        val lock = AppLock(LockFile(File(dir.root, "gone/app-lock.json"))) { now }
        var redrawn = false
        assertFalse(lock.turn(LockSetting()) { redrawn = true })
        assertNull(lock.setting.value)
        assertFalse(redrawn || lock.locked.value)
    }

    /** The notices and the widget are without titles before the switch says on. */
    @Test
    fun theSwitchSaysOnAfterTheTitlesWent() {
        val lock = process()
        var then: Pair<LockSetting?, Boolean>? = null
        lock.turn(LockSetting()) { then = lock.setting.value to lock.hidesTasks() }
        assertEquals(null to true, then)
        assertEquals(LockSetting(), lock.setting.value)
    }

    @Test
    fun theScreenGoingOffCountsAsLeaving() {
        val atOnce = on()
        atOnce.screenOff()
        // In front all along (split screen): no other word of it comes.
        assertTrue(atOnce.locked.value)

        val later = on(LockAfter.OneMinute)
        later.open()
        later.screenOff()
        assertFalse(later.locked.value)
        now += MINUTE
        assertTrue(later.shut())
        later.screenOn()
        assertTrue(later.locked.value)
    }

    @Test
    fun theScreensOffTimeCountsFromWhenItWentOff() {
        val lock = on(LockAfter.OneMinute)
        lock.screenOff()
        now += MINUTE - 1
        lock.left(window)
        now += 1
        lock.came(window)
        assertTrue(lock.locked.value)
    }

    @Test
    fun aPhotoTakenFromTheAppHasFiveMinutes() {
        val lock = on()
        lock.leavesForResult()
        assertFalse(lock.away(5 * MINUTE - 1))
        // Once.
        assertTrue(lock.away(1))
        lock.open()
        lock.leavesForResult()
        assertTrue(lock.away(5 * MINUTE))
    }

    @Test
    fun aLongerTimeChosenCountsForAPhotoToo() {
        val lock = on(LockAfter.FifteenMinutes)
        lock.leavesForResult()
        assertFalse(lock.away(14 * MINUTE))
    }

    @Test
    fun theScreenGoingOffEndsThePhotosTime() {
        val lock = on()
        lock.leavesForResult()
        lock.left(window)
        lock.screenOff()
        lock.came(window)
        assertTrue(lock.locked.value)
    }

    /** A picker that only lay over the app never stopped it: its time isn't kept for later. */
    @Test
    fun aPickersTimeThatWasntNeededIsGone() {
        val lock = on()
        lock.leavesForResult()
        lock.resumed()
        assertTrue(lock.away(1))
        lock.open()
        lock.leavesForResult()
        lock.staysAfterAll()
        assertTrue(lock.away(1))
    }

    /** Android tells of a new intent before or after the start: the photo's time isn't for it either way. */
    @Test
    fun aNotificationTappedMeanwhileIsntTheWayBackFromThePhoto() {
        val before = on()
        before.leavesForResult()
        before.left(window)
        before.newIntent()
        before.came(window)
        assertTrue(before.locked.value)

        val after = on()
        after.leavesForResult()
        after.left(window)
        after.came(window)
        assertFalse(after.locked.value)
        after.newIntent()
        assertTrue(after.locked.value)
    }

    /** Long after the photo, in the middle of using the app. */
    @Test
    fun aNotificationTappedAfterThePhotosWayBackAsksNothing() {
        val lock = on()
        lock.leavesForResult()
        lock.left(window)
        lock.came(window)
        lock.resumed()
        now += 20 * 60_000
        lock.newIntent()
        assertFalse(lock.locked.value)
    }

    @Test
    fun aNotificationTappedWithinTheTimeChosenAsksNothing() {
        val lock = on(LockAfter.OneMinute)
        lock.left(window)
        now += 1
        lock.came(window)
        lock.newIntent()
        assertFalse(lock.locked.value)
        lock.newIntent()
        assertFalse(lock.locked.value)
    }

    /** The one started in its place is in front before it stops. */
    @Test
    fun anOlderActivityStoppingLateIsntLeaving() {
        val lock = on()
        lock.came("new")
        lock.left(window)
        assertFalse(lock.shut())
        lock.left("new")
        assertTrue(lock.shut())
    }

    @Test
    fun loggedOutThereIsNothingToLock() {
        on()
        val lock = process()
        Thread { lock.forget() }.apply { start() }.join()
        assertFalse(lock.locked.value || file.exists() || lock.hidesTasks())
        assertNull(lock.setting.value)
    }

    @Test
    fun onlyWhatMakesItWeakerAsksFirst() {
        val s = LockSetting(LockAfter.FiveMinutes)
        val asks = listOf(null to s, s to null, s to s.copy(after = LockAfter.OneHour), s to s.copy(showsTasks = true))
        val asksNot = listOf(s to s.copy(after = LockAfter.AtOnce), s.copy(showsTasks = true) to s)
        assertEquals(asks.map { true } + asksNot.map { false }, (asks + asksNot).map { (a, b) -> LockHost.asksFirst(a, b) })
    }
}
