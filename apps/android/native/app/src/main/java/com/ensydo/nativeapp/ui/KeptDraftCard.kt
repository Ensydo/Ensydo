package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop

/** The web waits 300 ms after the last change before it saves a new task on the device. */
internal const val KEPT_SAVE_AFTER_MS = 300L

/**
 * A new task's card and what's kept of new tasks ([KeptDrafts]), the web's NewTaskDraft with
 * `keptDrafts`: the card starts with the one given up last time (its chip, while [restoredAs],
 * offers to start empty instead), saves what's written as it's written, and when it closes keeps
 * it (given up) or lets it go (added). Once its account has signed out, it keeps and saves nothing.
 */
// @feature:tasks.draft-kept
@Stable
class KeptDraftCard(
    private val store: KeptDrafts,
    /** The list it goes to (a kept one's assignee only holds there, as the web's `listId`). */
    private val list: String?,
    /** Its picks: kept with it, and given back to the core on a restore. */
    private val picks: DraftPicks?,
    /** It starts with something of its own (the notification's Speak): the kept one isn't taken (the web's `ownStart`). */
    private var ownStart: Boolean = false,
) {
    /** The account it was opened for: signed out since, nothing more is kept or saved. */
    private val account = store.account

    /** It started with the one kept (or took it once read), until the user starts empty. */
    var restored = false
        private set

    /** The restored one as it came back, while it's untouched: its chip shows until it's changed. */
    var restoredAs: KeptDraft? by mutableStateOf(null)
        private set

    /** The restored one's picks once the core has answered them: another answer after is a pick. */
    private var restoredPicks: String? = null

    /** Saved on the device at least once: the file holds this one until it's done with. */
    private var saved = false

    /** Added or given up: nothing more is saved. */
    private var ended = false

    /** What's kept, as read. */
    internal val storeValue get() = store.value

    /** The picks now, as the core answered them (snapshot state). */
    internal val picksNow: String get() = picks?.picks ?: "{}"

    /** Takes the one kept, if there is one and nothing's written here yet; whether it did. */
    internal fun restore(written: KeptDraft, fill: (KeptDraft?) -> Unit): Boolean {
        val k = store.value.value ?: return false
        if (ended || ownStart || restored || written.hasContent) return false
        fill(k)
        picks?.restore(k.picks)
        // Written for another list: its assignee isn't one here.
        if (k.list != list) picks?.assign(null)
        restored = true
        restoredAs = k
        return true
    }

    /** Waits for the restore's picks to be answered: from then on, a change of them is the user's. */
    internal suspend fun settle() {
        restoredPicks = picks?.settled() ?: "{}"
    }

    /** A change to what's written: the chip goes once it's no longer the restored one. */
    internal fun changed(written: KeptDraft) {
        val r = restoredAs ?: return
        if (!written.sameText(r)) restoredAs = null
    }

    /** The picks the core answered: the chip goes once they're not the restored one's. */
    internal fun picked(p: String) {
        val r = restoredPicks ?: return
        if (p != r) restoredAs = null
    }

    /** Saves what's written on the device as it is now: the app killed in the background mustn't lose it. */
    internal fun save(written: KeptDraft) {
        if (ended) return
        if (!saved && !written.hasContent) return
        saved = true
        store.save(withPicks(written), account)
    }

    /** Given up without being added: kept for the next new task (a restored one that was emptied is dropped). */
    internal fun giveUp(written: KeptDraft) {
        if (ended) return
        ended = true
        val d = withPicks(written)
        if (d.hasContent || restored) store.keep(d, account) else if (saved) store.release(account)
    }

    /** Added: the restored one is gone, and the file holds what's kept again. */
    internal fun added() {
        if (ended) return
        ended = true
        if (restored) store.forget(account) else if (saved) store.release(account)
    }

    /** The restored one's chip: it's dropped, and this one starts empty ([fill] with nothing). */
    internal fun startEmpty(fill: (KeptDraft?) -> Unit) {
        store.forget(account)
        restored = false
        ownStart = true
        restoredAs = null
        restoredPicks = null
        fill(null)
        picks?.restore("{}")
    }

    private fun withPicks(d: KeptDraft) = d.copy(picks = picks?.picks ?: "{}", list = list)
}

/**
 * The card's side of [kept]: restores the one kept into the card ([fill]) once it's known and
 * nothing's written, follows what's [written] (saved after a pause in typing; the file is written
 * off the main thread), and keeps it when the card goes without having said how.
 */
// @feature:tasks.draft-kept
@Composable
internal fun KeptDraftEffects(kept: KeptDraftCard?, written: () -> KeptDraft, fill: (KeptDraft?) -> Unit) {
    kept ?: return
    val now by rememberUpdatedState(written)
    val filler by rememberUpdatedState(fill)
    // Kept already, or read (or kept by another card) after this one opened: taken while nothing's written.
    LaunchedEffect(kept) {
        kept.storeValue.collect { k ->
            if (k != null && kept.restore(now(), filler)) {
                kept.settle()
                return@collect
            }
        }
    }
    // Every change, after a pause in typing.
    LaunchedEffect(kept) {
        snapshotFlow { now() }.drop(1).collectLatest { w ->
            kept.changed(w)
            delay(KEPT_SAVE_AFTER_MS)
            kept.save(w)
        }
    }
    // Its picks, as the core answers them.
    LaunchedEffect(kept) {
        snapshotFlow { kept.picksNow }.drop(1).collectLatest { p ->
            kept.picked(p)
            delay(KEPT_SAVE_AFTER_MS)
            kept.save(now())
        }
    }
    // The app goes to the background: saved at once, it may be killed there before the pause is over.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(kept, lifecycle) {
        val watch = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_STOP) kept.save(now()) }
        lifecycle.addObserver(watch)
        onDispose { lifecycle.removeObserver(watch) }
    }
    // Gone without a close that said how (a screen change, the next card of Shift+Enter): given up.
    DisposableEffect(kept) { onDispose { kept.giveUp(now()) } }
}
