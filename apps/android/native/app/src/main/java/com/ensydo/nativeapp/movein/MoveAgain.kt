package com.ensydo.nativeapp.movein

import android.app.Application
import android.content.Context
import android.util.Log
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.watch.WatchLink
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.FreshStore
import uniffi.ensydo_core_uniffi.JoinSeeds
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.MovedBinding
import uniffi.ensydo_core_uniffi.OldKeys
import uniffi.ensydo_core_uniffi.OldStorageKey
import uniffi.ensydo_core_uniffi.oldStorageKey
import uniffi.ensydo_core_uniffi.unbindStore
import uniffi.ensydo_core_uniffi.wayBackOwner

/**
 * A move after one that was through (s0w7UGSM): an undo brought the old app back, people went on in
 * it, and now this app is here again. Both sides may have what the other doesn't. The core joins
 * them into a new store ([MoveIn.again]), beside this app's own, which is only read until then; once
 * the new one is whole and checked (`ready`), it takes its place, and from there it only goes
 * forward: every step looks at which files exist, and can be done again. A try cut short before that
 * starts over from the two sources.
 *
 * Somebody else's data takes nobody's place: this app's own is set aside with its key ([Aside.setAside]), and
 * the old app's comes as at a first move; or, when it's of somebody who was set aside here, that's back first and
 * they're joined. Whatever is in doubt (a key that doesn't open) leaves both as they are and
 * says so. All of it with nobody else having the store open ([MoveGate.settled] is false).
 */
internal class MoveAgain(private val m: Mover) {
    private val app = m.app
    private val keys = m.keys
    private val target = m.target

    /** The joined store, until it's in place. */
    private val file = File(m.dir, AppViewModel.DB)
    private val nextSession = File(m.dir, "next-session")

    /** Whose this app's data is. [session]: null when they're signed out and the store stayed. */
    private class Here(val id: String, val local: Boolean, val server: String, val session: Session?)

    /** One try, inside [Mover.run]'s: it gives failures their names. */
    suspend fun run(typed: String?, anyway: Boolean, progress: (Float) -> Unit): Moved {
        if (MoveGate.readyNote(app) != null) {
            forward()
            // (The old app ran in between: its newer data is still to come.)
            if (MoveGate.settled(app)) return through()
        }
        if (Aside.begin(app).said == Aside.Said.Failed) throw IOException("a store aside isn't in its place")
        asideHere()
        // This app's own doesn't open any more: it goes aside, whole, as at any start.
        if (Aside.lost(app)) Aside.makeRoom(app)
        clean()
        // Before anything of it is read: what the old app writes after this is newer.
        val stamp = MoveGate.stamp(app)
        // Nobody has the store open; and nobody opens it until this is settled.
        m.alone {}
        var dropped: Session? = null
        val ended = m.read { old -> join(old, stamp, typed, anyway, progress) { dropped = it } }
        if (ended is Moved.Done) dropped?.let(::signOut)
        return ended
    }

    /** What else this app kept of who was set aside goes, now or at the next try. */
    private fun asideHere() = AppViewModel.asideHere(app.applicationContext as Application, app.getSharedPreferences("ensydo", 0)) {}

    private fun through() = Moved.Done(MoveGate.unreadable(app), MoveGate.joined(app))

    private fun here(): Here? {
        val session = keys.kept()
        if (session != null) return Here(session.userId, session.local, session.server, session)
        if (!target.exists()) return null
        return keys.wayBack()?.let { text -> rust { wayBackOwner(text) } }?.let { Here(it.userId, it.local, it.server, null) }
    }

