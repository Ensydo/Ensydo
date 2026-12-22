package com.ensydo.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * When the background runner (BackgroundRunner) runs: every 15 minutes (Android's shortest
 * period), and right after an action was queued (expedited). Neither needs a network: offline,
 * a run still applies the queue and renews the snapshot (what's coming up, the widget's Today),
 * and the edit goes up when the server is reachable.
 */
class BackgroundWork(context: Context, params: WorkerParameters) : Worker(context, params) {

    override fun doWork(): Result {
        // The app is open: it syncs and reads the queue itself (told by NativePlugin).
        if (MainActivity.inForeground()) {
            BackgroundRunner.lastRun(applicationContext, System.currentTimeMillis(), "app open")
            return Result.success()
        }
        BackgroundRunner.run(applicationContext, TIMEOUT_MS)
        // Never retried: whatever wasn't done waits in the queue for the next run.
        return Result.success()
    }

    /** Expedited work on Android 11 and older runs as a foreground service with a notification. */
    override fun getForegroundInfo(): ForegroundInfo {
        val c = applicationContext
        val l = Lang.of(c)
        val b = if (Build.VERSION.SDK_INT >= 26) {
            val ch = NotificationChannel(CHANNEL, l.getString(R.string.channel_background), NotificationManager.IMPORTANCE_MIN)
            c.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
            Notification.Builder(c, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(c).setPriority(Notification.PRIORITY_MIN)
        }
        val n = b.setSmallIcon(R.drawable.ic_stat_ensydo).setContentTitle(l.getString(R.string.syncing)).build()
        return if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(7301, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else ForegroundInfo(7301, n)
    }

    companion object {
        private const val PERIODIC = "ensydo-sync"
        private const val NOW = "ensydo-now"
        private const val CHANNEL = "background"
        private const val TIMEOUT_MS = 90_000L
        /** The periodic request's shape; raised when it changes, so schedule() replaces the old one */
        private const val WORK_VERSION = 2

        /**
         * The periodic run; kept as it is if it's already there. Without constraints:
         * UPDATE replaces an older request once.
         *
         * `renew`: replaced even if it's there. WorkManager times periodic work by the wall clock, so
         * after the clock went back (by hand, or a big network correction) the next run can be days
         * away, and it refuses to run it earlier; the Watchdog renews it then.
         */
        fun schedule(c: Context, renew: Boolean = false) {
            val current = !renew && Store.prefs(c).getInt("workVersion", 0) >= WORK_VERSION
            val req = PeriodicWorkRequestBuilder<BackgroundWork>(15, TimeUnit.MINUTES).build()
            val policy = when {
                current -> ExistingPeriodicWorkPolicy.KEEP
                renew -> ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE
                else -> ExistingPeriodicWorkPolicy.UPDATE
            }
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(PERIODIC, policy, req)
            if (!current) Store.prefs(c).edit().putInt("workVersion", WORK_VERSION).putLong("workRenewed", System.currentTimeMillis()).apply()
        }

        /** A run as soon as possible, after the one that may be running (it'd miss the new action). */
        fun runSoon(c: Context) {
            val req = OneTimeWorkRequestBuilder<BackgroundWork>()
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .build()
            WorkManager.getInstance(c).enqueueUniqueWork(NOW, ExistingWorkPolicy.APPEND_OR_REPLACE, req)
        }

        /**
         * The periodic run as WorkManager has it (debug builds' TestHooks, for reliability.ts):
         * `next`, when it runs next (ms, wall clock; 0: there's none). Blocks: never the main thread.
         */
        fun periodic(c: Context): JSONObject {
            val info = WorkManager.getInstance(c).getWorkInfosForUniqueWork(PERIODIC).get().firstOrNull { !it.state.isFinished }
            val next = info?.nextScheduleTimeMillis?.takeIf { it != Long.MAX_VALUE } ?: 0L
            return JSONObject().put("state", info?.state?.name ?: "NONE").put("periodic", info?.periodicityInfo != null).put("next", next)
        }

        fun cancel(c: Context) {
            WorkManager.getInstance(c).cancelUniqueWork(PERIODIC)
            WorkManager.getInstance(c).cancelUniqueWork(NOW)
        }
    }
}
