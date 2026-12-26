package com.ensydo.nativeapp.movein

import android.content.Context
import android.net.Uri
import android.util.Log
import uniffi.ensydo_core_uniffi.SqliteStore
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlin.concurrent.withLock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.FreshStore
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.MovedRows
import uniffi.ensydo_core_uniffi.OldKeys
import uniffi.ensydo_core_uniffi.OldMaster
import uniffi.ensydo_core_uniffi.OldStorageKey
import uniffi.ensydo_core_uniffi.StoreException
import uniffi.ensydo_core_uniffi.freshStore
import uniffi.ensydo_core_uniffi.newStorageKey
import uniffi.ensydo_core_uniffi.oldLocalMaster
import uniffi.ensydo_core_uniffi.oldStorageKey

/** How a try to move the Capacitor app's data ended. */
sealed interface Moved {
    /** Everything is in place (or there was nothing). [unreadable]: rows and files that couldn't be read, still in the old data. */
    data class Done(val unreadable: Long, /** Two copies of a profile without an account were joined: something deleted for good in one may be back. */ val joined: Boolean = false) : Moved {
        /** The person hears of it before the app opens. */
        val toSay get() = unreadable > 0 || joined

        /** Nothing stayed behind: there's nothing to report. */
        val whole get() = unreadable == 0L
    }

    /** Only the person can go on. */
    data class Locked(val way: Way, val rest: Rest = Rest(), /** What they typed doesn't open it. */ val wrong: Boolean = false) : Moved

    /** How the old data can still be opened. */
    enum class Way {
        /** The master key says which storage key is right, and only a log-in brings it. */
        SignIn,

        /** A profile on this phone only, whose master key the Keystore lost: its recovery key. */
        RecoveryKey,

        /** The same from the time such a profile had a lock: its passphrase, or its recovery key. */
        Passphrase,

        /** Nothing opens it, or not all of it: go on with what there is. */
        None,
    }

    /** What stays behind if they go on without it. [owner]: whose, where that can be read. */
    data class Rest(
        val owner: String? = null,
        val local: Boolean = false,
        /** Their server, for [Way.SignIn]. */
        val server: String = "",
        val entries: Long = 0,
        /** Some of it opens: that can come along. */
        val some: Boolean = false,
        /** Another profile beside theirs, which stays behind as well. */
        val other: String? = null,
        /** It may well open, but not together with what this app has of its own ([MoveAgain]). */
        val apart: Boolean = false,
    )

    /** The phone is nearly full. */
    data object NoSpace : Moved

    /** Not now: tried again. [reason]: the kind of failure, never content. [lasting]: not the first time, so they may go on without [rest]. */
    data class Failed(val reason: String, val rest: Rest = Rest(), val lasting: Boolean = false) : Moved
}

/**
 * Takes the Capacitor app's data over (task s0w7UGSM), once, at the first start after the update:
 * reads the old WebView's storage ([OldPage]), fills a store beside the app's with it (the Rust
 * core opens, seals and writes every row: `MoveIn`), reads the source again and compares, then puts
 * the store, its key and the session in place, in that order.
 *
 * The old data is only read. Cut short anywhere, the next try starts over: nobody has used what
 * the last one left ([MoveGate]). Nothing here logs a value; failures are kinds.
 *
 * Once it's through, and the old app ran again after it (an undo), another move joins the two: [MoveAgain].
 */
