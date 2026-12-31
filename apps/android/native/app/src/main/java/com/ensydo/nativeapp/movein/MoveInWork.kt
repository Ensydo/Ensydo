package com.ensydo.nativeapp.movein

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.reminders.NoticeGroup
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.ReminderActions
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking

/**
 * The move ([Mover]) without the app being opened: set when the phone installs the update, so
 * reminders go on ringing for someone who doesn't open the app that day. The same move as the
 * start's, never beside it. When it needs the person it says so once, in a notification.
 */
class MoveInWork(c: Context, params: WorkerParameters) : Worker(c, params) {
    override fun doWork(): Result {
        val c = applicationContext
        return when (val ended = runBlocking { Mover(c).run() }) {
            is Moved.Done -> {
                NoticeGroup.cancel(c) { it.tag == TAG && it.id == ID }
                if (ended.unreadable > 0) {
                    val n = ended.unreadable.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
                    tell(c, c.getString(R.string.move_in_left_title), c.resources.getQuantityString(R.plurals.move_in_left_text, n, n))
                }
                ReminderActions.moved(c)
                Result.success()
            }
            is Moved.Failed -> if (runAttemptCount + 1 < MAX_RUNS) Result.retry() else tell(c)
            is Moved.Locked, Moved.NoSpace -> tell(c)
        }
    }

    private fun tell(
        c: Context,
        title: String = c.getString(R.string.move_in_notice_title),
        body: String = c.getString(R.string.move_in_notice_body),
    ): Result {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, c.getString(R.string.channel_move_in), NotificationManager.IMPORTANCE_DEFAULT))
        val b = Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ERROR)
            .setContentIntent(Notices.open(c, TAG.hashCode()))
        NoticeGroup.post(c, TAG, ID, b, plain = true)
        return Result.failure()
    }

    companion object {
        private const val CHANNEL = "move"
        private const val TAG = "move"
        private const val ID = 1
        private const val NAME = "move-in"
        private const val MAX_RUNS = 4

        /** Sets the job if there's anything to move; off the main thread. */
        fun ifNeeded(c: Context) {
            if (MoveGate.settled(c)) return
            try {
                val req = OneTimeWorkRequestBuilder<MoveInWork>().setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES).build()
                WorkManager.getInstance(c).enqueueUniqueWork(NAME, ExistingWorkPolicy.KEEP, req)
            } catch (e: Exception) {
                // The app's next start moves it.
                Log.w("EnsydoMove", "the job couldn't be set: ${e::class.simpleName}")
            }
        }
    }
}
