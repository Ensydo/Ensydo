package com.ensydo.nativeapp

import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.picture.Area
import com.ensydo.nativeapp.picture.DrawTool
import com.ensydo.nativeapp.picture.Mark
import com.ensydo.nativeapp.picture.PictureDoc
import com.ensydo.nativeapp.picture.PictureFormat
import com.ensydo.nativeapp.picture.PicturePaint
import com.ensydo.nativeapp.picture.Pt
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Picture [of] in the editor, and the folder its edits are kept in. */
class PictureDraft(val of: Viewing.Image) {
    /** The edits so far on disk; null while there are none. Only [PictureFiles]' own. */
    internal var folder: File? = null

    /** Saved, left or discarded: nothing is kept for it any more. */
    @Volatile
    internal var over = false

    override fun toString() = "PictureDraft"
}

/** Where a picture's edits are kept while its editor is open ([AttachActions.pictures]). */
// @feature:attachments.edit-picture
interface PictureDrafts {
    /** Keeps [doc], the edits as they are now (null: there are none). */
    fun keep(d: PictureDraft, doc: PictureDoc?)

    /** The editor went without closing (the app was locked): the edited picture is offered on its task's card (nothing when [doc] is null). [done] once the opened file is no longer needed. */
    fun leave(d: PictureDraft, doc: PictureDoc?, done: () -> Unit)

    /** The edits were discarded, or the attachment is being removed. */
    fun drop(d: PictureDraft)
}

/**
 * The [PictureDrafts] beside the other taken files ([TakenFiles]): the original and the edits, until
 * the edited picture is written in their place. What an app that ended leaves is written at the next
 * start ([resume]) and offered like any other file that isn't uploaded yet. In order with the other
 * taken files' work ([io]). [offer] puts an edited picture on its card.
 */
// @feature:attachments.edit-picture
class PictureFiles(
    private val taken: TakenFiles,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher,
    private val offer: (item: String, file: File) -> Unit,
) : PictureDrafts {
    /** The folders of pictures being edited now: not left from an earlier run. */
    private val open = ConcurrentHashMap.newKeySet<String>()

    override fun keep(d: PictureDraft, doc: PictureDoc?) {
        // Also when the app is closing: this may be the last of them.
        scope.launch(io + NonCancellable) { if (!d.over) if (doc == null) clear(d) else write(d, doc) }
    }

    override fun leave(d: PictureDraft, doc: PictureDoc?, done: () -> Unit) {
        scope.launch(io) {
            if (d.over) return@launch
            if (doc == null) {
                clear(d)
                d.over = true
            } else {
                // One that can't be written now is tried again at the next start.
                finish(d, doc)?.let { offer(d.of.item, it) }
            }
        }.invokeOnCompletion { done() }
    }

    override fun drop(d: PictureDraft) {
        scope.launch(io) { discard(d) }
    }

    /** [d]'s edits go. Blocking. */
    fun discard(d: PictureDraft) {
        clear(d)
        d.over = true
    }

    /** Writes [d]'s picture with the edits of [doc] at full size, as a taken file; null when it couldn't be (what's kept of it stays). Blocking. */
    fun finish(d: PictureDraft, doc: PictureDoc): File? {
        // Kept first: a big photo takes a moment to write, and the app may end in it.
        val written = write(d, doc)
        d.over = true
        val folder = d.folder ?: return null
        return (if (written) paint(folder, doc, out(d.of)) else null).also { open -= folder.path }
    }

    /** What an earlier run left in the editor, or while it saved, becomes edited pictures among the taken files. Blocking. */
    fun resume() = taken.unfinished().filter { it.path !in open }.forEach { folder ->
        // The app ended while it wrote this one: not at every start.
        if (taken.trying(folder)) return@forEach
        runCatching { taken.edits(folder)?.let { read(it) } }.getOrNull()?.let { (out, doc) -> paint(folder, doc, out) }
        taken.tried(folder)
    }

    /** Signed out: the files go ([TakenFiles.forget]). */
    fun forget() = open.clear()

    private fun write(d: PictureDraft, doc: PictureDoc): Boolean {
        val v = d.of
        val out = out(v)
        val folder = d.folder ?: taken.edit(v.file, v.item, TakenFiles.Replaces(v.id, out.type).takeUnless { DraftFiles.isKey(v.item) })?.also {
            d.folder = it
            open += it.path
        } ?: return false
        return taken.edits(folder, json(out, doc))
    }

    private fun clear(d: PictureDraft) {
        val folder = d.folder ?: return
        taken.dropEdit(folder)
        open -= folder.path
        d.folder = null
    }

    private fun paint(folder: File, doc: PictureDoc, out: Out): File? =
        taken.edited(folder, out.name) { original, to -> runCatching { PicturePaint.save(original, doc, out.type, to) }.getOrDefault(false) }

    /** The edited picture's name and type. */
    internal data class Out(val name: String, val type: String)

    internal companion object {
        private fun out(v: Viewing.Image): Out {
            val o = PictureFormat.output(v.mime, v.name)
            return Out(AttachActions.short(AttachActions.bare(o.name)).ifEmpty { if (o.type == "image/png") "picture.png" else "picture.jpg" }, o.type)
        }

        fun json(out: Out, doc: PictureDoc): String = JSONObject()
            .put("name", out.name).put("type", out.type).put("turns", doc.turns)
            .put("crop", JSONArray(listOf(doc.crop.x, doc.crop.y, doc.crop.w, doc.crop.h)))
            .put("marks", JSONArray(doc.marks.map { m ->
                JSONObject().put("tool", m.tool.name).put("color", m.color).put("size", m.size).put("pts", JSONArray(m.pts.flatMap { listOf(it.x, it.y) }))
            }))
            .toString()

        fun read(json: String): Pair<Out, PictureDoc> {
            val o = JSONObject(json)
            fun JSONArray.numbers() = List(length()) { getDouble(it) }
            val (x, y, w, h) = o.getJSONArray("crop").numbers()
            val marks = o.getJSONArray("marks").let { all ->
                List(all.length()) { i ->
                    val m = all.getJSONObject(i)
                    Mark(DrawTool.valueOf(m.getString("tool")), m.getInt("color"), m.getDouble("size"), m.getJSONArray("pts").numbers().chunked(2) { (px, py) -> Pt(px, py) })
                }
            }
            return Out(o.getString("name"), o.getString("type")) to PictureDoc(o.getInt("turns"), Area(x, y, w, h), marks)
        }
    }
}
