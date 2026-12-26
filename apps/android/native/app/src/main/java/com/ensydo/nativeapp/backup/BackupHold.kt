package com.ensydo.nativeapp.backup

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.ensydo.nativeapp.core.OffMain
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withTimeoutOrNull

/** How far a backup's file is: bytes written, and about how many it will be. */
@Immutable
data class BackupProgress(val done: Long, val total: Long)

/**
 * The backup the open app is making (`AppViewModel.writeBackup`), kept going when the user leaves:
 * Android freezes an app in the background after a few seconds, and the file would stay half
 * written. A job of ours ([BackupHoldWork]) runs as long as the backup does, and an app with a
 * running job isn't frozen. The Capacitor app held a foreground service for it (BackupService),
 * whose permission and Play declaration this app does without (docs/native-switch.md).
 *
 * Only the job shows the progress notification, so none stays when Android ends the job (after
 * about 10 minutes; it starts again later, while the backup still runs) or the app.
 */
// @feature:backup.auto-folder
object BackupHold {
    private const val TAG = "EnsydoBackup"
    const val NAME = "backup-hold"

    /** Quick backups pass unseen, as the Capacitor app's: Android held its service's notification back this long. */
    internal const val SHOW_AFTER_MS = 10_000L

    /** How often the progress moves on, on screen and in the notification. */
    internal const val STEP_MS = 500L

    /** One backup under way. [notify]: its progress and end are notified (the folder's; a download's file is the user's own to watch). */
    class Run internal constructor(val notify: Boolean, private val clock: () -> Long) {
        internal val id = UUID.randomUUID().toString()
        private val started = clock()
        internal val ended = CompletableDeferred<Unit>()

        /** Null until its size is known (its entries and attachments are being gathered). */
        val progress = MutableStateFlow<BackupProgress?>(null)
        private var last: Long? = null

        /** Its file is being written, which goes on without the app's screens: only the write ends it now. */
        @Volatile
        var writing = false

        internal val quietFor get() = (SHOW_AFTER_MS - (clock() - started)).coerceAtLeast(0)

        /** From the thread that writes the file, for every piece: told every [STEP_MS], so a quick one shows no bar at all. */
        fun at(done: Long, total: Long) {
            val now = clock()
            val before = last
            if (before != null && now - before < STEP_MS) return
            last = now
            if (before == null) return
            progress.value = BackupProgress(done.coerceAtMost(total), total)
        }
    }

    @Volatile
    internal var run: Run? = null
        private set

    fun start(notify: Boolean, clock: () -> Long = SystemClock::elapsedRealtime) = Run(notify, clock).also { run = it }

    /** Sets the job for [r]. Off the main thread. */
    fun hold(c: Context, r: Run) {
        OffMain.check("BackupHold.hold")
        if (r.ended.isCompleted) return
        try {
            val req = OneTimeWorkRequestBuilder<BackupHoldWork>().setInputData(workDataOf(BackupHoldWork.RUN to r.id)).build()
            WorkManager.getInstance(c).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, req)
        } catch (e: Exception) {
            // The backup goes on without it, as long as the app is open.
            Log.w(TAG, "the backup's job couldn't be set: ${e::class.simpleName}")
        }
    }

    /** [r] is over: its job ends, and the notification with it. */
    fun end(r: Run) {
        if (run === r) run = null
        r.ended.complete(Unit)
    }

    /**
     * Tells how [r], [owner]'s, went: a failure always, a backup saved ([bytes]) only after one
     * long enough for its progress to be seen. Nothing once the folder isn't theirs any more (a
     * log-out meanwhile). Off the main thread.
     */
    fun tell(c: Context, r: Run, owner: String, bytes: Long?) {
        if (!r.notify || BackupFolder.folder(c, owner) == null) return
        if (bytes == null) BackupNotice.failed(c) else BackupNotice.saved(c, bytes, long = r.quietFor == 0L)
    }
}

/** Runs while its backup does ([BackupHold]), and shows how far it is. */
class BackupHoldWork(c: Context, params: WorkerParameters) : CoroutineWorker(c, params) {
    override suspend fun doWork(): Result {
        try {
            // None: the app was ended with its backup, which the daily job makes again.
            val r = BackupHold.run?.takeIf { it.id == inputData.getString(RUN) } ?: return Result.success()
            if (!r.notify) {
                r.ended.await()
                return Result.success()
            }
            withTimeoutOrNull(r.quietFor) { r.ended.await() }
            var shown: BackupProgress? = null
            var first = true
            while (!r.ended.isCompleted) {
                val now = r.progress.value
                if (first || now != shown) BackupNotice.progress(applicationContext, now)
                first = false
                shown = now
                withTimeoutOrNull(BackupHold.STEP_MS) { r.ended.await() }
            }
            return Result.success()
        } finally {
            BackupNotice.progressGone(applicationContext)
        }
    }

    companion object {
        const val RUN = "run"
    }
}
