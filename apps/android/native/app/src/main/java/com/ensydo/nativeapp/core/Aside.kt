package com.ensydo.nativeapp.core

import android.content.Context
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
import kotlin.concurrent.withLock
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.CameBack
import uniffi.ensydo_core_uniffi.FreshStore
import uniffi.ensydo_core_uniffi.WayBackOwner
import uniffi.ensydo_core_uniffi.comeBackWithLogin
import uniffi.ensydo_core_uniffi.comeBackWithRecoveryKey
import uniffi.ensydo_core_uniffi.freshStore
import uniffi.ensydo_core_uniffi.wayBackOwner

/** The store is there, and the key it was sealed with isn't any more ([Aside]). */
class LostStoreException : IOException("the storage key is gone, and its store is still there")

/**
 * A store whose storage key this phone has lost (1vUnh4mw): its Keystore key went, or the key file. The
 * tasks in it may be nowhere else, so it's never deleted by itself: it stays where it is until the app needs the
 * place, then it goes to `noBackupFilesDir/aside/<n>/` with its key file, its way back
 * ([DeviceKeys.keepWayBack]) and its attachments. A log-in to the same account, or a local profile's recovery
 * key, opens it there (the Rust core does) and it takes its place again.
 *
 * Every change is a list of renames that can be done again. `aside/doing` is on the disk before the first
 * and goes after the last; [begin] finishes what was cut short before anything opens a store. `aside/back`:
 * the account of one of them has just logged in, and its store comes back before the first sync.
 */
// @feature:app.lost-key
object Aside {
    /** One store that doesn't open: [n] its folder, 0 for the one still in place; [owner] null: nobody can say whose. */
    @Immutable
    data class Lost(val n: Int, val owner: WayBackOwner?, val at: Long)

    /** How opening one ended: [Wrong]: not its recovery key; [Closed]: nothing opens it; [Occupied]: another's data has the place. */
    enum class Came { Back, Wrong, Closed, Occupied }

    /** What [begin] did. [changed]: what the device keeps isn't what was read before. */
    class Began(val changed: Boolean = false, val said: Said? = null)

    /** [Failed]: not now, and nothing may open or sync before it ends; [Closed]: the log-in didn't open it, it stays aside; [OldToo]: back, and the old app's data still waits. */
    enum class Said { Failed, Closed, OldToo }

    private const val TAG = "EnsydoAside"
    private const val SESSION = "session"
    private const val WAY_BACK = "way-back"
    private const val KEY = "storage-key"
    private const val HOME = "home"
    private const val GONE = "gone-"
    private const val TRIES = 3
    private const val CLOSE_NS = 15_000_000_000L
    private val JOURNALS = listOf("-wal", "-shm", "-journal").map { AppViewModel.DB + it }
    private val FOLDERS = listOf("held-files", "local-files")

    /** Called after each rename: the tests stop here. */
    @VisibleForTesting
    var step: (String) -> Unit = {}

    /** Whether the last [list] found any: known on the main thread. */
    @Volatile
    var any = false
        private set

    private fun dir(c: Context) = File(c.noBackupFilesDir, "aside")
    private fun doing(c: Context) = File(dir(c), "doing")
    private fun back(c: Context) = File(dir(c), "back")
    private fun folder(c: Context, n: Int) = File(dir(c), "$n")

    /** Where [name] is while its store is in use. */
    private fun live(c: Context, name: String) = when (name) {
        SESSION, WAY_BACK, KEY -> File(c.noBackupFilesDir, "device/$name")
        in FOLDERS -> File(c.filesDir, name)
        else -> File(c.noBackupFilesDir, name)
    }

    /** Whether a store is on its way: nothing opens one before [begin] is through. */
    fun busy(c: Context) = doing(c).exists() || back(c).exists()

    /** Whether the store in place is one this phone has lost the key to. Throws when the Keystore fails for now. */
    fun lost(c: Context): Boolean = live(c, AppViewModel.DB).exists() && DeviceKeys(c).keptKey() == null

    /** The ones the person can be told of, the newest first. What says nothing of an owner was signed out of. */
    fun list(c: Context): List<Lost> {
        OffMain.check("Aside.list")
        if (!MoveGate.settled(c)) return emptyList()
        return found(c).also { any = it.isNotEmpty() }
    }

