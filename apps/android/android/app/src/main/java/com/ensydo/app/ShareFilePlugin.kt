package com.ensydo.app

import android.content.ClipData
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Shares an attachment with another app (apps/web src/lib/attachments.ts `shareFile`, the viewers' Share,
 * 5flV9Rrl): the WebView has no `navigator.share`. The web code hands the file over in pieces,
 * as for a download (`start`, `write`, `finish`); it's written to the app's cache (`shared/`, the
 * one folder file_paths.xml offers) and handed to Android's share sheet, without Ensydo itself in
 * it. What was shared a day ago or more is cleared at the next `start`: the receiving app may read
 * it a good while after the sheet closes (a mail draft keeps the file until it's sent).
 */
@CapacitorPlugin(name = "ShareFile")
class ShareFilePlugin : Plugin() {

    private class Open(val file: File, val out: FileOutputStream, val type: String)

    private val open = HashMap<String, Open>()

    /** Starts the file `{ name, type }`: resolves `{ handle }`. */
    @PluginMethod
    fun start(call: PluginCall) {
        val name = call.getString("name") ?: ""
        val type = call.getString("type")?.ifEmpty { null } ?: typeOf(name)
        try {
            clearOld(context)
            val file = place(context, name)
            val handle = UUID.randomUUID().toString()
            synchronized(open) { open[handle] = Open(file, FileOutputStream(file), type) }
            call.resolve(JSObject().put("handle", handle))
        } catch (e: Exception) {
            call.reject(e.message ?: "Couldn't create the file", "no_file", e)
        }
    }

    /** Appends a piece (base64). */
    @PluginMethod
    fun write(call: PluginCall) {
        val f = synchronized(open) { open[call.getString("handle")] } ?: return call.reject("Not open")
        try {
            f.out.write(Base64.decode(call.getString("data") ?: "", Base64.DEFAULT))
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: "Write failed", "write", e)
        }
    }

    /** Finishes the file and opens the share sheet with it; `ok: false` gives it up. */
    @PluginMethod
    fun finish(call: PluginCall) {
        val f = synchronized(open) { open.remove(call.getString("handle")) } ?: return call.reject("Not open")
        try {
            f.out.close()
        } catch (e: Exception) {
            f.file.delete()
            return call.reject(e.message ?: "Write failed", "write", e)
        }
        if (call.getBoolean("ok", true) != true) {
            f.file.delete()
            return call.resolve()
        }
        try {
            val chooser = Intent.createChooser(sendIntent(context, f.file, f.type), null)
                // (Ensydo takes shared files too: not its own attachment back.)
                .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(context, MainActivity::class.java)))
            activity.startActivity(chooser)
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: "No app to share with", "no_app", e)
        }
    }

    companion object {
        private const val DAY_MS = 24 * 60 * 60 * 1000L

        /** Shared files a day old or more go (their folders with them) */
        fun clearOld(context: Context, now: Long = System.currentTimeMillis()) {
            val folders = File(context.cacheDir, "shared").listFiles() ?: return
            for (f in folders) if (now - f.lastModified() >= DAY_MS) f.deleteRecursively()
        }

        /** A type from the name when the browser gave none: apps refuse octet-stream */
        fun typeOf(name: String): String =
            android.webkit.MimeTypeMap.getSingleton()
                .getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
                ?: "application/octet-stream"

        /** What the share sheet gets: the file through our FileProvider, readable by the app picked */
        fun sendIntent(context: Context, file: File, type: String): Intent {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            return Intent(Intent.ACTION_SEND)
                .setType(type)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                // (The share sheet's preview, and the grant for it.)
                .apply { clipData = ClipData.newRawUri(file.name, uri) }
        }

        /** Where a shared file is written (a folder of its own, so the other app sees its own name) */
        fun place(context: Context, name: String): File =
            File(File(File(context.cacheDir, "shared"), UUID.randomUUID().toString()).apply { mkdirs() }, safeName(name))

        /** The file's name as the other app sees it: no folders, never empty */
        fun safeName(name: String): String =
            name.substringAfterLast('/').substringAfterLast('\\').trim().ifEmpty { "file" }
                .let { if (it == "." || it == "..") "file" else it }
    }
}
