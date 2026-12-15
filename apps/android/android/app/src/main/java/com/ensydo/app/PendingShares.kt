package com.ensydo.app

import android.content.Context
import android.util.Log
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Shared files waiting to be attached to a task (ShareIntentPlugin): copies in `dir/<share id>/`
 * and the list in `dir/pending.json`, each share with its files, title, text and the task it goes
 * into. A share made offline stays until the web app has attached each file (fileDone), or the
 * user logs out (clear). All instances share one lock: the plugin and logging out (Store.clear)
 * each make their own.
 */
class PendingShares(private val dir: File) {

    /** One file to copy in: its name, type (null: unknown) and a way to open it (null: unreadable). */
    class Incoming(val name: String, val type: String?, val open: () -> InputStream?)

    private val file get() = File(dir, "pending.json")

    /** The list (titles and texts sealed by the Keystore, Vault; plain from before). */
    fun read(): JSONArray = synchronized(LOCK) {
        try {
            parse(Vault.readSealed(file))
        } catch (e: Exception) {
            onError("reading pending shares failed", e)
            JSONArray()
        }
    }

    /** The list to change: a Keystore failure throws rather than read as empty (and drop shares). */
    private fun readToChange(): JSONArray = synchronized(LOCK) {
        try {
            parse(Vault.readSealed(file))
        } catch (e: org.json.JSONException) {
            onError("reading pending shares failed", e)
            JSONArray()
        }
    }

    private fun parse(s: String?) = if (s == null) JSONArray() else JSONArray(s)

    private fun write(all: JSONArray): Unit = synchronized(LOCK) {
        if (!dir.exists() && !dir.mkdirs()) throw IOException("can't create $dir")
        Vault.writeSealed(file, all.toString())
    }

    /** Copies the files in and lists them as one share. Files that can't be read are left out; none left, no share. */
    fun add(title: String, text: String, incoming: List<Incoming>): String? = synchronized(LOCK) {
        val id = UUID.randomUUID().toString()
        val shareDir = File(dir, id)
        if (!shareDir.mkdirs()) throw IOException("can't create $shareDir")
        val files = JSONArray()
        incoming.forEachIndexed { n, f ->
            // Numbered, so two files with the same name don't overwrite each other.
            val out = File(shareDir, "$n-${safeName(f.name)}")
            try {
                val input = f.open() ?: return@forEachIndexed
                input.use { i -> out.outputStream().use { o -> i.copyTo(o, 64 * 1024) } }
            } catch (e: Exception) {
                onError("copying a shared file failed", e)
                out.delete()
                return@forEachIndexed
            }
            files.put(
                JSONObject()
                    .put("path", out.absolutePath)
                    .put("name", f.name)
                    .put("type", f.type ?: "application/octet-stream")
                    .put("size", out.length())
            )
        }
        if (files.length() == 0) {
            shareDir.deleteRecursively()
            return@synchronized null
        }
        val all = readToChange()
        all.put(
            JSONObject()
                .put("id", id)
                .put("title", title)
                .put("text", text)
                .put("taskId", JSONObject.NULL)
                .put("files", files)
        )
        write(all)
        id
    }

    /** The task a share goes into, so a retry attaches to it instead of adding another. */
    fun setTask(id: String, taskId: String?): Unit = synchronized(LOCK) {
        val all = readToChange()
        for (i in 0 until all.length()) {
            val e = all.getJSONObject(i)
            if (e.getString("id") == id) e.put("taskId", taskId ?: JSONObject.NULL)
        }
        write(all)
    }

    /** A file attached (or given up on): deleted, and the share with it once it has none left. */
    fun fileDone(id: String, path: String): Unit = synchronized(LOCK) {
        val all = readToChange()
        val keep = JSONArray()
        for (i in 0 until all.length()) {
            val e = all.getJSONObject(i)
            if (e.getString("id") == id) {
                val files = e.getJSONArray("files")
                val left = JSONArray()
                for (j in 0 until files.length()) {
                    val f = files.getJSONObject(j)
                    if (f.getString("path") == path) File(path).delete() else left.put(f)
                }
                if (left.length() == 0) {
                    File(dir, id).deleteRecursively()
                    continue
                }
                e.put("files", left)
            }
            keep.put(e)
        }
        write(keep)
    }

    /** Logged out: every share and its files are deleted (the next account mustn't get them). */
    fun clear(): Unit = synchronized(LOCK) {
        if (dir.exists() && !dir.deleteRecursively()) onError("deleting shared files failed", IOException("can't delete $dir"))
    }

    /** Logs instead of failing (set by the plugin; tests leave it quiet). */
    var onError: (String, Exception) -> Unit = { _, _ -> }

    companion object {
        private val LOCK = Any()

        /** The app's pending shares (`filesDir/shared`). */
        fun of(c: Context) = PendingShares(File(c.filesDir, "shared")).apply {
            onError = { msg, e -> Log.e("ShareIntent", msg, e) }
        }

        /** A file name safe on disk: odd characters become "_", at most the last 100 characters. */
        fun safeName(name: String): String {
            val s = name.replace(Regex("[^A-Za-z0-9._ -]"), "_")
            return if (s.length > 100) s.substring(s.length - 100) else s
        }
    }
}