    private fun found(c: Context): List<Lost> {
        val here = if (runCatching { lost(c) }.getOrDefault(false)) listOf(0) else emptyList()
        val folders = numbers(c)
        val newestFirst = ((folders.maxOrNull() ?: 0) downTo 1).filter { it in folders && !File(folder(c, it), HOME).exists() }
        return (here + newestFirst).mapNotNull { n ->
            val at = { name: String -> if (n == 0) live(c, name) else File(folder(c, n), name) }
            if (!at(WAY_BACK).exists() && !at(SESSION).exists()) null else Lost(n, owner(at(WAY_BACK), at(SESSION)), at(AppViewModel.DB).lastModified())
        }
    }

    private fun owner(way: File, session: File): WayBackOwner? {
        val text = runCatching { way.readText() }.getOrNull()
        (if (text == null) null else rust { wayBackOwner(text) })?.let { return it }
        // Only the key's own file is gone: the session still says whose it is, and nothing opens it.
        val s = runCatching { Vault.readSealed(session)?.let(Session::fromJson) }.getOrNull() ?: return null
        return rust { WayBackOwner(s.userId, s.server, s.local, false) }
    }

    private fun numbers(c: Context) = dir(c).list().orEmpty().mapNotNull(String::toIntOrNull)

    /** Before the place is needed for another store: what was cut short ends, and one that's lost goes aside. */
    fun makeRoom(c: Context) = alone { roomHeld(c) }

    /** [makeRoom] for who holds the stores' gate. */
    internal fun roomHeld(c: Context): Unit = synchronized(this) {
        if (back(c).exists()) throw IOException("a store is still to come back")
        finish(c)
        if (lost(c)) putAside(c)
    }

    /** Nobody else has the app's store open while [use] runs. */
    private fun <T> alone(use: () -> T): T {
        OffMain.check("Aside")
        // A background sync that holds the gate ends early for this.
        ReminderActions.appWaiting.incrementAndGet()
        var waiting = true
        try {
            return ReminderActions.gate.withLock {
                waiting = false
                ReminderActions.appWaiting.decrementAndGet()
                if (!ReminderActions.closing.await(System.nanoTime() + CLOSE_NS)) throw IOException("the store is still open")
                // (The folders' own lock last: a deletion takes only that one, and may be what a closing store waits for.)
                synchronized(this) { use() }
            }
        } finally {
            if (waiting) ReminderActions.appWaiting.decrementAndGet()
        }
    }

    private fun putAside(c: Context): Int {
        val used = dir(c).list().orEmpty().mapNotNull { it.removePrefix(GONE).toIntOrNull() }
        val n = (used.maxOrNull() ?: 0) + 1
        make(folder(c, n))
        note(c, n, "aside", files = ownsFiles(c))
        finish(c)
        Log.w(TAG, "a store whose key is gone was put aside")
        return n
    }

    /**
     * Whether `local-files` are the lost store's. A Start syncing's kept move needs its files where they are (its tasks are
     * in `local-move`); but one that doesn't open any more needs nothing, and a profile's own files never go with its deletion.
     */
    private fun ownsFiles(c: Context): Boolean {
        val moves = LocalMoves(DeviceKeys(c).localMoveFile)
        if (!moves.exists()) return true
        val broken = try {
            moves.read() == null
        } catch (_: LocalMoves.Broken) {
            true
        }
        return broken && owner(live(c, WAY_BACK), live(c, SESSION))?.local != false
    }

    /** Whether `local-files` belong to a store in place that doesn't open: nobody else's deletion takes them. True when it can't be said. */
    fun needsFiles(c: Context): Boolean = runCatching { lost(c) && ownsFiles(c) }.getOrDefault(true)

    private fun note(c: Context, n: Int, what: String, files: Boolean = true) =
        MoveGate.note(doing(c), JSONObject().put("n", n).put("what", what).put("files", files).toString())

    private fun make(f: File) {
        if (!f.isDirectory && !f.mkdirs()) throw IOException("can't make a folder for a store")
        MoveGate.syncDir(f.parentFile!!)
    }

    /** What was begun ends: every rename not done yet. Whether there was any. */
    private fun finish(c: Context): Boolean {
        if (!doing(c).exists()) return false
        val o = JSONObject(doing(c).readText())
        val n = o.getInt("n")
        val to = folder(c, n)
        // The database last: beside it, its key and its journals are always where it's looked for.
        when (o.getString("what")) {
            "aside" -> {
                val folders = if (o.getBoolean("files")) FOLDERS else FOLDERS - "local-files"
                for (name in listOf(SESSION, WAY_BACK, KEY) + JOURNALS + folders + AppViewModel.DB) put(live(c, name), File(to, name))
            }
            "out" -> {
                val fresh = File(to, "fresh")
                make(fresh)
                for (name in listOf(WAY_BACK, KEY) + JOURNALS + AppViewModel.DB) put(live(c, name), File(fresh, name))
                syncAll(c, fresh)
                note(c, n, "in")
                bringIn(c, to)
            }
            else -> bringIn(c, to)
        }
        syncAll(c, to)
        delete(doing(c))
        return true
    }

