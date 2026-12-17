package com.ensydo.nativeapp

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.Upload
import java.io.File
import java.time.Instant
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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
    /** The photos and scans the app makes itself to attach. */
    private val taken: TakenFiles,
    /** A taken file as the app's FileProvider shares it (`content:`, which the camera app writes and the core reads). */
    private val share: (File) -> Uri,
    /** Sends an event to the core; false when there's no core to take it (signed out, closing). */
    private val send: (() -> JSONObject) -> Boolean,
) {
    // @feature:attachments.add
    /** Attaches the picked [uris] to [item] (a task or comment), in the order picked. */
    fun attach(item: String, uris: List<Uri>, now: Long) {
        if (uris.isEmpty()) return
        scope.launch(Dispatchers.IO) { uris.forEachIndexed { i, uri -> attachOne(item, uri, now, i, null) } }
    }

    // @feature:attachments.camera-scan
    /** A new file for the camera app to write a photo into ("Photo 2026-10-29 14.05.jpg"): its path and its URI; null when it can't be made. */
    suspend fun newPhoto(now: Long): Pair<String, Uri>? = withContext(Dispatchers.IO) {
        val file = taken.create(TakenFiles.photoName(now)) ?: return@withContext null
        runCatching { file.path to share(file) }.getOrElse { taken.discard(file); null }
    }

    /**
     * The camera app is back: its photo at [path] ([newPhoto]'s) attaches to [item] when [ok] and
     * it wrote one; otherwise it goes, and a photo said taken but empty says so on the card.
     */
    fun photoTaken(item: String, path: String, ok: Boolean, now: Long) {
        scope.launch(Dispatchers.IO) {
            val file = taken.own(path) ?: return@launch
            when {
                ok && file.length() > 0 -> attachTaken(item, file, now)
                ok -> cameraFailed(item, path)
                // Left without a photo: nothing to say.
                else -> taken.discard(file)
            }
        }
    }

    /** The camera app didn't start or gave no photo: [path]'s file ([newPhoto]'s, if any) goes and the card says so. */
    fun cameraFailed(item: String, path: String?) {
        scope.launch(Dispatchers.IO) {
            path?.let { taken.own(it) }?.let(taken::discard)
            files.takeFailed(item, FilesHub.CAMERA_FAILED)
        }
    }

    /** The scanner's document ([pdf], in its own cache) attaches to [item] as "Scan 2026-10-29 14.05.pdf", as the Capacitor app's does. */
    fun scanned(item: String, pdf: Uri, now: Long) {
        scope.launch(Dispatchers.IO) {
            val file = taken.copy(TakenFiles.scanName(now)) { resolver.openInputStream(pdf) }
            // The scanner's own copy: ours now.
            if (pdf.scheme == "file") pdf.path?.let { runCatching { File(it).delete() } }
            if (file == null) files.unreadable(item) else attachTaken(item, file, now)
        }
    }

    /** The document scanner didn't start or failed: the card says so (the web's attach_scan_failed). */
    fun scanFailed(item: String) = files.takeFailed(item, FilesHub.SCAN_FAILED)

    /** Deletes the taken files left from an earlier run. */
    fun sweep(now: Long) {
        scope.launch(Dispatchers.IO) { taken.sweep(now - DAY) }
    }

    /** A taken file: attached as a picked one, deleted once its attach has ended. */
    private fun attachTaken(item: String, file: File, now: Long) {
        val uri = runCatching { share(file) }.getOrNull()
        if (uri == null) {
            taken.discard(file)
            files.unreadable(item)
            return
        }
        attachOne(item, uri, now, 0) { scope.launch(Dispatchers.IO) { taken.discard(file) } }
    }

    /** Sends one file's attach (the [i]th picked); [after] runs once it has ended, or when it couldn't start. On the IO thread. */
    private fun attachOne(item: String, uri: Uri, now: Long, i: Int, after: (() -> Unit)?) {
        val (name, size) = describe(uri) ?: run {
            after?.invoke()
            return files.unreadable(item)
        }
        val kind = resolver.getType(uri).orEmpty()
        val transfer = files.transferName()
        if (after != null) files.whenEnded(transfer, after)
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

    /** Stops an upload under way: its placeholder goes when the core says it ended. */
    fun cancel(transfer: String, now: Long) { send { event("cancel").put("now", now).put("transfer", transfer) } }

    // @feature:attachments.remove
    /** Removes an attachment (its file stays a while, so [undo] can take it back); false when no core took it. Its toast comes with the core's end ([removed]). */
    fun remove(item: String, id: String, now: Long): Boolean = send { event("remove").put("now", now).put("item", item).put("id", id) }

    private val toasts = AtomicLong()

    /**
     * The toast with its Undo (the web's "Attachment removed") for a files flow's end [e]: only a
     * `remove` the core did (`removed`); null for any other end, a failed remove included.
     */
    fun removed(e: FilesNote.Done): UndoToast? {
        if (e.call != "remove" || e.outcome != "removed") return null
        val item = e.item ?: return null
        val id = e.id ?: return null
        // Its own number: a second removal of the same file is a new toast.
        return UndoToast(undo = toasts.incrementAndGet(), kind = "attachmentRemoved", count = 1, call = "files", item = item, attachment = id)
    }

    /** Takes a removed attachment back (the toast's Undo goes through [AppViewModel.undoEvent]); false when no core took it. */
    fun restore(item: String, id: String, now: Long): Boolean = send { restoreEvent(item, id, now) }

    /**
     * Records [text] read from attachment [id] of [item] (`""`: none found), so search finds it; the core
     * tidies and caps it. [textV] is what was tried: [OWN_TEXT] or [OCR_TEXT] (the web's `attachment-text.ts`).
     * [mark]: the write before OCR starts, with the text found so far. The core skips it (`textUnchanged`) when
     * the file was removed or another device got further.
     */
    fun setText(item: String, id: String, text: String, textV: Int, now: Long, mark: Boolean = false) {
        send {
            event("setText").put("now", now).put("item", item).put("id", id).put("text", text).put("textV", textV)
                .put("mark", mark)
        }
    }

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

    companion object {
        private const val DAY = 24 * 60 * 60 * 1000L

        private fun event(name: String) = JSONObject().put("feature", "files").put("event", name)

        /** The core's `restore` of attachment [id] of [item]. */
        fun restoreEvent(item: String, id: String, now: Long): JSONObject = event("restore").put("now", now).put("item", item).put("id", id)

        /** [setText]'s `textV`: the file's own text was read. */
        const val OWN_TEXT = 1

        /** [setText]'s `textV`: OCR was tried too. */
        const val OCR_TEXT = 2
    }
}
