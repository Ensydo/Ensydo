package com.ensydo.nativeapp

import android.net.Uri
import androidx.compose.runtime.Immutable
import com.ensydo.shared.Vault
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** That the file [uri] was picked for [item] (a task, or a task's comment: [CommentFiles.itemOf]) and isn't attached yet. */
@Immutable
data class PickedNote(val item: String, val uri: String, val name: String, val size: Long, val kind: String, val id: String = UUID.randomUUID().toString()) {
    // A file's name is content: never in a log.
    override fun toString() = "PickedNote($id)"
}

/**
 * The files picked for a task or a comment until they're attached (NiD9toj7): the system may end the
 * app while they go up, or while they wait in a comment's composer, and then the next start offers
 * them again ([AttachActions.sweep]). Only a note of each and the leave to read it ([FileLeave]),
 * never a copy: the file is the person's own, where they picked it.
 *
 * In one file sealed with this phone's key ([Vault], as [KeptDrafts]' is), read and written whole
 * each time, so the app's next view model in the same process sees what the last one left.
 * Blocking: off the main thread.
 */
// @feature:attachments.add
class PickedNotes(fileOf: () -> File, private val leave: FileLeave) {
    private val file by lazy(fileOf)

    /** The ones of this run: what they're for knows of them. */
    private val here = HashSet<String>()

    /** Notes [picked] and keeps the leave to read them. */
    fun add(picked: List<PickedNote>) {
        if (picked.isEmpty()) return
        synchronized(LOCK) {
            picked.forEach { leave.keep(Uri.parse(it.uri)) }
            here += picked.map { it.id }
            write((read() ?: return) + picked)
        }
    }

    /** The files of the notes [ids] are attached, or won't be: nothing to offer any more. */
    fun drop(ids: Collection<String>) {
        if (ids.isEmpty()) return
        synchronized(LOCK) {
            val all = read() ?: return
            val left = all.filterNot { it.id in ids }
            if (left.size < all.size) write(left)
        }
    }

    /** What an earlier run left, in the order picked. */
    fun left(): List<PickedNote> = synchronized(LOCK) { read().orEmpty().filterNot { it.id in here } }

    /** Whether any is for a task (a comment's wait in its composer, like its text). */
    fun anyForTask(): Boolean = synchronized(LOCK) { read()?.any { CommentFiles.taskOf(it.item) == null } ?: file.exists() }

    /** The files whose leave to read is still needed; null when that can't be said now. */
    fun needed(): Set<Uri>? = synchronized(LOCK) { read()?.mapTo(HashSet()) { Uri.parse(it.uri) } }

    /** Signed out: none any more. */
    fun forget() = synchronized(LOCK) {
        here.clear()
        file.delete()
        Unit
    }

    /** The notes; null when the Keystore can't open them now (they aren't written over then). What no key opens any more is as good as none. */
    private fun read(): List<PickedNote>? {
        val json = runCatching { Vault.readSealed(file) }.getOrElse { return null } ?: return emptyList()
        return try {
            val a = JSONArray(json)
            List(a.length()) { i -> a.getJSONObject(i).let { PickedNote(it.getString("item"), it.getString("uri"), it.getString("name"), it.getLong("size"), it.getString("kind"), it.getString("id")) } }
        } catch (_: JSONException) {
            emptyList()
        }
    }

    /** Never in the clear: when the Keystore can't seal, nothing is written. */
    private fun write(notes: List<PickedNote>) {
        runCatching {
            if (notes.isEmpty()) {
                file.delete()
                return
            }
            val json = JSONArray()
            notes.forEach { json.put(JSONObject().put("id", it.id).put("item", it.item).put("uri", it.uri).put("name", it.name).put("size", it.size).put("kind", it.kind)) }
            val sealed = Vault.seal(json.toString(), first = false)
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(sealed)
            if (!tmp.renameTo(file)) tmp.delete()
        }
    }

    companion object {
        /** The file, in `noBackupFilesDir` (not copied to another phone). */
        const val FILE = "picked-files"

        /** One at a time, whichever view model asks. */
        private val LOCK = Any()
    }
}
