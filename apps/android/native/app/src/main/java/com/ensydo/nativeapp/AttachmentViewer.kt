package com.ensydo.nativeapp

import android.net.Uri
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.pictures.Output
import com.ensydo.nativeapp.pictures.Picture
import com.ensydo.nativeapp.pictures.PictureSession
import com.ensydo.nativeapp.pictures.editable
import com.ensydo.nativeapp.pictures.loadPicture
import com.ensydo.nativeapp.pictures.output
import com.ensydo.nativeapp.pictures.renderPicture
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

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

    /** The attachment's id on [item], for the bar's Remove. */
    val id: String

    class Image(override val item: String, override val id: String, override val plain: String, override val file: File, override val name: String, override val mime: String) : Viewing {
        override fun toString() = "Image"
    }

    class Pdf(override val item: String, override val id: String, override val plain: String, override val file: File, override val name: String, override val mime: String) : Viewing {
        override fun toString() = "Pdf"
    }

    /** A video, or ([video] false) an audio recording, played here. */
    class Media(override val item: String, override val id: String, override val plain: String, override val file: File, override val name: String, override val mime: String, val video: Boolean) : Viewing {
        /** Where it got to and whether it was playing: a rotation carries on from here. */
        var position = 0
        var playing = true

        override fun toString() = if (video) "Video" else "Audio"
    }

    /** A text file (JSON, a log, Markdown), shown as it is. */
    class Text(override val item: String, override val id: String, override val plain: String, override val file: File, override val name: String, override val mime: String) : Viewing {
        override fun toString() = "Text"
    }

    /** A file the app can't draw or play: its page offers another app, Share and Download. */
    class Other(override val item: String, override val id: String, override val plain: String, override val file: File, override val name: String, override val mime: String) : Viewing {
        override fun toString() = "Other"
    }
}

/**
 * An opened file for another app: to show ([Hand.View], `ACTION_VIEW`), to send on ([Hand.Share],
 * `ACTION_SEND`) or to keep in Downloads ([Hand.Save]). Its [mime] is the core's.
 */
class HandOff(
    val item: String,
    val plain: String,
    val file: File,
    val name: String,
    val mime: String,
    val hand: Hand = Hand.View,
    /** A save of a file no app could show (not one the user asked for). */
    val fallback: Boolean = false,
    /** Asked for from the viewer, which stays: its file is held until this ends. */
    val chosen: Boolean = false,
) {
    override fun toString() = "HandOff($mime, $hand)"
}

/** What a [HandOff] is for. */
enum class Hand { View, Share, Save }

/** What a save or a share says when it ends (the web's toasts). */
sealed interface Notice {
    /** Kept at [uri]: in Downloads, or where the user [picked] (before Android 10). */
    class Saved(val name: String, val uri: Uri, val mime: String, val picked: Boolean) : Notice

    /** Not saved; a [fallback] (a file no app could show) says so on [item]'s card instead. */
    class SaveFailed(val item: String, val name: String, val fallback: Boolean) : Notice

    class ShareFailed(val name: String) : Notice

    /** "Open with" found no app. */
    data object NoApp : Notice

    /** A picture that can't be decoded to be edited. */
    data object CantEdit : Notice

    /** An edited picture that couldn't be made: too big for this phone's memory. */
    data object EditNotSaved : Notice
}

