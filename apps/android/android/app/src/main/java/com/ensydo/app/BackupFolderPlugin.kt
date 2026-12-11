package com.ensydo.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.util.Base64
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID

/**
 * The folder the encrypted backups go to (apps/web src/lib/backup.ts): picked once with the
 * Storage Access Framework, so it can be any folder or provider (Drive, Nextcloud, Syncthing),
 * not app storage, which uninstalling deletes. The permission is persisted. The web code writes
 * a backup in pieces (`create`, `write`, `close`) and says which earlier ones to keep; a long one
 * reports `progress`, shown in a notification (BackupService). It reads the newest earlier one
 * (`openLatest`, `read`, `closeRead`) for attachments the app's cache lacks, before the server.
 */
@CapacitorPlugin(name = "BackupFolder")
class BackupFolderPlugin : Plugin() {

    private class Open(val doc: Uri, val out: OutputStream) {
        var bytes = 0L
        val started = System.currentTimeMillis()
        /** BackupService runs for it, with the notification */
        var service = false
        /** Long enough that its notification was seen (Android holds it back ~10 s) */
        val long get() = service && System.currentTimeMillis() - started > 10_000
    }

    private val open = HashMap<String, Open>()
    private val reading = HashMap<String, InputStream>()

    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The picked folder, if the app may still write there. */
    private fun tree(): Uri? {
        val uri = prefs.getString(KEY_TREE, null)?.let(Uri::parse) ?: return null
        val held = context.contentResolver.persistedUriPermissions.any {
            it.uri == uri && it.isWritePermission
        }
        return if (held) uri else null
    }

    private fun describe(tree: Uri?): JSObject {
        val r = JSObject()
        if (tree == null) return r
        r.put("uri", tree.toString())
        r.put("name", folderName(tree))
        return r
    }

