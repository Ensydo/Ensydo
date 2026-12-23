package com.ensydo.nativeapp

import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.TakenFiles
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A drawing open in the editor: attachment [id] of [item] (null: a new one, attached once it closes), called [name], and the file its changes are kept in. */
class DrawingDraft(val item: String, val id: String?, val name: String) {
    /** The changes so far on disk; null while there are none. Only [DrawingDrafts]' own. */
    internal var file: File? = null

    /** It was opened while its last changes were still uploading: these. */
    internal var from: DrawingFiles.Sending? = null

    /** Saved, left or removed: nothing is kept for it any more. */
    @Volatile
    internal var over = false

    override fun toString() = "DrawingDraft"
}

/** Where a drawing's changes are kept while it's edited, and how they reach its task ([AttachActions.drawings]). */
// @feature:attachments.drawing
interface DrawingDrafts {
    /** The drawing to edit: the newer one still on this device (its upload is under way, or didn't succeed), else [opened], the attachment's; null when it can't be read. */
    suspend fun read(d: DrawingDraft, opened: File): String?

    /** Keeps [json], the drawing as it is now; false when it couldn't be written. */
    suspend fun keep(d: DrawingDraft, json: String): Boolean

    /** The editor closed: what was kept takes the attachment's place (nothing when nothing changed). */
    fun save(d: DrawingDraft, now: Long)

    /** The editor went without closing (the app was locked): what was kept is offered on the task's card. */
    fun leave(d: DrawingDraft, now: Long)

    /** The attachment is being removed: what was kept goes with it, and comes back with it. */
    fun remove(d: DrawingDraft)
}

/**
 * The [DrawingDrafts] as taken files ([TakenFiles]), as an edited picture's copy is one: what was
 * drawn is offered again on its task's card when the app ends before the save. In order with the
 * other taken files' work ([io]). [attach] uploads one in its attachment's place.
 */
