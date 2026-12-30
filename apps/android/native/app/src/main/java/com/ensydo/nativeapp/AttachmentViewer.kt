package com.ensydo.nativeapp

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.drawing.DrawingPage
import com.ensydo.nativeapp.drawing.DrawingSession
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import com.ensydo.nativeapp.picture.PictureDoc
import com.ensydo.nativeapp.picture.PictureEdit
import com.ensydo.nativeapp.picture.PictureFormat
import com.ensydo.nativeapp.picture.PicturePaint
import com.ensydo.nativeapp.picture.PictureSource
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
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

    // @feature:attachments.drawing
    /** An Excalidraw drawing in its editor ([session]); its changes are kept in [draft] until it's closed. */
    class Drawing(
        override val item: String, override val id: String, override val plain: String, override val file: File, override val name: String, override val mime: String,
        val session: DrawingSession,
        val draft: DrawingDraft,
        private val scope: CoroutineScope,
    ) : Viewing {
        /** Being closed: its last changes are on their way. */
        internal val leaving = java.util.concurrent.atomic.AtomicBoolean()

        /** Told that its changes couldn't be written: the next time it closes without them. */
        @Volatile
        internal var warned = false

        private var shows: DrawingPage? = null

        /** Its page, the same after a rotation, a new one when the last one's renderer died; null when there's no WebView. Main thread. */
        fun page(context: Context, lang: String, dark: Boolean): DrawingPage? {
            shows?.takeUnless { it.over }?.let { return it }
            // A phone without a WebView, or with one that's being updated, throws.
            return runCatching { DrawingPage(context, session, lang, dark) }.onFailure { session.gone() }.getOrNull().also { shows = it }
        }

        /** It's no longer shown: its page goes. */
        internal fun end() {
            scope.cancel()
            Handler(Looper.getMainLooper()).post { shows?.destroy() }
        }

        override fun toString() = "Drawing"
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

    /** The picture couldn't be read for the editor. */
    data object CantEdit : Notice

    /** The drawing's changes couldn't be written to this device. */
    data object DrawingNotSaved : Notice
}

/** The shown picture [of] in the editor, with its edits so far. */
class Editing(val of: Viewing.Image, val source: PictureSource, val edit: PictureEdit, val draft: PictureDraft) {
    /** Its edits; null while there are none. */
    val doc get() = edit.doc.takeIf { edit.changed }
    val paint = PicturePaint(source)
}

