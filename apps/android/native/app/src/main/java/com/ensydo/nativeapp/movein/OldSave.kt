package com.ensydo.nativeapp.movein

import android.content.Context
import android.net.Uri
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.backup.BackupZip
import com.ensydo.nativeapp.backup.PickedFile
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Transfers
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The tasks of a profile on this phone only as a backup file, for when they don't move ([Mover.copy]):
 * the app's normal backup, sealed, which its recovery key opens. A core of its own ([BesideCore]) makes
 * it over a copy of the old data in [folder]. The old data stays as it is, whatever becomes of the file.
 *
 * All of [folder] is sealed, and it goes with [close]: after the file is written, given up or failed.
 * One left by a killed process goes at the next try or start ([clear]). Blocking, off the main thread.
 */
internal class OldSave private constructor(
    private val app: Context,
    private val folder: File,
    private val core: BesideCore,
    /** What of the old data isn't in the copy. */
    private val left: Long,
) : AutoCloseable {
    /** Whether its recovery key was ever shown: without one, nobody could open the file. */
    fun keyKnown(): Boolean {
        val note = core.ask(account("backupState")) { it as? AccountNote.BackupState ?: it as? AccountNote.Failed }
        return (note as? AccountNote.BackupState ?: throw IOException("state")).recoveryKnown
    }

    /** A new recovery key, to be shown: this file's. */
    fun newKey(): String {
        val note = core.ask(account("localRecoveryKey")) { it as? AccountNote.NewRecoveryKey ?: it as? AccountNote.Failed }
        return (note as? AccountNote.NewRecoveryKey ?: throw IOException("key")).key
    }

    /** The new key typed again; null when it's right, else why not (the core's code). */
    fun saveKey(typed: String): String? {
        val note = core.ask(account("saveRecoveryKey").put("typed", typed)) { n -> n.takeIf { it is AccountNote.RecoveryKeySaved || it is AccountNote.Failed } }
        return if (note is AccountNote.RecoveryKeySaved) null else (note as? AccountNote.Failed)?.code ?: "failed"
    }

    /** Writes the file into the document [uri]; how much of the old data isn't in it. [room] throws [Full] when that many bytes don't fit. */
    fun write(uri: Uri, room: (Long) -> Unit): Long {
        val note = core.ask(account("writeBackup").put("local", true).put("manifest", MANIFEST).put("records", RECORDS)) {
            it as? AccountNote.BackupWritten ?: it as? AccountNote.Failed
        }
        val written = note as? AccountNote.BackupWritten ?: throw IOException("entries")
        // Tasks opened, but not one is in it (their lists' keys don't open): no copy, whatever it's called.
        if (written.records == 0) throw IOException("empty")
        val listed = core.ask(AppViewModel.event("files", "backupFiles").put("now", System.currentTimeMillis()).put("transfer", "copy").put("fetch", false)) { n ->
            (n as? FilesNote.Done)?.takeIf { it.transfer == "copy" }
        }
        if (listed?.outcome != "backupFiles") throw IOException("files")
        val entries = listed.backupFiles.map {
            if (!Transfers.isBare(it.file)) throw IOException("name")
            it to File(files(folder), it.file)
        }
        val manifest = File(folder, MANIFEST)
        val records = File(folder, RECORDS)
        room(manifest.length() + records.length() + entries.sumOf { it.second.length() })
        val zip = PickedFile.write(app, uri, File(folder, "copy.zip")) { BackupZip.write(it, manifest, records, System.currentTimeMillis(), entries) } ?: throw IOException("zip")
        return left + written.skipped + listed.missing + zip.missing
    }

    override fun close() {
        try {
            core.close()
        } finally {
            folder.deleteRecursively()
            live.set(false)
        }
    }

    private fun account(name: String) = AppViewModel.event("account", name).put("now", System.currentTimeMillis())

    /** What [Mover] filled the store with: its [key], profile [id], and how much of the old data isn't in it. */
    class Filled(val key: String, val id: String, val left: Long)

    companion object {
        private const val MANIFEST = "backup.json"
        private const val RECORDS = "records.msgpack"

        /** How long one step of the core may take: a big profile on a slow phone. */
        private const val STEP_MS = 180_000L

        /** One is being made or open in this process: nobody else clears its folder. */
        private val live = AtomicBoolean(false)

        private fun folder(c: Context) = File(MoveGate.dir(c), "copy")

        fun store(folder: File) = File(folder, "copy.db")

        /** The profile's attachments, sealed as they were, by the names a core asks for. */
        fun files(folder: File) = File(folder, "files")

        /** What a killed process left. */
        fun clear(c: Context) {
            if (live.compareAndSet(false, true)) {
                try {
                    folder(c).deleteRecursively()
                } finally {
                    live.set(false)
                }
            }
        }

        /** [fill] puts the old data into an empty folder; null when it can't, or another one is still open. */
        suspend fun make(app: Context, fill: suspend (File) -> Filled?): OldSave? {
            if (!live.compareAndSet(false, true)) return null
            val folder = folder(app)
            var core: BesideCore? = null
            var made: OldSave? = null
            try {
                if (folder.exists() && !folder.deleteRecursively()) throw IOException("can't clear the copy")
                if (!folder.mkdirs()) throw IOException("can't make the copy")
                val filled = fill(folder) ?: return null
                // The person may take their time with the key and the picker: no end but a step's.
                core = BesideCore(app, store(folder), filled.key, filled.id, STEP_MS, Long.MAX_VALUE) { net ->
                    Transfers(folder, File(folder, "kept"), net, files(folder)) { null }
                }
                if (!core.ready()) throw IOException("the copy didn't open")
                made = OldSave(app, folder, core, filled.left + if (core.warned) 1 else 0)
                return made
            } finally {
                if (made == null) {
                    try {
                        core?.close()
                    } finally {
                        folder.deleteRecursively()
                        live.set(false)
                    }
                }
            }
        }
    }
}