    private fun folderName(tree: Uri): String {
        val doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        try {
            context.contentResolver.query(doc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) return c.getString(0) }
        } catch (_: Exception) {
            // A provider that's gone: shown by its path.
        }
        return tree.lastPathSegment ?: ""
    }

    @PluginMethod
    fun folder(call: PluginCall) {
        call.resolve(describe(tree()))
    }

    /** Lets the user pick the folder; resolves without `uri` if they backed out. */
    @PluginMethod
    fun choose(call: PluginCall) {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        // Opens at the folder picked before, else at Documents (a hint: providers may ignore it).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            i.putExtra(
                DocumentsContract.EXTRA_INITIAL_URI,
                tree() ?: DocumentsContract.buildDocumentUri(EXTERNAL_STORAGE, "primary:Documents"),
            )
        }
        i.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
        )
        startActivityForResult(call, i, "chosen")
    }

    @ActivityCallback
    private fun chosen(call: PluginCall, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            call.resolve(describe(tree()))
            return
        }
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try {
            context.contentResolver.takePersistableUriPermission(uri, flags)
        } catch (e: SecurityException) {
            call.reject("Can't keep access to that folder", e)
            return
        }
        release(uri)
        prefs.edit().putString(KEY_TREE, uri.toString()).apply()
        call.resolve(describe(uri))
    }

    /** No more backups to a folder. */
    @PluginMethod
    fun forget(call: PluginCall) {
        release(null)
        prefs.edit().remove(KEY_TREE).apply()
        call.resolve()
    }

    /** Gives up the permission of the folder picked before, unless it's `keep`. */
    private fun release(keep: Uri?) {
        val old = prefs.getString(KEY_TREE, null)?.let(Uri::parse) ?: return
        if (old == keep) return
        try {
            context.contentResolver.releasePersistableUriPermission(
                old,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        } catch (_: SecurityException) {
            // Not held any more.
        }
    }

    /** Starts a new file in the folder: `{ handle, id }` (`id`: its document ID, for `close`). */
    @PluginMethod
    fun create(call: PluginCall) {
        val tree = tree() ?: return call.reject("No backup folder", "no_folder")
        val name = call.getString("name") ?: return call.reject("No name")
        try {
            val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
            val doc = DocumentsContract.createDocument(context.contentResolver, parent, MIME, name)
                ?: return call.reject("Couldn't create the file", "no_file")
            val out = context.contentResolver.openOutputStream(doc, "w")
                ?: return call.reject("Couldn't write the file", "no_file")
            val handle = UUID.randomUUID().toString()
            val f = Open(doc, out)
            synchronized(open) { open[handle] = f }
            f.service = BackupNotice.start(context)
            keepRenderer(true)
            val r = JSObject()
            r.put("handle", handle)
            r.put("id", DocumentsContract.getDocumentId(doc))
            call.resolve(r)
        } catch (e: Exception) {
            call.reject(e.message ?: "Couldn't create the file", "no_file", e)
        }
    }

    /** Appends a piece (base64) to a file started with `create`. */
    @PluginMethod
    fun write(call: PluginCall) {
        val f = synchronized(open) { open[call.getString("handle")] } ?: return call.reject("Not open")
        try {
            val data = Base64.decode(call.getString("data") ?: "", Base64.DEFAULT)
            f.out.write(data)
            f.bytes += data.size
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: "Write failed", "write", e)
        }
    }

    /** How far a file started with `create` is (`done` of `total` bytes): its notification. */
    @PluginMethod
    fun progress(call: PluginCall) {
        val f = synchronized(open) { open[call.getString("handle")] } ?: return call.reject("Not open")
        if (f.service) BackupNotice.update(context, call.data.optLong("done"), call.data.optLong("total"))
        call.resolve()
    }

    /**
     * Finishes a file, then deletes the folder's other backups (`ensydo-backup-*`) but the ones in
     * `keep` (document IDs): earlier complete ones, so a run cut off half-way leaves nothing behind.
     * Resolves with the file's size.
     */
    @PluginMethod
    fun close(call: PluginCall) {
        val handle = call.getString("handle")
        val f = synchronized(open) { open.remove(handle) } ?: return call.reject("Not open")
        keepRenderer(false)
        try {
            f.out.flush()
            f.out.close()
        } catch (e: Exception) {
            delete(f.doc)
            BackupNotice.finish(context, null, f.long)
            return call.reject(e.message ?: "Write failed", "write", e)
        }
        BackupNotice.finish(context, f.bytes, f.long)
        val keep = call.getArray("keep", JSArray())!!.toList<String>().toMutableSet()
        keep.add(DocumentsContract.getDocumentId(f.doc))
        val tree = tree()
        if (tree != null) prune(tree, keep)
        call.resolve()
    }

    /** Gives up a file started with `create` and deletes it. */
    @PluginMethod
    fun abort(call: PluginCall) {
        val f = synchronized(open) { open.remove(call.getString("handle")) }
        if (f != null) {
            keepRenderer(false)
            try {
                f.out.close()
            } catch (_: Exception) {
            }
            delete(f.doc)
            BackupNotice.finish(context, null, f.long)
        }
        call.resolve()
    }

    /**
     * Opens the newest finished backup in the folder (by name: `ensydo-backup-<date>-<time>`, not
     * one being written) to `read`. Resolves with its `handle`, or without one when there's none.
     */
    @PluginMethod
    fun openLatest(call: PluginCall) {
        val tree = tree() ?: return call.resolve(JSObject())
        val writing = synchronized(open) { open.values.map { DocumentsContract.getDocumentId(it.doc) }.toSet() }
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        var latest: Pair<String, String>? = null
        try {
            context.contentResolver.query(children, cols, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0)
                    val name = c.getString(1) ?: continue
                    if (!name.startsWith(PREFIX) || id in writing) continue
                    if (latest == null || name > latest!!.second) latest = id to name
                }
            }
            val id = latest?.first ?: return call.resolve(JSObject())
            val input = context.contentResolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, id))
                ?: return call.resolve(JSObject())
            val handle = UUID.randomUUID().toString()
            synchronized(reading) { reading[handle] = input.buffered(READ_MAX) }
            val r = JSObject()
            r.put("handle", handle)
            call.resolve(r)
        } catch (e: Exception) {
            call.resolve(JSObject())
        }
    }

    /** The next bytes (base64, up to `length`) of a file opened with `openLatest`; "" at its end. */
    @PluginMethod
    fun read(call: PluginCall) {
        val input = synchronized(reading) { reading[call.getString("handle")] } ?: return call.reject("Not open")
        val length = call.getInt("length", READ_MAX)!!.coerceIn(1, READ_MAX)
        try {
            val buf = ByteArray(length)
            var got = 0
            while (got < length) {
                val n = input.read(buf, got, length - got)
                if (n < 0) break
                got += n
            }
            val r = JSObject()
            r.put("data", Base64.encodeToString(buf, 0, got, Base64.NO_WRAP))
            call.resolve(r)
        } catch (e: Exception) {
            call.reject(e.message ?: "Read failed", "read", e)
        }
    }

    @PluginMethod
    fun closeRead(call: PluginCall) {
        val input = synchronized(reading) { reading.remove(call.getString("handle")) }
        try {
            input?.close()
        } catch (_: Exception) {
        }
        call.resolve()
    }

    /**
     * While a backup is written, the WebView's renderer keeps its priority when the app isn't on
     * screen. By default Chromium lets it drop as soon as the WebView is hidden, so Android froze
     * the renderer (and the backup with it) while the user was elsewhere, even with BackupService
     * running: a 145 MB backup took an hour instead of a few minutes (ZJ5qdHoE).
     */
    private fun keepRenderer(keep: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val busy = keep || synchronized(open) { open.isNotEmpty() }
        bridge.executeOnMainThread {
            bridge.webView?.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, !busy)
        }
    }

    private fun delete(doc: Uri) {
        try {
            DocumentsContract.deleteDocument(context.contentResolver, doc)
        } catch (_: Exception) {
            // Left for the next run's prune.
        }
    }

    private fun prune(tree: Uri, keep: Set<String>) {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        val drop = mutableListOf<String>()
        try {
            context.contentResolver.query(children, cols, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0)
                    val name = c.getString(1) ?: continue
                    if (name.startsWith(PREFIX) && id !in keep) drop.add(id)
                }
            }
        } catch (_: Exception) {
            return
        }
        for (id in drop) delete(DocumentsContract.buildDocumentUriUsingTree(tree, id))
    }

    companion object {
        private const val PREFS = "backup"
        private const val KEY_TREE = "tree"
        private const val MIME = "application/zip"
        private const val EXTERNAL_STORAGE = "com.android.externalstorage.documents"
        const val PREFIX = "ensydo-backup-"
        /** The most a `read` hands over at once (the bridge carries it as one string) */
        private const val READ_MAX = 2 * 1024 * 1024
    }
}