    private suspend fun join(old: OldData, stamp: String, typed: String?, anyway: Boolean, progress: (Float) -> Unit, dropped: (Session) -> Unit): Moved {
        val about = old.ask("about") as JSONObject
        val local = about.getJSONObject("local")
        val dbs = about.getJSONArray("dbs")
        val settings = OldSettings(app, local)
        val beside = LeftProfile(app, old, local, m.source(old, local, beside = true), m::step)
        val here = here()
        val known = local.text(Mover.ME) ?: beside.asItself() ?: return nobody(old, dbs, beside, here, stamp)
        val me = runCatching { JSONObject(known) }.getOrNull()
        val id = me?.opt("id") as? String
        if (id.isNullOrEmpty()) return Moved.Locked(Moved.Way.None, Moved.Rest(entries = m.count(old, dbs), apart = true))
        val who = Mover.Who(id, me.optBoolean("local"), local)
        val server = m.server(who)
        m.rest = Moved.Rest(id, who.local, server, other = beside.other(id), apart = true)
        val same = here != null && here.id == id && here.local == who.local && (here.local || MoveGate.sameServer(here.server, server))
        if (here != null && !same && target.exists()) {
            // Somebody else's: only once theirs opens does this app's own go, and nothing of it is lost by that.
            val (shape, theirs) = theirs(old, who)
            if (shape && theirs == null || !Aside.setAside(app)) return doubt(old, id)
            here.session?.takeIf { !it.local }?.let(::signOut)
            m.step("set-aside")
            asideHere()
            m.step("aside")
            return join(old, stamp, typed, anyway, progress, dropped)
        }
        // They were here before, and set aside since for somebody else.
        if (here == null && !target.exists() && !keys.localMoveFile.exists() && Aside.takeBack(app, id, who.local, server)) {
            m.step("back")
            return join(old, stamp, typed, anyway, progress, dropped)
        }
        if (here == null || same && !target.exists()) {
            // Nobody's tasks are here. (Unless nothing says whose they are, or they wait to go into an account.)
            val used = target.exists() && keys.keptKey().let { it == null || m.fresh(it, id) is FreshStore.InUse }
            if (used || keys.localMoveFile.exists()) return doubt(old, id)
            LeftProfile.undoTried(app)
            MoveGate.anew(app)
            m.step("anew")
            return m.move(old, null, typed, anyway, progress)
        }
        if (!same) return doubt(old, id)
        return joined(Join(old, who, server, settings, beside, here.session, stamp), anyway, progress, dropped)
    }

    /** Both stay as they are; how much is over there. */
    private suspend fun doubt(old: OldData, id: String): Moved {
        val shape = old.ask("open", JSONObject().put("db", "ensydo-$id")) as JSONObject?
        m.rest = m.rest.copy(entries = shape?.getJSONObject("tables")?.optLong("records") ?: 0)
        return Moved.Locked(Moved.Way.None, m.rest)
    }

    /**
     * Nobody is signed in to the old app, which was used last: whoever logged out there, of the account
     * that came from there, isn't shown its tasks here either. The store stays, with what it hasn't sent, and
     * opens after its log-in. A profile on this phone only has no log-in, and stays.
     */
    private suspend fun nobody(old: OldData, dbs: JSONArray, beside: LeftProfile, here: Here?, stamp: String): Moved {
        // Tasks, and nothing says whose: that's no log-out.
        if ((0 until dbs.length()).any { m.isAccounts(dbs.getString(it)) && dbs.getString(it) != beside.done() }) {
            return Moved.Locked(Moved.Way.None, Moved.Rest(entries = m.count(old, dbs), apart = true))
        }
        if (here != null && !here.local && MoveGate.owner(app) == here.id) {
            m.alone {
                if (target.exists()) {
                    rust { unbindStore(target.path, keys.keptKey()!!, DeviceKeys.random32()) }
                    // (The one before a join may still be there, and has the same binding.)
                    MoveGate.beforeGone(app)
                }
                m.step("unbound")
                keys.forget()
            }
            here.session?.let(::signOut)
            m.step("signed-out")
            // As when the server refuses a session (AppViewModel.unlocked).
            runCatching { Notices.clear(app) }
            runCatching { QuickAddNotice.refresh(app) }
            runCatching { WatchLink.signedOut(app, ended = true) }
        }
        val waiting = Leftovers(app, old, {}, { _, _, _ -> }).waiting()
        val stays = beside.take(here?.id, alone = here?.local == true, again = false)
        MoveGate.settle(app, waiting, null, null, stays.whose, stays.n, stamp)
        over()
        return through()
    }

    /** What a join is about. */
    private class Join(
        val old: OldData,
        val who: Mover.Who,
        val server: String,
        val settings: OldSettings,
        val beside: LeftProfile,
        val ours: Session?,
        val stamp: String,
    )

