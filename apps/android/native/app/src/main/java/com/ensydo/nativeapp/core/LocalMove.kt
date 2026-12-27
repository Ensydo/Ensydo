package com.ensydo.nativeapp.core

import android.system.Os
import android.system.OsConstants
import android.util.Log
import androidx.compose.runtime.Immutable
import com.ensydo.shared.Vault
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * The move this phone keeps ([PendingMove]): one file, sealed with the Keystore key as the session
 * is ([DeviceKeys]), never in the clear. It holds the profile's tasks and key, which exist nowhere
 * else until an account has them, so it goes only when they're in (or back), or on an explicit,
 * confirmed Delete. A write is durable before it returns (the file and its directory synced to
 * disk): the store is cleared after it. [seal], [open], [syncFile] and [syncDir] are the phone's;
 * tests pass their own.
 */
class LocalMoves(
    private val file: File,
    private val seal: (String) -> String = Vault::seal,
    private val open: (File) -> String? = Vault::readSealed,
    private val syncFile: (FileOutputStream) -> Unit = { it.fd.sync() },
    private val syncDir: (File) -> Unit = ::syncDirectory,
) {
    /** What a [write] writes before it replaces [file]: never a profile's only copy. */
    private val tmp = File("${file.path}.tmp")

    /**
     * The kept move; null when there's no file. Throws when there is one that can't be read: [Broken]
     * when it never will (its key is gone, or what it holds isn't a move), else (the Keystore
     * failed for now) another exception. Never taken for none.
     */
    fun read(): PendingMove? {
        OffMain.check("LocalMoves.read")
        if (!file.exists()) return null
        val text = open(file) ?: throw Broken("the kept move's key is gone")
        return try {
            PendingMove.parse(text)
        } catch (e: org.json.JSONException) {
            throw Broken("the kept move isn't one")
        }
    }

    /** A kept move that will never read. */
    class Broken(message: String) : IOException(message)

    /** Whether a move is kept, read or not. */
    fun exists(): Boolean {
        OffMain.check("LocalMoves.exists")
        return file.exists()
    }

    /** Writes [move] sealed and on disk for good (a power cut after this keeps it), or throws (never in the clear). */
    fun write(move: PendingMove) {
        OffMain.check("LocalMoves.write")
        val dir = file.parentFile ?: throw IOException("no directory")
        dir.mkdirs()
        val sealed = seal(move.toJson())
        try {
            FileOutputStream(tmp).use { out ->
                out.write(sealed.toByteArray())
                out.flush()
                syncFile(out)
            }
            if (!tmp.renameTo(file)) throw IOException("can't replace ${file.name}")
        } finally {
            // One that failed leaves nothing of the profile behind.
            tmp.delete()
        }
        // The rename itself, on disk.
        syncDir(dir)
    }

    /** The move goes, and what a [write] cut short (the app killed) left of one. */
    fun delete() {
        OffMain.check("LocalMoves.delete")
        file.delete()
        tmp.delete()
    }

    companion object {
        /** fsync of a directory: its entries (a rename into it) on disk. */
        fun syncDirectory(dir: File) {
            try {
                FileChannel.open(dir.toPath(), StandardOpenOption.READ).use { it.force(true) }
            } catch (e: IOException) {
                val fd = Os.open(dir.path, OsConstants.O_RDONLY, 0)
                try {
                    Os.fsync(fd)
                } finally {
                    Os.close(fd)
                }
            }
        }
    }
}

/**
 * The question after a log-in while a profile's tasks wait (`sync.local-tasks-choice`, the web's
 * LocalTasksScreen): add them, keep using this phone only, or delete them. [retry]: they're on
 * their way into the account (an Add, or a new account's move) and it failed: Try again first.
 * [error]: the core's code of the last try.
 */
