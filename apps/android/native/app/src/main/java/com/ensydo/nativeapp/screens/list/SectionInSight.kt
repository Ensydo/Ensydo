package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LocalMotion
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The section whose name is being typed in its heading (a new one from + held's Section, at the
 * list's end, or a Rename) scrolled into sight, once: it may come with the core's next model.
 * [inset] is how much of the list's top the header covers, [covers]: with a ground of its own, so a
 * heading under it isn't in sight. (A board's columns scroll themselves.)
 */
// @feature:sections.manage
@Composable
internal fun SectionInSight(model: ListModel?, folded: Set<String>, menus: SectionMenus?, listState: LazyListState, inset: Int, covers: Boolean = false) {
    val renaming = menus?.renaming
    val motion = LocalMotion.current
    val insetNow by rememberUpdatedState(inset)
    var shownFor by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(renaming, model, folded) {
        // (The same one again later is a new Rename: under the header its title stays, and its ⋯ too.)
        if (renaming == null) shownFor = null
        if (renaming == null || model == null || model.board || shownFor == renaming) return@LaunchedEffect
        val at = headingIndex(model, folded, "sec:$renaming") ?: return@LaunchedEffect
        shownFor = renaming
        if (listState.layoutInfo.visibleItemsInfo.any { it.index == at && (!covers || it.offset >= insetNow) }) return@LaunchedEffect
        if (motion.reduced) listState.scrollToItem(at, -insetNow) else listState.animateScrollToItem(at, -insetNow)
    }
}

/**
 * The task a move's toast shows where it went ([Chrome.reveal], the web's `revealTask`): once its
 * row is in the list its section unfolds, the list scrolls to it if it's out of sight, and it
 * flashes. A long list is read whole for it once ([onWindow]), then by windows again. One that
 * doesn't come within [REVEAL_MS] (filtered away) isn't waited for. (A board's columns do it
 * themselves: `RevealCard`.)
 */
// @feature:tasks.undo
@Composable
internal fun RevealTask(ui: Chrome, model: ListModel?, folded: Set<String>, listState: LazyListState, inset: Int, onToggleFold: (String) -> Unit, onWindow: (Int, Int) -> Unit = { _, _ -> }) {
    val id = ui.reveal
    val motion = LocalMotion.current
    val now by rememberUpdatedState(Triple(model, folded, inset))
    val unfold by rememberUpdatedState(onToggleFold)
    val wide by rememberUpdatedState(onWindow)
    val pickKind by rememberUpdatedState(LocalPickDoneKind.current)
    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        var asked = false
        val at = withTimeoutOrNull(REVEAL_MS) {
            // A board's cards aren't rows here.
            snapshotFlow { now }.filter { it.first?.board == false }.mapNotNull { (m, f) ->
                m?.let { rowPlace(it, f, id) }.also { found ->
                    if (found == null && m?.windowed == true && !asked) {
                        asked = true
                        // It may be of the kind Completed doesn't show now.
                        val completed = m.parts.firstNotNullOfOrNull { it.completed }
                        if (completed != null && completed.kind != DoneKind.All) pickKind(DoneKind.All)
                        wide(0, m.count + (completed?.let { it.done + it.wontDo } ?: 0))
                    }
                }
            }.first { (at, fold) ->
                if (fold != null) unfold(fold)
                at != null
            }.first
        }
        if (at == null && now.first?.board == true) return@LaunchedEffect
        if (at != null) {
            // Once the list has laid out the model it came with.
            withFrameNanos { }
            val info = listState.layoutInfo
            val seen = info.visibleItemsInfo.any { it.index == at && it.offset >= info.viewportStartOffset + now.third && it.offset + it.size <= info.viewportEndOffset - info.afterContentPadding }
            // Some of what's above it shows too, its section's heading most of all.
            val to = -(now.third + info.viewportSize.height / 5)
            if (!seen) if (motion.reduced) listState.scrollToItem(at, to) else listState.animateScrollToItem(at, to)
        }
        if (at != null) ui.flash = id to System.nanoTime()
        ui.reveal = null
    }
}

/** Where task [id]'s row is among the list's items; null in a folded part, whose fold key comes with it. None: it isn't read (yet). */
internal fun rowPlace(model: ListModel, folded: Set<String>, id: String): Pair<Int?, String?>? {
    var found: Pair<Int?, String?>? = null
    walk(model, folded) { part, i ->
        val row = if (found == null) part.rows.indexOfTask(id) else -1
        if (row >= 0) found = if (isFolded(model, part, folded)) null to foldKey(model, part) else (i + (if (part.head != null) 1 else 0) + row) to null
    }
    return found
}

/** How long a revealed task's row is waited for. */
internal const val REVEAL_MS = 3000L
