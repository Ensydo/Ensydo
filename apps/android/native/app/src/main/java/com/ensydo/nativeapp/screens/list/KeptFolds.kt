package com.ensydo.nativeapp.screens.list

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.Normalizer

/** A group folded or unfolded on a page ([by]), for the other open pages with the same groups ([ListStore.foldTaps]). */
class FoldTap(val key: String, val folded: Boolean, val by: KeptFolds)

/**
 * The groups a page has folded, by their keys ([groupFoldKey]), as [KeptFold] is one block's: read
 * once off the main thread ([read]), each tap written there ([write]). Without them (previews,
 * tests) they're only this page's.
 */
class KeptFolds(
    private val read: (() -> Set<String>)?,
    private val write: ((key: String, folded: Boolean) -> Unit)?,
    private val scope: CoroutineScope,
    io: CoroutineDispatcher,
    /** Where the open pages tell each other: two tags' pages share their groups' keys. */
    private val taps: MutableSharedFlow<FoldTap>? = null,
) {
    /** In this device's folded keys ([ListStore.folded], the web's `lists.collapsed`). */
    constructor(store: ListStore?, scope: CoroutineScope, io: CoroutineDispatcher) :
        this(store?.let { it::folded }, store?.let { it::setFolded }, scope, io, store?.foldTaps)

    // One at a time, in order: the read before any write, each write after the one before.
    private val io = io.limitedParallelism(1)

    /** [read]: what was kept is in [keys]; until then [taps] has what was tapped, which wins over it. */
    private data class Folds(val keys: Set<String> = emptySet(), val taps: Map<String, Boolean> = emptyMap(), val read: Boolean = false) {
        fun with(key: String, on: Boolean) =
            copy(keys = if (on) keys + key else keys - key, taps = if (read) taps else taps + (key to on))
    }

    private val folds = MutableStateFlow(Folds())
    private val _folded = MutableStateFlow(emptySet<String>())

    /** The folded groups' keys. */
    val folded: StateFlow<Set<String>> = _folded.asStateFlow()

    init {
        if (taps != null) scope.launch(this.io) { taps.collect { if (it.by !== this@KeptFolds) change { f -> f.with(it.key, it.folded) } } }
        if (read != null) {
            scope.launch(this.io) {
                val kept = runCatching(read).getOrDefault(emptySet())
                change { f -> Folds(f.taps.entries.fold(kept) { s, (k, on) -> if (on) s + k else s - k }, read = true) }
            }
        }
    }

    /** Folds group [key], or unfolds it. */
    fun toggle(key: String) {
        var on = false
        change { f ->
            on = key !in f.keys
            f.with(key, on)
        }
        taps?.tryEmit(FoldTap(key, on, this))
        write?.let { w -> scope.launch(io) { w(key, on) } }
    }

    /** (Both under one lock: a tap and the read can't publish each other's older keys.) */
    private fun change(to: (Folds) -> Folds) = synchronized(folds) {
        folds.update(to)
        _folded.value = folds.value.keys
    }
}

/**
 * The key [view]'s (a view's id, a list's) group under [head] is folded by, grouped by [group]: the
 * web's `TaskGroups` (`today:due:overdue`), so what was folded in the app before this one stays
 * folded. Null where nothing folds: no heading, a section (it has its own key), Completed.
 */
// @feature:views.sort-group
internal fun groupFoldKey(view: String, group: String, head: PartHead?): String? = webGroupKey(head)?.let { "$view:$group:$it" }

/** The web's key for a group (lib/arrange.ts `TaskGroup.key`). */
private fun webGroupKey(head: PartHead?): String? = when (head) {
    PartHead.Pinned -> "pinned"
    is PartHead.Group -> when (head.kind) {
        "day" -> head.date
        "priority" -> "p${head.priority}"
        "tag" -> head.tag?.let { "#" + Normalizer.normalize(it, Normalizer.Form.NFC).lowercase() }
        "noTag" -> "no-tag"
        "noDate" -> "none"
        "list" -> head.listId
        // Overdue, later, this week, earlier: by their own names.
        else -> head.kind
    }
    else -> null
}

/** These parts with the rows of those whose key ([keyOf]) is in [folds] left out. */
internal inline fun List<ListPart>.folded(folds: Set<String>, keyOf: (ListPart) -> String?): List<ListPart> =
    if (folds.isEmpty()) this else map { p -> if (keyOf(p)?.let { it in folds } == true) p.copy(rows = emptyList(), folded = true) else p }