    /** The same owner's on both sides, as one. */
    private suspend fun joined(j: Join, anyway: Boolean, progress: (Float) -> Unit, dropped: (Session) -> Unit): Moved {
        val old = j.old
        val who = j.who
        val db = "ensydo-${who.id}"
        val (shape, t) = theirs(old, who)
        if (!shape) {
            // Never opened there: this app's stays as it is.
            val left = Leftovers(app, old, {}, { _, _, _ -> }).waiting() + j.settings.unsent
            val stays = j.beside.take(who.id, who.local, again = false)
            MoveGate.settle(app, left, who.id, null, stays.whose, stays.n, j.stamp, server = j.server)
            over()
            return through()
        }
        val rest = m.rest
        val doubt = Moved.Locked(Moved.Way.None, rest)
        if (t == null) return doubt
        val (tables, meta, values, sealed, copy, kept, master, choice) = t
        val total = rest.entries
        val key = keys.keptKey() ?: throw IOException("the store's key is gone")
        val oldKey = (choice as? OldStorageKey.Use)?.key?.takeIf { it != key }
        // Both stores are there until the new one has its place.
        m.room(target.length() * 2)
        var unreadable = 0L
        var work = 0L
        val into = rust { MoveIn.again(file.path, target.path, key, oldKey, JoinSeeds(DeviceKeys.random32(), DeviceKeys.random32()), who.id, System.currentTimeMillis().toDouble()) }
        val session = into.use {
            for (page in meta) work += rust { into.meta(page) }.unreadable.toLong()
            unreadable += m.records(old, db, total, tables, { progress(it * Mover.WRITTEN) }, into::records)
            m.step("written")
            val binding = if (who.local) {
                if (!rust { into.sameMaster(who.id, master!!) }) return doubt
                rust { into.bindLocal(who.id, master!!, kept?.optJSONObject("recovery")?.takeIf { kept.optBoolean("recoveryKnown") }?.toString()) }
                null
            } else {
                rust { into.bindAgain(who.id, sealed.orEmpty(), copy.orEmpty()) }
            }
            if (m.records(old, db, total, tables, { progress(Mover.WRITTEN + it * Mover.COMPARED) }, into::checkRecords) != unreadable) throw OldDataException("changed")
            if (unreadable * 2 > total && !(choice is OldStorageKey.Use && choice.confirmed) && !anyway) {
                return doubt.copy(rest = rest.copy(entries = unreadable, some = unreadable < total, apart = false))
            }
            val theirs = m.session(who, into)
            val applied = values["nativeApplied"]?.let { into.openText("meta", "nativeApplied", it) }
            work += m.outside(old, who.id, applied?.let(m::names).orEmpty(), into, over = true) { if (tables.has("drafts")) drafts(db, into) else 0 }
            work += j.settings.metas(into) + m.typed(who.values, db, into)
            m.step("leftovers")
            val (leftOut, apart) = rust { into.leftOut() to into.keptApart() }
            rust { into.finish() }
            Log.i(TAG, "joined: $leftOut left out, $apart kept apart")
            session(j.ours, theirs, binding, dropped)
        }
        MoveGate.sync(file)
        MoveGate.syncDir(m.dir)
        m.step("checked")
        unreadable += work
        if (tables.has("files")) unreadable += m.files(old, db, who.local, beside = true) { progress(Mover.WRITTEN + Mover.COMPARED + it * Mover.FILES) }
        m.step("files")
        val stays = j.beside.take(who.id, who.local, again = false)
        j.settings.keep(fill = true)
        if (session != null && session != j.ours) keys.writeSealed(nextSession, session.toJson())
        m.step("next-session")
        // Who signed in there, if this app has no way back of theirs yet, is noted at the app's next unlock.
        MoveGate.readyNow(
            app,
            JSONObject().put("owner", who.id).put("unreadable", unreadable).put("clock", values["clock"]).put("other", stays.whose)
                .put("others", stays.n).put("stamp", j.stamp).put("joined", who.local).put("server", j.server),
        )
        m.step("ready")
        forward()
        progress(1f)
        return through()
    }

    /** What the old app's data of somebody is opened with. */
    private data class Theirs(
        val tables: JSONObject,
        val meta: List<String>,
        val values: Map<String, String?>,
        val sealed: String?,
        val copy: String?,
        val kept: JSONObject?,
        val master: String?,
        val choice: OldStorageKey,
    )

    /** Whether the old app has a database of [who]'s at all, and how it opens; null: it doesn't. [Mover.rest] says how much is in it. */
    private suspend fun theirs(old: OldData, who: Mover.Who): Pair<Boolean, Theirs?> {
        val db = "ensydo-${who.id}"
        val shape = old.ask("open", JSONObject().put("db", db)) as JSONObject? ?: return false to null
        val tables = shape.getJSONObject("tables")
        m.rest = m.rest.copy(entries = tables.optLong("records"))
        // Of a format nothing reads ([Mover.move]).
        if (shape.getInt("version") < 30) return true to null
        val meta = if (tables.has("meta")) m.all(old, db, "meta") else emptyList()
        val values = Mover.values(meta)
        val storage = Mover.opened(values["localKey"])
        val sealed = Mover.opened(values["sealedMasterKey"]).value
        val copy = Mover.opened(values["sessionKeyCopy"]).value
        val kept = values["localKeys"]?.let { runCatching { JSONObject(it) }.getOrNull() }
        val master = Mover.opened(kept?.opt("masterKey") as? String).value
        if (who.local && master == null) return true to null
        val choice = rust { oldStorageKey(OldKeys(who.id, storage.value, storage.wrapped, values["localKeyMk"], sealed, copy, master)) }
        if (choice !is OldStorageKey.Use && choice != OldStorageKey.New) return true to null
        return true to Theirs(tables, meta, values, sealed, copy, kept, master, choice)
    }

