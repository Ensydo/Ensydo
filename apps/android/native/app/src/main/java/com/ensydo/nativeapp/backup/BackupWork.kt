package com.ensydo.nativeapp.backup

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.reminders.ReminderActions
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.concurrent.withLock

/**
 * The backup folder's daily backup while the app is closed ([BackupFolder]; the web's
 * `backupIfDue`, which the app itself runs after its first sync): a job every few hours that makes
 * one when the last is a day old. With the app's core open, that core makes it
 * ([ReminderActions.Live.backup]); otherwise a core of its own over the app's store, under
 * [ReminderActions.gate] as a background sync's, never beside the app's: the core writes the
 * entries (`writeBackup`) and lists the attachments (`backupFiles`, downloading the ones this
 * device hasn't kept when there's a server), which are zipped into a new file in the folder.
 * The job is set while a folder is picked ([schedule], [cancel]).
 */
// @feature:backup.auto-folder
object BackupRun {
    private const val TAG = "EnsydoBackup"

    /** The longest a run takes, opening to closing: inside WorkManager's 10 minutes. */
    private const val BUDGET_MS = 8 * 60_000L

    /** How long each of the core's steps may take. */
    private const val STEP_MS = 60_000L

    enum class Outcome { Skipped, Written, Failed }

    fun run(c: Context, stopped: () -> Boolean): Outcome {
        OffMain.check("BackupRun.run")
        val s = DeviceKeys(c).session() ?: return Outcome.Skipped
        // A folder deleted or out of reach: the user is told (once), nothing is written or deleted.
        BackupFolder.lost(c, s.userId)?.let {
            Log.w(TAG, "the backup folder can't be reached")
            BackupNotice.lost(c, it)
            return Outcome.Skipped
        }
        BackupFolder.backAgain(c)
        // Only into the folder this account or profile picked.
        if (!BackupFolder.due(c, s.userId)) return Outcome.Skipped
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        ReminderActions.live?.let { return if (it.backup(deadline)) Outcome.Written else Outcome.Skipped }
        val stop = { stopped() || ReminderActions.appWaiting.get() > 0 || ReminderActions.actionWaiting.get() > 0 }
        if (stop()) return Outcome.Skipped
        return ReminderActions.gate.withLock {
            ReminderActions.live?.let { return if (it.backup(deadline)) Outcome.Written else Outcome.Skipped }
            val notes = ReminderActions.Notes(deadline, stop)
            val d = try {
                ReminderActions.open(c, s, notes, files = true)
            } catch (e: Exception) {
                Log.w(TAG, "the backup's core didn't open: ${e::class.simpleName}")
                null
            } ?: return if (stop()) Outcome.Skipped else Outcome.Failed
            try {
                write(c, s, notes, stop) { e -> d.send { e } }
            } finally {
                d.closeAndWait(ReminderActions.closing)
            }
        }
    }

    private fun write(c: Context, s: Session, notes: ReminderActions.Notes, stop: () -> Boolean, send: (org.json.JSONObject) -> Boolean): Outcome {
        val now = System.currentTimeMillis()
        if (s.local) {
            // A local profile's backups open with its recovery key: none until it's noted.
            send(AppViewModel.event("account", "backupState").put("now", now))
            val known = notes.await(STEP_MS) { it as? AccountNote }
            if ((known as? AccountNote.BackupState)?.recoveryKnown != true) return Outcome.Skipped
        }
        val id = UUID.randomUUID().toString()
        val dir = Transfers.dirOf(c).apply { mkdirs() }
        val manifest = File(dir, "backup-$id.json")
        val records = File(dir, "backup-$id.msgpack")
        try {
            send(AppViewModel.event("account", "writeBackup").put("now", now).put("local", s.local).put("manifest", manifest.name).put("records", records.name))
            val written = notes.await(STEP_MS) { it as? AccountNote }
            if (written !is AccountNote.BackupWritten) {
                Log.w(TAG, "the backup's entries weren't written: $written")
                return Outcome.Failed
            }
            var files: FilesNote.Done? = null
            // @feature:backup.include-attachments
            if (c.getSharedPreferences("ensydo", 0).getBoolean("backupFiles", true)) {
                val transfer = "backup-$id"
                send(AppViewModel.event("files", "backupFiles").put("now", now).put("transfer", transfer).put("fetch", !s.local))
                files = notes.await(BUDGET_MS) { n -> (n as? FilesNote.Done)?.takeIf { it.transfer == transfer } }
                if (files?.outcome != "backupFiles") {
                    Log.w(TAG, "the backup's attachments couldn't be listed")
                    return Outcome.Failed
                }
            }
            val entries = files?.backupFiles.orEmpty().map { it to Transfers.copyOf(c, it.file) }
            // Under the gate: a stop (the app or a reminder's button waiting, WorkManager's) ends it,
            // and the unfinished file is deleted.
            val zip = BackupFolder.write(c, s.userId, backupName(), written.skipped, files?.missing) {
                BackupZip.write(it, manifest, records, System.currentTimeMillis(), entries, stop)
            }
            if (zip != null) BackupNotice.notFailed(c)
            return if (zip != null) Outcome.Written else if (stop()) Outcome.Skipped else Outcome.Failed
        } finally {
            manifest.delete()
            records.delete()
        }
    }
}

/** The daily backup's job ([BackupRun]): unique, every [HOURS] hours, a failed run tried again later. */
class BackupWork(c: Context, params: WorkerParameters) : Worker(c, params) {
    override fun doWork(): Result = when (BackupRun.run(applicationContext) { isStopped }) {
        BackupRun.Outcome.Failed -> Result.retry()
        else -> Result.success()
    }

    companion object {
        private const val TAG = "EnsydoBackup"
        const val NAME = "backup-folder"

        /** How often it looks whether a backup is due (one is, a day after the last). */
        private const val HOURS = 6L

        /** Sets the job; the one there stays as it is. Off the main thread. */
        fun schedule(c: Context) {
            try {
                val req = PeriodicWorkRequestBuilder<BackupWork>(HOURS, TimeUnit.HOURS)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.MINUTES)
                    .build()
                WorkManager.getInstance(c).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, req)
            } catch (e: Exception) {
                Log.w(TAG, "the daily backup couldn't be set: ${e::class.simpleName}")
            }
        }

        /** Takes the job away (Stop backing up). Off the main thread. */
        fun cancel(c: Context) {
            try {
                WorkManager.getInstance(c).cancelUniqueWork(NAME)
            } catch (e: Exception) {
                Log.w(TAG, "the daily backup couldn't be taken away: ${e::class.simpleName}")
            }
        }
    }
}