/** The edits to picture [of], to be saved, and where they're kept until then ([draft]); its file is held until [done]. */
class Edited(val of: Viewing.Image, val doc: PictureDoc, val draft: PictureDraft, val done: () -> Unit)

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
    /** Where a drawing's changes are kept while it's edited; null: a drawing opens as any other file. */
    private val drafts: () -> DrawingDrafts? = { null },
    /** Where a picture's edits are kept while they're made; null: only in memory. */
    private val pictures: () -> PictureDrafts? = { null },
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
        start(v.item, next, removable(v.id), among, editable = v.id in ownPictures || removable(v.id))
    }

    // @feature:attachments.viewer
    /** The attachments opened without the bar's Remove (a comment's files: the web's list offers none). */
    private val fixed = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** Whether attachment [id]'s viewer offers Remove. */
    fun removable(id: String): Boolean = id !in fixed

    // @feature:comments.add
    /** The pictures opened without Remove that can still be edited: those on the user's own comments (the web's `onedit`). */
    private val ownPictures = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** Opens [attachment] of [item]: nothing when it's already opening. [removable]: its viewer offers Remove; [among]: the files listed with it. */
    fun open(item: String, attachment: CardAttachment, removable: Boolean = true, among: List<CardAttachment> = emptyList(), editable: Boolean = removable) {
        if (pending.value.values.any { it.id == attachment.id }) return
        // The files handed on before: the other app has had its time with them.
        synchronized(given) { given.toList().also { given.clear() } }.forEach(discard)
        start(item, attachment, removable, among, editable)
    }

    // @feature:attachments.edit-picture
    /**
     * Opens [attachment] of a new task's card ([item], its key): a file on this device, not yet
     * the core's, so [copy] writes it (of type [mime]) to the opened file it's given, off the main
     * thread, where the core's `open` would have. Its viewer offers Remove and, for a picture, Edit
     * (the web's draft list); a drawing opens as any other file (its editor saves to a task).
     * [failed]: it couldn't be read (its card says so). [open]: it's still on its card (one that
     * closed meanwhile, added or thrown away, never pops up).
     */
    fun openLocal(item: String, attachment: CardAttachment, mime: String, open: () -> Boolean, failed: () -> Unit, copy: (File) -> Boolean) {
        if (pending.value.values.any { it.id == attachment.id }) return
        synchronized(given) { given.toList().also { given.clear() } }.forEach(discard)
        // No paging: the next one would be asked of the core.
        galleries.remove(attachment.id)
        fixed.remove(attachment.id)
        ownPictures.remove(attachment.id)
        val transfer = transferName()
        val plain = "$transfer.plain"
        pending.update { it + (transfer to Opening(item, attachment.id, attachment.kind.takeUnless { it == "drawing" } ?: "other")) }
        work.launch {
            val file = resolve(plain)
            val ok = file != null && withContext(Dispatchers.IO) { runCatching { copy(file) }.getOrDefault(false) }
            if (!ok) {
                pending.update { it - transfer }
                if (file != null) discard(plain)
                return@launch failed()
            }
            if (!open()) {
                pending.update { it - transfer }
                return@launch discard(plain)
            }
            ended(FilesNote.Done("open", item, transfer, attachment.id, "opened", null, plain, attachment.name, mime, file.length()))
        }
    }

    private fun start(item: String, attachment: CardAttachment, removable: Boolean, among: List<CardAttachment>, editable: Boolean = removable) {
        if (attachment.kind == "image") galleries[attachment.id] = among.filter { it.kind == "image" }
        if (removable) fixed.remove(attachment.id) else fixed.add(attachment.id)
        if (editable && !removable) ownPictures.add(attachment.id) else ownPictures.remove(attachment.id)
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
        val v = showing.value?.takeIf { it.id == id } ?: return
        if (v is Viewing.Drawing) drafts()?.remove(v.draft)
        leaveEditor()
        close()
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
        // (Nor over a drawing: only closing it saves it.)
        if (opening == null || editor.value != null || showing.value is Viewing.Drawing) return discard(name)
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
                "drawing" -> drafts()?.let { drawing(it, item, id, name, file, called, mime) } ?: Viewing.Other(item, id, name, file, called, mime)
                else -> Viewing.Other(item, id, name, file, called, mime)
            },
        )
    }

    // @feature:attachments.drawing
    /** The opened drawing, in its editor; a comment's, which isn't changed from here, only to look at. */
    private fun drawing(drafts: DrawingDrafts, item: String, id: String, plain: String, file: File, name: String, mime: String): Viewing.Drawing {
        val draft = DrawingDraft(item, id, name)
        val readOnly = !removable(id)
        // Its messages one after the other, off the main thread.
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1))
        val session = DrawingSession(
            readOnly,
            scope,
            read = { if (readOnly) withContext(Dispatchers.IO) { drawingText(file) } else drafts.read(draft, file) },
            keep = { drafts.keep(draft, it) },
        )
        return Viewing.Drawing(item, id, plain, file, name, mime, session, draft, scope)
    }

    // @feature:attachments.drawing
    /** Opens the editor on a new, empty drawing called [name], attached to [item] once it closes with something drawn. Nothing while a file shows. */
    fun newDrawing(item: String, name: String) {
        val drafts = drafts() ?: return
        val draft = DrawingDraft(item, null, name)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1))
        val session = DrawingSession(readOnly = false, scope, read = { null }, keep = { drafts.keep(draft, it) }, fresh = true)
        // No opened file is behind it: its name is only its own.
        val plain = "new-drawing-" + UUID.randomUUID()
        val v = Viewing.Drawing(item, "", plain, File(plain), name, AttachActions.DRAWING_TYPE, session, draft, scope)
        if (!showing.compareAndSet(null, v)) return scope.cancel()
        // A file being opened doesn't come over it.
        stopOpens { true }
    }

    // @feature:attachments.drawing
    /** Closes the drawing [v], whose changes take the attachment's place; it stays, saying so, when the page doesn't give them or they can't be written (the next time it closes with what there is). */
    fun leaveDrawing(v: Viewing.Drawing, now: Long) {
        if (showing.value !== v || !v.leaving.compareAndSet(false, true)) return
        val drafts = drafts() ?: return
        work.launch {
            val scene = v.session.scene()
            val kept = scene.json == null || drafts.keep(v.draft, scene.json)
            if (!(kept && scene.sure) && !v.warned && showing.value === v) {
                v.warned = true
                v.leaving.set(false)
                noticing.trySend(Notice.DrawingNotSaved)
                return@launch
            }
            drafts.save(v.draft, now)
            if (showing.value === v) close()
        }
    }

    /** Closes the viewer: its file is discarded, unless a share or a save still needs it, or another app was given it (then at the next open). */
    fun close() {
        val v = showing.getAndUpdate { null } ?: return
        editorGone()
        // A page on its way never pops up after the close.
        stopPages(v)
        ended(v)
        drop(v.plain)
    }

    /** [v] is no longer shown. A drawing that wasn't closed (the app was locked): its changes so far are offered on the card. */
    private fun ended(v: Viewing) {
        if (v !is Viewing.Drawing) return
        drafts()?.leave(v.draft, System.currentTimeMillis())
        v.end()
    }

    /** The pictures on their way to be paged to from [v] are cancelled. */
    private fun stopPages(v: Viewing) {
        val among = galleries[v.id].orEmpty()
        stopOpens { o -> among.any { it.id == o.id } }
    }

    /** The opens under way that are [which] are cancelled. */
    private fun stopOpens(which: (Opening) -> Boolean) {
        var gone: Map<String, Opening> = emptyMap()
        pending.update { m ->
            gone = m.filterValues(which)
            m - gone.keys
        }
        gone.keys.forEach(cancel)
    }

    private val editor = MutableStateFlow<Editing?>(null)

    /** The shown picture in the editor, or null. Here so the edits outlive a rotation. */
    val editing: StateFlow<Editing?> = editor.asStateFlow()

    /** Whether the shown [v] can be edited: a picture type the editor saves, on a task or on the user's own comment. */
    fun editable(v: Viewing): Boolean = v is Viewing.Image && (removable(v.id) || v.id in ownPictures) && PictureFormat.editable(v.mime)

    // @feature:attachments.edit-picture
    /** Opens the shown [v] in the editor, read off the main thread at about [width]×[height] (the screen's); [v] shows until then. */
    fun edit(v: Viewing.Image, width: Int, height: Int) {
        if (showing.value !== v || editor.value != null || !editable(v)) return
        // Another file never takes its place under the editor.
        stopOpens { true }
        work.launch {
            val source = withContext(Dispatchers.IO) {
                runCatching { PictureSource.decode(v.file) { w, h -> PictureSource.sample(w, h, width, height) } }.getOrNull()
            }
            when {
                showing.value !== v -> Unit
                source == null -> noticing.trySend(Notice.CantEdit)
                // (Only the first of two taps.)
                editor.compareAndSet(null, editing(v, source)) -> {
                    stopOpens { true }
                    // Closed in between.
                    if (showing.value !== v) editor.value = null
                }
            }
        }
    }

    private fun editing(v: Viewing.Image, source: PictureSource): Editing {
        val e = Editing(v, source, PictureEdit(source.width, source.height), PictureDraft(v))
        e.edit.onStep = { pictures()?.keep(e.draft, e.doc) }
        return e
    }

    /** Leaves the editor for the picture as it was: its edits go. */
    fun leaveEditor() {
        editor.getAndUpdate { null }?.let { pictures()?.drop(it.draft) }
    }

    /** The editor went without closing (the app was locked): its edits so far are offered on the card. */
    private fun editorGone() {
        val e = editor.getAndUpdate { null } ?: return
        val pictures = pictures() ?: return
        hold(e.of.plain)
        pictures.leave(e.draft, e.doc) { release(e.of.plain) }
    }

    // @feature:attachments.edit-picture
    /** Save in the editor: closes it and the viewer, and gives what to save; null when nothing was changed (then the picture shows again). */
    fun saveEdits(): Edited? {
        val e = editor.getAndUpdate { null } ?: return null
        if (!e.edit.changed || showing.value !== e.of) return null.also { pictures()?.drop(e.draft) }
        hold(e.of.plain)
        close()
        return Edited(e.of, e.edit.doc, e.draft) { release(e.of.plain) }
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
        // @feature:attachments.drawing
        if (v is Viewing.Drawing) {
            // As it is now, not as it was opened. (Written beside it, then in its place: another app may still read the one before.)
            hold(v.plain)
            val account = resets.get()
            work.launch {
                val scene = v.session.scene()
                val json = scene.json
                val written = scene.sure && (json == null || withContext(Dispatchers.IO) {
                    val next = File(v.file.parentFile, "next-" + v.file.name)
                    runCatching { next.writeText(json); check(next.renameTo(v.file)) }.onFailure { next.delete() }.isSuccess
                })
                // Locked or signed out meanwhile: nothing goes anywhere, nor stays here.
                if (resets.get() != account) return@launch discard(v.plain)
                val sent = written && handing.trySend(HandOff(v.item, v.plain, v.file, v.name, v.mime, hand, chosen = true)).isSuccess
                if (resets.get() != account) return@launch discard(v.plain)
                if (!sent) {
                    noticing.trySend(if (hand == Hand.Share) Notice.ShareFailed(v.name) else Notice.SaveFailed(v.item, v.name, fallback = false))
                    release(v.plain)
                }
            }
            return
        }
        hold(v.plain)
        handing.trySend(HandOff(v.item, v.plain, v.file, v.name, v.mime, hand, chosen = true)).also { if (it.isFailure) release(v.plain) }
    }

    /**
     * The shown file couldn't be drawn here (a picture type this device doesn't decode): another app
     * gets it. A video, a recording, a text or a drawing that doesn't play or read gets the other files' page.
     */
    fun cannotShow(v: Viewing) {
        if (v is Viewing.Media || v is Viewing.Text || v is Viewing.Drawing) {
            if (showing.compareAndSet(v, Viewing.Other(v.item, v.id, v.plain, v.file, v.name, v.mime))) ended(v)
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

    /** How often the account went ([reset]). */
    private val resets = java.util.concurrent.atomic.AtomicInteger()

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

    private val noticing = Channel<Notice>(Channel.BUFFERED)

    /** What the saves and shares say when they end, each once. */
    val notices: Flow<Notice> = noticing.receiveAsFlow()

    /** The account went (signed out, locked, the app closing): nothing opening, nothing shown, every opened file discarded. */
    fun reset() {
        resets.incrementAndGet()
        pending.value = emptyMap()
        // Its edits are still being kept: it goes once they are ([editorGone]).
        val edited = editor.value?.of?.plain
        close()
        galleries.clear()
        fixed.clear()
        ownPictures.clear()
        while (true) {
            val h = handing.tryReceive().getOrNull() ?: break
            discard(h.plain)
        }
        waiting.set(null)
        synchronized(given) { held.clear(); given.toList().also { given.clear() } }.filter { it != edited }.forEach(discard)
    }

    companion object {
        /** The web's `TEXT_VIEW_MAX`. */
        const val TEXT_VIEW_MAX = 1024L * 1024
    }

    private fun show(v: Viewing) {
        editorGone()
        showing.getAndUpdate { v }?.let { ended(it); drop(it.plain) }
    }
}