    /** Who goes on, of the two: the one used last whose key opens. The other's session has no use any more ([dropped]). */
    private fun session(ours: Session?, theirs: Session?, binding: MovedBinding?, dropped: (Session) -> Unit): Session? {
        val next = (if (binding == MovedBinding.NATIVE) ours ?: theirs else theirs ?: ours) ?: return null
        val other = if (next === ours) theirs else ours
        if (other != null && other.token.isNotEmpty() && other.token != next.token) dropped(other)
        return if (next.email.isEmpty() && other != null) next.copy(email = other.email) else next
    }

    /** The server may forget it now, if it can be reached: nothing waits for that. */
    private fun signOut(s: Session) {
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            runCatching { Http(s.server, s.token).json("POST", "/auth/logout") }
        }
    }

    /** What's `ready` takes its place. Killed anywhere in here, the next start goes on with it. */
    private fun forward() = m.alone {
        val note = MoveGate.readyNote(app)!!
        val before = File(m.dir, MoveGate.BEFORE)
        if (file.exists()) {
            if (target.exists()) {
                val journals = m.withJournals(target).drop(1)
                if (journals.any { !it.name.endsWith("-shm") && it.length() > 0 }) {
                    // Written to since it was read: joined anew, from what's there now.
                    MoveGate.readyOver(app)
                    m.remove(m.withJournals(file))
                    throw IOException("the store changed")
                }
                m.remove(journals)
                // (One from a time before is in this one.)
                m.remove(m.withJournals(before))
                rename(target, before)
                m.step("store-before")
            }
            m.remove(m.withJournals(file).drop(1))
            rename(file, target)
        } else if (!target.exists() || !before.exists()) {
            // Neither here nor in its place (that one's never without what it replaced): joined anew from this app's own.
            if (!target.exists() && before.exists()) rename(before, target)
            MoveGate.readyOver(app)
            throw IOException("the joined store is gone")
        }
        m.step("store")
        if (nextSession.exists()) keys.becomeSession(nextSession)
        m.step("session")
        MoveGate.settle(
            app, note.getLong("unreadable"), note.getString("owner"), note.opt("clock") as? String, note.opt("other") as? String,
            note.getLong("others"), note.getString("stamp"), note.getBoolean("joined"), note.getString("server"),
        )
        m.step("done")
        over()
        MoveGate.readyOver(app)
        m.step("over")
    }

    private fun rename(from: File, to: File) {
        if (!from.renameTo(to)) throw IOException("can't replace ${to.name}")
        MoveGate.syncDir(from.parentFile!!)
        MoveGate.syncDir(to.parentFile!!)
    }

    /** Nothing of a try is there to be taken back any more. */
    private fun over() {
        m.remove(listOf(added(app)))
        LeftProfile.over(app)
    }

    /** What a try cut short before `ready` left: its own files only, by name. Never the store, its key, or the session. */
    private fun clean() {
        m.remove(m.withJournals(file) + nextSession + File(nextSession.path + ".tmp"))
        val names = added(app)
        if (names.exists()) {
            for (name in namesIn(names)) for (folder in listOf(Transfers.localOf(app), Transfers.heldOf(app))) m.remove(listOf(File(folder, name), File(folder, "$name.tmp")))
            m.remove(listOf(names))
        }
        if (MoveGate.kept(app).exists()) Leftovers(app, Mover.NOBODY, {}, { _, _, _ -> }, over = true).clear()
    }

    /** They go on without what the old app has: this app's own stays as it was. What's `ready` already is no longer a try. */
    fun giveUp(rest: Moved.Rest) {
        if (MoveGate.readyNote(app) != null) {
            forward()
            if (MoveGate.settled(app)) return
        }
        clean()
        LeftProfile.undoTried(app)
        MoveGate.settle(app, if (rest.entries > 0) rest.entries else MoveGate.UNKNOWN, rest.owner ?: MoveGate.ANYONE, other = rest.other, others = if (rest.other == null) 0 else MoveGate.UNKNOWN, server = rest.server)
    }

    companion object {
        private const val TAG = "EnsydoMove"

        /** The names of the attachments a try adds: they're this app's once it's through. */
        private fun added(c: Context) = File(MoveGate.dir(c), "added")

        private fun namesIn(f: File) = JSONArray(f.readText()).let { a -> (0 until a.length()).map(a::getString) }

        /** [names] are about to be added. */
        internal fun adds(c: Context, names: List<String>) {
            if (names.isEmpty()) return
            val f = added(c)
            MoveGate.note(f, JSONArray(if (f.exists()) namesIn(f) + names else names).toString())
        }
    }
}
