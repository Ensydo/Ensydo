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
 * complete, the folder's other backups go but the one before it (the last two stay, so a run cut
 * off half-way leaves nothing behind). Blocking: off the main thread.
 */
// @feature:backup.auto-folder
object BackupFolder {
    private const val TAG = "EnsydoBackup"
    private const val PREFS = "backup"
    private const val KEY_TREE = "tree"
    private const val KEY_LAST = "last"
    private const val MIME = "application/zip"
    const val PREFIX = "ensydo-backup-"

    /** The folder gets a new backup when the last is older than this (the web's `BACKUP_EVERY_MS`). */
    const val EVERY_MS = 24 * 60 * 60 * 1000L

    data class Folder(val uri: String, val name: String)

    /** The last backup written to the folder: when, how big, and the folder's last two (document IDs, newest first). */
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
            prefs(c).edit().putString(KEY_TREE, uri.toString()).remove(KEY_LAST).apply()
        }
        return folder(c)
    }

    /** No more backups to a folder (Stop backing up): the permission let go, the last backup forgotten. */
    fun forget(c: Context) {
        release(c, prefs(c).getString(KEY_TREE, null))
        prefs(c).edit().remove(KEY_TREE).remove(KEY_LAST).apply()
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
     * Writes a backup into the folder: a new file named [name], filled by [write]; then the
     * folder's other backups go but the one before. A failure deletes the half-written file and
     * returns null.
     */
    fun write(c: Context, name: String, write: (java.io.OutputStream) -> BackupZip.Written): BackupZip.Written? {
        val tree = tree(c) ?: return null
        val cr = c.contentResolver
        val doc = try {
            DocumentsContract.createDocument(cr, root(tree), MIME, name)
        } catch (e: Exception) {
            Log.w(TAG, "the backup file couldn't be made: ${e::class.simpleName}")
            null
        } ?: return null
        val written = try {
            (cr.openOutputStream(doc, "w") ?: throw java.io.IOException("no stream")).use(write)
        } catch (e: Exception) {
            Log.w(TAG, "the backup file couldn't be written: ${e::class.simpleName}")
            runCatching { DocumentsContract.deleteDocument(cr, doc) }
            return null
        }
        val id = DocumentsContract.getDocumentId(doc)
        val before = last(c)?.ids.orEmpty().take(1)
        prune(c, tree, (before + id).toSet())
        val last = Last(System.currentTimeMillis(), written.bytes, written.missing, listOf(id) + before)
        prefs(c).edit().putString(
            KEY_LAST,
            JSONObject().put("at", last.at).put("bytes", last.bytes).put("missing", last.missing).put("ids", JSONArray(last.ids)).toString(),
        ).apply()
        return written
    }

    /** Deletes the folder's backups (`ensydo-backup-*`) but [keep]. */
    private fun prune(c: Context, tree: Uri, keep: Set<String>) {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        val drop = mutableListOf<String>()
        try {
            c.contentResolver.query(children, cols, null, null, null)?.use { cur ->
                while (cur.moveToNext()) {
                    val id = cur.getString(0)
                    val name = cur.getString(1) ?: continue
                    if (name.startsWith(PREFIX) && id !in keep) drop += id
                }
            }
        } catch (_: Exception) {
            return
        }
        for (id in drop) runCatching { DocumentsContract.deleteDocument(c.contentResolver, DocumentsContract.buildDocumentUriUsingTree(tree, id)) }
    }
}