    private fun bringIn(c: Context, from: File) {
        for (name in listOf(WAY_BACK, KEY) + JOURNALS + FOLDERS + AppViewModel.DB + SESSION) put(File(from, name), live(c, name))
        syncAll(c, from)
        MoveGate.note(File(from, HOME), "")
        if (back(c).exists()) delete(back(c))
    }

    private fun syncAll(c: Context, to: File) = listOf(to, File(c.noBackupFilesDir, "device"), c.noBackupFilesDir, c.filesDir).filter { it.isDirectory }.forEach(MoveGate::syncDir)

    /** [from] becomes [to], if it's still there. Never over anything but a folder, which gets what it doesn't have. */
    private fun put(from: File, to: File) {
        if (!from.exists()) return
        if (from.isDirectory && to.isDirectory) {
            for (f in from.listFiles() ?: throw IOException("can't read a folder")) if (f.isDirectory || !File(to, f.name).exists()) put(f, File(to, f.name))
            return MoveGate.syncDir(to)
        }
        if (to.exists()) throw IOException("something is in the place of ${from.name}")
        to.parentFile!!.mkdirs()
        if (!from.renameTo(to)) throw IOException("can't move ${from.name}")
        step(from.name)
    }

    private fun delete(f: File) {
        if (!f.delete() && f.exists()) throw IOException("can't delete a marker")
        MoveGate.syncDir(f.parentFile!!)
    }

    private fun same(o: WayBackOwner, s: Session) = o.userId == s.userId && o.local == s.local && (s.local || MoveGate.sameServer(o.server, s.server))

    /** The store aside that a log-in as [s] opens, the newest. */
    fun waitsFor(c: Context, s: Session): Lost? = if (s.local) null else list(c).firstOrNull { it.n > 0 && it.owner != null && it.owner.opens && same(it.owner, s) }

    /** [s] has just logged in: [lost] comes back at the next start, before anything opens the store or syncs. */
    fun wait(c: Context, s: Session, lost: Lost) = await(c, lost.n, s.userId, s.server, 0)

    /** The log-in [wait] was for couldn't be kept: nothing is to come back for it. */
    fun waitNoMore(c: Context) = synchronized(this) { if (back(c).exists()) delete(back(c)) }

    private fun await(c: Context, n: Int, user: String, server: String, tries: Int) =
        MoveGate.note(back(c), JSONObject().put("n", n).put("user", user).put("server", server).put("tries", tries).toString())

    /** A start's first step, before anything opens the store. [again]: the person asked for another try. */
    fun begin(c: Context): Began {
        OffMain.check("Aside.begin")
        if (!busy(c)) return Began()
        return try {
            alone {
                finish(c)
                Began(true, if (back(c).exists()) comeBack(c) else null)
            }
        } catch (e: Exception) {
            // The disk, the store or the Keystore (whose failures have many types): never taken for "it doesn't open".
            Log.w(TAG, "not finished: ${e::class.simpleName}")
            Began(true, Said.Failed)
        }
    }

    private fun comeBack(c: Context): Said? {
        val o = JSONObject(back(c).readText())
        val keys = DeviceKeys(c)
        val s = keys.kept()
        // The log-in didn't hold: the next one asks again.
        if (s == null || s.local || s.userId != o.getString("user") || !MoveGate.sameServer(s.server, o.getString("server"))) {
            delete(back(c))
            return null
        }
        val tries = o.getInt("tries")
        // The app was closed each time in the middle of it: from here on the person decides.
        if (tries >= TRIES) return Said.Failed
        val n = o.getInt("n")
        await(c, n, s.userId, s.server, tries + 1)
        val db = live(c, AppViewModel.DB)
        val key = keys.keptKey()
        val fresh = if (key == null || !db.exists()) null else rust { freshStore(db.path, key, DeviceKeys.random32(), s.userId) }
        val from = folder(c, n)
        val text = File(from, WAY_BACK)
        val came = if (fresh !is FreshStore.Bound || !text.exists()) {
            CameBack.Closed
        } else {
            rust { comeBackWithLogin(File(from, AppViewModel.DB).path, text.readText(), fresh.sealedMasterKey, fresh.sessionKeyCopy, DeviceKeys.random32()) }
        }
        if (came !is CameBack.Ready) {
            Log.w(TAG, "the log-in doesn't open what's aside")
            delete(back(c))
            return Said.Closed
        }
        // The session is the log-in's, already in place.
        delete(File(from, SESSION))
        takeIn(c, n, came.key)
        return if (MoveGate.waitsFor(c, s)) Said.OldToo else null
    }

