package com.ensydo.nativeapp.core

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.annotation.RequiresApi
import com.ensydo.nativeapp.reminders.DownloadNotice
import java.io.File

/**
 * Keeps a copy of an opened attachment in the device's Downloads (the web's `download()`, the
 * Capacitor app's `DownloadsPlugin`): through MediaStore from Android 10; before it the shell asks
 * where with the system's "Save as" ([copyTo]). Blocking: call it off the main thread.
 */
object Downloads {
    /** Whether [save] works here without asking where (Android 10 and later). */
    @get:ChecksSdkIntAtLeast(api = Build.VERSION_CODES.Q)
    val direct: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

    /** Copies [file] into Downloads as [name] ([mime]); its `content:` URI, or null when that failed. A notification tells it ([DownloadNotice]). */
    @RequiresApi(Build.VERSION_CODES.Q)
    fun save(context: Context, file: File, name: String, mime: String): Uri? {
        val turn = DownloadNotice.turn()
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name.ifEmpty { file.name })
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
        return try {
            check(copyTo(context, file, uri))
            resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            uri
        } catch (e: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            null
        }?.also { runCatching { DownloadNotice.show(context, it, name.ifEmpty { file.name }, mime, turn) } }
    }

    /** Copies [file] to [uri] (one the user picked); false when that failed. */
    fun copyTo(context: Context, file: File, uri: Uri): Boolean = try {
        context.contentResolver.openOutputStream(uri)?.use { o -> file.inputStream().use { it.copyTo(o) } } != null
    } catch (e: Exception) {
        false
    }
}
