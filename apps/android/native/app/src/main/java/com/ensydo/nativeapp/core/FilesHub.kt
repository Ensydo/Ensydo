package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * A file on its way to a task or comment: its placeholder in the card (the web's `uploads.svelte.ts`
 * `Upload`), until the core says how it ended. [sent] and [total] are the network's bytes of
 * the sealed file (0 until it goes up).
 */
@Immutable
data class Upload(val transfer: String, val item: String, val name: String, val sent: Long = 0, val total: Long = 0)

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

    /** What runs once a transfer's attach has ended (a taken file's delete), by transfer name. */
    private val afterEnd = ConcurrentHashMap<String, () -> Unit>()

    /** Runs [then] once [transfer]'s attach ends, however it ends (or no core took it). */
    fun whenEnded(transfer: String, then: () -> Unit) {
        afterEnd[transfer] = then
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

    /** An upload no core took: its placeholder goes. */
    fun dropped(transfer: String) {
        running.update { list -> list.filterNot { it.transfer == transfer } }
        afterEnd.remove(transfer)?.invoke()
    }

    fun note(note: FilesNote) {
        when (note) {
            is FilesNote.Sent -> running.update { list ->
                list.map { if (it.transfer == note.transfer) it.copy(sent = note.done, total = note.total) else it }
            }
            is FilesNote.Sealed -> Unit
            is FilesNote.Done -> {
                if (note.call == "attach") {
                    running.update { list -> list.filterNot { it.transfer == note.transfer } }
                    note.transfer?.let { afterEnd.remove(it)?.invoke() }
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

        /** The uploads under way to [item], from [uploads]. */
        fun of(uploads: List<Upload>, item: String): List<Upload> = uploads.filter { it.item == item }
    }
}