@Immutable
data class LocalTasksAsk(
    val counts: LocalCounts,
    val busy: Boolean = false,
    val error: String? = null,
    val retry: Boolean = false,
    /** Some of them went into this account already (an earlier Add): adding again doesn't copy those, and keeping leaves them there. */
    val partly: Boolean = false,
) {
    /**
     * An Add that failed only for the network: Try again or Not now ([LocalMove.notNow]), which
     * leaves the question and lets the app add them on its own once it's online. Keep and Delete
     * are for failures that aren't the network's.
     */
    val offline: Boolean get() = retry && !busy && error?.let(::offlineOnly) == true
}

/** An Add that failed only for the network: once online, it goes in as it is. */
internal fun offlineOnly(code: String) = code == "unreachable" || code == "offline"

/**
 * An Add whose sync got through, with the account not all here yet (`not_pulled`): asked, not
 * tried again at each sync as if offline, and said as what it is.
 */
internal const val NOT_PULLED = "not_pulled"

/**
 * Start syncing for a profile on this device only (`sync.start`) and what follows the log-in
 * (`sync.local-tasks-choice`), as the web's LocalMode: the core packs the profile
 * (`packLocal`), the bundle is kept sealed and durable ([LocalMoves]) and read back, and only then
 * does the core clear the store (`leaveLocal`, which checks that every record is as packed and
 * nothing runs on the engine: else the store stays, and it packs or tries again). After the log-in
 * the tasks go into the account (`addLocal`: a new account's at once, a signed-in one's once
 * asked, and asked again for another account than the one answered for), or back into the profile
 * (`restoreLocal`). The store's key is never bound to an account over the profile's: the core
 * refuses that. A start that finds the profile's own session with its move kept (a move cut short
 * by a crash, before or after the clear) goes back to it the same way ([resumes]), so its own
 * Inbox comes back before one could be made. The app's side of each step is [Host]'s.
 */
