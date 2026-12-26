package com.ensydo.nativeapp.core

import android.content.Context
import android.net.Uri
import android.util.Log
import com.ensydo.nativeapp.AppId
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import org.json.JSONObject

/**
 * Whether the Capacitor app's data has been taken over (movein/Move.kt; both apps are
 * `com.ensydo.app`, this one installed over that one). Until it's settled nobody is signed in as
 * far as anything else here is concerned ([DeviceKeys.session]) and nothing makes a storage key or a
 * profile: reminders, sync, backups, wakes and the app itself wait.
 *
 * The files are in `noBackupFilesDir/move/`: `began` before the first change to what this app keeps,
 * `done` once everything is in place, `left` how many entries aren't and whose, `told` that the person knows,
 * `forget-…` what is to be deleted from the old data (movein/OldCopy.kt), `keep-…` a file that becomes one
 * when the phone is full, `joined-…` a local profile whose tasks went into an account. `waiting`: only a log-in can
 * open the old data, and whose it is; until they're `back` the app is there as for anyone else. `kept`
 * is what this app had of its own by then (movein/Leftovers.kt). `done`, `keep-…` and `forget-…` hold how
 * the old app's data looked then ([stamp]): only another build of that app changes it. A store or a session here without `began` is this app's own
 * and never written over.
 *
 * After an undo (a higher build of the old app on the old data) the old app has run since `done`, and
 * the next start of this one joins both (movein/MoveAgain.kt): `ready` once the joined store is whole and only
 * has to take its place, `next-session` the session that goes with it, `added` the attachments it brings,
 * `before.db` the store it replaced until the new one has opened. `spares`: a first move beside work of this
 * app's own. `both`: a profile without an account was joined, so something deleted for good may be back.
 */
object MoveGate {
    /** The store a joined one replaced, until that has opened. */
    const val BEFORE = "before.db"

    @Volatile
    private var known: File? = null

    /** Only an installation that takes the Capacitor app's place has data of its; any other's WebView folder is this app's own. */
    fun takesItsPlace(c: Context) = c.packageName == AppId.CAPACITOR

    @androidx.annotation.VisibleForTesting
    var successor: (Context) -> Boolean = ::takesItsPlace

    fun dir(c: Context) = File(c.noBackupFilesDir, "move")
    private fun began(c: Context) = File(dir(c), "began")
    private fun done(c: Context) = File(dir(c), "done")

    /** How many entries couldn't be moved, if any: the old data is their only place. */
    private fun left(c: Context) = File(dir(c), "left")
    private fun told(c: Context) = File(dir(c), "told")
    private fun both(c: Context) = File(dir(c), "both")
    private fun ready(c: Context) = File(dir(c), "ready")
    private fun spares(c: Context) = File(dir(c), "spares")

    /** Where the Capacitor app's WebView kept its data: without it there was no such app here. */
    private fun oldData(c: Context) = File(c.dataDir, "app_webview")

    /**
     * True once nothing has to be moved (any more). A few file checks, then remembered: the one
     * disk read an activity's start may do on the main thread. The first start of a new
     * installation settles it, before a WebView of this app's own makes that folder.
     */
    fun settled(c: Context): Boolean {
        val done = done(c)
        if (known == done) return true
        if (done.exists()) {
            // The old app was there again meanwhile, or what came of that isn't in place yet.
            if (ready(c).exists() || ranSinceMove(c)) return false
        } else {
            // Not remembered: the account that waits may sign in at any time.
            if (waiting(c).exists()) return !isBack(c)
            val old = successor(c) && oldData(c).exists()
            val own = !began(c).exists() && DeviceKeys(c).inUse()
            if (old && !own) return false
            // A full disk keeps the marker away, never the app: there was nothing, and the next start looks
            // again. Remembered all the same: a WebView of this app's own may make that folder meanwhile.
            try {
                settle(c)
            } catch (e: IOException) {
                Log.w("EnsydoMove", "the marker couldn't be written")
            }
        }
        known = done
        return true
    }

    /** The move starts to change what this app keeps: from now on it may write over it, until [settle]. */
    fun begin(c: Context) = write(began(c))

    /** Whether a move wrote over anything here ([begin]). */
    fun hasBegun(c: Context) = began(c).exists()

