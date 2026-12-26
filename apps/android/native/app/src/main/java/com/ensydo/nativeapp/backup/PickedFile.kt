package com.ensydo.nativeapp.backup

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import java.io.File
import java.io.IOException
import java.io.OutputStream

/** The document the user picked for a backup (the system's save picker). Blocking, off the main thread. */
internal object PickedFile {
    private const val TAG = "EnsydoBackup"

    /**
     * A backup zipped by [zip] into the document [uri], over [temp] ([BackupZip.writeVia]): the document is
     * written only with a complete one. Null when that failed: then no half of it is left where the user looks.
     * [copied] hears how many bytes are in the document.
     */
    fun write(c: Context, uri: Uri, temp: File, copied: (Long) -> Unit = {}, zip: (OutputStream) -> BackupZip.Written): BackupZip.Written? {
        var copying = false
        return try {
            BackupZip.writeVia(temp, {
                copying = true
                c.contentResolver.openOutputStream(uri, "wt") ?: throw IOException("no stream")
            }, copied, zip)
        } catch (e: Exception) {
            Log.w(TAG, "backup file: ${e::class.simpleName}")
            if (copying) runCatching { DocumentsContract.deleteDocument(c.contentResolver, uri) }
            null
        }
    }

    /** Deletes [uri] if it's empty (a backup that failed before writing it); a file with something in it stays. */
    fun dropIfEmpty(c: Context, uri: Uri) {
        runCatching {
            val size = c.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: return
            if (size == 0L) DocumentsContract.deleteDocument(c.contentResolver, uri)
        }
    }
}
