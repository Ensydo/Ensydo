package com.ensydo.nativeapp.backup

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import com.ensydo.nativeapp.AppId
import org.json.JSONArray
import org.json.JSONObject

/**
 * The folder the daily backups go to (the web's `backupToFolder` with the Capacitor app's
 * BackupFolderPlugin): picked once with the Storage Access Framework, so it can be any folder or
 * provider (Drive, Nextcloud, Syncthing), not app storage, which uninstalling deletes; the
 * permission is persisted. Each backup is a new `ensydo-backup-<date>-<time>.zip` there; once it's
 * written, the earlier ones this install made go but the one before it and the newest complete
 * one (a run cut off half-way is cleaned up by the next). Backups it didn't make (another phone's,
 * a reinstall's, a download saved there) stay. The folder and the list of this install's backups
 * belong to the account or local profile that picked it ([owner], its user ID): another one, however
 * it came (a log-out, a session the server ended, a restored profile), sees no folder until it picks
 * one, and never deletes the backups of the one before. Blocking: off the main thread.
 */
// @feature:backup.auto-folder
object BackupFolder {
    private const val TAG = "EnsydoBackup"
    private const val PREFS = "backup"

    /**
     * Installed as the Capacitor app (AppId), whose own BackupFiles keeps the folder and its lists
     * under [PREFS] in another form, which would crash on ours: that file stays as it was, for the
     * data move to read and for going back to that app.
     */
    private const val SUCCESSOR_PREFS = "backup-native"
    private const val KEY_TREE = "tree"
    private const val KEY_LAST = "last"
    private const val KEY_OWNER = "owner"
    private const val KEY_NAME = "name"
    private const val KEY_TOLD = "lost-told"
    private const val MADE = "made:"
    private const val MIME = "application/zip"

    /** The folder gets a new backup when the last is older than this (the web's `BACKUP_EVERY_MS`). */
    const val EVERY_MS = 24 * 60 * 60 * 1000L

    data class Folder(val uri: String, val name: String)

    /** The last backup written to the folder: when, how big, and the backups of this install still there (document IDs, newest first). */
    data class Last(val at: Long, val bytes: Long, val missing: Int, val ids: List<String>)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(prefsName(c.packageName), Context.MODE_PRIVATE)

    internal fun prefsName(id: String) = if (id == AppId.CAPACITOR) SUCCESSOR_PREFS else PREFS

    /** The folder [owner] picked, if the app may still write there. */
    private fun tree(c: Context, owner: String): Uri? {
        if (prefs(c).getString(KEY_OWNER, null) != owner) return null
        val uri = prefs(c).getString(KEY_TREE, null)?.let(Uri::parse) ?: return null
        return uri.takeIf { held(c, it) }
    }

