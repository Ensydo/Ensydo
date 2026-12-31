package com.ensydo.nativeapp.lock

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.reminders.NoticeGroup
import com.ensydo.nativeapp.reminders.Notices
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** What the app's notifications still say while its lock keeps the tasks out of them. */
// @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
class LockNoticesTest {
    @get:Rule
    val dir = TemporaryFolder()

    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val later = NoticeGroup.later
    private lateinit var lock: AppLock

    @Before
    fun setUp() {
        lock = AppLock(LockFile(File(dir.root, "app-lock.json")))
        AppLock.replace(lock)
        NoticeGroup.later = { _, _ -> }
        off {
            Notices.clear(c)
            Notices.channels(c)
        }
    }

    @After
    fun tearDown() {
        off { Notices.clear(c) }
        NoticeGroup.later = later
        AppLock.replace(null)
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun set(s: LockSetting?) = off { runBlocking { lock.set(s) { AppLock.redraw(c) } } }

    private fun pending(code: Int) = PendingIntent.getActivity(c, code, Intent(Intent.ACTION_VIEW, Uri.parse("https://example.org/$code")), PendingIntent.FLAG_IMMUTABLE)

    private val opens = pending(1)

    /** One with the user's words wherever a notice has room for them. */
    private fun telling(id: Int = 7, plain: Boolean = false) = off {
        val done = Notification.Action.Builder(null, "Done", pending(2)).addExtras(Bundle().apply { putBoolean(NoticeGroup.EXTRA_DONE, true) }).build()
        val b = Notification.Builder(c, com.ensydo.shared.Alarms.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle("Secret title").setContentText("Secret text").setSubText("Secret list").setTicker("Secret ticker")
            .setStyle(Notification.InboxStyle().setBigContentTitle("Secret big").addLine("Secret line").setSummaryText("Secret summary"))
            .setContentIntent(opens).setAutoCancel(true)
            .addAction(done)
            .addAction(Notification.Action.Builder(null, "Snooze 15 min", pending(3)).build())
            .addExtras(Bundle().apply { putString("com.ensydo.nativeapp.of", "t1") })
        Notices.lockScreen(c, b, R.string.lock_reminder)
        assertTrue(NoticeGroup.post(c, "test", id, b, plain))
    }

    private fun all() = shadowOf(nm).allNotifications

    private fun one() = all().single { !NoticeGroup.isSummary(it) }

    /** All of a notification that can be read, its public version's and its extras' too. */
    private fun words(n: Notification): String =
        (n.extras.keySet().map { k -> @Suppress("DEPRECATION") n.extras.get(k).let { if (it is Array<*>) it.joinToString() else "$it" } } + "${n.tickerText}" + n.actions.orEmpty().map { "${it.title}" }).joinToString("\n") +
            (n.publicVersion?.let(::words).orEmpty())

    private fun assertQuiet() {
        for (n in all()) assertFalse(words(n), words(n).contains("Secret"))
        val n = one()
        assertEquals(c.getString(R.string.lock_reminder), n.extras.getString(Notification.EXTRA_TITLE))
        // Nobody marks done what they can't see; later is fine, and it still opens and settles.
        assertEquals(listOf("Snooze 15 min"), n.actions.map { "${it.title}" })
        assertEquals(opens, n.contentIntent)
        assertTrue(n.flags and Notification.FLAG_AUTO_CANCEL != 0)
        assertEquals("t1", n.extras.getString("com.ensydo.nativeapp.of"))
        assertEquals(1, all().count(NoticeGroup::isSummary))
    }

    @Test
    fun withTheLockOnAReminderSaysNoTitle() {
        set(LockSetting())
        telling()
        assertQuiet()
    }

    @Test
    fun switchedOnTheOnesOnScreenLoseTheirTitles() {
        telling()
        assertTrue(words(one()).contains("Secret title"))
        set(LockSetting())
        assertQuiet()
        assertTrue(one().flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
    }

    @Test
    fun withTasksShownOrWithoutTheLockItSaysAll() {
        for (s in listOf(LockSetting(showsTasks = true), null)) {
            set(s)
            telling()
            assertTrue(words(one()).contains("Secret title"))
            assertEquals(listOf("Done", "Snooze 15 min"), one().actions.map { "${it.title}" })
            assertTrue(all().filter(NoticeGroup::isSummary).any { words(it).contains("Secret title") })
        }
    }

    /** One from before the lock (its hiding failed, say) isn't told by the stack's own line. */
    @Test
    fun theSummaryNeverSaysAnOldTitle() {
        telling()
        off { LockFile(File(dir.root, "app-lock.json")).write(LockSetting()) }
        AppLock.replace(AppLock(LockFile(File(dir.root, "app-lock.json"))))
        off { NoticeGroup.cancel(c) }
        for (n in all().filter(NoticeGroup::isSummary)) assertFalse(words(n).contains("Secret"))
    }

    /**
     * [NoticeGroup.post] is where the lock takes the titles out. A notice that goes round it, or
     * says it's plain, says nothing of the user's: looked at one by one, and listed here.
     */
    @Test
    fun noNoticeGoesRoundIt() {
        val main = File("src/main/java")
        val files = main.walkTopDown().filter { it.extension == "kt" || it.extension == "java" }.associate { it.name to it.readText() }
        assertTrue(files.size > 100)
        fun having(what: Regex) = files.filterValues { what.containsMatchIn(it) }.keys.toSortedSet().toList()
        // The quick-add bar (no count while hidden) and the backup's progress and "saved".
        assertEquals(listOf("BackupNotice.kt", "NoticeGroup.kt", "QuickAddNotice.kt"), having(Regex("""NotificationManager::class\.java\)\s*\.notify\(|\bnm\.notify\(|\.notifyAsPackage\(""")))
        assertEquals(listOf("BackupNotice.kt", "MoveInWork.kt", "Notices.kt", "SyncNotice.kt"), having(Regex("""NoticeGroup\.post\((?:(?!\n\s*\n)[\s\S])*?\bplain = """)))
        // A foreground service's notice goes past NoticeGroup too: none is used.
        assertEquals(emptyList<String>(), having(Regex("""ForegroundInfo\(|\b(startForeground|setForeground(Async)?)\(""")))
    }
}
