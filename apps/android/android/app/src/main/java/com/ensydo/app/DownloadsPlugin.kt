package com.ensydo.app

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.OutputStream
import java.util.UUID

/**
 * Saves an attachment to the phone (apps/web src/lib/attachments.ts `download`): the WebView
 * ignores `<a download>` with a blob URL, so the Download buttons did nothing. Android 10 and up
 * put it in Downloads (MediaStore, no permission needed), older ones ask where with the Storage
 * Access Framework. The web code hands the file over in pieces: `start`, `write`, `finish`.
 * A finished file gets a notification that opens it (DownloadNotice), and `open` opens it from
 * the app's own note.
 */
@CapacitorPlugin(name = "Downloads")
class DownloadsPlugin : Plugin() {

    private class Open(val uri: Uri, val out: OutputStream, val pending: Boolean, val name: String, val type: String)

    private val open = HashMap<String, Open>()
    /** The files saved since the app started: the only ones `open` opens. */
    private val saved = HashMap<String, String>()

    /** Starts the file `{ name, type }`: resolves `{ handle }`, or `{}` if the user backed out. */
    @PluginMethod
    fun start(call: PluginCall) {
        val name = call.getString("name") ?: return call.reject("No name")
        val type = call.getString("type")?.ifEmpty { null } ?: "application/octet-stream"
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            val i = Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(type)
                .putExtra(Intent.EXTRA_TITLE, name)
            startActivityForResult(call, i, "picked")
            return
        }
        try {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, type)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: return call.reject("Couldn't create the file", "no_file")
            val out = resolver.openOutputStream(uri, "w")
                ?: return call.reject("Couldn't write the file", "no_file")
            begin(call, Open(uri, out, true, name, type))
        } catch (e: Exception) {
            call.reject(e.message ?: "Couldn't create the file", "no_file", e)
        }
    }

    @ActivityCallback
    private fun picked(call: PluginCall, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) return call.resolve(JSObject())
        val name = call.getString("name") ?: ""
        val type = call.getString("type")?.ifEmpty { null } ?: "application/octet-stream"
        try {
            // So the notification can still hand it to another app after ours was gone.
            try {
                context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
                // A provider without persistable grants: the notification works while we run.
            }
            val out = context.contentResolver.openOutputStream(uri, "w")
                ?: return call.reject("Couldn't write the file", "no_file")
            begin(call, Open(uri, out, false, name, type))
        } catch (e: Exception) {
            call.reject(e.message ?: "Couldn't write the file", "no_file", e)
        }
    }

    private fun begin(call: PluginCall, f: Open) {
        val handle = UUID.randomUUID().toString()
        synchronized(open) { open[handle] = f }
        val r = JSObject()
        r.put("handle", handle)
        call.resolve(r)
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

    /** Finishes the file; `ok: false` gives it up and deletes it. */
    @PluginMethod
    fun finish(call: PluginCall) {
        val f = synchronized(open) { open.remove(call.getString("handle")) } ?: return call.reject("Not open")
        val ok = call.getBoolean("ok", true)!!
        try {
            f.out.close()
        } catch (e: Exception) {
            delete(f.uri)
            return call.reject(e.message ?: "Write failed", "write", e)
        }
        if (!ok) {
            delete(f.uri)
            return call.resolve()
        }
        if (f.pending && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            context.contentResolver.update(f.uri, values, null, null)
        }
        synchronized(saved) { saved[f.uri.toString()] = f.type }
        DownloadNotice.show(context, f.uri, f.name, f.type)
        val r = JSObject()
        r.put("uri", f.uri.toString())
        call.resolve(r)
    }

    /** Opens a file saved here (`{ uri }` from `finish`) in the app for its type. */
    @PluginMethod
    fun open(call: PluginCall) {
        val uri = call.getString("uri") ?: return call.reject("No uri")
        val type = synchronized(saved) { saved[uri] } ?: return call.reject("Not saved here")
        try {
            activity.startActivity(DownloadNotice.viewIntent(context, Uri.parse(uri), type))
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: "No app opens it", "no_app", e)
        }
    }

    private fun delete(uri: Uri) {
        try {
            context.contentResolver.delete(uri, null, null)
        } catch (_: Exception) {
            // A provider that won't: left behind.
        }
    }
}
