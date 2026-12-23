package com.ensydo.nativeapp.backup

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * The folder the daily backups go to (the web's `backupToFolder` with the Capacitor app's
 * BackupFolderPlugin): picked once with the Storage Access Framework, so it can be any folder or
 * provider (Drive, Nextcloud, Syncthing), not app storage, which uninstalling deletes; the
 * permission is persisted. Each backup is a new `ensydo-backup-<date>-<time>.zip` there; once it's
 * written, the earlier ones this install made go but the one before it and the newest complete
 * one (a run cut off half-way is cleaned up by the next). Backups it didn't make (another phone's,
 * a reinstall's, a download saved there) stay. Blocking: off the main thread.
 */
// @feature:backup.auto-folder
object BackupFolder {
    private const val TAG = "EnsydoBackup"
    private const val PREFS = "backup"
    private const val KEY_TREE = "tree"
    private const val KEY_LAST = "last"
    private const val KEY_MADE = "made"
    private const val MIME = "application/zip"

    /** The folder gets a new backup when the last is older than this (the web's `BACKUP_EVERY_MS`). */
    const val EVERY_MS = 24 * 60 * 60 * 1000L

    data class Folder(val uri: String, val name: String)

    /** The last backup written to the folder: when, how big, and the backups of this install still there (document IDs, newest first). */
    data class Last(val at: Long, val bytes: Long, val missing: Int, val ids: List<String>)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The picked folder's URI, if the app may still write there. */
    private fun tree(c: Context): Uri? {
        val uri = prefs(c).getString(KEY_TREE, null)?.let(Uri::parse) ?: return null
        val held = c.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission }
        return uri.takeIf { held }
    }

    fun folder(c: Context): Folder? = tree(c)?.let { Folder(it.toString(), name(c, it)) }

    private fun name(c: Context, tree: Uri): String {
        try {
            c.contentResolver.query(root(tree), arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0)?.let { n -> return n } }
        } catch (_: Exception) {
            // A provider that's gone: shown by its path.
        }
        return tree.lastPathSegment ?: tree.toString()
    }

    private fun root(tree: Uri) = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))

    /** The folder the user picked (OpenDocumentTree): kept, with the permission; the one before is let go. Null when it can't be kept. */
    fun chosen(c: Context, uri: Uri): Folder? {
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try {
            c.contentResolver.takePersistableUriPermission(uri, flags)
        } catch (e: SecurityException) {
            Log.w(TAG, "the folder's permission couldn't be kept")
            return null
        }
        val before = prefs(c).getString(KEY_TREE, null)
        if (before != uri.toString()) {
            release(c, before)
            // Its backups are another folder's.
            prefs(c).edit().putString(KEY_TREE, uri.toString()).remove(KEY_LAST).remove(KEY_MADE).apply()
        }
        return folder(c)
    }

    /** No more backups to a folder (Stop backing up): the permission let go, the last backup forgotten. */
    fun forget(c: Context) {
        release(c, prefs(c).getString(KEY_TREE, null))
        prefs(c).edit().remove(KEY_TREE).remove(KEY_LAST).remove(KEY_MADE).apply()
    }

    private fun release(c: Context, uri: String?) {
        uri ?: return
        try {
            c.contentResolver.releasePersistableUriPermission(
                Uri.parse(uri),
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        } catch (_: SecurityException) {
            // Not held any more.
        }
    }

    fun last(c: Context): Last? = try {
        prefs(c).getString(KEY_LAST, null)?.let { JSONObject(it) }?.let { o ->
            val ids = o.getJSONArray("ids")
            Last(o.getLong("at"), o.getLong("bytes"), o.optInt("missing"), List(ids.length()) { ids.getString(it) })
        }
    } catch (_: Exception) {
        null
    }

    /** A folder is picked and its last backup is a day old (or there's none). */
    fun due(c: Context, now: Long = System.currentTimeMillis()): Boolean {
        if (tree(c) == null) return false
        val last = last(c) ?: return true
        return now - last.at >= EVERY_MS || now < last.at
    }

    /**
     * Writes a backup into the folder: a new file named [name], filled by [write] ([skipped]: the
     * records it couldn't read); then this install's earlier backups there go but the one before
     * it and the newest complete one. The new file's document ID is written down before it's
     * filled, so a run cut off half-way is deleted by a later one. A failure deletes the
     * half-written file and returns null.
     */
    fun write(c: Context, name: String, skipped: Int = 0, write: (java.io.OutputStream) -> BackupZip.Written): BackupZip.Written? {
        val tree = tree(c) ?: return null
        val cr = c.contentResolver
        val doc = try {
            DocumentsContract.createDocument(cr, root(tree), MIME, name)
        } catch (e: Exception) {
            Log.w(TAG, "the backup file couldn't be made: ${e::class.simpleName}")
            null
        } ?: return null
        val id = DocumentsContract.getDocumentId(doc)
        saveMade(c, made(c) + Made(id, System.currentTimeMillis(), done = false, complete = false))
        val written = try {
            (cr.openOutputStream(doc, "w") ?: throw java.io.IOException("no stream")).use(write)
        } catch (e: Exception) {
            Log.w(TAG, "the backup file couldn't be written: ${e::class.simpleName}")
            if (delete(c, tree, id)) saveMade(c, made(c).filterNot { it.id == id })
            return null
        }
        val complete = written.missing == 0 && skipped == 0
        val now = System.currentTimeMillis()
        saveMade(c, made(c).map { if (it.id == id) it.copy(at = now, done = true, complete = complete) else it })
        val gone = toDrop(made(c), id).filter { delete(c, tree, it) }.toSet()
        val left = made(c).filterNot { it.id in gone }
        saveMade(c, left)
        val last = Last(now, written.bytes, written.missing, left.filter { it.done }.asReversed().map { it.id })
        prefs(c).edit().putString(
            KEY_LAST,
            JSONObject().put("at", last.at).put("bytes", last.bytes).put("missing", last.missing).put("ids", JSONArray(last.ids)).toString(),
        ).apply()
        return written
    }

    /**
     * A backup this install made in the folder: its document ID, when, whether it was finished
     * ([done]; one that isn't was cut off), and whether it's [complete] (no attachment missing,
     * no record skipped).
     */
    data class Made(val id: String, val at: Long, val done: Boolean, val complete: Boolean)

    /**
     * Which of [made] (in the order they were made) go once [newest] is written: all but it, the
     * finished one before it, and the newest complete one, which a backup with something missing
     * never pushes out; one that was cut off goes too. Only this install's: backups another
     * install or a download put in the folder are never touched.
     */
    internal fun toDrop(made: List<Made>, newest: String): List<String> {
        val done = made.filter { it.done }.asReversed()
        val keep = mutableSetOf(newest)
        done.firstOrNull { it.id != newest }?.let { keep += it.id }
        done.firstOrNull { it.complete }?.let { keep += it.id }
        return made.map { it.id }.filterNot { it in keep }
    }

    internal fun made(c: Context): List<Made> = try {
        val a = JSONArray(prefs(c).getString(KEY_MADE, "[]"))
        List(a.length()) { i ->
            val o = a.getJSONObject(i)
            Made(o.getString("id"), o.optLong("at"), o.optBoolean("done"), o.optBoolean("complete"))
        }
    } catch (_: Exception) {
        emptyList()
    }

    /** Written at once: the ID of a file about to be filled must be there if the process dies. */
    private fun saveMade(c: Context, made: List<Made>) {
        val a = JSONArray()
        for (m in made) a.put(JSONObject().put("id", m.id).put("at", m.at).put("done", m.done).put("complete", m.complete))
        prefs(c).edit().putString(KEY_MADE, a.toString()).commit()
    }

    /** Deletes this install's backup [id] from the folder: true once it's gone (or was already). */
    private fun delete(c: Context, tree: Uri, id: String): Boolean = try {
        DocumentsContract.deleteDocument(c.contentResolver, DocumentsContract.buildDocumentUriUsingTree(tree, id))
    } catch (_: java.io.FileNotFoundException) {
        true
    } catch (e: Exception) {
        // Tried again after the next backup.
        Log.w(TAG, "an earlier backup couldn't be deleted: ${e::class.simpleName}")
        false
    }
}
