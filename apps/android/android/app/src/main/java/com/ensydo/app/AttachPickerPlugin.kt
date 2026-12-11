package com.ensydo.app

import android.net.Uri
import android.os.Environment
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

/**
 * Where the paperclip's files come from in the app (apps/web src/lib/attach-source.svelte.ts):
 * Android's photo picker (`photos`) and, in the Play build where Google Play services have it, the
 * document scanner (`scan`, Scanner.kt). Taking a photo is Capacitor's `<input capture>` (the
 * camera app), and Files its plain `<input type=file>`. Picked files are copied into the app
 * (PickedFiles) and handed over as paths; the web code reads them and calls `done`.
 */
@CapacitorPlugin(name = "AttachPicker")
class AttachPickerPlugin : Plugin() {

    private val picked by lazy { PickedFiles(File(context.filesDir, "picked")) }
    private val media = ActivityResultContracts.PickMultipleVisualMedia()
    private var scanLauncher: ActivityResultLauncher<IntentSenderRequest>? = null
    private var scanCall: PluginCall? = null

    override fun load() {
        thread {
            picked.clear()
            // Capacitor's camera photos (<input capture>) stay where the camera app wrote them.
            context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.listFiles()?.forEach { it.delete() }
        }
        // Must be registered while the activity is created; the scanner hands back an IntentSender.
        scanLauncher = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
            val call = scanCall ?: return@registerForActivityResult
            scanCall = null
            val pdf = if (r.resultCode == android.app.Activity.RESULT_OK) Scanner.pdf(r.data) else null
            if (pdf == null) call.resolve(JSObject().put("files", JSArray()))
            else copy(call, listOf(pdf)) { scanName() to "application/pdf" }
        }
    }

    /** What this phone offers: `{ scan }` (the photo picker works everywhere, with a fallback). */
    @PluginMethod
    fun options(call: PluginCall) {
        call.resolve(JSObject().put("scan", Scanner.available(context)))
    }

    /** Android's photo picker, photos and videos, several at once. */
    @PluginMethod
    fun photos(call: PluginCall) {
        startActivityForResult(call, media.createIntent(context, photosRequest()), "photosPicked")
    }

    @ActivityCallback
    private fun photosPicked(call: PluginCall, result: ActivityResult) {
        val uris = media.parseResult(result.resultCode, result.data)
        val resolver = context.contentResolver
        copy(call, uris) { u -> ShareIntentPlugin.displayName(resolver, u) to resolver.getType(u) }
    }

    /** Google's document scanner (pages, cropped): one PDF. */
    @PluginMethod
    fun scan(call: PluginCall) {
        val launcher = scanLauncher ?: return call.reject("No scanner", "unavailable")
        Scanner.start(activity, { sender ->
            scanCall = call
            launcher.launch(IntentSenderRequest.Builder(sender).build())
        }) { e -> call.reject(e.message ?: "The scanner didn't start", "unavailable", e) }
    }

    /** A file the web code has read: deleted. */
    @PluginMethod
    fun done(call: PluginCall) {
        thread {
            picked.done(call.getString("path").orEmpty())
            call.resolve()
        }
    }

    private fun copy(call: PluginCall, uris: List<Uri>, describe: (Uri) -> Pair<String, String?>) {
        thread {
            try {
                val files = JSArray()
                for (u in uris) {
                    val (name, type) = describe(u)
                    val p = picked.add(name, type) { context.contentResolver.openInputStream(u) }
                    files.put(JSObject().put("path", p.path).put("name", p.name).put("type", p.type))
                }
                call.resolve(JSObject().put("files", files))
            } catch (e: Exception) {
                call.reject(e.message ?: "Couldn't read the files", "read_failed", e)
            }
        }
    }

    companion object {
        /** Photos and videos: the sheet's entry says so (attach_photos, "Choose photos or videos"). */
        fun photosRequest(): PickVisualMediaRequest =
            PickVisualMediaRequest.Builder()
                .setMediaType(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                .build()
    }

    /** "Scan 2026-10-29 14.05.pdf": sorts by date, and two scans a minute apart differ. */
    private fun scanName() =
        "Scan " + SimpleDateFormat("yyyy-MM-dd HH.mm", Locale.ROOT).format(Date()) + ".pdf"
}
