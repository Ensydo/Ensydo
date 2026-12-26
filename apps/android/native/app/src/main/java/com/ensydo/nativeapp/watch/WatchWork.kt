package com.ensydo.nativeapp.watch

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.reminders.ReminderActions
import java.util.concurrent.TimeUnit

/**
 * Works out the watch's view while the app is closed ([ReminderActions.watch]): when the watch
 * asked for it ([soon]), and once the day has changed ([at]), also without an account or a
 * network. Changes themselves need no job: who writes them hands the view over.
 */
class WatchWork(c: Context, params: WorkerParameters) : Worker(c, params) {
    override fun doWork(): Result {
        // The day's own job only starts the other: that one sets the next day's.
        if (DAY in tags) return Result.success().also { soon(applicationContext) }
        // What it added while the profile was on its way to an account (Start syncing), for hours if need be.
        // And what it sent while the Capacitor app's data was still on its way here.
        val resumed = WatchLink.resume(applicationContext)
        val added = WatchLink.again(applicationContext) && resumed
        val done = try {
            ReminderActions.watch(applicationContext)
        } catch (e: Exception) {
            Log.w(TAG, "the watch's view failed: ${e::class.simpleName}")
            false
        }
        return if ((done || runAttemptCount >= MAX_RUNS) && (added || runAttemptCount >= MAX_ADD_RUNS)) Result.success() else Result.retry()
    }

    companion object {
        private const val TAG = "EnsydoWatch"
        internal const val NOW = "watch-now"
        internal const val DAY = "watch-day"
        private const val BACKOFF_S = 30L
        private const val MAX_RUNS = 5

        /** After that each start of the app tries it ([WatchLink.look]). */
        private const val MAX_ADD_RUNS = 10

        /** The view now. */
        fun soon(c: Context) = set(c, NOW, 0)

        /** The view at [day] (ms), when the day changes. */
        fun at(c: Context, day: Long) = set(c, DAY, maxOf(0, day - System.currentTimeMillis()))

        private fun set(c: Context, name: String, wait: Long) {
            try {
                val req = OneTimeWorkRequestBuilder<WatchWork>().addTag(name)
                    .setInitialDelay(wait, TimeUnit.MILLISECONDS)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_S, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(c).enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, req)
            } catch (e: Exception) {
                Log.w(TAG, "the watch's job couldn't be set: ${e::class.simpleName}")
            }
        }

        /** Logged out: nothing to show until the next account. */
        fun cancel(c: Context) {
            try {
                WorkManager.getInstance(c).cancelUniqueWork(NOW)
                WorkManager.getInstance(c).cancelUniqueWork(DAY)
            } catch (e: Exception) {
                Log.w(TAG, "the watch's jobs couldn't be taken away: ${e::class.simpleName}")
            }
        }
    }
}