    /** Whether the Capacitor app was here and its data may still be. */
    fun hasOldData(c: Context) = successor(c) && oldData(c).exists()

    /** Notes [name] on the disk, beside the others. */
    fun mark(c: Context, name: String) = write(File(dir(c), name))

    /** [settle]: some stayed behind, and nobody could count it. */
    const val UNKNOWN = -1L

    /** [settle]: what stayed behind is somebody's, and nobody could read whose. */
    const val ANYONE = "?"

    private const val GONE = "-"

    /** The spare file for [owner]'s deletion: noting one then needs no room (movein/OldCopy.kt). */
    fun spare(c: Context, owner: String) = File(dir(c), "keep-${Uri.encode(owner)}")

    /** The files only the old app writes: its widget's list, its preferences, and what was added or shared outside it. (A new one goes at the end.) */
    private fun oldFiles(c: Context) = listOf(
        File(c.filesDir, "native/snapshot.json"),
        File(c.dataDir, "shared_prefs/ensydo-native.xml"),
        File(c.filesDir, "native/queue.json"),
        File(c.filesDir, "shared/pending.json"),
    )

    /** When the old app last wrote its files, and their sizes: no name, no content. */
    fun stamp(c: Context): String = oldFiles(c).joinToString(" ") { if (it.exists()) "${it.lastModified()}:${it.length()}" else GONE }

    /** Whether the old app ran again after [stamp] was taken. A file that's gone isn't its doing: a deletion here was cut short. */
    fun ranSince(c: Context, stamp: String): Boolean {
        val then = stamp.split(' ')
        val now = stamp(c).split(' ')
        // An empty note says nothing; one of an earlier build names fewer files.
        return then.size > 1 && now.zip(then).any { (n, t) -> n != GONE && n != t }
    }

    /** [ranSince] the move. A `done` that doesn't say how the files looked then (nothing was there) says no. */
    fun ranSinceMove(c: Context): Boolean = successor(c) &&
        runCatching { JSONObject(done(c).readText()).getString("files") }.getOrNull()?.let { ranSince(c, it) } == true

    /**
     * Everything is in place but [unreadable] entries of [owner]'s ([UNKNOWN], [ANYONE]), or there was
     * nothing. [clock]: the old data's own, sealed as it's stored; the old app writes it anew with every change.
     * [others] more are the profile [other]'s, beside it. [stamp]: how the old app's files looked when they were read.
     * [joined]: see `both`. [server]: the account's; a profile on this phone only has none (""), nor is one noted when nobody could read it.
     */
    fun settle(
        c: Context,
        unreadable: Long = 0,
        owner: String? = null,
        clock: String? = null,
        other: String? = null,
        others: Long = 0,
        stamp: String = stamp(c),
        joined: Boolean = false,
        server: String? = null,
    ) {
        val rest = listOf(unreadable to owner, others to other).filter { it.first != 0L }.map { "${it.first}\n${it.second.orEmpty()}" }
        if (joined) write(both(c)) else both(c).delete()
        // What they heard of the move before says nothing of this one.
        if (rest.isNotEmpty() || joined) {
            heard = false
            if (told(c).exists() && !told(c).delete()) throw IOException("can't delete a marker")
        }
        if (rest.isNotEmpty()) write(left(c), rest.joinToString("\n")) else left(c).delete()
        if (owner != null && owner != ANYONE) write(spare(c, owner), stamp)
        write(done(c), JSONObject().put("owner", owner).put("server", server?.takeIf { it.isNotEmpty() }).put("clock", clock).put("files", stamp).toString())
        // Only now: without them, and without `done`, the move would begin again over a store in use.
        for (f in listOf(back(c), waiting(c), kept(c), spares(c))) f.delete()
    }

    /** Whether a move was through before: another one joins ([readyNote], [ranSinceMove]) and never starts over. */
    fun wasDone(c: Context) = done(c).exists()

    /** What the joined store's place taking needs to know; null when none is ready. Throws when it can't be read. */
    fun readyNote(c: Context): JSONObject? = ready(c).takeIf { it.exists() }?.let { JSONObject(it.readText()) }

    /** The joined store is whole and on the disk: from now on it only goes forward. */
    fun readyNow(c: Context, note: JSONObject) = write(ready(c), note.toString())