/**
 * The attachments' viewer (the web's AttachmentViewer, its state): which attachments are being
 * opened, which file shows full screen, and the files handed to other apps. A tap starts the core's
 * `open` ([open]); its end ([ended], from [com.ensydo.nativeapp.core.FilesHub.ended]) shows it in
 * the app: a picture, a PDF, a video, an audio recording or a text; anything else gets a page with
 * "Open with". What it is comes from the core (the card's `kind`, the opened file's type); this
 * only routes. Compose renders [opening] and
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
    /** Decodes a picture to edit; null when it can't. */
    private val load: (File) -> Picture? = ::loadPicture,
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

    /** For each picture opened, the pictures it was opened among, to page through (the web's gallery). */
    private val galleries = java.util.concurrent.ConcurrentHashMap<String, List<CardAttachment>>()

    /** Whether the shown picture [id] has others to page to. */
    fun pages(id: String): Boolean = (galleries[id]?.size ?: 0) > 1

    // @feature:attachments.viewer
    /** Opens the picture before ([step] -1) or after (1) [v]; [v] stays shown until it's there. */
    fun page(v: Viewing, step: Int) {
        val among = galleries[v.id] ?: return
        if (showing.value !== v || pending.value.values.any { o -> among.any { it.id == o.id } }) return
        val next = among.getOrNull(among.indexOfFirst { it.id == v.id } + step) ?: return
        // Not [open]: a page is no new open from a card, so the files given to other apps stay.
        start(v.item, next, removable(v.id), among, v.id in own)
    }

    // @feature:attachments.viewer
    /** The attachments opened without the bar's Remove (a comment's files: the web's list offers none). */
    private val fixed = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** The attachments whose viewer offers to edit a picture: a task's, and those of one's own comments. */
    private val own = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** Whether attachment [id]'s viewer offers Remove. */
    fun removable(id: String): Boolean = id !in fixed

    /** Opens [attachment] of [item]: nothing when it's already opening. [removable]: its viewer offers Remove; [among]: the files listed with it; [editable]: a picture's offers Edit. */
    fun open(item: String, attachment: CardAttachment, removable: Boolean = true, among: List<CardAttachment> = emptyList(), editable: Boolean = removable) {
        if (pending.value.values.any { it.id == attachment.id }) return
        // The files handed on before: the other app has had its time with them.
        synchronized(given) { given.toList().also { given.clear() } }.forEach(discard)
        start(item, attachment, removable, among, editable)
    }

    private fun start(item: String, attachment: CardAttachment, removable: Boolean, among: List<CardAttachment>, editable: Boolean) {
        if (attachment.kind == "image") galleries[attachment.id] = among.filter { it.kind == "image" }
        if (removable) fixed.remove(attachment.id) else fixed.add(attachment.id)
        if (editable) own.add(attachment.id) else own.remove(attachment.id)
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

    // @feature:attachments.remove
    /** Attachment [id] was removed: its opens are cancelled (it never pops up), and it closes if shown. */
    fun forget(id: String) {
        var gone: Map<String, Opening> = emptyMap()
        pending.update { m ->
            gone = m.filterValues { it.id == id }
            m - gone.keys
        }
        gone.keys.forEach(cancel)
        if (showing.value?.id == id) close()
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
        val item = opening.item
        val id = opening.id
        val called = e.name.orEmpty()
        show(
            when (opening.kind) {
                "image" -> Viewing.Image(item, id, name, file, called, mime)
                "pdf" -> Viewing.Pdf(item, id, name, file, called, mime)
                "video" -> Viewing.Media(item, id, name, file, called, mime, video = true)
                "audio" -> Viewing.Media(item, id, name, file, called, mime, video = false)
                // A bigger text is downloaded, as on the web (`TEXT_VIEW_MAX`).
                "text" -> if (file.length() <= TEXT_VIEW_MAX) Viewing.Text(item, id, name, file, called, mime) else Viewing.Other(item, id, name, file, called, mime)
                else -> Viewing.Other(item, id, name, file, called, mime)
            },
        )
    }

    /** Closes the viewer: its file is discarded, unless a share or a save still needs it, or another app was given it (then at the next open). */
    fun close() {
        val v = showing.getAndUpdate { null } ?: return
        // A page on its way never pops up after the close.
        val among = galleries[v.id].orEmpty()
        var gone: Map<String, Opening> = emptyMap()
        pending.update { m ->
            gone = m.filterValues { o -> among.any { it.id == o.id } }
            m - gone.keys
        }
        gone.keys.forEach(cancel)
        drop(v.plain)
    }

    // @feature:attachments.download-share
    /** Sends the shown [v] on to another app (the system's share sheet); it stays shown. */
    fun share(v: Viewing) = hand(v, Hand.Share)

    // @feature:attachments.download-share
    /** Keeps a copy of the shown [v] in Downloads; it stays shown. */
    fun save(v: Viewing) = hand(v, Hand.Save)

    // @feature:attachments.download-share
    /** Shows the file of [v] in another app (the system's chooser); it stays shown. */
    fun openWith(v: Viewing) = hand(v, Hand.View)

    private fun hand(v: Viewing, hand: Hand) {
        if (showing.value !== v) return
        hold(v.plain)
        handing.trySend(HandOff(v.item, v.plain, v.file, v.name, v.mime, hand, chosen = true)).also { if (it.isFailure) release(v.plain) }
    }

    /**
     * The shown file couldn't be drawn here (a picture type this device doesn't decode): another app
     * gets it. A video, a recording or a text that doesn't play or read gets the other files' page.
     */
    fun cannotShow(v: Viewing) {
        if (v is Viewing.Media || v is Viewing.Text) {
            showing.compareAndSet(v, Viewing.Other(v.item, v.id, v.plain, v.file, v.name, v.mime))
            return
        }
        if (!showing.compareAndSet(v, null)) return
        handing.trySend(HandOff(v.item, v.plain, v.file, v.name, v.mime)).also { if (it.isFailure) drop(v.plain) }
    }

    /** [h] went to another app: discarded at the next open. */
    fun handedOff(h: HandOff) {
        synchronized(given) { given += h.plain }
        if (h.hand != Hand.View || h.chosen) release(h.plain)
    }

    /**
     * No app took [h]: a file to show is kept in Downloads instead (the web downloads what it can't
     * show); a share says it failed. Its file goes once nothing needs it.
     */
    fun unhandled(h: HandOff) {
        when (h.hand) {
            Hand.View -> if (h.chosen) noticing.trySend(Notice.NoApp) else {
                hold(h.plain)
                handing.trySend(HandOff(h.item, h.plain, h.file, h.name, h.mime, Hand.Save, fallback = true)).also { if (it.isFailure) release(h.plain) }
                return
            }
            Hand.Share -> noticing.trySend(Notice.ShareFailed(h.name))
            Hand.Save -> Unit
        }
        release(h.plain)
    }

    // @feature:attachments.download-share
    /**
     * Saves [h] with [copy] (into Downloads, or to where the user picked: [picked]) on [work], which
     * outlives the screen, so a save that's under way ends and is noticed even when the activity
     * goes in between.
     */
    fun saving(h: HandOff, picked: Boolean, copy: () -> Uri?) {
        work.launch {
            val uri = withContext(Dispatchers.IO) { runCatching(copy).getOrNull() }
            saveEnded(h, uri, picked)
        }
    }

    /** [h]'s save ended: kept at [uri], failed (null), or [cancelled] by the user; its file goes once nothing needs it. */
    fun saveEnded(h: HandOff, uri: Uri?, picked: Boolean, cancelled: Boolean = false) {
        when {
            cancelled -> Unit
            uri != null -> noticing.trySend(Notice.Saved(h.name, uri, h.mime, picked))
            else -> noticing.trySend(Notice.SaveFailed(h.item, h.name, h.fallback))
        }
        release(h.plain)
    }

    private val waiting = AtomicReference<HandOff?>(null)

    /** Before Android 10 a save asks where ("Save as"): [h] waits for the answer; false when another already does (then [h] ends here). */
    fun askWhere(h: HandOff): Boolean {
        if (waiting.compareAndSet(null, h)) return true
        saveEnded(h, null, picked = true, cancelled = true)
        return false
    }

    /** The "Save as" answered: the save that waited for it, or null. */
    fun answered(): HandOff? = waiting.getAndSet(null)

    /** Opened files a share or a save still needs, with how many. */
    private val held = mutableMapOf<String, Int>()

    private fun hold(plain: String) = synchronized(given) { held[plain] = (held[plain] ?: 0) + 1 }

    private fun release(plain: String) {
        synchronized(given) {
            val n = (held[plain] ?: 0) - 1
            if (n > 0) held[plain] = n else held -= plain
        }
        drop(plain)
    }

    /** Discards [plain] unless it's shown, a share or a save needs it, or another app was given it. */
    private fun drop(plain: String) {
        if (showing.value?.plain == plain) return
        val keep = synchronized(given) { plain in given || plain in held }
        if (!keep) discard(plain)
    }

    private val editingNow = MutableStateFlow<PictureSession?>(null)

    // @feature:attachments.edit-picture
    /** The picture being edited, full screen in the viewer's place, or null. */
    val editing: StateFlow<PictureSession?> = editingNow.asStateFlow()

    /** The pictures being edited, loaded or saved: their files are needed, and none may be saved once the account went. */
    private val sessions = java.util.concurrent.ConcurrentHashMap.newKeySet<PictureSession>()

    /** Whether the shown [v] can be edited: a picture the app can write again, of a task or one's own comment. */
    fun canEdit(v: Viewing): Boolean = v is Viewing.Image && editable(v.mime) && v.id in own

    /** Edits the shown [v]: the editor takes the viewer's place, the picture decoded off the main thread. */
    fun edit(v: Viewing) {
        if (showing.value !== v || !canEdit(v)) return
        hold(v.plain)
        val s = PictureSession(v.item, v.id, v.plain, v.file, v.name, v.mime, comment = !removable(v.id))
        sessions.add(s)
        editingNow.value = s
        close()
        work.launch {
            val picture = withContext(Dispatchers.IO) { runCatching { load(s.file) }.getOrNull() }
            when {
                picture != null -> s.loaded(picture)
                editingNow.compareAndSet(s, null) -> {
                    noticing.trySend(Notice.CantEdit)
                    editEnded(s)
                }
            }
        }
    }

    /** Closes the editor; what was done in [s] is gone. */
    fun editDone(s: PictureSession) {
        if (editingNow.compareAndSet(s, null)) editEnded(s)
    }

    /**
     * Saves [s]: the editor closes at once, the picture is made at full size on [work] and given to
     * [then] there (not on the main thread). Unchanged, it only closes.
     */
    fun saveEdit(s: PictureSession, then: (Output, ByteArray) -> Unit) {
        val picture = s.picture
        if (picture == null || !s.changed) return editDone(s)
        if (!editingNow.compareAndSet(s, null)) return
        val doc = s.doc
        work.launch {
            val out = output(s.mime, s.name)
            // Throwable: a big picture may not fit in memory.
            val bytes = withContext(Dispatchers.Default) { runCatching { renderPicture(picture, s.file, doc, out.type) }.getOrNull() }
            when {
                s.gone -> Unit
                bytes == null -> noticing.trySend(Notice.EditNotSaved)
                else -> withContext(Dispatchers.IO) { then(out, bytes) }
            }
            editEnded(s)
        }
    }

    /** [s]'s file is needed no more (the account's going discarded it already). */
    private fun editEnded(s: PictureSession) {
        if (sessions.remove(s)) release(s.plain)
    }

    private val noticing = Channel<Notice>(Channel.BUFFERED)

    /** What the saves and shares say when they end, each once. */
    val notices: Flow<Notice> = noticing.receiveAsFlow()

    /** The account went (signed out, locked, the app closing): nothing opening, nothing shown, every opened file discarded. */
    fun reset() {
        pending.value = emptyMap()
        close()
        galleries.clear()
        fixed.clear()
        own.clear()
        editingNow.value = null
        sessions.toList().forEach { s ->
            s.gone = true
            if (sessions.remove(s)) discard(s.plain)
        }
        while (true) {
            val h = handing.tryReceive().getOrNull() ?: break
            discard(h.plain)
        }
        waiting.set(null)
        synchronized(given) { held.clear(); given.toList().also { given.clear() } }.forEach(discard)
    }

    companion object {
        /** The web's `TEXT_VIEW_MAX`. */
        const val TEXT_VIEW_MAX = 1024L * 1024
    }

    private fun show(v: Viewing) {
        showing.getAndUpdate { v }?.let { drop(it.plain) }
    }
}
