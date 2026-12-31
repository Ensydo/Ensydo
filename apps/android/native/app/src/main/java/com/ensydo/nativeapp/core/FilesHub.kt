package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.PickedNote
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.selects.select

/**
 * A file on its way to a task or comment: its placeholder in the card (the web's `uploads.svelte.ts`
 * `Upload`), until the core says how it ended. [sent] and [total] are the network's bytes of
 * the sealed file (0 until it goes up).
 */
@Immutable
data class Upload(
    val transfer: String,
    val item: String,
    val name: String,
    val sent: Long = 0,
    val total: Long = 0,
    // @feature:attachments.add
    /** A picture's own bytes on this device (a `content:` URI): its tile shows them while it goes up (hb4sVXgG). */
    val source: String? = null,
) {
    // A file's name is content: never in a log.
    override fun toString() = "Upload($transfer)"
}

/**
 * A photo or scan the app took whose upload didn't succeed (it failed, there's no server, or the
 * app ended first): kept on this device at [path] for [item], whose card offers to try again or
 * to save a copy to Downloads. [saved]: how its last save went (null: none yet). Or a file of the
 * person's own that isn't attached yet ([picked]): only a note of it is kept, [path] its ID.
 * [imported]: an import's, which goes up by itself after the next sync (nobody taps thousands).
 */
@Immutable
data class KeptFile(val path: String, val item: String, val name: String, val saved: Boolean? = null, val picked: PickedNote? = null, val imported: Boolean = false)

/** An attach that did what it was asked. */
val FilesNote.Done.attached: Boolean get() = outcome == "attached" || outcome == "replaced"

/**
 * The attachments' transfers for the UI: the uploads under way by transfer name, and each flow's
 * end ([ended]) for the screen that started it. Fed on the core's thread ([note]); the UI reads
 * the flows. Kept in the app's view model, so an upload goes on when the card closes.
 */
class FilesHub {
    private val running = MutableStateFlow<List<Upload>>(emptyList())

    /** The uploads under way, in the order they started. */
    val uploads: StateFlow<List<Upload>> = running.asStateFlow()

