package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.FilesNote
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update

/** An attachment being opened: the card's row shows it until the core says how it ended. */
@Immutable
data class Opening(val item: String, val id: String, /** `attachment-kind.ts` `Kind`, the core's. */ val kind: String)

/** An opened file the app shows itself, full screen, until it's closed (then discarded). */
@Immutable
sealed interface Viewing {
    /** The opened file's name in the transfers' directory (`<transfer>.plain`). */
    val plain: String
    val file: File

    /** The attachment's name and type, as the core has them. */
    val name: String
    val mime: String
    val item: String

    class Image(override val item: String, override val plain: String, override val file: File, override val name: String, override val mime: String) : Viewing {
        override fun toString() = "Image"
    }

    class Pdf(override val item: String, override val plain: String, override val file: File, override val name: String, override val mime: String) : Viewing {
        override fun toString() = "Pdf"
    }
}

/** An opened file for another app to show ([android.content.Intent.ACTION_VIEW]): its [mime] is the core's. */
class HandOff(val item: String, val plain: String, val file: File, val name: String, val mime: String) {
    override fun toString() = "HandOff($mime)"
}

/**
 * The attachments' viewer (the web's AttachmentViewer, its state): which attachments are being
 * opened, which file shows full screen, and the files handed to other apps. A tap starts the core's
 * `open` ([open]); its end ([ended], from [com.ensydo.nativeapp.core.FilesHub.ended]) shows a
 * picture or a PDF in the app and hands anything else on. What it is comes from the core (the
 * card's `kind`, the opened file's type); this only routes. Compose renders [opening] and
 * [shown]; [handOffs] are started by the UI, which has the activity, and reported back
 * ([handedOff], [unhandled]).
 *
 * The opened plaintext is the shell's to delete ([discard], off the main thread): when its viewer
 * closes, or, handed to another app that may still read it, when the next open starts; all of it
 * when the account goes ([reset]), and at the app's start ([com.ensydo.nativeapp.core.OpenedFiles.sweep]).
 */
class AttachmentViewer(
    /** An opened file's name to its file; null when it isn't one. */
    private val resolve: (String) -> File?,
    /** Deletes an opened file, off the main thread (on a scope that outlives the view model). */
    private val discard: (String) -> Unit,
    private val transferName: () -> String,
    /** Sends the core's `open`; false when no core took it. */
    private val send: (item: String, id: String, transfer: String) -> Boolean,
    /** Sends the core's `cancel` for a transfer. */
    private val cancel: (transfer: String) -> Unit,
    /** Where the viewer's own file work runs (closing a PDF's renderer): outlives the screen. */
    val work: CoroutineScope,
) {
    private val pending = MutableStateFlow<Map<String, Opening>>(emptyMap())

    /** The opens under way, by transfer. */
    val opening: StateFlow<Map<String, Opening>> = pending.asStateFlow()

    private val showing = MutableStateFlow<Viewing?>(null)

    /** The file shown full screen, or null. */
    val shown: StateFlow<Viewing?> = showing.asStateFlow()

    private val handing = Channel<HandOff>(Channel.BUFFERED)

    /** Opened files for another app, each once. */
    val handOffs: Flow<HandOff> = handing.receiveAsFlow()

    /** Files another app was given: it may still read them. */
    private val given = mutableListOf<String>()

    // @feature:attachments.viewer
    /** Opens [attachment] of [item]: nothing when it's already opening. */
    fun open(item: String, attachment: CardAttachment) {
        if (pending.value.values.any { it.id == attachment.id }) return
        // The files handed on before: the other app has had its time with them.
        synchronized(given) { given.toList().also { given.clear() } }.forEach(discard)
        val transfer = transferName()
        pending.update { it + (transfer to Opening(item, attachment.id, attachment.kind)) }
        if (!send(item, attachment.id, transfer)) pending.update { it - transfer }
    }

    /**
     * The card open now is [item]'s (null: none): the opens of other cards are cancelled, so
     * their files never pop up over another task; one that opens anyway is discarded.
     */
    fun cardIs(item: String?) {
        var gone: Map<String, Opening> = emptyMap()
        pending.update { m ->
            gone = m.filterValues { it.item != item }
            m - gone.keys
        }
        gone.keys.forEach(cancel)
    }

    /** A files flow ended; the opens' ends are this one's. Any thread. */
    fun ended(e: FilesNote.Done) {
        if (e.call != "open") return
        val transfer = e.transfer ?: return
        var mine: Opening? = null
        pending.update { m -> mine = m[transfer]; m - transfer }
        val opening = mine
        val name = e.file
        if (e.outcome != "opened" || name == null) return
        // Not one this is waiting for (cancelled, or a view model that went in between): nobody shows it.
        if (opening == null) return discard(name)
        val file = resolve(name) ?: return
        val mime = e.kind?.ifEmpty { null } ?: "application/octet-stream"
        when (opening.kind) {
            "image" -> show(Viewing.Image(opening.item, name, file, e.name.orEmpty(), mime))
            "pdf" -> show(Viewing.Pdf(opening.item, name, file, e.name.orEmpty(), mime))
            else -> handing.trySend(HandOff(opening.item, name, file, e.name.orEmpty(), mime)).also { if (it.isFailure) discard(name) }
        }
    }

    /** Closes the viewer: its file is discarded. */
    fun close() {
        showing.getAndUpdate { null }?.let { discard(it.plain) }
    }

    /** The shown file couldn't be drawn here (a picture type this device doesn't decode): another app gets it. */
    fun cannotShow(v: Viewing) {
        if (!showing.compareAndSet(v, null)) return
        handing.trySend(HandOff(v.item, v.plain, v.file, v.name, v.mime)).also { if (it.isFailure) discard(v.plain) }
    }

    /** [h] went to another app: discarded at the next open. */
    fun handedOff(h: HandOff) {
        synchronized(given) { given += h.plain }
    }

    /** No app took [h]: discarded now. */
    fun unhandled(h: HandOff) = discard(h.plain)

    /** The account went (signed out, locked, the app closing): nothing opening, nothing shown, every opened file discarded. */
    fun reset() {
        pending.value = emptyMap()
        close()
        while (true) {
            val h = handing.tryReceive().getOrNull() ?: break
            discard(h.plain)
        }
        synchronized(given) { given.toList().also { given.clear() } }.forEach(discard)
    }

    private fun show(v: Viewing) {
        showing.getAndUpdate { v }?.let { discard(it.plain) }
    }
}
