package com.ensydo.nativeapp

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
import org.json.JSONException
import org.json.JSONObject
import java.io.File

/**
 * What's typed on a task's card and not added yet (a checklist line, a subtask: ui/AddLine.kt), by
 * its task and field: on this device, so Android ending the app doesn't lose it. In a file sealed
 * with this phone's key as [KeptDrafts]' is, never in the app's saved state, which the system keeps
 * in the clear. Gone once it's added, and with the account that signs out ([signedOut]): a card of
 * that account still open then saves nothing ([account]).
 */
// @feature:tasks.open-details
class CardLines(
    /** The file (none: kept in memory only), asked for on the file thread. */
    fileOf: (() -> File)?,
    private val scope: CoroutineScope,
    @OptIn(ExperimentalCoroutinesApi::class)
    private val io: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
) {
    private val file: File? by lazy { fileOf?.invoke() }
    private val onDisk = fileOf != null
    private val lines = MutableStateFlow<Map<String, String>>(emptyMap())

    /** The lines, by [key]. */
    val value: StateFlow<Map<String, String>> = lines.asStateFlow()

    /** Those this account saved since the start: newer than what [load] reads. */
    private val since = mutableSetOf<String>()

    /** The signed-in account's turn: bumped when it signs out. */
    @Volatile var account = 0
        private set

    /** Reads what the file holds: at the start, before any write (they run after it), and as a store set aside comes back. */
    fun load() {
        if (!onDisk) return
        val from = account
        scope.launch(io + NonCancellable) {
            val read = read(runCatching { Vault.readSealed(file ?: return@launch) }.getOrNull())
            synchronized(this@CardLines) {
                if (account == from) lines.value = read.filterKeys { it !in since } + lines.value.filterKeys { it in since }
            }
        }
    }

    /** Saves [text] as what's typed at [key]; empty, there's nothing there any more. */
    fun save(key: String, text: String, account: Int = this.account) {
        if (Planted.has("line")) return
        synchronized(this) {
            if (account != this.account || lines.value[key].orEmpty() == text && (key in since || text.isNotEmpty())) return
            since += key
            lines.value = if (text.isEmpty()) lines.value - key else lines.value + (key to text)
        }
        write()
    }

    /** Signed out: the lines go with the file, and the account's cards still open save nothing more. */
    fun signedOut() {
        synchronized(this) {
            account++
            since.clear()
            lines.value = emptyMap()
        }
        write()
    }

    /** Writes the lines as they are by then, in turn. Never in the clear: when the Keystore can't seal, nothing is written. */
    private fun write() {
        if (!onDisk) return
        scope.launch(io + NonCancellable) {
            val f = file ?: return@launch
            val now = lines.value
            runCatching {
                if (now.isEmpty()) {
                    f.delete()
                } else {
                    val sealed = Vault.seal(JSONObject(now).toString(), first = false)
                    val tmp = File(f.parentFile, "${f.name}.tmp")
                    tmp.writeText(sealed)
                    if (!tmp.renameTo(f)) tmp.delete()
                }
            }
        }
    }

    companion object {
        /** The file, in `noBackupFilesDir` (not copied to another phone). */
        const val FILE = "card-lines"

        /** The checklist's line and the subtask's. */
        const val CHECKLIST = "checklist"
        const val SUBTASK = "subtask"

        /** The line in [field] of task [task]'s card (null: a new task's). */
        fun key(field: String, task: String?) = "$field:${task.orEmpty()}"

        private fun read(json: String?): Map<String, String> = try {
            if (json == null) emptyMap() else JSONObject(json).let { o -> o.keys().asSequence().associateWith { o.getString(it) } }
        } catch (_: JSONException) {
            emptyMap()
        }
    }
}