class LocalMove(
    private val scope: CoroutineScope,
    private val moves: LocalMoves,
    private val host: Host,
    /** Where the file is read and written, one thing at a time: never the main thread. */
    private val io: CoroutineContext = Dispatchers.IO.limitedParallelism(1),
    /** How long `leaveLocal` waits before it tries again after a call that still ran on the engine. */
    private val retryAfter: Long = 250,
    /** The time (ms), for the wait between quiet Adds that failed for the network ([synced]). */
    private val clock: () -> Long = System::currentTimeMillis,
) {
    interface Host {
        /** Sends [event] on the open core as this move's account flow (after one that runs); false: no core. */
        fun run(event: (Long) -> JSONObject): Boolean

        /**
         * Photos or scans taken here and not attached yet (a local profile's uploads fail): only
         * in the app's taken files, which the leave deletes and the bundle can't carry. True when
         * it can't tell.
         */
        suspend fun unsentFiles(): Boolean

        /** A backup is still going into the profile, its attachments last, one after the other: the rest would be lost with its core. */
        fun restoringFiles(): Boolean

        /** The ids of the profile's attachments stored on this phone (sealed, their only copies until the account has them); throws when it can't tell. */
        suspend fun storedFiles(): List<String>

        /** Uploads what the account's server lacks of [files]; how many it still lacks then, null when it couldn't be done or told now. */
        suspend fun sendFiles(files: List<String>): Int?

        /** The account's server has all of [files]: the stored copies are its cached ones now. */
        suspend fun filesSent(files: List<String>)

        /** The kept tasks were deleted: their stored attachments go with them (never those of a profile that's here). */
        suspend fun deleteFiles()

        /** [n] attachments are still on their way into the account: said quietly; 0: none. */
        fun filesWaiting(n: Int)

        /** The profile left the store (or the account was signed out of): the core goes, and the session file is gone once this returns. */
        suspend fun left()

        /** A new core over the cleared store; false when it can't start. */
        suspend fun reopen(): Boolean

        /** The profile's key is kept again: its session is kept and its engine opens, [first] sent before its Inbox is made. */
        suspend fun openLocal(userId: String, first: JSONObject): Boolean

        /** What the question shows; null: none. */
        fun ask(ask: LocalTasksAsk?)

        /** A step that couldn't run, with the code the app shows. */
        fun failed(code: String)

        /**
         * The profile didn't come back ([restore]): [kept] its kept tasks are said, with their
         * Delete (the word typed; [broken]: they never will; [bound]: not into this store, which
         * holds another's key); else only that it didn't work, and Get started tries again.
         */
        fun notBack(kept: Boolean, broken: Boolean, bound: Boolean)

        /**
         * [on]: the profile is packed and leaves the store (until it has, or stays): nothing may
         * write to it meanwhile, or the write would be lost with the store. The app shows that
         * its tasks are moving and refuses new writes.
         */
        fun moving(on: Boolean)

        /** The profile's own records are in (or couldn't be): its Inbox is made now if it has none. */
        fun ownAdded()

        /**
         * [counts]: the tasks go into the account on their own once it's online (an Add answered
         * for it failed only for the network, with no question on screen): said quietly, never
         * over the app. null: nothing waits.
         */
        fun waiting(counts: LocalCounts?)
    }

    private enum class Step { Pack, Leave, SignOut, Restore, AddOwn, Add, Check }

    private var step: Step? = null
        set(value) {
            field = value
            if (ending == 0) tellMoving()
        }

    /** What [Host.moving] was told last. */
    private var told = false

    /** [done] runs: the step it ends and the one it starts are told as one. */
    private var ending = 0

    private fun tellMoving() {
        val now = step == Step.Pack || step == Step.Leave
        if (now != told) {
            told = now
            host.moving(now)
        }
    }

    /**
     * The last Add into [account] failed only for the network: a sync that gets through tries it
     * again ([synced]), at [nextTry] at the earliest, each wait twice the last ([backoff]).
     */
    private var offline = false
    private var nextTry = 0L
    private var backoff = 0L

    /** The profile's attachments are going up ([sendFiles]): once at a time. */
    private var sending = false

    /** When the next try to send them may start, after one that left some ([synced]), and the last wait after one that couldn't be done. */
    private var nextFiles = 0L
    private var filesWait = 0L

    /** What [Host.waiting] was told last (told each time: the app's state may have been reset meanwhile). */
    private var noted: LocalCounts? = null
        set(value) {
            field = value
            host.waiting(value)
        }

    /** Tries of this Start syncing's pack and leave ([MAX_TRIES]). */
    private var tries = 0

    /** The account signed in to that the question is about. */
    private var account: String? = null

    /** The move this phone keeps, once [load]ed. */
    var pending: PendingMove? = null
        private set

    /** A step runs: Delete everything waits for it to end. */
    val busy: Boolean get() = step != null

    /** The profile is being packed or leaves its store ([Host.moving] was told so). */
    val leaving: Boolean get() = told

    /**
     * A move is kept but its file didn't open ([load]): it may hold a profile's only copy, so
     * nothing may start that could write over it (Start syncing, a new profile, a local start)
     * until a [load] again reads it.
     */
    var unreadable: Boolean = false
        private set

    /** [unreadable], and for good ([LocalMoves.Broken]): only an explicit Delete ([discard]) clears it. */
    var broken: Boolean = false
        private set

    private var ask: LocalTasksAsk? = null
        set(value) {
            field = value
            host.ask(value)
        }

    /** Reads the kept move on [io], where it's written, before the first start. */
    suspend fun load() {
        if (step != null) return
        val read = withContext(io) { runCatching { moves.read() } }.onFailure { Log.w(TAG, "the kept move couldn't be read: ${it::class.simpleName}") }
        // A step started while it read: that one's is the move now.
        if (step != null) return
        pending = read.getOrNull()
        unreadable = read.isFailure
        broken = read.exceptionOrNull() is LocalMoves.Broken
    }

    /**
     * The kept tasks deleted, once the word was typed: a move that can't be read, or whose tasks
     * can't be added back ([PERMANENT]). Then nothing holds the profile back (its Inbox is made, [Host.ownAdded]).
     */
    suspend fun discard() {
        if (step != null) return
        pending = null
        ask = null
        quiet()
        withContext(io) { runCatching { moves.delete() } }
        host.deleteFiles()
        unreadable = false
        broken = false
    }

    /** Nothing waits for the network any more. */
    private fun quiet() {
        offline = false
        backoff = 0
        nextTry = 0
        noted = null
    }

    /**
     * An account's store was cleared (a log-out, forced or not): what an Add wrote there and
     * hadn't pushed may be gone, so a move marked added is added again, never just checked.
     */
    fun storeCleared() {
        // Not durable here (the store is gone already): what reads the mark after it doesn't
        // trust it either ([restore] unmarks it on disk first; a check finds the store `not_here`).
        // One whose records are all on the server lost nothing: only its attachments go on.
        val p = pending?.takeIf { it.added && !it.arrived } ?: return
        val again = p.again()
        pending = again
        scope.launch(io) { runCatching { moves.write(again) }.onFailure { Log.w(TAG, "the move couldn't be marked to add again") } }
    }

    /** The kept [session] is the profile whose move is kept: the start goes back to it with [restore], not as a new profile. */
    fun resumes(session: Session): Boolean = session.local && pending?.let { it.userId == session.userId && !it.added } == true

    /** Delete everything deleted the profile and the kept move with it (DeviceKeys.deleteLocal). */
    fun dropped() {
        if (step != null) return
        pending = null
        ask = null
        quiet()
        unreadable = false
        broken = false
    }

    /** The invitation this Start syncing is for ([startSyncing]), kept with the move once packed. */
    private var invite: MoveInvite? = null

    /** The kept move's invitation put aside (dropped): a restart doesn't open it again. False when it couldn't be written (it stays). */
    // @feature:account.app-handoff
    suspend fun forgetInvite(): Boolean = keepInvite(null)

    /**
     * [invite] opened while this move's tasks wait for an account (another invitation than the one
     * kept, as the web keeps the last one's token): it's the one a restart opens. Only for a move no
     * account took yet; false when it couldn't be written (the kept one stays).
     */
    // @feature:account.app-handoff
    suspend fun keepInvite(invite: MoveInvite?): Boolean {
        val p = pending ?: return true
        if (p.invite == invite || p.added || p.join != null) return true
        if (step != null) return false
        val kept = p.withInvite(invite)
        if (withContext(io) { runCatching { moves.write(kept) } }.isFailure) {
            Log.w(TAG, "the move's invitation couldn't be kept")
            return false
        }
        // (A step that started meanwhile wrote its own.)
        if (pending === p) pending = kept
        return true
    }

    /** Start syncing, tapped in the profile's account sheet; [invite]: for an invitation opened over the profile. */
    // @feature:sync.start
    fun startSyncing(invite: MoveInvite? = null) {
        if (step != null) return
        this.invite = invite
        // A kept copy of this profile's that some of couldn't be opened, or one that can't be
        // read: never written over (Delete everything takes the first).
        if (pending != null || unreadable) return host.failed(if (unreadable) "device" else "kept")
        if (host.restoringFiles()) return host.failed("restoring")
        tries = 0
        pack()
    }

    private fun pack() {
        step = Step.Pack
        // Its attachments stay where they are stored, and go up once the records are in ([sendFiles]).
        if (!host.run { at -> event("packLocal", at).put("files", true) }) step = null
    }

    /**
     * The profile comes back as it was (Get started again, Keep using this phone only once signed
     * out, or a start that [resumes]). A move marked added (into an account, whose store a
     * log-out cleared since: [storeCleared]'s mark may not have reached the disk) is kept unmarked
     * on disk first: its own records go in again, and until that Add's end marks it ([markAdded]) or
     * forgets it, a start that's cut short meanwhile [resumes] it, never a new Inbox over them.
     */
    fun restore() {
        val p = pending ?: return
        if (step != null) return
        step = Step.Restore
        scope.launch {
            val back = if (p.added) p.again() else p
            if (back !== p && runCatching { withContext(io) { moves.write(back) } }.isFailure) {
                Log.w(TAG, "the move couldn't be marked to add again")
                step = null
                host.notBack(kept = false, broken = false, bound = false)
                return@launch
            }
            pending = back
            if (!host.reopen() || !host.run { at -> event("restoreLocal", at).put("bundle", back.bundle).putOpt("moved", back.moved) }) {
                step = null
                host.notBack(kept = false, broken = false, bound = false)
            }
        }
    }

    /** Add them to my account (or Try again). */
    // @feature:sync.local-tasks-choice
    fun add() {
        val p = pending ?: return
        val into = account ?: return
        if (step != null) return
        step = Step.Add
        ask = ask?.copy(busy = true, error = null)
        scope.launch {
            // Asked again after an Add that left some out: all of it once more. What was answered for
            // another account (`join` false: a new one) doesn't count in this one.
            val answered = if (p.join != null && p.into == into) (if (p.added) p.again() else p) else p.answered(join = p.join?.takeIf { p.into == into } ?: true, into = into)
            if (runCatching { withContext(io) { moves.write(answered) } }.isFailure) {
                step = null
                addFailed("device")
                return@launch
            }
            pending = answered
            send(answered)
        }
    }

    /** Keep using this phone only: the account is signed out of (its store cleared), and the profile comes back. */
    // @feature:sync.local-tasks-choice
    fun keep() {
        val p = pending ?: return
        if (step != null) return
        step = Step.SignOut
        ask = ask?.copy(busy = true, error = null)
        quiet()
        scope.launch {
            // Not answered for this account any more: a log-in again asks, it never adds quietly.
            // What an Add already put there stays known (the account, its lists' ids): a sign-out
            // that's refused, or an Add into it later, merges instead of copying.
            val kept = p.unanswered()
            if (runCatching { withContext(io) { moves.write(kept) } }.isFailure) {
                step = null
                ask = ask?.copy(busy = false, error = "device")
                return@launch
            }
            pending = kept
            if (!host.run { at -> event("signOut", at).put("force", false) }) {
                step = null
                ask = ask?.copy(busy = false)
            }
        }
    }

    /** Delete them from this phone, once the word was typed: the kept tasks go for good. */
    // @feature:sync.local-tasks-choice
    fun delete() {
        if (step != null) return
        pending = null
        ask = null
        quiet()
        scope.launch {
            withContext(io) { runCatching { moves.delete() } }
            host.deleteFiles()
        }
    }

    /**
     * Not now (or Back), on a question after an Add that failed only for the network
     * ([LocalTasksAsk.offline]): the question goes, the move stays answered for this account and
     * kept, and the app adds the tasks on its own once it's online ([synced], and each start),
     * saying so quietly meanwhile ([Host.waiting]). Nobody is signed out.
     */
    // @feature:sync.local-tasks-choice
    fun notNow() {
        val a = ask ?: return
        if (step != null || !a.offline) return
        val p = pending ?: return
        ask = null
        noted = p.counts
    }

    /**
     * An engine opened as [session] (a log-in, a cold start's unlock): a new account takes the
     * tasks at once ([newAccount]) unless they were answered for another one, a move already
     * answered for this account goes on, and any other account asks (one answered for another
     * account too: it may never have reached it).
     */
    fun opened(session: Session, newAccount: Boolean) {
        if (step != null) return
        // A question of an account logged out of meanwhile isn't this one's.
        ask = null
        quiet()
        val p = pending ?: return
        // A profile's own start goes back by [resumes] (restore, then its own Add), never from here.
        if (session.local) return
        account = session.userId
        when {
            newAccount && (p.into == null || p.into == session.userId) -> {
                pending = p.answered(join = false, into = session.userId)
                add()
            }
            // All of it is on the server: only its attachments still go up, with nothing asked.
            p.arrived && p.into == session.userId -> {
                nextFiles = 0
                filesWait = 0
                scope.launch { sendFiles() }
            }
            // Added already, all of it: only whether the server has it now, not the whole bundle again.
            p.added && p.into == session.userId && p.skipped == 0L -> check(p)
            // Some of it couldn't be added: asked (Try again, or Keep or Delete it).
            p.added && p.into == session.userId -> ask = LocalTasksAsk(p.counts, error = "skipped", retry = true, partly = true)
            // Quietly: a failure leaves the tasks kept for the next start, and the app as it is.
            p.join != null && p.into == session.userId -> add()
            p.counts.nothingMade -> delete()
            else -> ask = LocalTasksAsk(p.counts, partly = p.partlyIn(session.userId))
        }
    }

    private fun check(p: PendingMove) {
        step = Step.Check
        if (!host.run { at -> event("checkLocal", at).put("from", p.userId) }) step = null
    }

    /** A step queued for the core went with it (the core closed first): nothing runs any more. */
    fun dropped(queued: Boolean) {
        if (queued) {
            step = null
            ask = ask?.copy(busy = false)
        }
    }

    /** This move's account flow ended (the [Host.run] it sent). */
    fun done(note: AccountNote) {
        ending++
        try {
            end(note)
        } finally {
            ending--
            tellMoving()
        }
    }

    private fun end(note: AccountNote) {
        val s = step
        step = null
        when (s) {
            Step.Pack -> packed(note)
            Step.Leave -> leaveDone(note)
            Step.SignOut -> if (note is AccountNote.SignedOut) {
                ask = null
                step = Step.SignOut
                scope.launch {
                    // The account's session file is gone before the profile's is written.
                    try {
                        host.left()
                    } finally {
                        step = null
                    }
                    restore()
                }
            } else {
                ask = ask?.copy(busy = false, error = code(note))
            }
            Step.Restore -> if (note is LocalRestored) {
                step = Step.AddOwn
                scope.launch {
                    if (!host.openLocal(note.userId, event("addLocal", 0).put("bundle", pending?.bundle))) step = null
                }
            } else {
                // Said on the start screen: the kept tasks with their Delete when the bundle can't
                // come back here (or not now: the store is another's), else that it didn't work.
                Log.w(TAG, "the profile didn't come back: $note")
                val code = code(note)
                host.notBack(kept = code in NOT_BACK, broken = code in PERMANENT, bound = code == "bound")
            }
            Step.AddOwn -> when {
                note is LocalAdded -> {
                    // Some of it didn't open: the bundle stays, the only copy of what was left out,
                    // added (not again at each start).
                    if (note.synced) forget() else markAdded(note)
                    // Only now that its own are in: one made before would be a second Inbox.
                    host.ownAdded()
                }
                else -> {
                    // None of it in: no Inbox (the next start goes back again, [resumes]); one that
                    // never will is said, and its Delete ([discard]) makes the Inbox.
                    Log.w(TAG, "the profile's tasks didn't come back: $note")
                    host.failed(if (code(note) in PERMANENT) "broken" else "back")
                }
            }
            Step.Check -> when {
                note is LocalAdded && note.synced -> arrived(note)
                // Some of it is no longer in the account: asked, the tasks are kept here.
                note is LocalAdded && note.skipped > 0 -> {
                    markAdded(note)
                    ask = pending?.let { LocalTasksAsk(it.counts, error = "skipped", retry = true, partly = true) }
                }
                // The store hasn't this Add (cleared since): added again, with the lists' ids kept.
                code(note) == "not_here" -> add()
                else -> Unit
            }
            Step.Add -> when {
                note is LocalAdded && note.synced -> {
                    ask = null
                    quiet()
                    arrived(note)
                }
                // In, but not all on the server yet (or some left out): the bundle stays, with the
                // lists' ids in the account, and the next start adds it again.
                note is LocalAdded -> {
                    ask = null
                    quiet()
                    markAdded(note)
                }
                else -> addFailed(code(note))
            }
            null -> Log.w(TAG, "local move: an end with no step ($note)")
        }
    }

    /**
     * An Add that failed. Only for the network: with no question on screen (a quiet Add: a new
     * account's, or one answered for this account before), none is shown, the app says quietly
     * that the tasks go in once it's online ([Host.waiting]) and a sync that gets through tries
     * again ([synced]); on the question (Try again), it says so, with Not now. For any other
     * reason it's asked, Try again first, with Keep and Delete, never left failing unseen: only
     * an Add whose core went ([dropped]) isn't.
     */
    private fun addFailed(code: String) {
        val p = pending
        offline = offlineOnly(code)
        if (offline) {
            nextTry = clock() + backoff
            backoff = (backoff * 2).coerceIn(FIRST_WAIT, LONGEST_WAIT)
        } else {
            backoff = 0
            nextTry = 0
        }
        val shown = ask
        ask = when {
            shown != null -> shown.copy(busy = false, retry = true, error = code)
            offline || code == "not_open" || p == null -> null
            else -> LocalTasksAsk(p.counts, retry = true, error = code, partly = p.partlyIn(account))
        }
        noted = if (offline && ask == null) p?.counts else null
    }

    /**
     * A sync got through (the app is online): an Add into this account that failed only for the
     * network goes again on its own, as Try again would, once its wait ([nextTry]) is over, on the
     * question or not. Not one that failed otherwise: that one asks.
     */
    fun synced() {
        if (pending?.arrived == true) {
            if (step == null && clock() >= nextFiles) scope.launch { sendFiles() }
            return
        }
        if (step != null || !offline || ask?.busy == true) return
        // Not under a question that offers Keep and Delete (an Add whose core went, [dropped]):
        // an Add started now would drop the answer being given (the word typed for Delete).
        if (ask?.let { !it.offline } == true) return
        if (pending == null || account == null || clock() < nextTry) return
        add()
    }

    private fun packed(note: AccountNote) {
        if (note !is LocalPacked) {
            // Written to while it packed: once more.
            if (code(note) == "changed" && ++tries < MAX_TRIES) return pack()
            Log.w(TAG, "the profile couldn't be packed: $note")
            host.failed(code(note))
            return
        }
        step = Step.Leave
        scope.launch {
            // Photos or scans not attached yet would be lost with the store (the bundle can't
            // carry them): it stays as it is until they're attached or discarded. Looked at once
            // packed, while the moving screen takes every tap (no new one is taken meanwhile).
            if (host.unsentFiles()) {
                step = null
                return@launch host.failed("photos")
            }
            // A file there that this move didn't read is another's: never written over or deleted.
            if (pending != null || withContext(io) { runCatching { moves.exists() }.getOrDefault(true) }) {
                Log.w(TAG, "a move is kept already")
                step = null
                unreadable = pending == null
                host.failed("device")
                return@launch
            }
            // Read back as kept: the store is cleared only for a bundle that's on disk.
            val kept = runCatching {
                withContext(io) {
                    moves.write(PendingMove(note.bundle, note.counts, note.userId, invite = invite))
                    moves.read()
                }
            }.getOrNull()
            if (kept == null) {
                Log.w(TAG, "the bundle couldn't be kept")
                step = null
                // This move's own (none was there before it).
                withContext(io) { runCatching { moves.delete() } }
                host.failed("device")
                return@launch
            }
            pending = kept
            leave(kept)
        }
    }

    private fun leave(kept: PendingMove) {
        step = Step.Leave
        if (!host.run { at -> event("leaveLocal", at).put("bundle", kept.bundle) }) {
            step = null
            dropCopy { host.failed("failed") }
        }
    }

    private fun leaveDone(note: AccountNote) {
        if (note is AccountNote.SignedOut) {
            // Still moving until the core is gone: a write now would go into the cleared store.
            step = Step.Leave
            scope.launch {
                try {
                    host.left()
                } finally {
                    step = null
                }
            }
            return
        }
        // The store keeps everything (the core cleared nothing): the copy goes.
        val code = code(note)
        val again = ++tries < MAX_TRIES
        when {
            // A call still ran on the engine: the same bundle, a moment later.
            code == "busy" && again -> {
                val kept = pending ?: return
                step = Step.Leave
                scope.launch {
                    delay(retryAfter)
                    leave(kept)
                }
            }
            // Written to since the pack: packed again.
            code == "changed" && again -> dropCopy(::pack)
            else -> {
                Log.w(TAG, "the profile didn't leave: $note")
                dropCopy { host.failed(code) }
            }
        }
    }

    /** The bundle of a leave that didn't happen goes (the store holds it all), then [then]. */
    private fun dropCopy(then: () -> Unit) {
        pending = null
        // Busy until it's gone: nothing else starts on the file meanwhile.
        step = Step.Leave
        scope.launch {
            withContext(io) { runCatching { moves.delete() } }
            step = null
            then()
        }
    }

    private fun send(p: PendingMove) {
        val e = { at: Long ->
            event("addLocal", at).put("bundle", p.bundle).put("join", p.join == true).apply { if (p.moved != null) put("moved", p.moved) }
        }
        if (!host.run(e)) {
            step = null
            ask = ask?.copy(busy = false)
        }
    }

    /** In as far as it goes: kept with what it gave back, and not added again on its own. */
    private fun markAdded(note: LocalAdded) {
        val kept = pending?.added(note.moved, note.skipped) ?: return
        pending = kept
        scope.launch(io) { runCatching { moves.write(kept) }.onFailure { Log.w(TAG, "the move couldn't be marked added") } }
    }

    /** The account's server has every record: the bundle goes once it has the attachments too. */
    private fun arrived(note: LocalAdded) {
        pending = pending?.arrived(note.moved) ?: return
        nextFiles = 0
        filesWait = 0
        scope.launch { sendFiles() }
    }

    /**
     * The profile's attachments go up into the account, in the background (the app is used
     * meanwhile): the kept move and their stored copies, the only ones, go only once the server
     * says it has every one of them. What's left is said quietly and tried again after a sync
     * ([synced]) and at the next start.
     * A step that started meanwhile (the profile coming back, [restore]) has the move: nothing goes.
     */
    // @feature:sync.start
    private suspend fun sendFiles() {
        val p = pending?.takeIf { it.arrived && it.into == account } ?: return
        if (sending || step != null) return
        sending = true
        try {
            val files = runCatching { host.storedFiles() }.getOrNull() ?: return later(null)
            if (files.isNotEmpty()) {
                // Not written: the next start checks the records once more, nothing is lost.
                withContext(io) { runCatching { moves.write(p) } }.onFailure { Log.w(TAG, "the move couldn't be marked arrived") }
                if (pending !== p || step != null) return
                host.filesWaiting(files.size)
                val left = host.sendFiles(files)
                if (pending !== p || step != null) return
                if (left != 0) {
                    if (left != null) host.filesWaiting(left)
                    return later(left)
                }
            }
            // The kept move first: a profile never comes back from it without its files.
            pending = null
            quiet()
            withContext(io) { runCatching { moves.delete() } }
            if (files.isNotEmpty()) host.filesSent(files)
            host.filesWaiting(0)
        } finally {
            sending = false
        }
    }

    /** The attachments' next try: soon when this one couldn't be done, later when the server refused some ([left]). */
    private fun later(left: Int?) {
        filesWait = if (left == null) (filesWait * 2).coerceIn(FIRST_WAIT, FILES_WAIT) else FILES_WAIT
        nextFiles = clock() + filesWait
    }

    private fun forget() {
        pending = null
        quiet()
        scope.launch(io) { runCatching { moves.delete() } }
    }

    private fun code(note: AccountNote) = (note as? AccountNote.Failed)?.code ?: "failed"

    private fun event(name: String, at: Long): JSONObject = JSONObject().put("feature", "account").put("event", name).put("now", at)

    private companion object {
        const val TAG = "LocalMove"

        /** Packs and leaves a Start syncing tries before it gives up (the store stays as it is). */
        const val MAX_TRIES = 5

        /** What a bundle fails with whenever it's added: trying again changes nothing. */
        val PERMANENT = setOf("bad_bundle", "bad_key")

        /** What a Restore fails with that says the kept tasks (with their Delete): the bundle, or a store that's another's. */
        val NOT_BACK = PERMANENT + "bound"

        /** The wait after an Add's first failure for the network before a sync tries it again, then twice as long each time ([synced]). */
        const val FIRST_WAIT = 15_000L

        /** The wait before attachments the server didn't take are tried again (the web's `MOVE_FILES_RETRY_MS`). */
        const val FILES_WAIT = 10 * 60_000L

        /** The longest of those waits. */
        const val LONGEST_WAIT = 15 * 60_000L
    }
}
