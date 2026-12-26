package com.ensydo.nativeapp.movein

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.shared.Vault
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.MovedDraft
import uniffi.ensydo_core_uniffi.oldDraft

/**
 * What the Capacitor app hadn't finished when it was replaced (s0w7UGSM), put where this app keeps
 * the same: comments and a new task being written, drawings and shared files not attached yet, and
 * what was typed or tapped outside the app and not applied ([PendingActions], [QuickAdds]).
 *
 * Before the move is settled only: nobody else writes to any of these places until then, so each
 * try starts them over ([clear]). Each part answers how many entries it couldn't take; those stay
 * in the old data. What the last move took already isn't taken again after an undo ([MoveIn.hadBefore]). A failure that may pass (the disk, the Keystore) throws, and the move is tried again.
 */
internal class Leftovers(
    private val app: Context,
    private val old: OldData,
    /** Throws when there isn't this much room (bytes) and the reserve. */
    private val room: (Long) -> Unit,
    /** Writes the bytes [data] stands for (`$b`, or `$big` of the row at `at`) to a file, checked. */
    private val write: suspend (at: JSONObject, data: JSONObject, to: File) -> Unit,
    /** The account signed in to this app before its old data came: what the app has of its own stays. */
    private val over: Boolean = false,
) {
    private val takenDir = TakenFiles.dirOf(app)
    private val taken = TakenFiles(takenDir)
    private val keptDraft = File(app.noBackupFilesDir, KeptDrafts.FILE)

    /** What a try cut short left. (A tapped reminder's action keeps its ID, so it isn't there twice.) */
    fun clear() {
        if (over) return clearOwn()
        taken.forget()
        QuickAdds.clear(app)
        if (keptDraft.exists() && !keptDraft.delete()) throw IOException("can't replace ${keptDraft.name}")
    }

    /** Of a try cut short, only what it made itself: what was there before the first one is noted on the disk. (Quick adds keep their IDs.) */
    private fun clearOwn() {
        val noted = MoveGate.kept(app)
        // One that can't be read says nothing: noted again, and what a try left may be there twice, never gone.
        val own = try {
            if (noted.exists()) JSONArray(noted.readText()).let { a -> (0 until a.length()).map(a::getString) } else null
        } catch (_: JSONException) {
            null
        }
        if (own == null) {
            val there = takenDir.listFiles().orEmpty().map { it.name } + listOfNotNull(keptDraft.name.takeIf { keptDraft.exists() })
            MoveGate.note(noted, JSONArray(there).toString())
            return
        }
        val made = takenDir.listFiles().orEmpty().filter { it.name !in own } + listOf(keptDraft).filter { it.name !in own }
        for (f in made) if (!f.deleteRecursively()) throw IOException("can't replace ${f.name}")
    }

    /** Everything taken is on the disk. */
    fun sync() {
        if (!takenDir.isDirectory) return
        for (folder in takenDir.listFiles().orEmpty().filter { it.isDirectory }) {
            folder.listFiles().orEmpty().forEach(MoveGate::sync)
            MoveGate.syncDir(folder)
        }
        MoveGate.syncDir(takenDir)
        MoveGate.syncDir(app.filesDir)
    }

    // Written in the app, in its database's table `drafts`.

    /** A row of `drafts`: what it holds, its files' values as [write] takes them. */
    private class Row(val at: JSONObject, val draft: Any?, val files: List<JSONObject>)

    /** Comments, the new task kept or being written, and drawings waiting to be uploaded, of database [db]. */
    suspend fun drafts(db: String, into: MoveIn): Long {
        val keys = (old.ask("keys", JSONObject().put("db", db).put("table", TABLE)) as JSONArray).let { a -> (0 until a.length()).map { a.get(it) } }
        var bad = 0L
        for (key in keys) {
            val at = JSONObject().put("db", db).put("table", TABLE).put("key", key)
            when {
                key !is String -> bad++
                // With NEW, below.
                key == NEW || key == NEW_FILES -> Unit
                key.startsWith(COMMENT) -> {
                    val text = row(at, key, into)?.draft as? String
                    if (text == null) bad++ else if (text.isNotBlank() && rust { into.draft("commentDraft:${key.removePrefix(COMMENT)}", text) } == MovedDraft.OTHER) bad++
                }
                key.startsWith(DRAWING) -> if (row(at, key, into)?.let { drawing(key, it, into) } != true) bad++
                else -> bad++
            }
        }
        if (NEW in keys || NEW_FILES in keys) bad += newTask(db, keys, into)
        return bad
    }

    private suspend fun newTask(db: String, keys: List<Any>, into: MoveIn): Long {
        suspend fun read(key: String): Row? = row(JSONObject().put("db", db).put("table", TABLE).put("key", key), key, into)
        var bad = 0L
        val first = if (NEW in keys) read(NEW) else null
        val contents = first?.draft as? JSONObject
        if (NEW in keys && contents == null) bad++
        // Its files have a row of their own; an older version had them in the first.
        val second = if (NEW_FILES in keys) read(NEW_FILES).also { if (it == null) bad++ } else null
        val from = second ?: first
        val content = "$contents ${from?.files.orEmpty().map { "${it.optString("name")} ${it.optString("type")} ${it.optJSONObject("data")?.let(::bytes)?.let(::size)}" }}"
        // Sent or thrown away here since the last move, or still being written.
        if (rust { into.hadBefore(DRAFT, NEW, content) }) {
            rust { into.took(DRAFT, NEW, content) }
            return bad
        }
        // One being written in this app already ([clearOwn] left it) keeps its place: there's only one.
        if (over && keptDraft.exists()) return 1
        rust { into.took(DRAFT, NEW, content) }
        val files = mutableListOf<DraftFile>()
        for (f in from?.files.orEmpty()) {
            val name = nameOf(f.optString("name"), f.optString("type"))
            val file = keep(from!!.at, f, name, null, null)
            if (file == null) bad++ else files += DraftFile(UUID.randomUUID().toString(), uri(file), name, file.length(), f.optString("type").ifEmpty { AttachActions.mimeOf(name) }, file.path, lasting = true)
        }
        val draft = keptDraft(contents ?: JSONObject(), files)
        if (draft.lasts) {
            val tmp = File(keptDraft.path + ".tmp")
            tmp.writeText(Vault.seal(draft.json()))
            MoveGate.sync(tmp)
            if (!tmp.renameTo(keptDraft)) throw IOException("can't keep the draft")
            MoveGate.syncDir(app.noBackupFilesDir)
        }
        return bad
    }

    /** A drawing changed and not uploaded: a file of its task's or comment's that takes the place of the version it was made from. */
    private suspend fun drawing(key: String, row: Row, into: MoveIn): Boolean {
        val p = row.draft as? JSONObject ?: return false
        val owner = p.optJSONObject("owner")?.opt("id") as? String
        val f = row.files.firstOrNull()
        if (owner.isNullOrEmpty() || f == null) return false
        val data = f.optJSONObject("data")?.let(::bytes) ?: return false
        val content = "$p ${size(data)}"
        if (rust { into.hadBefore(DRAFT, key, content) }) {
            rust { into.took(DRAFT, key, content) }
            return true
        }
        val seen = p.optJSONArray("seen")?.let { a -> (0 until a.length()).mapNotNull { a.opt(it) as? String } }.orEmpty()
        val replaces = seen.lastOrNull()?.let { TakenFiles.Replaces(it, AttachActions.DRAWING_TYPE) }
        if (keep(row.at, f, AttachActions.drawingName(p.optString("name")), owner, replaces) == null) return false
        rust { into.took(DRAFT, key, content) }
        return true
    }

    /** The bytes of a draft's file [f] as a taken file; null when it has none. */
    private suspend fun keep(at: JSONObject, f: JSONObject, name: String, item: String?, replaces: TakenFiles.Replaces?): File? {
        val data = f.optJSONObject("data")?.let(::bytes) ?: return null
        room(size(data))
        val file = taken.create(name, item, replaces) ?: throw IOException("can't keep a file")
        write(at, data, file)
        return file
    }

    /** How much room [data] needs. */
    private fun size(data: JSONObject) = if (data.has("\$big")) data.getLong("\$big") else data.getString("\$b").length.toLong()

    /** Bytes as the page gives them, or as they are in an opened row (`$u8`, a Blob's one level down). */
    private fun bytes(v: JSONObject): JSONObject? = when {
        v.has("\$b") || v.has("\$big") -> v
        v.opt("\$u8") is String -> JSONObject().put("\$b", v.getString("\$u8"))
        else -> v.optJSONObject("data")?.let(::bytes)
    }

    /** One row, opened; null: gone, or it doesn't open. */
    private suspend fun row(at: JSONObject, key: String, into: MoveIn): Row? {
        val stored = (old.ask("row", at) as String?)?.let(::JSONObject) ?: return null
        val o = if (stored.has("s")) {
            val sealed = sealed(at, stored.optJSONObject("s") ?: return null) ?: return null
            // Opened by the core, so it's an object as the old app wrote it.
            rust { into.openJson(TABLE, key, sealed) }?.let(::JSONObject) ?: return null
        } else {
            stored
        }
        val files = o.optJSONArray("files") ?: JSONArray()
        return Row(at, o.opt("draft"), (0 until files.length()).mapNotNull { files.optJSONObject(it) })
    }

    /** A sealed value, which has to be opened in one piece; null when it's too big for that here. */
    private suspend fun sealed(at: JSONObject, s: JSONObject): ByteArray? {
        if (s.has("\$b")) return Base64.decode(s.getString("\$b"), Base64.NO_WRAP)
        val size = s.optLong("\$big")
        val heap = Runtime.getRuntime()
        // It's in memory about five times over while it's opened and read.
        if (size <= 0 || size > (heap.maxMemory() - heap.totalMemory() + heap.freeMemory()) / OPENED) return null
        val out = ByteArrayOutputStream(size.toInt())
        while (out.size() < size) {
            val part = old.ask("part", JSONObject(at.toString()).put("at", s.getJSONArray("\$at")).put("from", out.size())) as String
            val bytes = Base64.decode(part, Base64.NO_WRAP)
            if (bytes.isEmpty()) throw OldDataException("short")
            out.write(bytes)
        }
        return out.toByteArray()
    }

    // Outside the app, in files of its native half.

    /** A file its native half kept sealed: its list; [bad] when there's one that can't be read. */
    private class Kept(val list: List<JSONObject>, val bad: Long)

    private fun kept(f: File): Kept {
        if (!f.exists()) return Kept(emptyList(), 0)
        // Null: this phone's key is gone.
        val text = Vault.readSealed(f) ?: return Kept(emptyList(), 1)
        return try {
            val a = JSONArray(text)
            val list = (0 until a.length()).mapNotNull { a.optJSONObject(it) }
            Kept(list, (a.length() - list.size).toLong())
        } catch (_: JSONException) {
            Kept(emptyList(), 1)
        }
    }

    private val queueFile get() = File(app.filesDir, "native/queue.json")
    private val sharedDir get() = File(app.filesDir, "shared")
    private val sharedFile get() = File(sharedDir, "pending.json")

    /** How much waits with nobody signed in: it's for nobody here, so it stays where it is. */
    fun waiting(): Long = listOf(queueFile, sharedFile).sumOf { f ->
        runCatching { kept(f).let { it.list.count { e -> e.optString("type") !in MARKS } + it.bad } }.getOrDefault(1L)
    }

    /** Tasks added and reminders answered outside the app that it hadn't applied (all but [applied]). [into]: null when there's no store to note them in. */
    fun queue(user: String, applied: Set<String>, into: MoveIn?): Long {
        val kept = kept(queueFile)
        var bad = kept.bad
        for (e in kept.list) {
            val qid = e.optString("qid")
            if (qid in applied && qid.isNotEmpty()) continue
            val at = e.optLong("at")
            // That others' news was seen: at worst it's shown once more.
            if (e.optString("type") == "activitySeen") continue
            val take = when (e.optString("type")) {
                "add" -> add(user, e, qid, at)
                "done", "snooze", "reminderSeen" -> action(e, at)?.let { event -> { PendingActions.adopt(app, qid.ifEmpty { "$at" }, event) } }
                else -> null
            }
            if (take == null) bad++ else if (!had(into, "queue", qid.ifEmpty { "$at" }, e)) take()
        }
        return bad
    }

    /** Whether the last move took it already; noted either way, for the next one. */
    private fun had(into: MoveIn?, kind: String, id: String, e: JSONObject): Boolean {
        if (into == null) return false
        return rust { into.hadBefore(kind, id, e.toString()).also { into.took(kind, id, e.toString()) } }
    }

    /** What takes a task added outside the app; null when it isn't one. */
    private fun add(user: String, e: JSONObject, qid: String, at: Long): (() -> Unit)? {
        val shared = e.optJSONObject("shared")
        val title = e.text("title").ifBlank { shared?.text("title").orEmpty() }.ifBlank { shared?.text("text").orEmpty() }
        if (title.isBlank()) return null
        val id = uuid(e.text("id").ifEmpty { qid }.ifEmpty { "$at $title" })
        val event = AppViewModel.event("add", "quick").put("now", at).put("typed", at).put("id", id).put("title", title)
        for (k in listOf("body", "link", "list", "orStart")) e.text(k).takeIf { it.isNotEmpty() }?.let { event.put(k, it) }
        return { QuickAdds.adopt(app, user, id, event) }
    }

    /** The core's event of a reminder's button. */
    private fun action(e: JSONObject, at: Long): JSONObject? {
        val id = e.text("itemId").ifEmpty { return null }
        return when (e.optString("type")) {
            "done" -> AppViewModel.event("reminder", "done").put("now", at).put("id", id).put("occ", e.text("occ"))
            "snooze" -> AppViewModel.event("reminder", "snooze").put("now", at).put("id", id)
                .put("until", if (e.optLong("until") - at <= SHORT_MS) "short" else "morning").put("at", e.optLong("fireAt"))
            else -> AppViewModel.event("reminder", "seen").put("now", at).put("ids", JSONArray().put(id)).put("at", e.optLong("fireAt"))
        }
    }

    /**
     * Files shared to the app and not attached yet. With their task: on its card, as files whose
     * upload didn't succeed. Without: the task is still to be made, with the share's ID, and
     * they're on its card then.
     */
    fun shared(user: String, into: MoveIn?): Long {
        val kept = kept(sharedFile)
        var bad = kept.bad
        for (share in kept.list) {
            val list = share.optJSONArray("files") ?: JSONArray()
            val files = (0 until list.length()).mapNotNull { list.optJSONObject(it) }
            val id = share.text("id")
            val task = share.text("taskId")
            if (id.isEmpty() || files.isEmpty()) {
                bad++
                continue
            }
            val item = task.ifEmpty { uuid(id) }
            val there = files.map { f -> f to File(f.text("path")).takeIf { it.isFile && it.canonicalPath.startsWith(sharedDir.canonicalPath + "/") } }
            bad += there.count { it.second == null }
            if (had(into, "shared", id, share)) continue
            val names = there.mapNotNull { (f, from) ->
                if (from == null) return@mapNotNull null
                val name = nameOf(f.text("name"), f.text("type"))
                room(from.length())
                val copy = taken.copy(name, item) { from.inputStream() }
                if (copy == null || copy.length() != from.length()) throw IOException("can't keep a shared file")
                name
            }
            if (task.isNotEmpty() || names.isEmpty() && share.text("title").isBlank() && share.text("text").isBlank()) continue
            val event = AppViewModel.event("add", "shared").put("now", System.currentTimeMillis()).put("id", item)
                .put("title", share.text("title")).put("text", share.text("text")).put("files", JSONArray(names))
            QuickAdds.adopt(app, user, item, event)
        }
        return bad
    }

    private fun uri(f: File): Uri = FileProvider.getUriForFile(app, "${app.packageName}.files", f)

    private fun JSONObject.text(key: String): String = opt(key) as? String ?: ""

    companion object {
        private const val TABLE = "drafts"
        private const val NEW = "new"
        private const val NEW_FILES = "new:files"
        private const val COMMENT = "comment:"
        private const val DRAWING = "drawing:"

        /** What was being written, as the core notes that it was taken. */
        private const val DRAFT = "draft"

        /** How often a sealed row is in memory while it's opened, with room to spare. */
        private const val OPENED = 6

        /** A reminder's short snooze (15 minutes): anything longer was until the morning. */
        private const val SHORT_MS = 15 * 60 * 1000L

        /** In the queue, but nothing the person made: that something was seen. */
        private val MARKS = setOf("activitySeen", "reminderSeen")

        /** A file system's limit for a name is 255 bytes; its extension stays. */
        private const val NAME_BYTES = 200

        /** [id] when it's a UUID, else one made of it: the same at every try. */
        internal fun uuid(id: String): String =
            runCatching { UUID.fromString(id).toString() }.getOrNull()?.takeIf { it.equals(id, ignoreCase = true) }
                ?: UUID.nameUUIDFromBytes(id.toByteArray()).toString()

        /** A shared file's name as one of a file here: bare, not hidden, not too long, and with an extension (its type is read from it later). */
        internal fun nameOf(name: String, type: String): String {
            val bare = name.map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }.joinToString("").trim().trimStart('.').ifEmpty { "File" }
            val dot = bare.lastIndexOf('.').takeIf { it > 0 && bare.length - it in 2..12 }
            val end = if (dot != null) bare.substring(dot) else MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.let { ".$it" }.orEmpty()
            var stem = if (dot != null) bare.substring(0, dot) else bare
            while ((stem + end).toByteArray().size > NAME_BYTES) stem = stem.substring(0, stem.offsetByCodePoints(stem.length, -1))
            return stem + end
        }

        /** The web's `DraftContents` as this app keeps a new task given up. */
        internal fun keptDraft(c: JSONObject, files: List<DraftFile>): KeptDraft {
            val d = rust { oldDraft(c.toString()) }
            return KeptDraft(
                title = d.title,
                ignored = d.ignored,
                body = d.body,
                checklistMode = d.checklistMode,
                lines = d.lines.map { DraftLine(it.id, it.text, it.done) },
                picks = d.picks,
                list = d.list,
                hasFiles = files.isNotEmpty(),
                lasting = files,
            )
        }
    }
}
