package com.ensydo.nativeapp.core

import android.content.Context
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.PickedNotes
import com.ensydo.nativeapp.capture.KeptShares
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
import kotlin.concurrent.withLock
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.CameBack
import uniffi.ensydo_core_uniffi.FreshStore
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.WayBackOwner
import uniffi.ensydo_core_uniffi.comeBackWithLogin
import uniffi.ensydo_core_uniffi.comeBackWithRecoveryKey
import uniffi.ensydo_core_uniffi.freshStore
import uniffi.ensydo_core_uniffi.unbindStore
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
 * Another account's or profile's store that does open goes there too when somebody else needs the place and
 * said so ([setAside]), with its key: an account's opens after its log-in and never by a tap, a local profile's
 * by a tap. No session of an account goes with it.
 *
 * Every change is a list of renames that can be done again. `aside/doing` is on the disk before the first
 * and goes after the last; [begin] finishes what was cut short before anything opens a store. `aside/back`:
 * the account of one of them has just logged in, and its store comes back before the first sync.
 */
// @feature:app.lost-key
object Aside {
    /** One store: [n] its folder, 0 for the one still in place; [owner] null: nobody can say whose. [kept]: it was set aside with its key ([setAside]), else its key is lost. */
    @Immutable
    data class Lost(val n: Int, val owner: WayBackOwner?, val at: Long, val kept: Boolean = false)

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
    private const val KEPT = "kept"
    private const val TAPS = "taps"
    private const val TAKEN = "taken"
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
    private fun traces(c: Context) = File(dir(c), "traces")
    private fun folder(c: Context, n: Int) = File(dir(c), "$n")

    /** Where [name] is while its store is in use. */
    private fun live(c: Context, name: String) = when (name) {
        SESSION, WAY_BACK, KEY -> File(c.noBackupFilesDir, "device/$name")
        in FOLDERS, TAKEN -> File(c.filesDir, name)
        else -> File(c.noBackupFilesDir, name)
    }

    /** Whether what else the app kept of who was set aside is still to go, before anybody else comes ([com.ensydo.nativeapp.AppViewModel.asideHere]). */
    fun leftTraces(c: Context) = traces(c).exists()