    /** It's in place; or (nothing of it was yet) it's made again. */
    fun readyOver(c: Context) {
        if (ready(c).exists() && !ready(c).delete()) throw IOException("can't delete a marker")
        syncDir(dir(c))
    }

    /** Nothing here is anybody's store: the old app's data comes as at a first move, beside what else is here ([hasSpares]). */
    fun anew(c: Context) {
        write(spares(c))
        write(began(c))
        for (f in listOf(kept(c), told(c), done(c))) if (f.exists() && !f.delete()) throw IOException("can't delete a marker")
        syncDir(dir(c))
        known = null
        heard = false
    }

    /** Whether this first move spares what else the app has of its own ([anew]). */
    fun hasSpares(c: Context) = spares(c).exists()

    /** The app opened the joined store: the one it replaced isn't needed any more. */
    fun opened(c: Context) {
        if (settled(c)) beforeGone(c)
    }

    /** The store a joined one replaced goes: with the person's own log-out or Delete everything too, whether the new one ever opened or not. */
    fun beforeGone(c: Context) {
        for (end in listOf("", "-wal", "-shm", "-journal")) File(dir(c), BEFORE + end).delete()
    }

    /** Whether the last move joined a profile that has no server to say what was deleted. */
    fun joined(c: Context) = both(c).exists()

    /** Whose data was moved, or stayed behind; null when nobody could read it or there was none. */
    fun owner(c: Context): String? =
        runCatching { JSONObject(done(c).readText()).opt("owner") as? String }.getOrNull()?.takeIf { it != ANYONE }

    /** Whose data was moved: the user ID, and their server (none for a profile on this phone only, or when it isn't known). */
    class Moved(val owner: String, val server: String?)

    /** As `done` says it, in one read; null when it names nobody. Throws when it can't be read now: that's no "nobody". */
    fun moved(c: Context): Moved? {
        if (!done(c).exists()) return null
        val o = JSONObject().let { none -> done(c).readText().let { runCatching { JSONObject(it) }.getOrDefault(none) } }
        val owner = (o.opt("owner") as? String)?.takeIf { it != ANYONE } ?: return null
        return Moved(owner, (o.opt("server") as? String)?.takeIf { it.isNotEmpty() })
    }

    private fun waiting(c: Context) = File(dir(c), "waiting")
    private fun back(c: Context) = File(dir(c), "back")

    /** What this app had of its own when the account came back: the move leaves it alone. */
    fun kept(c: Context) = File(dir(c), "kept")

    /** The old data waits for [userId] to sign in at [server]; until then the app starts without it. */
    fun waitFor(c: Context, userId: String, server: String) {
        back(c).delete()
        write(waiting(c), JSONObject().put("user", userId).put("server", server).toString())
    }

    /** Whether the old data waits for its account, whoever that is. */
    fun waits(c: Context): Boolean = !done(c).exists() && waiting(c).exists()

    /**
     * Whether the old data waits for this account. The same ID at another address is another
     * account: nothing says it's the same server's.
     */
    fun waitsFor(c: Context, s: Session): Boolean {
        if (s.local || done(c).exists() || !waiting(c).exists()) return false
        // (One that can't be read now is no "none": it throws.)
        val text = waiting(c).readText()
        val who = runCatching { JSONObject(text) }.getOrNull() ?: return false
        return who.optString("user") == s.userId && sameServer(who.optString("server"), s.server)
    }

    /** Whether two addresses are one server's, however they were typed. */
    fun sameServer(a: String, b: String) = address(a) == address(b)

    private fun address(server: String) = typedServer(server)

    /** They signed in: once their session is kept too, the move comes before anything else ([settled] is false). */
    fun comeBack(c: Context) = write(back(c))

    /** Back, and signed in. Without the session (killed in between, or let go) the old data only waits. */
    fun isBack(c: Context): Boolean = back(c).exists() && DeviceKeys(c).kept()?.let { waitsFor(c, it) } == true

    /** Their log-in didn't hold: the old data waits again. */
    fun waitAgain(c: Context) {
        kept(c).delete()
        if (back(c).exists() && !back(c).delete()) throw IOException("can't delete a marker")
        syncDir(dir(c))
    }

    /** Writes [text] to one of the files here, on the disk when it returns. */
    fun note(f: File, text: String) = write(f, text)

