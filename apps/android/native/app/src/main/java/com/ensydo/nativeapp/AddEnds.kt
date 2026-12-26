package com.ensydo.nativeapp

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONObject
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The ends of the core's adds, matched to the adds sent: the core runs them first in first out
 * (crates/ensydo-core/src/features/add.rs), so the n-th add to end is the n-th sent. A new task's
 * card waits for its own add's end ([next]) and closes into that task's row, never into one an
 * earlier add made late. Main thread only.
 */
class AddEnds {
    private var sent = 0L
    private var ended = 0L
    private val last = ArrayDeque<Pair<Long, String?>>()
    private val ends = MutableSharedFlow<Pair<Long, String?>>(extraBufferCapacity = 16)

    /** The new tasks' ids, as their adds end. */
    val added: Flow<String> = ends.mapNotNull { it.second }

    /** The newest new task: its row waits for its gap in the list ([com.ensydo.nativeapp.ui.rowArrives]). */
    var newest: String? = null
        private set

    /** The number of the add just sent, for [over] and [idOf]. */
    val latest: Long get() = sent

    /** Whether the add [n] has ended. */
    fun over(n: Long): Boolean = ended >= n

    /** The new task's id of the add [n], one of the last few; null: not ended yet, or it failed. */
    fun idOf(n: Long): String? = last.firstOrNull { it.first == n }?.second

    /** An add was sent to the core. */
    fun sent() {
        sent++
    }

    /** An add ended: with the new task's id, or none (it failed). */
    fun ended(id: String?) {
        ended++
        if (id != null) newest = id
        last.addLast(ended to id)
        if (last.size > KEPT) last.removeFirst()
        ends.tryEmit(ended to id)
    }

    /**
     * The id of the add sent next (called before it's sent; it suspends until that one ends), or
     * null when it failed.
     */
    suspend fun next(): String? {
        val mine = sent + 1
        return ends.first { it.first == mine }.second
    }

    /**
     * Whether task [id] (named by the shell: quick add over other apps) was written; called before
     * its add is sent, it suspends until that ends. The id says so, never the count: that one may
     * be off (an event that isn't an add fails as one), and only tells a failure early.
     */
    suspend fun written(id: String): Boolean {
        val mine = sent + 1
        return ends.first { (n, added) -> added == id || n == mine && added == null }.second == id
    }

    private companion object {
        const val KEPT = 16
    }
}

/**
 * The quick-add notification's title on the app's core ([com.ensydo.nativeapp.reminders.ReminderActions.Live.add]),
 * told as it is (YAFjltcK): true once the core wrote it; false when it wasn't, and won't be (not
 * unlocked by [until] ([System.nanoTime]), nothing sent, or the core's add failed); null when it
 * was sent and its end didn't come by [until] (it may yet be written: never told as failed, so it
 * isn't typed twice). Never held for later: once [until] has passed, unlocked or not, nothing is sent.
 * [unlocked] returns once the core is unlocked; [send] sends the add (false: not sent). Main thread.
 */
internal suspend fun AddEnds.quickAdd(until: Long, unlocked: suspend () -> Unit, send: () -> Boolean): Boolean? = coroutineScope {
    fun left() = ((until - System.nanoTime()) / 1_000_000).coerceAtLeast(1)
    withTimeoutOrNull(left()) { unlocked() } ?: return@coroutineScope false
    if (System.nanoTime() >= until) return@coroutineScope false
    // Its end, matched to it before it's sent.
    val end = async(start = CoroutineStart.UNDISPATCHED) { next() }
    if (!send()) {
        end.cancel()
        return@coroutineScope false
    }
    when (val id = withTimeoutOrNull(left()) { end.await() ?: "" }) {
        null -> {
            end.cancel()
            null
        }
        else -> id.isNotEmpty()
    }
}

/**
 * Where a new task is added from (the core's `AddedFrom`), as the screen was when it was tapped;
 * its JSON is written by [json] where it's used, off the main thread.
 */
class AddFrom(private val build: () -> JSONObject) {
    fun json(): JSONObject = build()
}