class Mover(
    context: Context,
    internal val open: suspend (suspend (OldData) -> Moved) -> Moved = { use -> OldPage.open(context, use = use) },
    /** Bytes free where the store goes. */
    internal val free: () -> Long = { context.noBackupFilesDir.usableSpace },
    /** Called after each step that changed something on the disk: the tests stop here. */
    step: (String) -> Unit = {},
) {
    internal val app = context.applicationContext
    internal val keys = DeviceKeys(app)
    internal val dir = MoveGate.dir(app)

    private val onStep = step

    /** How far this try got, for a report ([MoveTrace]). */
    private var reached = ""

    internal fun step(name: String) {
        reached = name
        onStep(name)
    }

    /** Whose data this try is about, and how much, as far as it got. */
    internal var rest = Moved.Rest()

    /**
     * One try, off the main thread; how far it is: [progress]. A second caller waits for the first and finds it done.
     * [typed]: the recovery key or passphrase asked for ([Moved.Way]); [anyway]: they know that most of it doesn't open.
     */
    suspend fun run(typed: String? = null, anyway: Boolean = false): Moved = withContext(Dispatchers.IO) {
        one.withLock {
            if (MoveGate.settled(app)) return@withLock Moved.Done(MoveGate.unreadable(app), MoveGate.joined(app))
            rest = Moved.Rest()
            reached = "open"
            OldJobs.stop(app)
            OldSave.clear(app)
            val result = try {
                _progress.value = 0f
                val again = MoveGate.wasDone(app)
                // What a try cut short had written is started over anyway, and may be the room this one needs.
                // (Another move's may be whole, and only without its place yet: that one looks itself.)
                if (!again) remove(withJournals(File(dir, AppViewModel.DB)))
                if (again) {
                    MoveAgain(this@Mover).run(typed, anyway) { _progress.value = it }
                } else if (MoveGate.isBack(app)) {
                    // Only here with a session: they signed in, and their old data comes before anything else.
                    val home = home()
                    if (home == null) Moved.Done(0) else read { old -> move(old, home, typed, anyway) { _progress.value = it } }
                } else {
                    read { old -> move(old, null, typed, anyway) { _progress.value = it } }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Full) {
                Moved.NoSpace
            } catch (e: OldDataException) {
                failed("read-${e.reason}")
            } catch (_: StoreException) {
                failed("store")
            } catch (_: IOException) {
                failed("disk")
            } catch (_: JSONException) {
                failed("shape")
            } catch (e: Exception) {
                // The Keystore's failures have many types; and whatever else, the start must go on to its way out.
                failed(e::class.simpleName ?: "error")
            }
            when (result) {
                is Moved.Done -> Log.i(TAG, "moved, unreadable ${result.unreadable}")
                is Moved.Locked -> Log.w(TAG, "locked: ${result.way}")
                Moved.NoSpace -> Log.w(TAG, "no space")
                is Moved.Failed -> Log.w(TAG, "failed: ${result.reason}")
            }
            MoveTrace.note(app, result, reached, rest.entries, rest.server)
            result
        }
    }

    private fun failed(reason: String): Moved = if (free() < RESERVE) Moved.NoSpace else Moved.Failed(reason, rest)

    /** The old data; [Full] on a phone too full to open it ([OldPage.hasRoom]). */
    internal suspend fun read(use: suspend (OldData) -> Moved): Moved = try {
        open(use)
    } catch (e: OldDataException) {
        throw if (e.reason == OldPage.NO_ROOM) Full() else e
    }

    /**
     * The data of a profile on this phone only, which doesn't move, as a backup to save ([OldSave]); null when
     * that doesn't work either, or it has moved meanwhile. Throws [Full]. It takes what can be read, says how much
     * can't, and leaves the old data and the move as they are. [typed]: what opened its key, if it was asked for.
     */
    // @feature:app.move-in
    internal suspend fun copy(typed: String? = null): OldSave? {
        var made: OldSave? = null
        try {
            withContext(Dispatchers.IO) {
                one.withLock {
                    if (MoveGate.settled(app)) return@withLock
                    _progress.value = 0f
                    val losses = Losses()
                    made = try {
                        var save: OldSave? = null
                        while (true) {
                            try {
                                save = OldSave.make(app) { folder ->
                                    var filled: OldSave.Filled? = null
                                    read { old ->
                                        filled = try {
                                            fill(old, folder, typed, losses)
                                        } catch (e: Exception) {
                                            // (What's written so far goes in a moment, and makes room again.)
                                            if (e !is CancellationException && free() < RESERVE) throw Full()
                                            throw e
                                        }
                                        Moved.Done(0)
                                    }
                                    filled
                                }
                                break
                            } catch (e: OldDataException) {
                                // Once more with a page of its own, past what this one was lost over.
                                if (!e.lost || !losses.again()) throw e
                                Log.w(TAG, "the copy begins again: ${e.reason}")
                            }
                        }
                        save
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        Log.w(TAG, "no copy: ${if (e is OldDataException) e.reason else e::class.simpleName}")
                        if (e is Full || free() < RESERVE) throw Full()
                        null
                    }
                }
            }
            return made
        } catch (e: CancellationException) {
            // Nobody waits for it any more.
            withContext(NonCancellable + Dispatchers.IO) { made?.close() }
            throw e
        }
    }

    /** Writes [save]'s file into [uri]; how much isn't in it. Throws [Full]. */
    internal suspend fun write(save: OldSave, uri: Uri): Long = withContext(Dispatchers.IO) {
        try {
            save.write(uri, ::room)
        } catch (e: IOException) {
            if (free() < RESERVE) throw Full()
            throw e
        }
    }

    /** The profile's old data into [folder], past what can't be read; null when nothing of it opens. */
    private suspend fun fill(old: OldData, folder: File, typed: String?, losses: Losses): OldSave.Filled? {
        losses.at = ""
        val local = (old.ask("about") as JSONObject).getJSONObject("local")
        val beside = LeftProfile(app, old, local, source(old, local), ::step)
        val me = (local.text(ME) ?: beside.asItself())?.let { runCatching { JSONObject(it) }.getOrNull() }
        val id = me?.opt("id") as? String
        if (id.isNullOrEmpty() || !me.optBoolean("local")) return null
        val db = "ensydo-$id"
        val shape = old.ask("open", JSONObject().put("db", db)) as JSONObject? ?: return null
        // An older one's rows are of a format nothing reads ([move]).
        if (shape.getInt("version") < 30) return null
        val tables = shape.getJSONObject("tables")
        val meta = mutableListOf<String>()
        past(old, db, "meta", losses, meta::add)
        val values = values(meta)
        val kept = values["localKeys"]?.let { runCatching { JSONObject(it) }.getOrNull() }
        // Without its key there'd be nothing a recovery key opens.
        val master = opened(kept?.opt("masterKey") as? String).value
            ?: typed?.let { secret -> kept?.let { rust { oldLocalMaster(it.toString(), secret) } } as? OldMaster.Opened }?.key
            ?: return null
        val storage = opened(values["localKey"])
        val choice = rust { oldStorageKey(OldKeys(id, storage.value, storage.wrapped, values["localKeyMk"], null, null, master)) }
        val key = when (choice) {
            is OldStorageKey.Use -> choice.key
            OldStorageKey.New -> rust { newStorageKey(DeviceKeys.random32()) }
            OldStorageKey.NeedsMaster, OldStorageKey.Lost, OldStorageKey.Mismatch -> return null
        }
        room()
        val total = tables.optLong("records")
        var good = 0L
        var left = tables.optLong("meta") - values.size
        rust { MoveIn.open(OldSave.store(folder).path, key, DeviceKeys.random32(), id) }.use { into ->
            past(old, db, "records", losses) { page ->
                room()
                good += into.copyRecords(page).good.toLong()
                if (total > 0) _progress.value = (good.toFloat() / total).coerceAtMost(1f) * (WRITTEN + COMPARED)
            }
            // Nothing, or most of it, opens: that's the wrong key ([move]).
            if (total > 0 && good == 0L || (total - good) * 2 > total && !(choice is OldStorageKey.Use && choice.confirmed)) return null
            for (page in meta) left += into.meta(page).unreadable.toLong()
            into.bindLocal(id, master, kept?.optJSONObject("recovery")?.takeIf { kept.optBoolean("recoveryKnown") }?.toString())
            left += typed(local, db, into)
            into.finish()
        }
        // Those that can't be read are missing in the core's count.
        if (tables.has("files")) {
            try {
                files(old, db, OldSave.files(folder), ".local", losses) { _progress.value = WRITTEN + COMPARED + it * FILES }
            } catch (e: OldDataException) {
                if (e.lost) throw e
                Log.w(TAG, "the copy's attachments can't be listed")
            }
        }
        val others = try {
            beside.others(id)
        } catch (e: OldDataException) {
            if (e.lost) throw e
            1
        }
        // Comments and a new task being written there, what waits outside it, unsent feedback, and other profiles have no place in a backup.
        left += tables.optLong("drafts") + Leftovers(app, old, {}, { _, _, _ -> }).waiting() + OldSettings(app, local).unsent + others
        return OldSave.Filled(key, id, left + (total - good).coerceAtLeast(0))
    }

    /**
     * Where a copy lost its page (its renderer died, or it never answered), and how often. A row that does
     * that is left out like one that can't be read, but only at its second time: the first may be the phone's
     * doing. The copy begins again with another page each time, [OPENS] times at most.
     */
    private class Losses {
        private val times = HashMap<String, Int>()

        /** What's being read now; empty: nothing that can be left out. */
        var at = ""

        fun over(place: String) = (times[place] ?: 0) >= 2

        fun once(place: String) = place in times

        /** One more at [at]: whether it's worth beginning again. */
        fun again(): Boolean {
            times[at] = (times[at] ?: 0) + 1
            return (at.isNotEmpty() || !over(at)) && times.values.sum() < OPENS
        }
    }

    /** Each page of [table] as [pages], but past what fails: from there on row by row, without those. */
    private suspend fun past(old: OldData, db: String, table: String, losses: Losses, each: (String) -> Unit) {
        var after: Any = JSONObject.NULL
        var limit = ROWS
        var keys: JSONArray? = null
        while (true) {
            if (losses.once("$table from $after")) limit = 1
            val row = "$table after $after"
            losses.at = if (limit > 1) "$table from $after" else row
            try {
                if (limit == 1 && losses.over(row)) throw OldDataException("left out")
                val page = old.ask("rows", JSONObject().put("db", db).put("table", table).put("after", after).put("limit", limit)) as JSONObject
                losses.at = ""
                each(page.getString("rows"))
                if (page.isNull("last")) return
                after = page.get("last")
            } catch (e: OldDataException) {
                if (e.lost) throw e
                losses.at = ""
                if (limit > 1) {
                    limit = 1
                    continue
                }
                val all = keys ?: (old.ask("keys", JSONObject().put("db", db).put("table", table)) as JSONArray).also { keys = it }
                val at = if (after == JSONObject.NULL) 0 else (0 until all.length()).first { all.get(it) == after } + 1
                if (at >= all.length()) return
                after = all.get(at)
            }
        }
    }

    /** They go on without what [Moved.Rest] says: it stays in the old data, and this app starts. */
    suspend fun goOnWithout(rest: Moved.Rest) = withContext(Dispatchers.IO) {
        one.withLock {
            if (!MoveGate.settled(app) && MoveGate.wasDone(app)) {
                MoveAgain(this@Mover).giveUp(rest)
            } else if (!MoveGate.settled(app)) {
                undo()
                MoveGate.settle(app, if (rest.entries > 0) rest.entries else MoveGate.UNKNOWN, rest.owner ?: MoveGate.ANYONE, other = rest.other, others = if (rest.other == null) 0 else MoveGate.UNKNOWN, server = rest.server)
            }
            MoveGate.hear(app)
            MoveTrace.drop(app)
        }
    }

    /** What the last try left here goes: the app starts as if there had been none. Cut short, the next start moves again. */
    private fun undo() {
        remove(withJournals(File(dir, AppViewModel.DB)))
        LeftProfile.undoTried(app)
        if (MoveGate.isBack(app)) {
            // The store and the session are the log-in's.
            if (MoveGate.kept(app).exists()) Leftovers(app, NOBODY, {}, { _, _, _ -> }, over = true).clear()
            return
        }
        // Without `began` nothing was written; and what's here is the app's own.
        if (!MoveGate.hasBegun(app)) return
        LeftProfile.undo(app)
        val spares = MoveGate.hasSpares(app)
        if (!spares || MoveGate.kept(app).exists()) Leftovers(app, NOBODY, {}, { _, _, _ -> }, over = spares).clear()
        keys.forget()
        remove(withJournals(target))
        for (folder in listOf(Transfers.localOf(app), Transfers.heldOf(app))) {
            if (!folder.deleteRecursively()) throw IOException("can't clear ${folder.name}")
        }
    }

    /** The old data waits for its account, and this app starts, to log in. */
    suspend fun waitForLogin(rest: Moved.Rest) = withContext(Dispatchers.IO) {
        one.withLock { if (!MoveGate.settled(app)) MoveGate.waitFor(app, rest.owner!!, rest.server) }
    }

    /** The app's own store, its account just signed in: the old data takes its place, with its key and what binds it to this phone. */
    internal class Home(val session: Session, val key: String, val store: FreshStore)

    internal val target = File(app.noBackupFilesDir, AppViewModel.DB)

    /** Null: the log-in didn't hold (the store or its key is gone). Then they're asked to log in again, and the old data waits. */
    private fun home(): Home? {
        val session = keys.kept()
        if (session != null) rest = Moved.Rest(session.userId, server = session.server)
        val key = keys.keptKey()
        val store = if (session == null || key == null) FreshStore.Unbound else fresh(key, session.userId)
        if (session != null && key != null && store !is FreshStore.Unbound) return Home(session, key, store)
        Log.w(TAG, "the log-in didn't hold")
        // What a try before this one took would be there twice after the next.
        if (MoveGate.kept(app).exists()) Leftovers(app, NOBODY, {}, { _, _, _ -> }, over = true).clear()
        LeftProfile.undoTried(app)
        keys.forget()
        MoveGate.waitAgain(app)
        return null
    }

    /** What the app's own store is, under its gate: no core of the app's or a reminder's has it open. */
    internal fun fresh(key: String, user: String): FreshStore = alone {
        // (A database that fails for now throws: that's tried again, not "sign in again".)
        if (target.exists()) rust { freshStore(target.path, key, DeviceKeys.random32(), user) } else FreshStore.Unbound
    }

    /** Nobody else has the app's store open while [use] runs. Never suspends: the gate is a thread's. */
    internal fun <T> alone(use: () -> T): T = ReminderActions.gate.withLock {
        if (!ReminderActions.closing.await(System.nanoTime() + CLOSE_NS)) throw IOException("the store is still open")
        use()
    }

    /** What each of the databases of people holds, for a store nothing says the owner of. */
    internal suspend fun count(old: OldData, dbs: JSONArray): Long {
        var n = 0L
        for (i in 0 until dbs.length()) {
            if (!isAccounts(dbs.getString(i))) continue
            val shape = old.ask("open", JSONObject().put("db", dbs.getString(i))) as JSONObject? ?: continue
            n += shape.getJSONObject("tables").optLong("records")
        }
        return n
    }

    internal suspend fun move(old: OldData, home: Home?, typed: String?, anyway: Boolean, progress: (Float) -> Unit): Moved {
        val about = old.ask("about") as JSONObject
        val settings = OldSettings(app, about.getJSONObject("local"))
        val ended = move(old, about, settings, home, typed, anyway, progress)
        // The app may start without it, or to log in: as it looked before.
        if (ended is Moved.Locked && home == null) settings.looks()
        return ended
    }

    private suspend fun move(
        old: OldData,
        about: JSONObject,
        settings: OldSettings,
        home: Home?,
        typed: String?,
        anyway: Boolean,
        progress: (Float) -> Unit,
    ): Moved {
        reached = "read"
        val local = about.getJSONObject("local")
        // Nobody signed in: a profile on this phone only that was logged out of kept its tasks here
        // (no lock: the old start screen's Continue opened it), so it opens again.
        val beside = LeftProfile(app, old, local, source(old, local), ::step)
        val known = local.text(ME) ?: beside.asItself()
        if (known == null) {
            // Signed in, and the old data has gone meanwhile.
            if (home != null) return done(home.session.userId, null, 0, beside.take(home.session.userId, alone = false, again = false), server = home.session.server)
            // Tasks, and nothing says whose: never taken for nothing to move.
            val dbs = about.getJSONArray("dbs")
            if ((0 until dbs.length()).any { isAccounts(dbs.getString(it)) && dbs.getString(it) != beside.done() }) return Moved.Locked(Moved.Way.None, Moved.Rest(entries = count(old, dbs)))
            // Typed or shared with nobody signed in: said, and left where it is.
            settings.looks()
            val waiting = Leftovers(app, old, {}, { _, _, _ -> }).waiting()
            return done(null, null, waiting, beside.take(null, alone = false, again = true))
        }
        val me = runCatching { JSONObject(known) }.getOrNull()
        // `opt`: a number or an object there is no id.
        val id = me?.opt("id") as? String
        if (id.isNullOrEmpty()) return Moved.Locked(Moved.Way.None, Moved.Rest(entries = count(old, about.getJSONArray("dbs"))))
        val who = Who(id, me.optBoolean("local"), local)
        if (home != null && (home.session.userId != id || who.local)) return failed("other")
        rest = Moved.Rest(id, who.local, server(who), other = beside.other(id))
        val db = "ensydo-$id"
        val shape = old.ask("open", JSONObject().put("db", db)) as JSONObject?
            // Signed in, and never opened here: only the session.
            ?: run {
                val session = if (home == null) session(who, null) else null
                MoveGate.begin(app)
                settings.keep(fill = home != null)
                return done(id, session, outside(old, id, emptySet(), null, over = home != null || MoveGate.hasSpares(app)) + settings.unsent, beside.take(id, who.local, again = home == null), server = server(who))
            }
        // Before version 3 (Dexie's times ten) the rows were of a format the server dropped, and the web app's upgrade does too.
        val tables = if (shape.getInt("version") < 30) JSONObject() else shape.getJSONObject("tables")

        val meta = if (shape.getJSONObject("tables").has("meta")) all(old, db, "meta") else emptyList()
        val values = values(meta)
        val storage = opened(values["localKey"])
        val total = tables.optLong("records")
        val rest = rest.copy(entries = total).also { rest = it }
        // Nothing takes the place of records made here.
        if (home?.store == FreshStore.InUse) return Moved.Locked(Moved.Way.None, rest)
        // After a log-in, that one's: the old ones may be of a session long gone, or of a master key since replaced.
        val bound = home?.store as? FreshStore.Bound
        val sealed = if (bound != null) bound.sealedMasterKey else opened(values["sealedMasterKey"]).value
        val copy = if (bound != null) bound.sessionKeyCopy else opened(values["sessionKeyCopy"]).value
        val kept = values["localKeys"]?.let { runCatching { JSONObject(it) }.getOrNull() }
        var master = opened(kept?.opt("masterKey") as? String).value
        // A profile whose own key doesn't open: its records would, but what's written next couldn't be read elsewhere.
        if (who.local && master == null) {
            val way = if (kept?.has("blob") == true) Moved.Way.Passphrase else if (kept?.has("recovery") == true) Moved.Way.RecoveryKey else Moved.Way.None
            if (typed == null || way == Moved.Way.None) return Moved.Locked(way, rest)
            master = when (val opened = rust { oldLocalMaster(kept.toString(), typed) }) {
                is OldMaster.Opened -> opened.key
                OldMaster.Wrong -> return Moved.Locked(way, rest, wrong = true)
                OldMaster.Nothing -> return Moved.Locked(Moved.Way.None, rest)
            }
        }
        val found = rust { OldKeys(id, storage.value, storage.wrapped, values["localKeyMk"], sealed, copy, master) }
        val choice = rust { oldStorageKey(found) }
        val key = when (choice) {
            is OldStorageKey.Use -> choice.key
            OldStorageKey.New -> rust { newStorageKey(DeviceKeys.random32()) }
            // With a master key at hand and still not enough, no other will come.
            OldStorageKey.NeedsMaster -> return Moved.Locked(if (who.local || home != null) Moved.Way.None else Moved.Way.SignIn, rest)
            OldStorageKey.Lost, OldStorageKey.Mismatch -> return Moved.Locked(Moved.Way.None, rest)
        }
        val confirmed = choice is OldStorageKey.Use && choice.confirmed
        val hasCopy = !values["localKeyMk"].isNullOrEmpty()
        // The account's master key has to say so; the Keystore's word alone could be another account's key.
        if (home != null && hasCopy && !confirmed) return Moved.Locked(Moved.Way.None, rest)

        MoveGate.begin(app)
        step("began")
        val file = File(dir, AppViewModel.DB)
        remove(withJournals(file))
        room()
        var unreadable = 0L
        var work = 0L
        val into = rust { if (home == null) MoveIn.open(file.path, key, DeviceKeys.random32(), id) else MoveIn.over(file.path, home.key, key, DeviceKeys.random32(), id) }
        val session = into.use {
            // Half of the way each: writing, and the second read that compares.
            unreadable += records(old, db, total, tables, { progress(it * WRITTEN) }, into::records)
            step("written")
            // Of its small values that don't open, only what was still to be done is lost: the rest is made again.
            if (shape.getInt("version") >= 30) for (page in meta) work += into.meta(page).unreadable.toLong()
            if (who.local) {
                // Its recovery slot only once its key was shown: before, nobody has the key to it.
                into.bindLocal(id, master!!, kept?.optJSONObject("recovery")?.takeIf { kept.optBoolean("recoveryKnown") }?.toString())
            } else if (sealed != null && copy != null) {
                if (!into.bind(id, sealed, copy) && home != null) throw OldDataException("binding")
            }
            val again = records(old, db, total, tables, { progress(WRITTEN + it * COMPARED) }, into::checkRecords)
            if (again != unreadable) throw OldDataException("changed")
            // Nothing, or most of it, opens: that's the wrong key, not a few broken rows. (Unless the
            // master key says it's the right one, or they've been told.)
            if (unreadable * 2 > total && !confirmed && !anyway) {
                val way = if (home == null && !who.local && hasCopy) Moved.Way.SignIn else Moved.Way.None
                return Moved.Locked(way, rest.copy(entries = unreadable, some = unreadable < total))
            }
            val session = if (home == null) session(who, into) else null
            // Its drafts go into the store too, so before it's finished.
            val applied = values["nativeApplied"]?.let { into.openText("meta", "nativeApplied", it) }
            work += outside(old, id, applied?.let(::names).orEmpty(), into, over = home != null || MoveGate.hasSpares(app)) { if (tables.has("drafts")) drafts(db, into) else 0 }
            work += settings.metas(into) + typed(local, db, into)
            step("leftovers")
            into.finish()
            session
        }
        MoveGate.sync(file)
        MoveGate.syncDir(dir)
        step("checked")
        unreadable += work
        if (tables.has("files")) unreadable += files(old, db, who.local) { progress(WRITTEN + COMPARED + it * FILES) }
        step("files")
        // Before its own store is in place: cut short in between, all of it starts over.
        val stays = beside.take(id, who.local, again = home == null)

        // In place, and nobody reads it before [done]: the key first, as the store is nothing without it.
        if (home == null) {
            keys.saveMovedKey(key)
            step("key")
            // A journal of another store beside it would be replayed into this one.
            remove(withJournals(target))
            if (!file.renameTo(target)) throw IOException("can't replace ${target.name}")
        } else {
            alone {
                // Still the store of the log-in, with nothing in it. (Its journal is folded in by that.)
                if (keys.keptKey() != home.key || fresh(home.key, id) !is FreshStore.Bound) throw IOException("the store changed")
                remove(withJournals(target).drop(1))
                if (!file.renameTo(target)) throw IOException("can't replace ${target.name}")
            }
        }
        MoveGate.syncDir(app.noBackupFilesDir)
        step("store")
        // @feature:app.lost-key
        // From the first day; one that can't be written now is at the app's next unlock. After a
        // log-in always there: opening the store takes away the mark that a try cut short after this
        // knows it by (`in_use`), where the start over of the others needs none.
        if (home == null) {
            runCatching {
                CoreLibrary.load()
                val kept = keys.keptKey()!!
                rust { SqliteStore.open(target.path, kept, DeviceKeys.random32()) }.use { keys.writeWayBack(it, kept, id, server(who), who.local) }
            }.onFailure { Log.w(TAG, "no way back kept yet: ${it::class.simpleName}") }
        }
        step("way-back")
        settings.keep(fill = home != null)
        return done(id, session, unreadable, stays, values["clock"], server(who)).also { progress(1f) }
    }

    /** Titles and descriptions the old app hadn't stored when it closed (its kept-edits.ts): the core writes them at its first start. */
    internal fun typed(local: JSONObject, db: String, into: MoveIn): Long {
        val pages = JSONArray()
        var bad = 0L
        for (key in local.keys()) {
            if (!key.startsWith("$TYPED$db:")) continue
            val page = local.text(key)?.let { into.openText("localStorage", key, it) }?.let(::edits)
            if (page == null) bad++ else if (page.length() > 0) pages.put(page)
        }
        if (pages.length() == 0) return bad
        val value = JSONArray().put(JSONObject().put("key", "typedEdits").put("value", pages.toString())).toString()
        return bad + rust { into.meta(value) }.unreadable.toLong()
    }

    /** One page's edits; null when they aren't as the old app wrote them. */
    private fun edits(json: String): JSONArray? {
        val all = runCatching { JSONArray(json) }.getOrNull() ?: return null
        for (i in 0 until all.length()) {
            val e = all.optJSONObject(i) ?: return null
            if (listOf("id", "from", "to").any { e.opt(it) !is String } || e.opt("field") !in listOf("title", "body")) return null
        }
        return all
    }

    /** What was still to be done, inside the old app ([inside]) and outside it; how much of it couldn't be taken. */
    internal suspend fun outside(old: OldData, id: String, applied: Set<String>, into: MoveIn?, over: Boolean, inside: suspend Leftovers.() -> Long = { 0 }): Long {
        val left = Leftovers(app, old, ::room, { at, data, to -> file(old, at, data, to) }, over)
        left.clear()
        val bad = left.inside() + left.queue(id, applied, into) + left.shared(id, into)
        left.sync()
        return bad
    }

    /** A JSON array of strings; none when it isn't one. */
    internal fun names(json: String): Set<String> =
        runCatching { JSONArray(json) }.getOrNull()?.let { a -> (0 until a.length()).mapNotNull { a.opt(it) as? String }.toSet() }.orEmpty()

    /** The last two steps: who is signed in, and that everything of [owner]'s is here. */
    private fun done(owner: String?, session: Session?, unreadable: Long, stays: Stays, clock: String? = null, server: String? = null): Moved {
        if (session != null) {
            MoveGate.begin(app)
            keys.saveMovedSession(session)
            step("session")
        }
        // Another profile's are noted as that one's: this account's log-out neither speaks of them nor forgets them.
        MoveGate.settle(app, unreadable, owner, clock, stays.whose, stays.n, server = server)
        LeftProfile.over(app)
        return Moved.Done(unreadable + stays.n)
    }

    internal class Who(val id: String, val local: Boolean, val values: JSONObject)

    /** A value the old app may have wrapped with the Keystore. [value] null: there's none, or the Keystore has lost its key. */
    internal class Opened(val value: String?, val wrapped: Boolean)

    /** Who is signed in; null when the account's token is gone: the store is theirs again once they have signed in. */
    internal fun session(who: Who, into: MoveIn?): Session? {
        if (who.local) return Session("", "", who.id, "", local = true)
        val v = who.values
        val token = opened(v.text("ensydo:token-ks")).value ?: v.text("ensydo:token")?.takeIf { it.isNotEmpty() } ?: return null
        val email = v.text(ME_PRIVATE)?.let { into?.openText("localStorage", ME_PRIVATE, it) }
            ?.let { runCatching { JSONObject(it).opt("email") as? String }.getOrNull() }
        return Session(server(who), email.orEmpty(), who.id, token)
    }

    internal fun server(who: Who) = if (who.local) "" else who.values.text("ensydo:server")?.takeIf { it.isNotEmpty() } ?: DEFAULT_SERVER

    /** Every page of [table], as the page gave it. */
    internal suspend fun all(old: OldData, db: String, table: String): List<String> = buildList { pages(old, db, table) { add(it) } }

    private suspend fun pages(old: OldData, db: String, table: String, each: (String) -> Unit) {
        var after: Any = JSONObject.NULL
        while (true) {
            val page = old.ask("rows", JSONObject().put("db", db).put("table", table).put("after", after).put("limit", ROWS)) as JSONObject
            each(page.getString("rows"))
            if (page.isNull("last")) return
            after = page.get("last")
        }
    }

    /** One read of every record through [take]; how many it couldn't read. As many as the database counts, or it throws. */
    internal suspend fun records(old: OldData, db: String, total: Long, tables: JSONObject, progress: (Float) -> Unit, take: (String) -> MovedRows): Long {
        if (!tables.has("records")) return 0
        var good = 0L
        var bad = 0L
        pages(old, db, "records") { page ->
            room()
            val n = take(page)
            good += n.good.toLong()
            bad += n.unreadable.toLong()
            if (total > 0) progress(((good + bad).toFloat() / total).coerceAtMost(1f))
        }
        if (good + bad != total) throw OldDataException("count")
        return bad
    }

    /**
     * The attachments, still sealed as they were: a local profile's (their only copy) and those an
     * account was told to keep (perhaps the last copy). An account's others are a cache, fetched again when opened. Each is
     * read back from the disk before it counts. How many couldn't be moved.
     */
    internal suspend fun files(old: OldData, db: String, local: Boolean, beside: Boolean = false, progress: (Float) -> Unit): Long =
        if (local) files(old, db, Transfers.localOf(app), ".local", beside = beside, progress = progress) else files(old, db, Transfers.heldOf(app), ".kept", beside = beside, progress = progress)

    /**
     * With [losses], for a copy: one that can't be read is counted, and the others still come.
     * [beside] this app's own: one that's here stays as it is, and what's added is noted first ([MoveAgain.added]).
     */
    private suspend fun files(old: OldData, db: String, into: File, end: String, losses: Losses? = null, beside: Boolean = false, progress: (Float) -> Unit): Long {
        val ids = old.ask("keys", JSONObject().put("db", db).put("table", "files")) as JSONArray
        if (!into.isDirectory && !into.mkdirs()) throw IOException("can't make ${into.name}")
        if (beside) MoveAgain.adds(app, (0 until ids.length()).mapNotNull { ids.get(it) as? String }.filter(Transfers::isBare).map { it + end }.filterNot { File(into, it).exists() })
        var bad = 0L
        for (i in 0 until ids.length()) {
            progress(i.toFloat() / ids.length())
            val id = ids.get(i) as? String
            if (id == null || !Transfers.isBare(id)) {
                bad++
                continue
            }
            if (beside && File(into, id + end).exists()) continue
            if (losses?.over("file $id") == true) {
                bad++
                continue
            }
            losses?.at = "file $id"
            try {
                if (!file(old, db, id, File(into, id + end), all = end == ".local")) bad++
            } catch (e: Exception) {
                if (losses == null || e is OldDataException && e.lost || e !is OldDataException && e !is IOException) throw e
                room()
                bad++
            }
            losses?.at = ""
        }
        MoveGate.syncDir(into)
        return bad
    }

    /** One attachment; false when there's nothing of it. Not [all]: only one that was to be kept. */
    private suspend fun file(old: OldData, db: String, id: String, to: File, all: Boolean): Boolean {
        val at = JSONObject().put("db", db).put("table", "files").put("key", id)
        val row = (old.ask("row", at) as String?)?.let(::JSONObject) ?: return true
        if (!all && !row.optBoolean("keep")) return true
        file(old, at, row.optJSONObject("data") ?: return false, to)
        return true
    }

    private suspend fun file(old: OldData, at: JSONObject, data: JSONObject, to: File) {
        val size = if (data.has("\$big")) data.getLong("\$big") else -1
        val tmp = File(to.path + ".tmp")
        val read = MessageDigest.getInstance("SHA-256")
        try {
            tmp.outputStream().use { out ->
                fun take(base64: String): Int {
                    val bytes = android.util.Base64.decode(base64, android.util.Base64.NO_WRAP)
                    read.update(bytes)
                    out.write(bytes)
                    return bytes.size
                }
                if (size < 0) {
                    take(data.getString("\$b"))
                } else {
                    var from = 0L
                    while (from < size) {
                        room()
                        val n = take(old.ask("part", JSONObject(at.toString()).put("at", data.getJSONArray("\$at")).put("from", from)) as String)
                        if (n == 0) throw OldDataException("short")
                        from += n
                    }
                    if (from != size) throw OldDataException("long")
                }
                out.fd.sync()
            }
            val written = MessageDigest.getInstance("SHA-256")
            tmp.inputStream().use { s ->
                val buf = ByteArray(1 shl 16)
                while (true) {
                    val n = s.read(buf)
                    if (n < 0) break
                    written.update(buf, 0, n)
                }
            }
            if (!MessageDigest.isEqual(read.digest(), written.digest())) throw IOException("a file reads back differently")
            if (!tmp.renameTo(to)) throw IOException("can't keep a file")
        } finally {
            tmp.delete()
        }
    }

    /** Stops before the phone is full: other apps, and this one's old data, need what's left. */
    internal fun room(more: Long = 0) {
        if (free() - more < RESERVE) throw Full()
    }

    /** A person's database, not one of its helpers' (the AI's, the search by meaning's). */
    internal fun isAccounts(db: String) = db.startsWith("ensydo-") && !db.endsWith("-ai") && !db.endsWith("-meaning")

    internal fun source(old: OldData, local: JSONObject, beside: Boolean = false) = object : LeftProfile.Source {
        override suspend fun records(db: String, total: Long, tables: JSONObject, take: (String) -> MovedRows) = records(old, db, total, tables, {}, take)
        override suspend fun meta(db: String) = all(old, db, "meta")
        override fun typed(db: String, into: MoveIn) = typed(local, db, into)
        override suspend fun files(db: String) = files(old, db, local = true, beside = beside) {}
        override fun room(more: Long) = this@Mover.room(more)
        override fun full() = free() < RESERVE
    }

    internal fun remove(files: List<File>) {
        for (f in files) if (f.exists() && !f.delete()) throw IOException("can't replace ${f.name}")
    }

    internal fun withJournals(db: File) = listOf("", "-wal", "-shm", "-journal").map { File(db.path + it) }


    companion object {
        private const val TAG = "EnsydoMove"
        internal const val ME = "ensydo:me"
        private const val ME_PRIVATE = "ensydo:me-private"

        /** Followed by the database and the page's own ID. */
        internal const val TYPED = "ensydo:typed:"

        /** Rows asked for at once; the page stops at a megabyte before that. */
        private const val ROWS = 500

        /** How many pages a copy may lose. */
        private const val OPENS = 8

        /** Always left free (bytes). */
        internal const val RESERVE = 48L shl 20

        // How the bar is shared out.
        internal const val WRITTEN = 0.45f
        internal const val COMPARED = 0.35f
        internal const val FILES = 0.2f

        /** How long a store of the app's or a reminder's may take to close. */
        private const val CLOSE_NS = 30_000_000_000L

        /** The small values of [pages], by their key. */
        internal fun values(pages: List<String>): Map<String, String?> = pages.flatMap { page ->
            val rows = JSONArray(page)
            (0 until rows.length()).mapNotNull(rows::optJSONObject).map { it.optString("key") to (it.opt("value") as? String) }
        }.toMap()

        /** Throws when the Keystore fails for now: that's a retry, never "gone". */
        internal fun opened(stored: String?): Opened = when {
            stored.isNullOrEmpty() -> Opened(null, false)
            !Vault.isSealed(stored) -> Opened(stored, false)
            else -> Opened(
                try {
                    Vault.open(stored)
                } catch (_: Vault.Gone) {
                    null
                },
                true,
            )
        }

        /** For what needs no old data. */
        internal val NOBODY = object : OldData {
            override suspend fun ask(op: String, q: JSONObject): Any? = throw OldDataException("nobody")
        }

        /** One move at a time in the process: the start's and the background's. */
        internal val one = Mutex()

        private val _progress = MutableStateFlow(0f)

        /** How far the running move is, from 0 to 1, whoever started it. */
        val progress: StateFlow<Float> = _progress
    }
}

internal fun JSONObject.text(key: String): String? = opt(key) as? String

/** The phone has no room for what's being kept: said as that, and never counted as a failed try. */
internal class Full : Exception()