    /** Renames marker [from] to [to], on the disk when it returns: that needs no room. False when there's no [from]. */
    fun become(from: File, to: File): Boolean = from.renameTo(to).also { if (it) syncDir(to.parentFile!!) }

    /**
     * How many entries of the old data couldn't be moved. While it isn't 0 the old data must stay.
     * A file that can't be read counts as one: it's only there when something was left.
     */
    fun unreadable(c: Context): Long =
        if (!left(c).exists()) 0 else runCatching { rest(c).sumOf { it.first.coerceAtLeast(0) } }.getOrDefault(1).coerceAtLeast(1)

    /** How many stayed behind, and whose: the account's, and those of a profile beside it. Throws when it can't be read. */
    private fun rest(c: Context): List<Pair<Long, String>> =
        left(c).readText().split('\n').chunked(2).map { (it[0].toLongOrNull()?.takeIf { n -> n > 0 } ?: UNKNOWN) to it.getOrElse(1) { "" } }

    private fun writeRest(c: Context, rest: List<Pair<Long, String>>) = write(left(c), rest.joinToString("\n") { "${it.first}\n${it.second}" })

    /** What stayed behind of [owner]'s: how many, 0, or [UNKNOWN]. What nobody could read the owner of may be theirs. */
    fun leftOf(c: Context, owner: String): Long {
        if (!left(c).exists()) return 0
        val rest = runCatching { rest(c) }.getOrNull() ?: return UNKNOWN
        return rest.firstOrNull { it.second in listOf(owner, ANYONE) }?.first ?: 0
    }

    /** Whether something stayed behind and nobody could read whose ([ANYONE]). */
    fun ownerless(c: Context) = left(c).exists() && runCatching { rest(c) }.getOrNull()?.any { it.second == ANYONE } == true

    /** What was [ownerless] is [owner]'s after all. */
    fun owned(c: Context, owner: String) = writeRest(c, rest(c).map { if (it.second == ANYONE) it.first to owner else it })

    /** [owner] deleted their old data, and what was [ownerless] with it: nothing of that is left behind there any more. Another's still is. */
    fun leftGone(c: Context, owner: String) {
        if (!left(c).exists()) return
        val all = runCatching { rest(c) }.getOrNull() ?: return
        val stays = all.filterNot { it.second in listOf(owner, ANYONE) }
        if (stays.isEmpty()) {
            if (!left(c).delete()) throw IOException("can't delete a marker")
        } else if (stays.size < all.size) writeRest(c, stays)
    }

    @Volatile
    private var heard = false

    /** Whether the person still has to hear of [unreadable] or [joined] (the move may have run while the app was closed). */
    fun untold(c: Context): Boolean = !heard && successor(c) && (left(c).exists() || both(c).exists()) && !told(c).exists()

    /** They have. A full disk only means they hear it again at the next start. */
    fun hear(c: Context) {
        heard = true
        try {
            write(told(c))
        } catch (e: IOException) {
            Log.w("EnsydoMove", "the marker couldn't be written")
        }
    }

    private fun write(f: File, text: String = "") {
        val dir = f.parentFile!!
        if (!dir.isDirectory) {
            if (!dir.mkdirs()) throw IOException("can't make ${dir.name}")
            syncDir(dir.parentFile!!)
        }
        // Whole or not at all: half a `waiting` would name nobody, and the old data would wait for good.
        val tmp = File(dir, "tmp-${f.name}")
        try {
            FileOutputStream(tmp).use {
                it.write(text.toByteArray())
                it.fd.sync()
            }
            if (!tmp.renameTo(f)) throw IOException("can't write a marker")
        } finally {
            tmp.delete()
        }
        syncDir(dir)
    }

    /** A folder's own entries on the disk (a rename in it survives a power cut). */
    fun syncDir(dir: File) = LocalMoves.syncDirectory(dir)

    /** A file's content on the disk. */
    fun sync(f: File) = RandomAccessFile(f, "rw").use { it.fd.sync() }

    /** For tests: each has a folder of its own, but one process. */
    @androidx.annotation.VisibleForTesting
    fun forget() {
        known = null
        heard = false
    }
}

/** The Capacitor app's data isn't here yet ([MoveGate]). */
class MoveOpenException : IOException("the old app's data hasn't been moved yet")
