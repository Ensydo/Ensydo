package com.ensydo.nativeapp

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri

/**
 * The leave to read a file picked for a new task: the picker's own ends with the activity, so it's
 * [keep]t for as long as the new task may be kept (KeptDrafts.kt), without a copy of the file.
 * What isn't needed any more is given back at the next start, and all of it at sign-out: a file
 * may be on two cards, and an upload still reads it after its card has gone.
 */
// @feature:tasks.draft-kept
class FileLeave(private val resolver: ContentResolver) {
    /** Keeps the leave to read [uri] after this activity; false when its app doesn't give it. */
    fun keep(uri: Uri): Boolean = runCatching { resolver.takePersistableUriPermission(uri, READ) }.isSuccess

    /** The files this app may read since an earlier pick. */
    fun held(): Set<Uri> = runCatching { resolver.persistedUriPermissions.filter { it.isReadPermission }.map { it.uri }.toSet() }.getOrDefault(emptySet())

    /** Gives back the leave to read [uris]. */
    fun release(uris: Set<Uri>) = uris.forEach { runCatching { resolver.releasePersistableUriPermission(it, READ) } }

    private companion object {
        const val READ = Intent.FLAG_GRANT_READ_URI_PERMISSION
    }
}
