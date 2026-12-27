package com.ensydo.nativeapp.capture

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import com.ensydo.nativeapp.AddEnds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Shares from another app saved as tasks (the web's `saveShared`): once the app is unlocked and
 * has its Inbox ([ready]), the core's `add` feature makes an Inbox task of each ([send]: its
 * `shared` event, which words the title and description, crates/ensydo-core/src/features/shared.rs);
 * its files attach to it through the attach path ([attach]), and its card opens ([open]), as the
 * web opens the new task. One at a time, in the order shared. Main thread, but for reading the
 * files' names. One that can't be saved soon is [kept] on the device, and goes on at the next
 * start when Android ends the app first ([resume]).
 */
// @feature:capture.share-target
class ShareTarget(
    private val scope: CoroutineScope,
    private val resolver: ContentResolver,
    private val ready: suspend () -> Unit,
    private val addEnds: AddEnds,
    private val send: (() -> JSONObject) -> Boolean,
    private val attach: (task: String, files: List<Uri>, now: Long) -> Unit,
    private val open: suspend (task: String) -> Unit,
    /** Where a share waits that can't be saved yet; null: in memory only. */
    private val kept: KeptShares? = null,
    /** Who is signed in, by an account's id, once the app knows; null: nobody, or a profile on this device only. */
    private val account: suspend () -> String? = { null },
    /** Whether nothing was ever sealed on this phone ([KeptShares.keep]); off the main thread. */
    private val first: () -> Boolean = { false },
    /** Attaches a kept share's files, ours to give away, unless they're `gone` with a log-out; then calls `done`. */
    private val attachKept: (task: String, files: List<KeptShares.KeptFile>, now: Long, gone: () -> Boolean, done: () -> Unit) -> Unit = { _, _, _, _, _ -> },
) {
    private val turns = Mutex()
    private val unsaved = MutableStateFlow(0)
    private val loose = MutableStateFlow(0)

    /** The shares this run sees to already ([resume] leaves them). Main thread. */
    private val taken = mutableSetOf<String>()

    /** How many shares aren't saved yet ([com.ensydo.nativeapp.ui.ShareWaiting] says so). */
    val waiting: StateFlow<Int> = unsaved.asStateFlow()

    /** How many of them are only in memory, so gone if Android ends the app. */
    val unkept: StateFlow<Int> = loose.asStateFlow()

    /** Saves [s], kept on the device meanwhile when that takes longer than a moment. */
    fun take(s: SharedIn) {
        val id = UUID.randomUUID().toString()
        val outs = kept?.outs ?: 0
        kept?.begin(id)
        taken += id
        var atRisk = true
        unsaved.update { it + 1 }
        loose.update { it + 1 }
        fun safe() {
            if (atRisk) loose.update { it - 1 }
            atRisk = false
        }
        // Whose it is, kept or not.
        val whose = scope.async(start = CoroutineStart.LAZY) { account() }
        // On its own beside its turn: one waiting before it doesn't hold this up, and a copy that hangs holds up nobody.
        val keeping = scope.async {
            val soon = withTimeoutOrNull(SOON_MS) { ready(); true } == true
            val user = whose.await()
            if (soon) null else keep(id, user, s)?.also { safe() }
        }
        scope.launch {
            save(id, s, outs, { whose.await() }) {
                // It can be saved now, and its files still be read from the other app: no waiting for our copies.
                val without = !keeping.isCompleted && withContext(Dispatchers.IO) { kept?.giveUp(id) != false }
                if (without) null else keeping.await()
            }
        }.invokeOnCompletion {
            safe()
            unsaved.update { it - 1 }
        }
    }

    /** What is kept and not seen to yet is saved now, as if it had just been shared: an earlier run's, or another account's until now. */
    fun resume() {
        val kept = kept ?: return
        scope.launch {
            val outs = kept.outs
            val found = withContext(Dispatchers.IO) { kept.load() }
            found.filter { it.id !in taken }.forEach { k ->
                taken += k.id
                unsaved.update { it + 1 }
                scope.launch { save(k.id, SharedIn(k.title, k.text, emptyList(), k.at), outs, { k.user }, { withContext(Dispatchers.IO) { kept.has(k.id) } }) { k } }.invokeOnCompletion { unsaved.update { it - 1 } }
            }
        }
    }

    private suspend fun keep(id: String, user: String?, s: SharedIn): KeptShares.Kept? {
        val kept = kept ?: return null
        // Not cut off with the screen: the app may be going.
        return withContext(Dispatchers.IO + NonCancellable) {
            kept.keep(id, user, s.title, s.text, s.at, s.files.map { u -> KeptShares.Incoming(nameOf(u), runCatching { resolver.getType(u) }.getOrNull()) { resolver.openInputStream(u) } }, first)
        }
    }

    private suspend fun save(id: String, s: SharedIn, outs: Int, whose: suspend () -> String?, here: suspend () -> Boolean = { true }, keeping: suspend () -> KeptShares.Kept?) = turns.withLock {
        ready()
        // Set aside meanwhile with the profile it was shared to: it comes back with that.
        if (!here()) {
            taken -= id
            return@withLock
        }
        val user = whose()
        val k = keeping()
        // From before a log-out: gone.
        val gone = { kept != null && kept.outs != outs }
        if (gone()) return@withLock
        // Another account's stays kept for its own log-in ([resume]).
        if (user != null && user != account()) {
            taken -= id
            return@withLock
        }
        val names = k?.files?.map { it.name } ?: withContext(Dispatchers.IO) { s.files.map(::nameOf) }
        // Asking the other app for the names can take long.
        if (gone()) return@withLock
        val task = add(s, names, id) ?: return@withLock
        if (k != null) attachKept(task, k.files, k.at, gone) { kept?.done(k.id) } else if (s.files.isNotEmpty()) attach(task, s.files, s.at)
        open(task)
    }

    /**
     * Saves [s], the files of a new task's card that went without it: they attach as [files] does it (a photo the app
     * took itself goes its own way: [com.ensydo.nativeapp.AttachActions.attachStaged]), and no card opens.
     * [mine]: whether the account now unlocked is the one it's for (else nothing is saved).
     */
    fun takeFiles(s: SharedIn, mine: () -> Boolean, files: (task: String) -> Unit) {
        unsaved.update { it + 1 }
        loose.update { it + 1 }
        scope.launch {
            turns.withLock {
                ready()
                if (!mine()) return@withLock
                val names = withContext(Dispatchers.IO) { s.files.map(::nameOf) }
                add(s, names, null)?.let(files)
            }
        }.invokeOnCompletion {
            loose.update { it - 1 }
            unsaved.update { it - 1 }
        }
    }

    /** The new task of [s], with [id] when it may be sent again (a task that's there isn't written twice); null when it wasn't saved. */
    private suspend fun add(s: SharedIn, names: List<String>, id: String?): String? = coroutineScope {
        // The id of this add, as the core ends it (adds end in the order sent).
        val end = async(start = CoroutineStart.UNDISPATCHED) { addEnds.next() }
        val sent = send {
            JSONObject().put("feature", "add").put("event", "shared").put("now", s.at)
                .put("title", s.title).put("text", s.text).put("files", JSONArray(names)).putOpt("id", id)
        }
        if (!sent) {
            end.cancel()
            Log.w(TAG, "a share wasn't saved: no core")
            return@coroutineScope null
        }
        addEnds.sent()
        end.await().also { if (it == null) Log.w(TAG, "a share wasn't saved") }
    }

    private fun nameOf(uri: Uri): String {
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst() && !c.isNull(0)) return c.getString(0)
            }
        }
        return uri.lastPathSegment.takeUnless { it.isNullOrEmpty() } ?: "file"
    }

    private companion object {
        const val TAG = "EnsydoShare"

        /** A share is usually saved within this: then it isn't written down first. */
        const val SOON_MS = 500L
    }
}
