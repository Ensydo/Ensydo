package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import com.ensydo.shared.Vault
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * What a new task's card holds as written (the web's kept-draft `DraftContents`): its title, the
 * words of it kept as text, its notes and checklist, and its picks (the core's JSON, not read
 * here) for the list it was written for ([list]: its assignee only holds there).
 */
@Immutable
data class KeptDraft(
    val title: String,
    val ignored: List<String> = emptyList(),
    val body: String = "",
    val checklistMode: Boolean = false,
    val lines: List<DraftLine> = emptyList(),
    val picks: String = "{}",
    val list: String? = null,
) {
    /** Whether there's anything in it worth keeping: text (`hasContent`). */
    val hasContent: Boolean get() = title.isNotBlank() || body.isNotBlank() || lines.any { it.text.isNotBlank() }

    /** The same text as [o] (its lines' ids, picks and list aside): unchanged since it was restored. */
    fun sameText(o: KeptDraft): Boolean = title == o.title && ignored == o.ignored && body == o.body &&
        checklistMode == o.checklistMode && lines.map { it.text to it.done } == o.lines.map { it.text to it.done }

    /** As stored (its own names: this file's, not a record's). */
    fun json(): String = JSONObject()
        .put("text", title)
        .put("asText", JSONArray(ignored))
        .put("notes", body)
        .put("listMode", checklistMode)
        .put("lines", JSONArray().apply { lines.forEach { put(JSONObject().put("text", it.text).put("ticked", it.done)) } })
        .put("picks", JSONObject(picks))
        .put("for", list ?: JSONObject.NULL)
        .toString()

    companion object {
        /** What [json] wrote; null for what doesn't read. */
        fun read(json: String?): KeptDraft? = try {
            val o = JSONObject(json ?: return null)
            val ignored = o.optJSONArray("asText") ?: JSONArray()
            val lines = o.optJSONArray("lines") ?: JSONArray()
            KeptDraft(
                title = o.optString("text"),
                ignored = List(ignored.length()) { ignored.getString(it) },
                body = o.optString("notes"),
                checklistMode = o.optBoolean("listMode"),
                lines = List(lines.length()) { i -> lines.getJSONObject(i).let { DraftLine("k$i", it.getString("text"), it.optBoolean("ticked")) } },
                picks = o.optJSONObject("picks")?.toString() ?: "{}",
                list = if (o.isNull("for")) null else o.optString("for"),
            )
        } catch (_: JSONException) {
            null
        }
    }
}

/**
 * The new task last given up before it was added (Back, a swipe down, a tap beside the card, Esc,
 * with nothing added): kept on this device, so the next new task, wherever it's started, begins
 * with it (the web's `keptDrafts`, #lib/kept-draft). Gone once that one is added or the user
 * starts empty.
 *
 * A new task being written is saved there too as it changes ([save]), so the app killed in the
 * background (or the process ended to free memory) doesn't lose it: after one, it's the one kept.
 * Once it's added or given up, the file holds what's kept again ([release]).
 *
 * In one file sealed with this phone's key ([Vault], as the other things native code keeps of the
 * tasks), written in the order asked on a thread of its own, never on the main thread. Signing
 * out drops it ([forget] with the file), as the web's database goes.
 */
// @feature:tasks.draft-kept
class KeptDrafts(
    /** The file (none: kept in memory only), asked for on the file thread. */
    fileOf: (() -> File)?,
    private val scope: CoroutineScope,
    @OptIn(ExperimentalCoroutinesApi::class)
    private val io: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
) {
    private val file: File? by lazy { fileOf?.invoke() }

    /** Whether it keeps a file at all. */
    private val onDisk = fileOf != null

    private val kept = MutableStateFlow<KeptDraft?>(null)

    /** What's kept, once read. */
    val value: StateFlow<KeptDraft?> = kept.asStateFlow()

    /** Writes asked for, so a read that started before one doesn't take the file for newer. */
    private val writes = AtomicInteger()

    /** Reads what the file keeps (once, at the start). */
    fun load() {
        if (!onDisk) return
        val before = writes.get()
        scope.launch(io) {
            val f = file ?: return@launch
            val d = KeptDraft.read(runCatching { Vault.readSealed(f) }.getOrNull())
            // Kept meanwhile (here, before the read finished): that's newer.
            if (d != null && writes.get() == before && kept.value == null) kept.value = d
        }
    }

    /** Keeps [d]; without text, keeps nothing (and drops what was kept). */
    fun keep(d: KeptDraft) {
        if (!d.hasContent) return forget()
        kept.value = d
        write(d)
    }

    /** Drops what's kept (it was added, or the user started empty). */
    fun forget() {
        kept.value = null
        write(null)
    }

    /**
     * Saves a new task as it's being written, without giving it up: [value] stays (it's for new
     * tasks started meanwhile), only the file holds this one. Without text, the file holds what's
     * kept again.
     */
    fun save(d: KeptDraft) = write(if (d.hasContent) d else kept.value)

    /** The new task being written was added or given up: the file holds what's kept again. */
    fun release() = write(kept.value)

    private fun write(d: KeptDraft?) {
        if (!onDisk) return
        writes.incrementAndGet()
        // One at a time, in the order asked: a later delete can't land before an earlier write.
        scope.launch(io) {
            val f = file ?: return@launch
            runCatching {
                if (d == null) {
                    f.delete()
                } else {
                    // Never in the clear: when the Keystore can't seal, nothing is written.
                    val sealed = Vault.seal(d.json())
                    val tmp = File(f.parentFile, "${f.name}.tmp")
                    tmp.writeText(sealed)
                    if (!tmp.renameTo(f)) tmp.delete()
                }
            }
        }
    }

    companion object {
        /** The file, in `noBackupFilesDir` (not copied to another phone). */
        const val FILE = "kept-draft"
    }
}
