package com.ensydo.nativeapp.capture

import android.util.Log
import android.webkit.MimeTypeMap
import com.ensydo.nativeapp.PastedCopies
import com.ensydo.shared.Vault
import java.io.File
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONArray
import org.json.JSONObject

/**
 * Shares that can't be saved yet (signed out, locked, no Inbox so far), kept on this device so they
 * outlive the app's process (the Capacitor app's `PendingShares`): each in a folder of its own with
 * copies of its files, which can only be read while the share lasts, and [SHARE], its title, text and
 * the files' names, sealed with the Keystore ([Vault]) or not kept at all. [SHARE] is written last,
 * so a folder without one is a copy cut short. A log-out takes them all ([loggedOut], [clear]).
 *
 * Blocking file work (but [begin] and [loggedOut]): call it off the main thread.
 */
// @feature:capture.share-target
class KeptShares(private val maxBytes: Long = PastedCopies.MAX_BYTES, dirOf: () -> File) {
    /** Resolved on first use, off the main thread. */
    private val dir by lazy(dirOf)

    /** One file of a share: our copy (gone once it was handed on), and what it's called. */
    class KeptFile(val file: File, val name: String)

    /** One share: its [id] (the new task's), whose it is ([user]; null: whoever signs in next), and what it holds. */
    class Kept(val id: String, val user: String?, val title: String, val text: String, val at: Long, val files: List<KeptFile>)

    /** One file to copy in: its name, its type (null: unknown) and a way to open it (null: unreadable). */
    class Incoming(val name: String, val type: String?, val open: () -> InputStream?)

    /** Share [id] came in now: it can be kept from here on, until it's let go of or somebody logs out. */
    fun begin(id: String) {
        began[id] = logOuts.get()
    }

    /** Whether share [id] may still be kept. */
    private fun wanted(id: String) = began[id] == logOuts.get()

    /**
     * Keeps share [id] ([begin]) with [incoming]'s files; null when it couldn't be, all of it, or isn't
     * [wanted] any more: then it's as lasting as the app. The files are copied without [LOCK], as the other
     * app may take as long as it likes to hand them out. [first]: whether nothing was ever sealed on this
     * phone, so a key may be made; asked right before sealing.
     */
    fun keep(id: String, user: String?, title: String, text: String, at: Long, incoming: List<Incoming>, first: () -> Boolean): Kept? {
        val folder = File(dir, id)
        return try {
            check(wanted(id)) { "not wanted" }
            check(folder.isDirectory || folder.mkdirs()) { "no folder" }
            var room = maxBytes
            val files = incoming.mapIndexed { i, f ->
                val copy = File(folder, "$i")
                checkNotNull(f.open()) { "unreadable" }.use { from ->
                    copy.outputStream().use { to ->
                        val part = ByteArray(64 * 1024)
                        while (true) {
                            val n = from.read(part)
                            if (n < 0) break
                            check(wanted(id)) { "not wanted" }
                            room -= n
                            check(room >= 0) { "too large" }
                            to.write(part, 0, n)
                        }
                    }
                }
                KeptFile(copy, nameOf(f))
            }
            val json = JSONObject().put("user", user ?: JSONObject.NULL).put("title", title).put("text", text).put("at", at)
                .put("files", JSONArray(files.map { it.name }))
            synchronized(LOCK) {
                check(wanted(id)) { "not wanted" }
                val next = File(folder, "$SHARE.new")
                next.writeText(Vault.seal(json.toString(), first()))
                check(next.renameTo(File(folder, SHARE))) { "not renamed" }
            }
            Kept(id, user, title, text, at, files)
        } catch (e: Exception) {
            // (Never what was shared: only what went wrong.)
            Log.w(TAG, "a share couldn't be kept: ${e::class.simpleName}")
            folder.deleteRecursively()
            null
        }
    }

    /** Lets go of share [id] when it isn't kept yet, also in the middle of its copy; false: it's kept. */
    fun giveUp(id: String): Boolean = synchronized(LOCK) {
        if (File(File(dir, id), SHARE).isFile) return false
        began -= id
        true
    }

    /** What is kept, oldest first; copies cut short go. One the Keystore can't open now stays for a later start. */
    fun load(): List<Kept> = synchronized(LOCK) {
        dir.listFiles().orEmpty().filter { it.isDirectory }.mapNotNull { folder ->
            val share = File(folder, SHARE)
            if (!share.isFile) {
                // (One of this run may still be copied.)
                if (!wanted(folder.name)) folder.deleteRecursively()
                return@mapNotNull null
            }
            try {
                val o = JSONObject(Vault.open(share.readText()))
                val names = o.getJSONArray("files")
                // All of them, one handed on before the app ended too: a share of files only is titled by their names.
                val files = List(names.length()) { KeptFile(File(folder, "$it"), names.getString(it)) }
                Kept(folder.name, if (o.isNull("user")) null else o.getString("user"), o.getString("title"), o.getString("text"), o.getLong("at"), files)
            } catch (e: Exception) {
                Log.w(TAG, "a kept share couldn't be read: ${e::class.simpleName}")
                null
            }
        }.sortedBy { it.at }
    }

    /** Share [id] is saved and its files are handed on: it goes. */
    fun done(id: String) {
        synchronized(LOCK) { File(dir, id).deleteRecursively() }
        began -= id
    }

    /** Somebody logs out: what came in until now isn't kept or saved any more. At once, on any thread; [clear] deletes it. */
    fun loggedOut() {
        logOuts.incrementAndGet()
    }

    /** How many log-outs there were in this run: a share from before the last one isn't saved. */
    val outs: Int get() = logOuts.get()

    /** After [loggedOut]: all of them go but the ones that came in since. */
    fun clear() {
        synchronized(LOCK) { dir.listFiles().orEmpty().filterNot { wanted(it.name) }.forEach { it.deleteRecursively() } }
        began.keys.removeAll { !wanted(it) }
    }

    companion object {
        private val LOCK = Any()
        private val logOuts = AtomicInteger()

        /** This run's shares not saved yet, with the log-outs there had been when each came in. */
        private val began = ConcurrentHashMap<String, Int>()
        private const val TAG = "EnsydoShare"
        private const val SHARE = "share"

        /** The folder, in `noBackupFilesDir` (not copied to another phone). */
        const val DIR = "kept-shares"

        /** In bytes, as file systems count. */
        private const val NAME_MAX = 200

        /**
         * [f]'s name as a file's of its own here: nothing in it a file system refuses, not too long,
         * and with its type's ending when it has none (the type is read from it later).
         */
        internal fun nameOf(f: Incoming): String {
            val clean = f.name.map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }.joinToString("").trimStart('.').ifBlank { "file" }
            val types = MimeTypeMap.getSingleton()
            val own = clean.substringAfterLast('.', "")
            val known = own.isNotEmpty() && types.hasExtension(own.lowercase())
            val end = if (known) own else f.type?.let(types::getExtensionFromMimeType).orEmpty()
            var base = if (known) clean.dropLast(own.length + 1).ifEmpty { "file" } else clean
            while (base.toByteArray().size > NAME_MAX) base = base.dropLast(1)
            return if (end.isEmpty()) base else "$base.$end"
        }
    }
}
