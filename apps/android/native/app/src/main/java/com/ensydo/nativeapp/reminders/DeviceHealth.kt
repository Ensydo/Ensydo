package com.ensydo.nativeapp.reminders

import android.app.AlarmManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.shared.Alarms

/**
 * What keeps reminders from coming on time on this phone (the Capacitor app's health check,
 * NativeApi.status; NativeHealth.svelte): each is the system's, read off the main thread.
 */
@Immutable
data class DeviceHealth(
    /** Android lets the app post, and the reminders' channel is on. */
    val notifications: Boolean,
    /** Exact alarms may be set (the user can turn them off on Android 12). */
    val exactAlarms: Boolean,
    /** Battery optimisation is off for the app. */
    val unrestricted: Boolean,
    /** "Pause app activity if unused" is off (Android 11 on; null before). */
    val keptIfUnused: Boolean?,
    /** Android put the app in its restricted standby bucket. */
    val restricted: Boolean,
    /** The next reminder: its title ("" untitled) and when it fires (ms); null when none is coming. */
    val next: Pair<String, Long>?,
    /** The background sync's last run; null while it isn't set (off, or no account). */
    val background: BackgroundRuns? = null,
    /** How many seconds after its time the last reminder came; null: none came yet. */
    val lastLate: Long? = null,
)

/** The background sync's [last] run: when it started and how it ended; null: none yet. */
@Immutable
data class BackgroundRuns(val last: Pair<Long, BackgroundSync.Outcome>?)

/** A check's Fix: the system's page for it. */
enum class HealthFix { Notifications, ExactAlarms, Battery, Unused }

object Health {
    /** The checks now. */
    fun read(c: Context): DeviceHealth {
        OffMain.check("Health.read")
        val pm = c.getSystemService(PowerManager::class.java)
        val restricted = Build.VERSION.SDK_INT >= 28 &&
            runCatching { c.getSystemService(UsageStatsManager::class.java).appStandbyBucket >= UsageStatsManager.STANDBY_BUCKET_RESTRICTED }.getOrDefault(false)
        val next = if (NotifyAsk.off(c)) null else Alarms.next(AlarmBook.prefs(c), AlarmBook.load(c), System.currentTimeMillis())
        return DeviceHealth(
            notifications = NotifyAsk.allowed(c),
            exactAlarms = Alarms.canExact(c),
            unrestricted = runCatching { pm.isIgnoringBatteryOptimizations(c.packageName) }.getOrDefault(true),
            // After a few months without opening the app, Android would cancel its alarms (and so every reminder).
            keptIfUnused = if (Build.VERSION.SDK_INT >= 30) runCatching { c.packageManager.isAutoRevokeWhitelisted }.getOrNull() else null,
            restricted = restricted,
            next = next?.let { (it.nudge?.let { o -> Notices.nudgeText(c.resources, o)?.first } ?: it.title) to it.at },
            background = SyncNotice.background(c),
            lastLate = AlarmBook.prefs(c).getLong(LATE, -1).takeIf { it >= 0 },
        )
    }

    /** The system's page that fixes [what]; the app's details page when the phone has none. */
    fun fix(c: Context, what: HealthFix): List<Intent> {
        val pkg = Uri.parse("package:${c.packageName}")
        val first = when (what) {
            HealthFix.Notifications -> NotifyAsk.settings(c)
            HealthFix.ExactAlarms -> if (Build.VERSION.SDK_INT >= 31) Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg) else null
            HealthFix.Unused -> if (Build.VERSION.SDK_INT >= 30) Intent(Intent.ACTION_AUTO_REVOKE_PERMISSIONS, pkg) else null
            HealthFix.Battery -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        }
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
        return listOfNotNull(first, details).map { it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
    }

    /**
     * Settings' "Send a test reminder in a minute": the alarm path a reminder takes (an exact alarm,
     * in Doze too, then the reminders' channel), with the test notification.
     */
    fun testLater(c: Context, now: Long = System.currentTimeMillis()) {
        OffMain.check("Health.testLater")
        val at = now + TEST_IN_MS
        val am = c.getSystemService(AlarmManager::class.java)
        AlarmBook.prefs(c).edit().putLong(TEST_AT, at).apply()
        val pi = AlarmReceiver.test(c)
        if (Alarms.canExact(c)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }

    /** The test reminder's alarm went off: shown, and how late it came kept as any reminder's. */
    fun testCame(c: Context) {
        val at = AlarmBook.prefs(c).getLong(TEST_AT, 0)
        if (Notices.test(c) && at > 0) came(c, at)
    }

    /** A reminder due [at] was shown now. */
    fun came(c: Context, at: Long) {
        val late = (System.currentTimeMillis() - at).coerceAtLeast(0)
        AlarmBook.prefs(c).edit().putLong(LATE, (late + 500) / 1000).apply()
    }

    const val TEST_IN_MS = 60_000L

    /** In [AlarmBook.prefs], so a log-out takes them along: how late the last reminder came (s), when the test one is due. */
    private const val LATE = "lastLate"
    private const val TEST_AT = "testAt"
}
