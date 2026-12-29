package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.FilesNote
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject

/** A file picked to go with a comment: what the picker gave ([uri], which the core reads), its name, size and type; [path]: the app's own photo, scan or drawing (TakenFiles), deleted once it's gone; [note]: the [PickedNote] that brings it back when the app ends first. */
@Immutable
data class PickedFile(val uri: String, val name: String, val size: Long, val kind: String, val path: String? = null, val note: String? = null) {
    // A file's name is content: never in a log.
    override fun toString() = "PickedFile($size)"
}

/**
 * The files picked for a task's next comment and how sending it goes (the web's `pending`,
 * `uploaded` and `problem` in TaskComments.svelte). [transfer]: the send under way (its files
 * can't change then); [done] of [total] bytes up so far, each file's share of the network's bytes
 * counted at its size (the web's `createComment` `onProgress`); [problem]: why the last send or
 * pick failed (the core's code), until the next try. [file], [fileSent] and [fileTotal]: the file
 * going up and its network bytes, from the last [FilesNote.Sent].
 */
@Immutable
data class CommentFilesState(
    val files: List<PickedFile> = emptyList(),
    val transfer: String? = null,
    val done: Long = 0,
    val total: Long = 0,
    val problem: String? = null,
    val file: Int = 0,
    val fileSent: Long = 0,
    val fileTotal: Long = 0,
) {
    val sending: Boolean get() = transfer != null

    /** How far the send is, 0 to 1. */
    val fraction: Float get() = if (total > 0) (done.toFloat() / total).coerceIn(0f, 1f) else 0f

    /**
     * The network's [sent] of [of] bytes of the file going up. The files go up one after another,
     * each from 0: a count that starts again (fewer bytes, or another file's size) is the next file.
     */
    fun sent(sent: Long, of: Long): CommentFilesState {
        val next = if (fileTotal > 0 && (of != fileTotal || sent < fileSent)) file + 1 else file
        val i = next.coerceAtMost(files.lastIndex)
        if (i < 0) return this
        val before = files.take(i).sumOf { it.size }
        val part = if (of > 0) (files[i].size * (sent.toDouble() / of).coerceIn(0.0, 1.0)).toLong() else 0L
        return copy(file = next, fileSent = sent, fileTotal = of, done = (before + part).coerceAtMost(total))
    }
}

/**
 * A comment's files: picked into a task's composer, then sent with the comment by the core's
 * `files` `comment` event (crates/ensydo-core/src/features/files/comment.rs), which seals and
 * uploads them under the new comment and writes it with them. The text and the files stay until
 * the core says the comment is written; a failed send keeps them and says why. Kept in the app's
 * view model, so a send goes on when the card closes.
 */