    fun tracesGone(c: Context) = delete(traces(c))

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
            if (!at(WAY_BACK).exists() && !at(SESSION).exists()) null else Lost(n, owner(at(WAY_BACK), at(SESSION)), at(AppViewModel.DB).lastModified(), n > 0 && kept(c, n))
        }
    }

    /** Whether [n] was set aside with its key, and this phone still has that (a Keystore that fails for now says nothing against it). */
    private fun kept(c: Context, n: Int) = File(folder(c, n), KEPT).exists() && runCatching { keyOf(c, n) != null }.getOrDefault(true)

    private fun keyOf(c: Context, n: Int) = DeviceKeys(c).keptKey(File(folder(c, n), KEY))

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

    /**
     * The store in place is another account's or profile's than the one who comes now, and they said it may go
     * aside. False, and nothing changed: it can't be said whose it is, nothing would open it again, a Start
     * syncing isn't through, or one of the same owner is aside already (that's never replaced, and only one is).
     */
    fun setAside(c: Context): Boolean = alone {
        roomHeld(c)
        val db = live(c, AppViewModel.DB)
        if (!db.exists()) return@alone true
        val keys = DeviceKeys(c)
        if (keys.localMoveFile.exists()) return@alone false
        val key = keys.keptKey()!!
        // While its master key is at hand: what a log-in opens it with is there before it goes.
        keys.kept()?.let { s -> rust { SqliteStore.open(db.path, key, DeviceKeys.random32()) }.use { keys.writeWayBack(it, key, s.userId, s.server, s.local) } }
        val owner = keys.wayBack()?.let { rust { wayBackOwner(it) } } ?: return@alone false
        if (!owner.local && !owner.opens || found(c).any { it.owner != null && same(it.owner, owner) }) return@alone false
        if (!owner.local) rust { unbindStore(db.path, key, DeviceKeys.random32()) }
        // The store a join replaced, if this one was never opened since: it has the same binding.
        MoveGate.beforeGone(c)
        putAside(c, owner)
        true
    }

    /** [owner]: it goes with its key ([setAside]); null: that's lost. */
    private fun putAside(c: Context, owner: WayBackOwner? = null): Int {
        val used = dir(c).list().orEmpty().mapNotNull { it.removePrefix(GONE).toIntOrNull() }
        val n = (used.maxOrNull() ?: 0) + 1
        make(folder(c, n))
        if (owner != null) MoveGate.note(File(folder(c, n), KEPT), "")
        note(c, n, "aside", files = owner != null || ownsFiles(c), signOut = owner?.local == false)
        finish(c)
        Log.w(TAG, if (owner != null) "another's store was set aside" else "a store whose key is gone was put aside")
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

    private fun note(c: Context, n: Int, what: String, files: Boolean = true, signOut: Boolean = false) =
        MoveGate.note(doing(c), JSONObject().put("n", n).put("what", what).put("files", files).put("signOut", signOut).toString())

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
                // An account set aside opens after its log-in only: no session of it stays anywhere.
                if (o.optBoolean("signOut")) delete(live(c, SESSION))
                val kept = File(to, KEPT).exists()
                if (kept) tapsAside(c, to)
                // (An account's name it, and wait where they are: [users].)
                if (kept && !o.optBoolean("signOut")) sharesAside(c, to)
                val more = if (kept) listOf(TAKEN, PickedNotes.FILE, KeptDrafts.FILE, CardLines.FILE) else emptyList()
                for (name in listOf(SESSION, WAY_BACK, KEY) + JOURNALS + folders + more + AppViewModel.DB) put(live(c, name), File(to, name))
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
        // Before it's over: killed from here on, the next start still knows ([leftTraces]).
        if (o.getString("what") == "aside" && File(to, KEPT).exists()) MoveGate.note(traces(c), "")
        step("over")
        delete(doing(c))
        return true
    }

    private fun bringIn(c: Context, from: File) {
        // (A new task typed here since stays: there's room for one.)
        val draft = listOf(PickedNotes.FILE, KeptDrafts.FILE, CardLines.FILE).filter { !live(c, it).exists() }
        for (name in listOf(WAY_BACK, KEY) + JOURNALS + FOLDERS + TAKEN + KeptShares.DIR + draft + AppViewModel.DB + SESSION) put(File(from, name), live(c, name))
        val taps = File(from, TAPS)
        if (taps.exists()) {
            for (e in PendingActions.decode(Vault.readSealed(taps))) PendingActions.adopt(c, e.qid, e.event)
            delete(taps)
        }
        syncAll(c, from)
        MoveGate.note(File(from, HOME), "")
        if (back(c).exists()) delete(back(c))
    }

    /** The reminders' buttons tapped and not written yet go with the store they're for: the next core here is another's. */
    private fun tapsAside(c: Context, to: File) {
        val taps = PendingActions.all(c)
        val file = File(to, TAPS)
        if (taps.isNotEmpty() && !file.exists()) DeviceKeys(c).writeSealed(file, PendingActions.encode(taps))
        PendingActions.clear(c)
    }

    /** What was shared to the profile and not saved yet goes with it: it names nobody, so the next one to sign in would get it. */
    private fun sharesAside(c: Context, to: File) {
        val all = live(c, KeptShares.DIR)
        val there = File(to, KeptShares.DIR)
        KeptShares { all }.nobodys { put(it, File(there, it.name)) }
        for (d in listOf(there, all)) if (d.isDirectory) MoveGate.syncDir(d)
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

    private fun same(o: WayBackOwner, s: Session) = same(o, s.userId, s.local, s.server)

    private fun same(o: WayBackOwner, p: WayBackOwner) = same(o, p.userId, p.local, p.server)

    private fun same(o: WayBackOwner, user: String, local: Boolean, server: String) = o.userId == user && o.local == local && (local || MoveGate.sameServer(o.server, server))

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

    /** The one set aside of whom the old app has signed in, for the move ([com.ensydo.nativeapp.movein.MoveAgain]) to join: back in its place, which nobody else's store has. Whether there was one. */
    internal fun takeBack(c: Context, user: String, local: Boolean, server: String): Boolean = alone {
        finish(c)
        val n = found(c).firstOrNull { it.kept && it.owner != null && same(it.owner, user, local, server) }?.n ?: return@alone false
        takeIn(c, n, keyOf(c, n)!!)
        true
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

    /** Opens the local profile's store [n] with its recovery key (one set aside with its own needs none), with nobody signed in; and the folder it's in by then. */
    fun open(c: Context, n: Int, typed: String): Pair<Came, Int> = alone {
        finish(c)
        val at = if (lost(c)) putAside(c).let { if (n == 0) it else n } else n
        val from = folder(c, at)
        val text = File(from, WAY_BACK)
        if (at == 0 || !text.exists()) return@alone Came.Closed to at
        val keys = DeviceKeys(c)
        val words = text.readText()
        val own = if (kept(c, at)) keyOf(c, at) else null
        val owner = rust { wayBackOwner(words) }?.takeIf { it.local && (it.opens || own != null) } ?: return@alone Came.Closed to at
        val db = live(c, AppViewModel.DB)
        val free = !live(c, SESSION).exists() && !keys.localMoveFile.exists() &&
            (!db.exists() || rust { freshStore(db.path, keys.keptKey()!!, DeviceKeys.random32(), owner.userId) } is FreshStore.Unbound)
        if (!free) return@alone Came.Occupied to at
        if (own != null) {
            takeIn(c, at, own)
            return@alone Came.Back to at
        }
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

    /** Delete everything: whoever's store was set aside here ([setAside]) goes as well. */
    fun removeKept(c: Context) {
        for (lost in list(c)) if (lost.kept) synchronized(this) { if (!busy(c)) let(c, lost.n) }
    }

    /** How many of [list] go with somebody's own data ([goes], [removeOf]), stay whatever they do ([stays]), and go with Delete everything only ([kept], [removeKept]). */
    data class With(val goes: Int = 0, val stays: Int = 0, val kept: Int = 0)

    fun with(c: Context, s: Session): With {
        val (n, goes, kept) = list(c).filter { it.n > 0 }.let { all ->
            val own = { l: Lost -> l.owner != null && same(l.owner, s) }
            Triple(all.size, all.count(own), all.count { it.kept && !own(it) })
        }
        return With(goes, n - goes - kept, kept)
    }

    /** The accounts and profiles set aside here: what else is kept for them stays, too. */
    fun users(c: Context): Set<String> = found(c).filter { it.kept }.mapNotNull { it.owner?.userId }.toSet()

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