    private fun held(c: Context, uri: Uri) = c.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission }

    fun folder(c: Context, owner: String): Folder? = tree(c, owner)?.let { Folder(it.toString(), name(c, it)) }

    /**
     * The name of the folder [owner] picked when the app can't write there any more: its permission
     * withdrawn (a provider signed out, the app's access taken away) or the folder deleted. Null
     * when none is picked or it's there. Such a folder gets no backups until one is picked again.
     */
    fun lost(c: Context, owner: String): String? {
        if (prefs(c).getString(KEY_OWNER, null) != owner) return null
        val uri = prefs(c).getString(KEY_TREE, null)?.let(Uri::parse) ?: return null
        if (held(c, uri) && reachable(c, uri)) return null
        return prefs(c).getString(KEY_NAME, null) ?: uri.lastPathSegment ?: uri.toString()
    }

    /** Whether the user was told that [lost]'s folder is gone (once per folder, until one is picked). */
    fun toldLost(c: Context): Boolean = prefs(c).getString(KEY_TOLD, null).let { it != null && it == prefs(c).getString(KEY_TREE, null) }

    fun setToldLost(c: Context) {
        prefs(c).edit().putString(KEY_TOLD, prefs(c).getString(KEY_TREE, null)).apply()
    }

    /** The folder is back (a short outage): a later loss of it is told again. */
    fun backAgain(c: Context) {
        if (prefs(c).contains(KEY_TOLD)) prefs(c).edit().remove(KEY_TOLD).apply()
    }

    /** The folder still answers: a provider throws (or answers nothing) for one that was deleted. */
    private fun reachable(c: Context, tree: Uri): Boolean = try {
        c.contentResolver.query(root(tree), arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID), null, null, null)?.use { it.moveToFirst() } ?: false
    } catch (_: Exception) {
        false
    }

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

    /**
     * The folder [owner] picked (OpenDocumentTree): kept, with the permission; the one before is let
     * go. Null when it can't be kept. The lists of this install's backups stay only when it's the
     * same folder and its permission was still held: a prefs file copied to a new phone (which
     * doesn't get the permission) names the old phone's backups, which aren't this one's to delete.
     */
    @Synchronized
    fun chosen(c: Context, uri: Uri, owner: String): Folder? {
        val before = prefs(c).getString(KEY_TREE, null)
        val same = before == uri.toString() && held(c, uri)
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try {
            c.contentResolver.takePersistableUriPermission(uri, flags)
        } catch (e: SecurityException) {
            Log.w(TAG, "the folder's permission couldn't be kept")
            return null
        }
        val e = prefs(c).edit()
        if (!same) {
            if (before != uri.toString()) release(c, before)
            // Its backups are another folder's, or another phone's.
            e.putString(KEY_TREE, uri.toString()).remove(KEY_LAST)
            for (k in madeKeys(c)) e.remove(k)
        }
        // The last backup was another account's.
        if (prefs(c).getString(KEY_OWNER, null) != owner) e.remove(KEY_LAST)
        e.putString(KEY_OWNER, owner).remove(KEY_TOLD).commit()
        return folder(c, owner)?.also { prefs(c).edit().putString(KEY_NAME, it.name).apply() }
    }

    /** No more backups to a folder (Stop backing up, a log-out): the permission let go, the last backup and the lists forgotten. */
    @Synchronized
    fun forget(c: Context) {
        release(c, prefs(c).getString(KEY_TREE, null))
        val e = prefs(c).edit().remove(KEY_TREE).remove(KEY_LAST).remove(KEY_OWNER).remove(KEY_NAME).remove(KEY_TOLD)
        for (k in madeKeys(c)) e.remove(k)
        e.apply()
        BackupNotice.clear(c)
    }

    private fun madeKeys(c: Context) = prefs(c).all.keys.filter { it.startsWith(MADE) }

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

    fun last(c: Context, owner: String): Last? = try {
        if (prefs(c).getString(KEY_OWNER, null) != owner) null else prefs(c).getString(KEY_LAST, null)?.let { JSONObject(it) }?.let { o ->
            val ids = o.getJSONArray("ids")
            Last(o.getLong("at"), o.getLong("bytes"), o.optInt("missing"), List(ids.length()) { ids.getString(it) })
        }
    } catch (_: Exception) {
        null
    }

    /** A folder is picked and its last backup is a day old (or there's none). */
    fun due(c: Context, owner: String, now: Long = System.currentTimeMillis()): Boolean {
        if (tree(c, owner) == null) return false
        val last = last(c, owner) ?: return true
        return now - last.at >= EVERY_MS || now < last.at
    }

    /**
     * Writes a backup of [owner] into their folder: a new file named [name], filled by [write] ([skipped]: the
     * records it couldn't read; [unfetched]: the attachments there was no copy of to give it, null
     * when they're left out by the setting); then the earlier backups this install made there for
     * [owner] go but the ones [toDrop] keeps. The new file's document ID is written down before it's
     * filled, so a run cut off half-way is deleted by a later one. A failure deletes the
     * half-written file and returns null. When the folder is changed or let go meanwhile, the
     * finished file stays in the one it went to and nothing is noted of it: the new folder has no
     * backup yet.
     */
    fun write(c: Context, owner: String, name: String, skipped: Int, unfetched: Int?, write: (java.io.OutputStream) -> BackupZip.Written): BackupZip.Written? {
        val tree = tree(c, owner) ?: return null
        val cr = c.contentResolver
        val doc = try {
            DocumentsContract.createDocument(cr, root(tree), MIME, name)
        } catch (e: Exception) {
            Log.w(TAG, "the backup file couldn't be made: ${e::class.simpleName}")
            null
        } ?: return null
        val id = DocumentsContract.getDocumentId(doc)
        val noted = synchronized(this) {
            (tree(c, owner) == tree).also {
                if (it) saveMade(c, owner, made(c, owner) + Made(id, System.currentTimeMillis(), written = false, complete = false, files = unfetched != null))
            }
        }
        if (!noted) {
            delete(c, tree, id)
            return null
        }
        val written = try {
            (cr.openOutputStream(doc, "w") ?: throw java.io.IOException("no stream")).use(write)
        } catch (e: Exception) {
            Log.w(TAG, "the backup file couldn't be written: ${e::class.simpleName}")
            if (delete(c, tree, id)) synchronized(this) { saveMade(c, owner, made(c, owner).filterNot { it.id == id }) }
            return null
        }
        val missing = (unfetched ?: 0) + written.missing
        synchronized(this) {
            if (tree(c, owner) == tree) finished(c, owner, tree, id, written.bytes, missing, complete = missing == 0 && skipped == 0)
        }
        return written
    }

    /** The backup [id] is written: noted as the last one, and the earlier ones it replaces go. */
    private fun finished(c: Context, owner: String, tree: Uri, id: String, bytes: Long, missing: Int, complete: Boolean) {
        val now = System.currentTimeMillis()
        saveMade(c, owner, made(c, owner).map { if (it.id == id) it.copy(at = now, written = true, complete = complete) else it })
        val gone = toDrop(made(c, owner), id).filter { delete(c, tree, it) }.toSet()
        val left = made(c, owner).filterNot { it.id in gone }
        saveMade(c, owner, left)
        val last = Last(now, bytes, missing, left.filter { it.written }.asReversed().map { it.id })
        prefs(c).edit().putString(
            KEY_LAST,
            JSONObject().put("at", last.at).put("bytes", last.bytes).put("missing", last.missing).put("ids", JSONArray(last.ids)).toString(),
        ).apply()
    }

    /**
     * A backup this install made in the folder: its document ID, when, whether it was finished
     * ([written]; one that isn't was cut off), and whether it's [complete] (no attachment missing,
     * no record skipped). [files]: attachments were to be in it. Not [sure]: noted by a version that
     * called one complete whose attachments couldn't be fetched or were left out.
     */
    data class Made(val id: String, val at: Long, val written: Boolean, val complete: Boolean, val files: Boolean = true, val sure: Boolean = true)

    /**
     * Which of [made] (in the order they were made) go once [newest] is written: all but it, the
     * finished one before it, and the newest complete one, which a backup with something missing
     * never pushes out, nor one without attachments (switched off) the newest complete one with
     * them. Until there's one of those that's [Made.sure], every one that may be it stays. One that
     * was cut off goes too. Only this install's: backups another install or a download put in the
     * folder are never touched.
     */
    internal fun toDrop(made: List<Made>, newest: String): List<String> {
        val written = made.filter { it.written }.asReversed()
        val keep = mutableSetOf(newest)
        written.firstOrNull { it.id != newest }?.let { keep += it.id }
        written.firstOrNull { it.complete }?.let { keep += it.id }
        val whole = written.filter { it.complete && it.files }
        whole.firstOrNull { it.sure }?.let { keep += it.id } ?: whole.forEach { keep += it.id }
        return made.map { it.id }.filterNot { it in keep }
    }

    /** The backups this install made in the folder for [owner], in the order they were made. */
    internal fun made(c: Context, owner: String): List<Made> = try {
        val a = JSONArray(prefs(c).getString(MADE + owner, "[]"))
        List(a.length()) { i ->
            val o = a.getJSONObject(i)
            Made(o.getString("id"), o.optLong("at"), o.optBoolean("written"), o.optBoolean("complete"), o.optBoolean("files", true), sure = o.has("files"))
        }
    } catch (_: Exception) {
        emptyList()
    }

    /** Written at once: the ID of a file about to be filled must be there if the process dies. */
    private fun saveMade(c: Context, owner: String, made: List<Made>) {
        val a = JSONArray()
        for (m in made) {
            val o = JSONObject().put("id", m.id).put("at", m.at).put("written", m.written).put("complete", m.complete)
            a.put(if (m.sure) o.put("files", m.files) else o)
        }
        prefs(c).edit().putString(MADE + owner, a.toString()).commit()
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
