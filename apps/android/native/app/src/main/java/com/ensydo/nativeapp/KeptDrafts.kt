package com.ensydo.nativeapp

import android.net.Uri
import androidx.compose.runtime.Immutable
import com.ensydo.shared.Vault
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.util.UUID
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
    /**
     * Its card's key in [DraftFiles], where its files wait (null: it had none), and whether there
     * were any. In memory only: [lasting] is what's written of them (a photo taken in the app gets
     * a task of its own after a new start, [AttachActions]).
     */
    val files: String? = null,
    val hasFiles: Boolean = false,
    /** Its picked files that can still be read after a new start: written with it. */
    val lasting: List<DraftFile> = emptyList(),
) {
    /** Whether there's anything in it worth keeping: text or files (`hasContent`). */
    val hasContent: Boolean get() = hasText || hasFiles

    /** Whether the file keeps it: there's text in it, or a file that can still be read later. */
    val lasts: Boolean get() = hasText || lasting.isNotEmpty()

    /** Whether there's text in it. */
    val hasText: Boolean get() = title.isNotBlank() || body.isNotBlank() || lines.any { it.text.isNotBlank() }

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
        .put("files", JSONArray().apply { lasting.forEach { put(JSONObject().put("uri", it.uri.toString()).put("name", it.name).put("size", it.size).put("type", it.type).put("path", it.path)) } })
        .toString()

    companion object {
        /** What [json] wrote; null for what doesn't read. */
        fun read(json: String?): KeptDraft? = try {
            val o = JSONObject(json ?: return null)
            val ignored = o.optJSONArray("asText") ?: JSONArray()
            val lines = o.optJSONArray("lines") ?: JSONArray()
            val files = o.optJSONArray("files") ?: JSONArray()
            // (Ids of their own: this run counts its files anew.)
            val lasting = List(files.length()) { i ->
                files.getJSONObject(i).let { DraftFile("kept-${UUID.randomUUID()}", Uri.parse(it.getString("uri")), it.getString("name"), it.optLong("size"), it.optString("type"), it.optString("path").ifEmpty { null }, lasting = true) }
            }
            KeptDraft(
                title = o.optString("text"),
                ignored = List(ignored.length()) { ignored.getString(it) },
                body = o.optString("notes"),
                // (Kept with its checklist off by a version that only hid the lines: they show again.)
                checklistMode = o.optBoolean("listMode") || lines.length() > 0,
                lines = List(lines.length()) { i -> lines.getJSONObject(i).let { DraftLine("k$i", it.getString("text"), it.optBoolean("ticked")) } },
                picks = o.optJSONObject("picks")?.toString() ?: "{}",
                list = if (o.isNull("for")) null else o.optString("for"),
                hasFiles = lasting.isNotEmpty(),
                lasting = lasting,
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
 * tasks), written in the order asked on a thread of its own, never on the main thread, and not cut
 * off when the screen that asked goes. Signing out drops it ([signedOut]), as the web's database
 * goes: a card of that account still open then keeps and saves nothing ([account]).
 */
// @feature:tasks.draft-kept
class KeptDrafts(
    /** The file (none: kept in memory only), asked for on the file thread. */
    fileOf: (() -> File)?,
    private val scope: CoroutineScope,
    @OptIn(ExperimentalCoroutinesApi::class)
    private val io: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
    /** A kept one is dropped or replaced: its files ([KeptDraft.files]) go with it. */
    private val dropped: (files: String) -> Unit = {},
    /** Puts the files of the one read at the start on a card's key of their own ([KeptDraft.files]). On the file thread, maybe before the app's view model is whole. */
    private val reopen: (List<DraftFile>) -> String? = { null },
    /** The leave to read files picked earlier ([FileLeave]). */
    private val leave: FileLeave? = null,
    /** The files something else still reads with that leave ([PickedNotes]); null when it can't say now. */
    private val neededToo: () -> Set<Uri>? = { emptySet() },
) {
    private val file: File? by lazy { fileOf?.invoke() }

    /** Whether it keeps a file at all. */
    private val onDisk = fileOf != null

    private val kept = MutableStateFlow<KeptDraft?>(null)

    /** What's kept, once read. */
    val value: StateFlow<KeptDraft?> = kept.asStateFlow()

    /** Drops made ([forget], [signedOut]), so a read that started before one doesn't bring it back. */
    private val drops = AtomicInteger()

    /** The signed-in account's turn: bumped when it signs out, so its cards still open keep and save nothing. */
    @Volatile var account = 0
        private set

    /**
     * Reads what the file keeps (once, at the start, before any write: they run after it). Kept
     * meanwhile here is newer; what's saved meanwhile isn't kept ([save]), so it doesn't count.
     */
    fun load() {
        if (!onDisk) return
        val before = drops.get()
        scope.launch(io + NonCancellable) {
            val f = file ?: return@launch
            val had = leave?.held().orEmpty()
            val read = KeptDraft.read(runCatching { Vault.readSealed(f) }.getOrNull())
            // Only this one still needs its files: the others were attached or dropped since.
            val needed = read?.lasting.orEmpty().map { it.uri }.toSet()
            neededToo()?.let { leave?.release(had - needed - it) }
            val d = read?.let { r -> if (r.lasting.isEmpty()) r else r.copy(files = reopen(r.lasting)) }
            if (d != null && (drops.get() != before || !kept.compareAndSet(null, d))) d.files?.let(dropped)
        }
    }

    /** Keeps [d] for [account]'s next new task; without text or files, keeps nothing (and drops what was kept). */
    fun keep(d: KeptDraft, account: Int = this.account) {
        if (account != this.account) return
        if (!d.hasContent) return forget(account)
        val old = kept.value?.files
        kept.value = d
        if (old != null && old != d.files) dropped(old)
        write(d)
    }

    /** Drops what's kept (it was added, or the user started empty). */
    fun forget(account: Int = this.account) {
        if (account != this.account) return
        drops.incrementAndGet()
        val old = kept.value?.files
        kept.value = null
        old?.let(dropped)
        write(null)
    }

    /** Signed out: what's kept goes with the file, and the account's cards still open keep and save nothing more. */
    fun signedOut() {
        account++
        forget()
    }

    /**
     * Saves a new task as it's being written, without giving it up: [value] stays (it's for new
     * tasks started meanwhile), only the file holds this one. Without any of it to write, the file holds what's
     * kept again.
     */
    fun save(d: KeptDraft, account: Int = this.account) {
        if (account == this.account) write(if (d.lasts) d else kept.value)
    }

    /** The new task being written was added or given up: the file holds what's kept again. */
    fun release(account: Int = this.account) {
        if (account == this.account) write(kept.value)
    }

    private fun write(d: KeptDraft?) {
        if (!onDisk) return
        // One at a time, in the order asked: a later delete can't land before an earlier write. Not
        // cut off with the screen (or the view model) that asked: the app may be finishing.
        scope.launch(io + NonCancellable) {
            val f = file ?: return@launch
            runCatching {
                if (d?.lasts != true) {
                    f.delete()
                } else {
                    // Never in the clear: when the Keystore can't seal, nothing is written.
                    val sealed = Vault.seal(d.json(), first = false)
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
