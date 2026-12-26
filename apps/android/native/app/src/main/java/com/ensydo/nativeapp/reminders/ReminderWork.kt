package com.ensydo.nativeapp.reminders

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.capture.QuickAdds
import java.util.concurrent.TimeUnit

/**
 * The fallback for a reminder's button (x9r0Vqk6): a tap is written at once ([ReminderActions]),
 * but the process may be killed before it is (seconds after the tap, by the system or a task
 * killer). This job, set at every tap and kept by the system across a kill, writes what's still
 * waiting ([PendingActions], and [QuickAdds]' tasks) a little later, and again after a while if it couldn't (locked
 * Keystore, the core busy). Nothing waiting: it ends at once, no core opened.
 */
class ReminderWork(c: Context, params: WorkerParameters) : Worker(c, params) {
    override fun doWork(): Result {
        val c = applicationContext
        if (nothing(c)) return Result.success()
        val done = try {
            ReminderActions.write(c)
        } catch (e: Exception) {
            Log.w(TAG, "the reminder actions' job failed: ${e::class.simpleName}")
            false
        }
        // What a core failed MAX_TRIES times is dropped (PendingActions.tried); one that never got
        // as far as a core (not unlocked, say) waits for the next tap or the app's start.
        // A task typed over other apps is given up by no one: handed to the app's core, it's looked
        // at again until it's off the disk.
        return if (done && !QuickAdds.any(c) || nothing(c) || runAttemptCount >= MAX_RUNS) Result.success() else Result.retry()
    }

    private fun nothing(c: Context) = PendingActions.all(c).isEmpty() && !QuickAdds.any(c)

    companion object {
        private const val TAG = "EnsydoAlarms"
        private const val NAME = "reminder-actions"

        /** After the tap's own write has had its time (a receiver's ~10 s). */
        private const val DELAY_S = 30L

        /** Runs before it leaves the rest to the next tap or the app's start. */
        private const val MAX_RUNS = 6

        /** Sets the job (again: a later tap moves it on, the one job writes them all). */
        fun later(c: Context) {
            try {
                val req = OneTimeWorkRequestBuilder<ReminderWork>()
                    .setInitialDelay(DELAY_S, TimeUnit.SECONDS)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, DELAY_S, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(c).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, req)
            } catch (e: Exception) {
                // The tap's own write still runs; the next tap or alarm sets it again.
                Log.w(TAG, "the reminder actions' job couldn't be set: ${e::class.simpleName}")
            }
        }
    }
}
