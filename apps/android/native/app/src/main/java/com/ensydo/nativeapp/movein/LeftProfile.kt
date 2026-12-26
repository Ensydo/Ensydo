package com.ensydo.nativeapp.movein

import android.content.Context
import android.net.Uri
import android.util.Log
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.ClosingStores
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.LocalMoves
import com.ensydo.nativeapp.core.LocalPacked
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.PendingMove
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.reminders.ReminderActions
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.MovedRows
import uniffi.ensydo_core_uniffi.OldKeys
import uniffi.ensydo_core_uniffi.OldStorageKey
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey
import uniffi.ensydo_core_uniffi.oldStorageKey

/** [n] entries stay in the old data, [whose] they are. */
internal class Stays(val n: Long, val whose: String? = null)

/**
 * The old app's second profile: one on this phone only whose tasks were still there beside an
 * account, because Start syncing wasn't done with them (`ensydo:move`) or because somebody logged
 * out of it and in to the account (`ensydo:local-left`). This app keeps one like that as a
 * [PendingMove], so it becomes one: its records go through a store of their own and the core packs
 * them, as Start syncing here does; its attachments stay beside the app's store. The app then asks
 * what becomes of them, or goes on with what was answered.
 *
 * There's room for one. Another one, and one whose keys don't open here, stay in the old data and
 * are counted ([Stays]). Only the last write (the bundle) makes this app know of it.
 */