    private val ends = MutableSharedFlow<FilesNote.Done>(extraBufferCapacity = 16, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** How each flow ended (attach, open, remove, …). */
    val ended: SharedFlow<FilesNote.Done> = ends.asSharedFlow()

    private val next = AtomicLong()

    private val keeping = MutableStateFlow<List<KeptFile>>(emptyList())

    // @feature:attachments.camera-scan
    /** The photos and scans kept because their upload didn't succeed, in the order kept. */
    val kept: StateFlow<List<KeptFile>> = keeping.asStateFlow()

    /** [file] is kept (in place of an earlier entry for its path). */
    fun keep(file: KeptFile) = keeping.update { list -> list.filterNot { it.path == file.path } + file }

    /** The file at [path] is no longer kept (its upload is under way again, or it's gone). */
    fun unkeep(path: String) = keeping.update { list -> list.filterNot { it.path == path } }

    /**
     * Takes the kept file at [path] off the list, at once for every caller: its entry for the one
     * that took it, null for any other (a second tap on Try again while the first upload runs).
     */
    fun claim(path: String): KeptFile? =
        keeping.getAndUpdate { list -> list.filterNot { it.path == path } }.firstOrNull { it.path == path }

    /** How saving the kept file at [path] to Downloads went. */
    fun keptSaved(path: String, ok: Boolean) = keeping.update { list -> list.map { if (it.path == path) it.copy(saved = ok) else it } }

    /** What runs once a transfer's attach has ended (a taken file's delete or keep), by transfer name: given its end, null when no core took it. */
    private val afterEnd = ConcurrentHashMap<String, (end: FilesNote.Done?) -> Unit>()

    /** Runs [then] once [transfer]'s attach ends, with how it did (null: no core took it). */
    fun whenOver(transfer: String, then: (end: FilesNote.Done?) -> Unit) {
        afterEnd[transfer] = then
    }

    /** Runs [then] once [transfer]'s attach ends, however it ends (or no core took it): with its end when the file was attached, else null. */
    fun whenEnded(transfer: String, then: (attached: FilesNote.Done?) -> Unit) = whenOver(transfer) { end -> then(end?.takeIf { it.attached }) }

    // @feature:attachments.text-search
    /** Opens no one tapped (a file read for search), by transfer name. */
    private val quiet = ConcurrentHashMap<String, (FilesNote.Done) -> Unit>()

    /** [transfer]'s open ends only in [then]: neither the viewer nor the card's errors ([ended]) hear of it. */
    fun openQuietly(transfer: String, then: (FilesNote.Done) -> Unit) {
        quiet[transfer] = then
    }

    /** No core took [transfer]'s open: no end will come. */
    fun dropQuiet(transfer: String) {
        quiet.remove(transfer)
    }

    /** A new transfer's name, unique in this run (`Event::Attach`'s `transfer`). */
    fun transferName(): String = "t${System.currentTimeMillis()}-${next.incrementAndGet()}"

    /** An upload starts: its placeholder shows at once. */
    fun started(upload: Upload) = running.update { it + upload }

    /** A picked file that couldn't be read to start with: its card says so, as for a failed upload. */
    fun unreadable(item: String) {
        ends.tryEmit(FilesNote.Done("attach", item, null, null, "failed", "file_io", null, null, null, null))
    }

    // @feature:attachments.camera-scan
    /** The camera or the document scanner didn't give a file ([SCAN_FAILED], [CAMERA_FAILED]): the card says so. */
    fun takeFailed(item: String, code: String) {
        ends.tryEmit(FilesNote.Done("attach", item, null, null, "failed", code, null, null, null, null))
    }

    /** An opened file no app on this device shows: its card says so, as for a failed open. */
    fun noApp(item: String) {
        ends.tryEmit(FilesNote.Done("open", item, null, null, "failed", NO_APP, null, null, null, null))
    }

    /** How many times the app's core closed ([coreClosed]): a flow waiting on that core ends with it. */
    private val closes = MutableStateFlow(0)

    /** The app's core closed (a log-out, a lock): every [flow] waiting on it ends, null. */
    fun coreClosed() = closes.update { it + 1 }

    /**
     * Sends a flow's event for [transfer] with [send] and waits for its end (the core's `Done` for
     * that transfer); null when no core took it ([send] false) or the core closed meanwhile, so
     * nothing waits for an end that won't come.
     */
    suspend fun flow(transfer: String, send: () -> Boolean): FilesNote.Done? = coroutineScope {
        val core = closes.value
        val end = async(start = CoroutineStart.UNDISPATCHED) { ended.first { it.transfer == transfer } }
        val closed = async(start = CoroutineStart.UNDISPATCHED) { closes.first { it != core } }
        val result = if (send()) {
            select<FilesNote.Done?> {
                end.onAwait { it }
                closed.onAwait { null }
            }
        } else {
            null
        }
        end.cancel()
        closed.cancel()
        result
    }

    /** An upload no core took: its placeholder goes. */
    fun dropped(transfer: String) {
        running.update { list -> list.filterNot { it.transfer == transfer } }
        afterEnd.remove(transfer)?.invoke(null)
    }

    fun note(note: FilesNote) {
        when (note) {
            is FilesNote.Sent -> running.update { list ->
                list.map { if (it.transfer == note.transfer) it.copy(sent = note.done, total = note.total) else it }
            }
            is FilesNote.Sealed -> Unit
            is FilesNote.Done -> {
                if (note.call == "open") note.transfer?.let(quiet::remove)?.let { return it(note) }
                if (note.call == "attach" || note.call == "replace") {
                    running.update { list -> list.filterNot { it.transfer == note.transfer } }
                    note.transfer?.let { afterEnd.remove(it)?.invoke(note) }
                }
                ends.tryEmit(note)
            }
        }
    }

    companion object {
        /** [noApp]'s code: the shell's, not the core's. */
        const val NO_APP = "no_app"

        /** [takeFailed]'s codes: the shell's, not the core's. */
        const val SCAN_FAILED = "scan_failed"
        const val CAMERA_FAILED = "camera_failed"

        /** An edited picture that couldn't be made: the shell's too. */
        const val EDIT_FAILED = "edit_failed"

        /** The uploads under way to [item], from [uploads]. */
        fun of(uploads: List<Upload>, item: String): List<Upload> = uploads.filter { it.item == item }

        // @feature:attachments.upload-progress
        /**
         * How far the files on their way to [item] are together, 0 to 1 in hundredths, or null when
         * none are (the web's `uploadProgress`): each one's share of its network bytes, averaged.
         */
        fun progress(uploads: List<Upload>, item: String): Float? {
            val coming = of(uploads, item)
            if (coming.isEmpty()) return null
            val each = coming.sumOf { u -> if (u.total > 0) (u.sent.toDouble() / u.total).coerceIn(0.0, 1.0) else 0.0 }
            return Math.round(each / coming.size * 100) / 100f
        }
    }
}