class CommentFiles(
    /** A new transfer's name (the files hub's). */
    private val transferName: () -> String,
    /** Files no comment will send any more (sent with it, taken off, or not taken): a pasted copy, or a photo, scan or drawing made for it, goes. */
    private val gone: (List<PickedFile>) -> Unit = {},
    /** Sends an event to the core; false when there's no core to take it. */
    private val send: (() -> JSONObject) -> Boolean,
) {
    private val state = MutableStateFlow<Map<String, CommentFilesState>>(emptyMap())

    /** Each task's files for its next comment, by task id. */
    val pending: StateFlow<Map<String, CommentFilesState>> = state.asStateFlow()

    private fun change(task: String, f: (CommentFilesState) -> CommentFilesState) = state.update { m ->
        val next = f(m[task] ?: CommentFilesState())
        if (next == CommentFilesState()) m - task else m + (task to next)
    }

    // @feature:comments.add
    /** [files] were picked for [task]'s comment ([problem]: why some weren't taken, the core's code, which it says). Not while it's sending. */
    fun add(task: String, files: List<PickedFile>, problem: String? = null) {
        var refused = emptyList<PickedFile>()
        change(task) { s ->
            // A photo or scan it holds already (the camera's result and the start's sweep both find it): once.
            val held = s.files.mapNotNullTo(HashSet()) { it.path }
            val new = files.filter { it.path == null || it.path !in held }
            refused = if (s.sending) new else emptyList()
            if (s.sending) s else s.copy(files = s.files + new, problem = problem)
        }
        // (The app's own are offered on the task's card instead; a noted one is back here at the next start.)
        refused.filter { it.path == null && it.note == null }.takeIf { it.isNotEmpty() }?.let(gone)
    }

    /** Takes the picked file [uri] off [task]'s comment. Not while it's sending. */
    fun remove(task: String, uri: String) {
        var off = emptyList<PickedFile>()
        change(task) { s ->
            off = if (s.sending) emptyList() else s.files.filter { it.uri == uri }
            if (s.sending) s else s.copy(files = s.files.filterNot { it.uri == uri }, problem = null)
        }
        if (off.isNotEmpty()) gone(off)
    }

    // @feature:attachments.drawing
    /** The files the app made itself that wait here, by path. */
    fun own(): Set<String> = state.value.values.flatMapTo(HashSet()) { s -> s.files.mapNotNull { it.path } }

    // @feature:tasks.move
    /**
     * Task [from] was moved to another list, where it's [to]: its comment's files go along, one on
     * its way too (its end is then [to]'s: what was sent goes from its field, or stays with why not).
     */
    fun moved(from: String, to: String) = state.update { m ->
        val went = m[from] ?: return@update m
        val here = m[to]
        when {
            here == null -> m - from + (to to went)
            // (What's on its way can't change.)
            here.sending || went.sending -> m
            else -> m - from + (to to here.copy(files = went.files + here.files, problem = went.problem ?: here.problem))
        }
    }

    /** [task]'s comment has files to send with it. */
    fun has(task: String): Boolean = state.value[task]?.files?.isNotEmpty() == true

    /**
     * Sends [task]'s comment saying [body] with its files (the core trims [body]); false when it
     * has none, is sending already, or no core took it (then it says so).
     */
    fun send(task: String, body: String, now: Long): Boolean {
        val s = state.value[task] ?: return false
        if (s.files.isEmpty() || s.sending) return false
        val transfer = transferName()
        change(task) { CommentFilesState(it.files, transfer, total = it.files.sumOf { f -> f.size }) }
        val sent = send { event(task, transfer, body, s.files, now) }
        if (!sent) change(task) { CommentFilesState(it.files, problem = "not_open") }
        return sent
    }

    /**
     * A files note from the core: a send's progress (the network's bytes, as for an attachment's
     * row) or its end. Returns the task whose comment was written (its draft goes), else null.
     */
    fun note(note: FilesNote): String? {
        when (note) {
            is FilesNote.Sent -> state.update { m ->
                m.mapValues { (_, s) -> if (s.transfer == note.transfer) s.sent(note.done, note.total) else s }
            }
            is FilesNote.Sealed -> Unit
            is FilesNote.Done -> {
                if (note.call != "comment") return null
                val task = state.value.entries.firstOrNull { it.value.transfer == note.transfer }?.key ?: return null
                if (note.outcome == "commented") {
                    val sent = state.value[task]?.files.orEmpty()
                    state.update { it - task }
                    gone(sent)
                    return task
                }
                change(task) { CommentFilesState(it.files, problem = note.code ?: "failed") }
            }
        }
        return null
    }

    /** Signed out: the files picked go with the account. */
    fun forget() = state.update { emptyMap() }

    companion object {
        private const val PREFIX = "comment:"

        /** What the attach launchers are started for when they pick for [task]'s comment (not the task itself). */
        fun itemOf(task: String) = PREFIX + task

        /** The task whose comment a launcher's [item] is for; null for a task's own attachments. */
        fun taskOf(item: String): String? = item.takeIf { it.startsWith(PREFIX) }?.removePrefix(PREFIX)

        // @feature:comments.add
        /** What a task's card shows uploads and kept copies for: [task] and its [comments] (an edited picture of one's own comment goes up on its card, as the web's row shows it). */
        fun owners(task: String, comments: List<CardComment>): Set<String> = comments.mapTo(hashSetOf(task)) { it.id }

        /** The core's `files` `comment` event. */
        fun event(task: String, transfer: String, body: String, files: List<PickedFile>, now: Long): JSONObject {
            val picked = JSONArray()
            files.forEach { f ->
                picked.put(JSONObject().put("source", f.uri).put("size", f.size).put("name", f.name).put("kind", f.kind))
            }
            return JSONObject().put("feature", "files").put("event", "comment").put("now", now).put("taskId", task)
                .put("transfer", transfer).put("body", body).put("files", picked)
        }
    }
}