internal class LeftProfile(
    private val app: Context,
    private val old: OldData,
    private val local: JSONObject,
    private val source: Source,
    private val step: (String) -> Unit,
) {
    /** How [Mover] reads the old data. */
    interface Source {
        /** Every record of [db] through [take]; how many it couldn't read. */
        suspend fun records(db: String, total: Long, tables: JSONObject, take: (String) -> MovedRows): Long

        /** The pages of [db]'s small values. */
        suspend fun meta(db: String): List<String>

        /** What was typed in [db]'s tasks and not stored, put into [into]; how much of it couldn't be. */
        fun typed(db: String, into: MoveIn): Long

        /** [db]'s attachments, a local profile's; how many couldn't be taken. */
        suspend fun files(db: String): Long

        /** Throws [Full] when there isn't this much room and the reserve. */
        fun room(more: Long)

        fun full(): Boolean
    }

    private val move = json(MOVE)
    private val moving = id(move?.optJSONObject("me"))

    /** The account that has its records already: only attachments were still on their way. */
    private val filesInto = text(move, "filesInto")
    private val adding = text(move, "adding")

    private val left = json(LEFT)?.takeIf { it.optBoolean("local") }
    private val moves = LocalMoves(DeviceKeys(app).localMoveFile)

    /** The profiles beside [main]. */
    private fun beside(main: String?) = listOfNotNull(moving, id(left)).distinct() - setOfNotNull(main)

    /** The first of them: of its tasks nothing comes along when they go on without the old data. */
    fun other(main: String?): String? = beside(main).firstOrNull()

    /** With nobody signed in: the profile that opens again, as the old start screen's Continue opened it. */
    fun asItself(): String? = (if (moving != null && filesInto == null) move?.optJSONObject("me")?.put("local", true) else left)?.toString()

    /** The database whose records an account has. */
    fun done(): String? = moving?.takeIf { filesInto != null }?.let { "ensydo-$it" }

    /**
     * Keeps the profile beside [main] (null: nobody signed in) for this app, before [main]'s own store is put in place.
     * [alone]: [main] is a profile on this phone only, which never has another beside it. [again]: nothing
     * here is the app's own yet, so what a try before this one kept goes first.
     */
    suspend fun take(main: String?, alone: Boolean, again: Boolean): Stays {
        val ids = beside(main)
        if (ids.isEmpty()) return Stays(0)
        MoveGate.begin(app)
        if (again) {
            undo(app)
            // An account's attachments are elsewhere, so all of these are from a try before this one.
            if (!alone && !Transfers.localOf(app).deleteRecursively()) throw IOException("can't clear the attachments")
        }
        var n = 0L
        var whose: String? = null
        for (id in ids) {
            val stays = if (alone) all(id) else guarded(id)
            if (stays > 0) whose = whose ?: id
            n += stays
        }
        return Stays(n, whose)
    }

    /**
     * The account's own data must not wait for good for this: what fails twice, or never ends, stays in the old data.
     * A full phone isn't a failure: it's said, and tried again however often, until there's room.
     */
    private suspend fun guarded(id: String): Long {
        val file = tries(app, id)
        val before = Tries.of(file)
        if (before.begun >= CUT_OFF) return given(id)
        MoveGate.note(file, "${before.copy(begun = before.begun + 1)}")
        val files = Transfers.localOf(app).list().orEmpty().toSet()
        try {
            return one(id).also { remove(app) }
        } catch (e: Exception) {
            // (Read before what this try wrote makes room again.)
            val full = e is Full || source.full()
            for (f in Transfers.localOf(app).listFiles().orEmpty()) if (f.name !in files) f.delete()
            remove(app)
            if (full || e is CancellationException) {
                drop(app, id)
                MoveGate.note(file, "$before")
                throw e
            }
            if (before.failed > 0) {
                Log.w(TAG, "a left profile stays: ${e::class.simpleName}")
                return given(id)
            }
            drop(app, id)
            MoveGate.note(file, "${Tries(before.begun, before.failed + 1)}")
            throw e
        }
    }

    /** All of [id]'s stays in the old data, so nothing here says that it came. */
    private suspend fun given(id: String): Long {
        remove(app)
        drop(app, id)
        return all(id)
    }

    /** How often a try [begun] ended with the app's process, and how often one [failed]. */
    private data class Tries(val begun: Int, val failed: Int) {
        override fun toString() = "$begun $failed"

        companion object {
            fun of(f: File): Tries {
                val n = runCatching { f.readText() }.getOrDefault("").split(' ').map { it.toIntOrNull() ?: 0 }
                return Tries(n[0], n.getOrElse(1) { 0 })
            }
        }
    }

    private suspend fun open(id: String) = old.ask("open", JSONObject().put("db", "ensydo-$id")) as JSONObject?

    /** Before version 3 the rows were of a format the server dropped ([Mover]). */
    private fun tables(shape: JSONObject) = if (shape.getInt("version") < 30) JSONObject() else shape.getJSONObject("tables")

    /** All that would stay of [id]'s. */
    private suspend fun all(id: String): Long {
        // Without its database there's only the backup Start syncing made of it.
        val shape = open(id) ?: return if (id == moving && filesInto == null) 1 else 0
        val t = tables(shape)
        return if (id == moving && filesInto != null) t.optLong("files") else t.optLong("records") + t.optLong("drafts")
    }

    /** [id]'s tasks become this app's [PendingMove]; how much of it stays. */
    private suspend fun one(id: String): Long {
        val db = "ensydo-$id"
        val shape = open(id) ?: return all(id)
        val tables = tables(shape)
        val total = tables.optLong("records")
        if (total == 0L) return tables.optLong("drafts")
        // This app has one already: never written over. (This very one: a try before this kept it.)
        val here = if (moves.exists()) runCatching { moves.read() }.getOrNull() ?: return all(id) else null
        if (here != null && here.userId != id) return all(id)

        val meta = if (tables.has("meta")) source.meta(db) else emptyList()
        val values = Mover.values(meta)
        val kept = values["localKeys"]?.let { runCatching { JSONObject(it) }.getOrNull() }
        val master = Mover.opened(kept?.opt("masterKey") as? String).value ?: return all(id)
        val storage = Mover.opened(values["localKey"])
        val choice = rust { oldStorageKey(OldKeys(id, storage.value, storage.wrapped, values["localKeyMk"], null, null, master)) }
        val key = when (choice) {
            is OldStorageKey.Use -> choice.key
            OldStorageKey.New -> rust { newStorageKey(DeviceKeys.random32()) }
            OldStorageKey.NeedsMaster, OldStorageKey.Lost, OldStorageKey.Mismatch -> return all(id)
        }
        source.room(0)
        remove(app)
        val file = store(app)
        // Comments and a new task being written there have no place in what's packed.
        var stays = tables.optLong("drafts")
        val into = rust { MoveIn.open(file.path, key, DeviceKeys.random32(), id) }
        val bad = into.use {
            val bad = source.records(db, total, tables, into::records)
            for (page in meta) stays += rust { into.meta(page) }.unreadable.toLong()
            rust { into.bindLocal(id, master, kept?.optJSONObject("recovery")?.takeIf { kept.optBoolean("recoveryKnown") }?.toString()) }
            if (source.records(db, total, tables, into::checkRecords) != bad) throw OldDataException("changed")
            stays += source.typed(db, into)
            rust { into.finish() }
            bad
        }
        // Most of it doesn't open: that's the wrong key.
        if (bad * 2 > total && !(choice is OldStorageKey.Use && choice.confirmed)) return all(id)
        stays += bad
        step("left-read")
        val packed = pack(file, key, id) { stays++ } ?: return all(id)
        // Nothing the person made, so nothing to ask about: the old app let it go too.
        if (packed.counts.nothingMade && filesInto == null) return stays
        if (tables.has("files")) stays += source.files(db)
        step("left-files")
        if (here == null) {
            source.room(packed.bundle.length * 2L)
            moves.write(pending(packed))
            // Read back as it will be: the old data is only left alone because this is here.
            if (moves.read()?.bundle != packed.bundle) throw IOException("the kept tasks read back differently")
        }
        step("left-kept")
        OldCopy.noteJoined(app, id)
        step("left")
        return stays
    }

    /** With what the person had answered already. */
    private fun pending(p: LocalPacked) = when {
        p.userId != moving -> PendingMove(p.bundle, p.counts, p.userId)
        // (Records it hadn't sent yet are in the account's own old store, and come along there as unsent.)
        filesInto != null -> PendingMove(p.bundle, p.counts, p.userId, join = true, into = filesInto, added = true, arrived = true)
        adding != null -> PendingMove(p.bundle, p.counts, p.userId, join = !move!!.optBoolean("addingNew"), into = adding)
        else -> PendingMove(p.bundle, p.counts, p.userId)
    }

    /**
     * The store's tasks as Start syncing packs them, by a core of its own; null when they can't be (some don't open).
     * [warned]: text the old app hadn't stored couldn't all be put in its place, and this store goes.
     */
    private fun pack(file: File, key: String, id: String, warned: () -> Unit): LocalPacked? {
        val notes = ReminderActions.Notes(System.nanoTime() + PACK_MS * 1_000_000)
        CoreLibrary.load()
        val store = SqliteStore.open(file.absolutePath, key, DeviceKeys.random32())
        val said = AtomicBoolean(false)
        val listener = object : DriverListener by notes {
            override fun onSync(note: SyncNote) {
                if (note is SyncNote.Warn) said.set(true)
                notes.onSync(note)
            }
        }
        val d = Driver(Core.withSeed(DeviceKeys.random32()), store, Http("", ""), listener, null)
        try {
            val session = Session("", "", id, "", local = true)
            if (!ReminderActions.ready(app, d, session, notes, PACK_MS)) throw OldDataException("left-open")
            repeat(PACKS) {
                d.send { AppViewModel.event("account", "packLocal").put("now", System.currentTimeMillis()).put("files", true) }
                val note = notes.await(PACK_MS) { it as? LocalPacked ?: it as? AccountNote.Failed } ?: throw OldDataException("left-pack")
                if (note is LocalPacked) return note.also { if (said.get()) warned() }
                val code = (note as? AccountNote.Failed)?.code
                Log.w(TAG, "a left profile wasn't packed: $code")
                // Its first start still wrote something: once more.
                if (code != "changed") return null
            }
            throw OldDataException("left-changed")
        } finally {
            d.closeAndWait(ClosingStores())
        }
    }

    private fun json(key: String): JSONObject? = (local.opt(key) as? String)?.let { runCatching { JSONObject(it) }.getOrNull() }

    private fun id(me: JSONObject?) = text(me, "id")

    private fun text(o: JSONObject?, key: String) = (o?.opt(key) as? String)?.ifEmpty { null }

    companion object {
        private const val TAG = "EnsydoMove"
        private const val MOVE = "ensydo:move"
        private const val LEFT = "ensydo:local-left"

        /** How long one step of the core may take: a big profile on a slow phone. */
        private const val PACK_MS = 180_000L
        private const val PACKS = 3

        /** Followed by a profile: how often it was tried. */
        private const val TRIES = "left-tries-"

        private fun tries(c: Context, id: String) = File(MoveGate.dir(c), TRIES + Uri.encode(id))

        private fun allTries(c: Context) = MoveGate.dir(c).listFiles().orEmpty().filter { it.name.startsWith(TRIES) }

        /** The move is settled: nothing is tried again. (One that stays does no harm.) */
        fun over(c: Context) = allTries(c).forEach { it.delete() }

        /** What a try kept of [id] goes, should it have got that far. Another's tasks, this app's own, stay. */
        private fun drop(c: Context, id: String) {
            val file = DeviceKeys(c).localMoveFile
            val kept = LocalMoves(file)
            // (One that can't be read isn't what a try before this one wrote: that was read back.)
            if (runCatching { kept.read() }.getOrNull()?.userId == id) {
                kept.delete()
                if (kept.exists()) throw IOException("can't delete the kept tasks")
            }
            OldCopy.unnoteJoined(c, id)
        }

        /** The same for whatever was tried, over a log-in's own store: this app's own waiting tasks may be here too. */
        fun undoTried(c: Context) {
            remove(c)
            for (f in allTries(c)) {
                drop(c, Uri.decode(f.name.removePrefix(TRIES)))
                if (!f.delete()) throw IOException("can't delete a marker")
            }
        }

        /** Tries that ended with the app's process (the phone's memory, or the person closed it). */
        private const val CUT_OFF = 4

        private fun store(c: Context) = File(MoveGate.dir(c), "left.db")

        /** The store it was packed from. */
        fun remove(c: Context) {
            for (end in listOf("", "-wal", "-shm", "-journal")) {
                val f = File(store(c).path + end)
                if (f.exists() && !f.delete()) throw IOException("can't delete ${f.name}")
            }
        }

        /** What a try kept, before the move is settled: the old data has it still. Not its attachments, nor how often it was tried. */
        fun undo(c: Context) {
            remove(c)
            OldCopy.unnoteJoined(c)
            val kept = LocalMoves(DeviceKeys(c).localMoveFile)
            kept.delete()
            if (kept.exists()) throw IOException("can't delete the kept tasks")
        }
    }
}