// @feature:attachments.drawing
class DrawingFiles(
    private val taken: TakenFiles,
    private val files: FilesHub,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher,
    private val attach: (item: String, file: File, now: Long) -> Unit,
) : DrawingDrafts {
    /** A changed drawing on its way to its task. */
    class Sending(internal val file: File, @Volatile internal var id: String) {
        /** The attachment whose place the next version takes: what this one became, or still [id] when it didn't. */
        internal val end = CompletableDeferred<String>()

        /** A newer version is there: not kept when its upload fails. */
        @Volatile
        internal var old = false

        /** That one, when it's to be sent too. */
        @Volatile
        internal var next: Sending? = null
    }

    /** Those to be sent or on their way, by file. */
    private val all = ConcurrentHashMap<File, Sending>()

    /** The newest of them, by the attachment whose place it takes. */
    private val sending = ConcurrentHashMap<String, Sending>()

    /** The files of drawings open now. */
    private val open = ConcurrentHashMap.newKeySet<String>()

    /** What was drawn on attachments removed since, while their Undo is offered. */
    private val removed = ConcurrentHashMap<String, File>()

    /** The same, once the Undo was tapped. */
    private val returning = ConcurrentHashMap<String, File>()

    private fun key(item: String, id: String) = "$item/$id"

    /** Whether [file] is a drawing's being edited, sent or removed: not left from an earlier run. */
    fun has(file: File): Boolean = file.path in open || all.containsKey(file) || removed.containsValue(file) || returning.containsValue(file)

    override suspend fun read(d: DrawingDraft, opened: File): String? = withContext(io) {
        val file = d.file ?: d.id?.let { sending[key(d.item, it)] }?.also { d.from = it }?.file ?: kept(d)?.also { hold(d, it) } ?: opened
        drawingText(file)
    }

    /** The changed drawing kept because its upload didn't succeed, or left by an earlier run. */
    private fun kept(d: DrawingDraft): File? {
        // Closed again meanwhile: it stays where it is.
        if (d.over) return null
        fun File.isOf() = taken.replaces(this)?.id == d.id
        files.kept.value.firstOrNull { k -> k.item == d.item && taken.own(k.path)?.isOf() == true }
            ?.let { return files.claim(it.path)?.let { k -> taken.own(k.path) }?.takeIf(File::isFile) }
        // Before the start's sweep offered it.
        return taken.leftovers().firstOrNull { (file, item) -> item == d.item && file.isOf() && !has(file) }?.first
    }

    private fun hold(d: DrawingDraft, file: File) {
        d.file = file
        open += file.path
    }

    override suspend fun keep(d: DrawingDraft, json: String): Boolean = withContext(io) {
        if (d.over) return@withContext false
        val file = d.file ?: taken.create(AttachActions.drawingName(d.name), d.item, d.id?.let { TakenFiles.Replaces(it, AttachActions.DRAWING_TYPE) }) ?: return@withContext false
        val done = taken.rewrite(file, json)
        if (d.file == null) if (done) hold(d, file) else taken.discard(file)
        done
    }

    override fun save(d: DrawingDraft, now: Long) = end(d) { file ->
        newer(d)
        val before = d.from
        val id = d.id
        if (before == null || id == null) return@end attach(d.item, file, now)
        // In the place of the version still on its way, once that's there. Opened again until then: this one.
        val next = Sending(file, id)
        all[file] = next
        before.next = next
        sending[key(d.item, id)] = next
        follow(before, file) { attach(d.item, file, now) }
    }

    override fun leave(d: DrawingDraft, now: Long) = end(d) { file ->
        newer(d)
        if (!file.isFile) return@end
        // A new task's card and a comment's composer hold their files themselves.
        if (DraftFiles.isKey(d.item) || CommentFiles.taskOf(d.item) != null) return@end attach(d.item, file, now)
        files.keep(KeptFile(file.path, d.item, file.name))
        d.from?.let { follow(it, file) {} }
    }

    override fun remove(d: DrawingDraft) = end(d) { file -> d.id?.let { removed.put(key(d.item, it), file) }?.let(taken::discard) }

    private fun end(d: DrawingDraft, then: (File) -> Unit) {
        scope.launch(io) {
            if (d.over) return@launch
            d.file?.let { file ->
                open -= file.path
                then(file)
            }
            d.over = true
        }
    }

    /** [d]'s file holds everything the version it was opened from did: that one isn't kept too. */
    private fun newer(d: DrawingDraft) {
        val before = d.from ?: return
        before.old = true
        files.claim(before.file.path)?.let { taken.discard(before.file) }
    }

    /** [file] takes the place of what [before] became, once it did; [then], unless it's gone (signed out). */
    private fun follow(before: Sending, file: File, then: () -> Unit) {
        scope.launch {
            val id = before.end.await()
            withContext(io) {
                taken.replace(file, TakenFiles.Replaces(id, AttachActions.DRAWING_TYPE))
                if (file.isFile) then()
            }
        }
    }

    /** [file] is uploaded now, in the place of [item]'s attachment [id]; the caller says how it [ended]. */
    fun sent(item: String, id: String, file: File): Sending {
        val s = all.getOrPut(file) { Sending(file, id) }
        s.id = id
        sending[key(item, id)] = generateSequence(s) { it.next }.last()
        return s
    }

    /** [s] became attachment [id], or didn't (null). */
    fun ended(s: Sending, id: String?) {
        all.remove(s.file, s)
        sending.values.removeAll { it === s }
        s.end.complete(id ?: s.id)
    }

    /** [item]'s attachment [id] wasn't removed after all: what was drawn on it is offered on the card. */
    fun notRemoved(item: String, id: String) = back(removed, item, id)

    /** The removal's Undo was tapped; [restored] once it's done. */
    fun undoing(item: String, id: String) {
        scope.launch(io) { removed.remove(key(item, id))?.let { returning[key(item, id)] = it } }
    }

    fun restored(item: String, id: String) = back(returning, item, id)

    private fun back(from: ConcurrentHashMap<String, File>, item: String, id: String) {
        scope.launch(io) { from.remove(key(item, id))?.takeIf(File::isFile)?.let { files.keep(KeptFile(it.path, item, it.name)) } }
    }

    /** The removal's Undo is no longer offered. */
    fun gone(item: String, id: String) {
        scope.launch(io) { removed.remove(key(item, id))?.let(taken::discard) }
    }

    /** Signed out: the files go ([TakenFiles.forget]). */
    fun forget() {
        all.values.forEach { it.end.cancel() }
        all.clear()
        sending.clear()
        open.clear()
        removed.clear()
        returning.clear()
    }
}

/** A bigger drawing isn't handed to its page. */
private const val DRAWING_MAX = 48L * 1024 * 1024

/** The drawing in [file]; null when it can't be read. Not on the main thread. */
internal fun drawingText(file: File): String? = runCatching { file.takeIf { it.length() <= DRAWING_MAX }?.readText() }.getOrNull()
