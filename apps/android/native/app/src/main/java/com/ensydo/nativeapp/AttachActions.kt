package com.ensydo.nativeapp

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.Upload
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * A task's attachment writes: the core's `files` events (crates/ensydo-core/src/features/files),
 * the web's `TaskAttachments.svelte`. The core seals, uploads and records; this only names what
 * was picked (its name, size and type from the content resolver, off the main thread) and sends
 * the event. Each takes the tap's time from the caller.
 */
class AttachActions(
    private val resolver: ContentResolver,
    private val files: FilesHub,
    private val scope: CoroutineScope,
    /** Sends an event to the core; false when there's no core to take it (signed out, closing). */
    private val send: (() -> JSONObject) -> Boolean,
) {
    // @feature:attachments.add
    /** Attaches the picked [uris] to [item] (a task or comment), in the order picked. */
    fun attach(item: String, uris: List<Uri>, now: Long) {
        if (uris.isEmpty()) return
        scope.launch(Dispatchers.IO) {
            uris.forEachIndexed { i, uri ->
                val (name, size) = describe(uri) ?: return@forEachIndexed files.unreadable(item)
                val kind = resolver.getType(uri).orEmpty()
                val transfer = files.transferName()
                // Its placeholder at once: uploads finish in any order, the files keep the order they were picked in.
                files.started(Upload(transfer, item, name))
                val addedAt = Instant.ofEpochMilli(now + i).toString()
                val sent = send {
                    event("attach").put("now", now).put("item", item).put("transfer", transfer)
                        .put("source", uri.toString()).put("size", size).put("name", name).put("kind", kind).put("addedAt", addedAt)
                }
                // No core took it: no end will come for its placeholder.
                if (!sent) files.dropped(transfer)
            }
        }
    }

    /** Stops an upload under way: its placeholder goes when the core says it ended. */
    fun cancel(transfer: String, now: Long) { send { event("cancel").put("now", now).put("transfer", transfer) } }

    // @feature:attachments.remove
    /** Removes an attachment (its file stays a while, so [restore] can take it back). */
    fun remove(item: String, id: String, now: Long) { send { event("remove").put("now", now).put("item", item).put("id", id) } }

    /** Takes a removed attachment back (the toast's Undo). */
    fun restore(item: String, id: String, now: Long) { send { event("restore").put("now", now).put("item", item).put("id", id) } }

    // @feature:attachments.viewer
    /** Downloads and opens attachment [id] of [item] as [transfer] (`Event::Open`); false when no core took it. */
    fun open(item: String, id: String, transfer: String, now: Long): Boolean =
        send { event("open").put("now", now).put("item", item).put("id", id).put("transfer", transfer) }

    /** The picked file's name and size; null when it can't be read. */
    private fun describe(uri: Uri): Pair<String, Long>? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (!c.moveToFirst()) return@use null
            val name = c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)) ?: uri.lastPathSegment ?: "file"
            val sizeAt = c.getColumnIndex(OpenableColumns.SIZE)
            val size = if (sizeAt >= 0 && !c.isNull(sizeAt)) c.getLong(sizeAt) else 0L
            name to size
        }
    }.getOrNull()

    private fun event(name: String) = JSONObject().put("feature", "files").put("event", name)
}