    /** [n] opens with [key]: it takes its place, and what's there goes into its folder until it has opened. */
    private fun takeIn(c: Context, n: Int, key: String) {
        DeviceKeys(c).writeSealed(File(folder(c, n), KEY), key)
        note(c, n, "out")
        finish(c)
        Log.i(TAG, "a store that was aside is back")
    }

    /** Another try after [Said.Failed]. */
    fun again(c: Context) = alone {
        if (back(c).exists()) JSONObject(back(c).readText()).let { await(c, it.getInt("n"), it.getString("user"), it.getString("server"), 0) }
    }

    /** They go on without the one that was to come back: it stays aside. */
    fun without(c: Context) = alone {
        // One already on its way in ends there: half of it in place would be neither.
        finish(c)
        if (back(c).exists()) delete(back(c))
    }

    /** Opens the local profile's store [n] with its recovery key, with nobody signed in; and the folder it's in by then. */
    fun open(c: Context, n: Int, typed: String): Pair<Came, Int> = alone {
        finish(c)
        val at = if (lost(c)) putAside(c).let { if (n == 0) it else n } else n
        val from = folder(c, at)
        val text = File(from, WAY_BACK)
        if (at == 0 || !text.exists()) return@alone Came.Closed to at
        val keys = DeviceKeys(c)
        val words = text.readText()
        val owner = rust { wayBackOwner(words) }?.takeIf { it.local && it.opens } ?: return@alone Came.Closed to at
        val db = live(c, AppViewModel.DB)
        val free = !live(c, SESSION).exists() && !keys.localMoveFile.exists() &&
            (!db.exists() || rust { freshStore(db.path, keys.keptKey()!!, DeviceKeys.random32(), owner.userId) } is FreshStore.Unbound)
        if (!free) return@alone Came.Occupied to at
        when (val came = rust { comeBackWithRecoveryKey(File(from, AppViewModel.DB).path, words, typed, DeviceKeys.random32()) }) {
            CameBack.Wrong -> Came.Wrong to at
            CameBack.Closed -> Came.Closed to at
            is CameBack.Ready -> {
                DeviceKeys(c).writeSealed(File(from, SESSION), Session("", "", owner.userId, "", local = true).toJson())
                takeIn(c, at, came.key)
                Came.Back to at
            }
        }
    }

    /** The person deletes [n] for good. Throws when it couldn't be: it's still listed. */
    fun remove(c: Context, n: Int) {
        alone {
            finish(c)
            val at = if (n > 0) n else if (lost(c)) putAside(c) else return@alone
            let(c, at)
        }
        sweep(c)
    }

    private fun let(c: Context, n: Int) {
        val f = folder(c, n)
        if (f.exists() && !f.renameTo(File(dir(c), "$GONE$n"))) throw IOException("can't delete a store that was aside")
        MoveGate.syncDir(dir(c))
    }

    /** The ones of [s], who deletes their data from this phone; another's stay. Only renamed, so it's quick: [sweep] deletes them. */
    fun removeOf(c: Context, s: Session) {
        for (lost in list(c)) if (lost.n > 0 && lost.owner != null && same(lost.owner, s)) runCatching { synchronized(this) { if (!busy(c)) let(c, lost.n) } }
    }

    /** Which of [list] go with [s]'s own data ([removeOf]), and which stay: how many of each. */
    fun with(c: Context, s: Session): Pair<Int, Int> {
        val aside = list(c).filter { it.n > 0 }
        val goes = aside.count { it.owner != null && same(it.owner, s) }
        return goes to aside.size - goes
    }

    /** The app's store is open and its owner's: what [takeIn] kept until then goes, and the rest of a deletion. */
    fun opened(c: Context) {
        for (n in numbers(c)) if (File(folder(c, n), HOME).exists()) runCatching { synchronized(this) { if (!busy(c)) let(c, n) } }
        sweep(c)
    }

    /** What was let go is deleted, a deletion cut short too. */
    fun sweep(c: Context) {
        for (f in dir(c).listFiles().orEmpty()) if (f.name.startsWith(GONE)) f.deleteRecursively()
    }
}
