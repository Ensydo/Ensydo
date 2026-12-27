package com.ensydo.nativeapp.screens.board

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MenuDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.list.Arrow
import com.ensydo.nativeapp.screens.list.JumpButton
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.REVEAL_MS
import com.ensydo.nativeapp.screens.list.headingText
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.Bar
import com.ensydo.nativeapp.ui.BarSections
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.BarShape
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalBarShape
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ArrowLeftToLine
import com.ensydo.nativeapp.ui.lucide.ArrowRightToLine
import com.ensydo.nativeapp.ui.lucide.ChevronsLeftRight
import com.ensydo.nativeapp.ui.steppedBack
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Where the jump menu's button sits on a phone: 12 dp left of the bar's +, bottoms level (the web's). */
@Composable
fun jumpSpot(): Modifier {
    val shape = LocalBarShape.current
    return Modifier.padding(
        end = Bar.edge(shape) + Bar.plus + 12.dp,
        bottom = Bar.bottom() + Bar.height(shape) + Bar.plusLift,
    )
}

/**
 * The card a move's toast shows where it went ([Chrome.reveal]) on a board, once it's there: its
 * column comes to the middle, scrolls to it, and it flashes (the web's `revealTask`).
 */
// @feature:tasks.undo
@Composable
internal fun RevealCard(ui: Chrome, board: BoardModel, state: LazyListState, drag: BoardDrag) {
    val id = ui.reveal
    val now by rememberUpdatedState(board)
    val motion = LocalMotion.current
    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val place = withTimeoutOrNull(REVEAL_MS) { snapshotFlow { cardPlace(now, id) }.filterNotNull().first() }
        if (place != null) {
            val index = columnIndex(now, place.first)
            // (A frame first: the row may not be laid out yet.)
            withFrameNanos { }
            val info = state.layoutInfo
            val size = info.visibleItemsInfo.firstOrNull { it.index == index }?.size ?: info.visibleItemsInfo.firstOrNull()?.size ?: 0
            val offset = -((info.viewportSize.width - size) / 2 - info.beforeContentPadding)
            if (motion.reduced) state.scrollToItem(index, offset) else state.animateScrollToItem(index, offset)
            // The column's own list is made as it comes into sight.
            val list = now.columns.getOrNull(place.first)?.let { drag.lists[it.key] }
            val shown = list?.layoutInfo
            val seen = shown?.visibleItemsInfo?.any { it.index == place.second && it.offset >= shown.viewportStartOffset && it.offset + it.size <= shown.viewportEndOffset } == true
            if (list != null && !seen) if (motion.reduced) list.scrollToItem(place.second) else list.animateScrollToItem(place.second)
            ui.flash = id to System.nanoTime()
        }
        ui.reveal = null
    }
}

/** The column and the place in it of task [id]'s card, or of the card it's a subtask on; null: it isn't on the board (yet). */
internal fun cardPlace(board: BoardModel, id: String): Pair<Int, Int>? {
    board.columns.forEachIndexed { i, col ->
        val at = col.cards.indexOfFirst { card -> card.id == id || card.subtasks.any { !it.placeholder && it.task.id == id } }
        if (at >= 0) return i to at
    }
    return null
}

/** Where [column] is in [BoardColumns]' row: after the routines' column while there is one. */
internal fun columnIndex(board: BoardModel, column: Int): Int = column + if (board.routines.isEmpty()) 0 else 1

/**
 * A board's jump menu (feature `views.jump-menu`, the web's `JumpMenu.svelte` on a board): the
 * round button, there while the board is wider than the screen ([state] is its row of columns,
 * [BoardColumns]' `state`). A tap opens a stock Material 3 menu: the columns with their counts (a
 * tap brings one to the middle, where a swipe snaps it), then to the first and to the last column
 * (greyed when there's nowhere to go). With [ui], Browse slid left offers the same columns; with [chrome], it steps back while a finger scrolls.
 */
// @feature:views.jump-menu
@Composable
fun BoardJumpMenu(board: BoardModel, state: LazyListState, modifier: Modifier = Modifier, ui: Chrome? = null, chrome: Chrome? = ui) {
    val shows by remember(state) { derivedStateOf { state.canScrollBackward || state.canScrollForward } }
    var open by remember { mutableStateOf(false) }
    val c = LocalColors.current
    val motion = LocalMotion.current
    val seen = animateFloatAsState(if ((shows && chrome?.messageUp != true) || open) 1f else 0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "board-jump")
    val scope = rememberCoroutineScope()
    // The board as it is now: a tap that lands after it changed goes by it, not the menu's.
    val now by rememberUpdatedState(board)
    // To a column: in one move to the middle, where a swipe's snap leaves it ([center]); to the
    // first or the last: to the board's end. Nothing while the row isn't laid out (it left the
    // screen) or past its end.
    fun go(index: Int, center: Boolean) {
        open = false
        val info = state.layoutInfo
        if (index !in 0 until info.totalItemsCount) return
        val size = info.visibleItemsInfo.firstOrNull { it.index == index }?.size ?: info.visibleItemsInfo.firstOrNull()?.size
        // (An item's offset 0 is at the row's padding.)
        val offset = if (center && size != null) -((info.viewportSize.width - size) / 2 - info.beforeContentPadding) else 0
        scope.launch { if (motion.reduced) state.scrollToItem(index, offset) else state.animateScrollToItem(index, offset) }
    }
    val untitled = stringResource(R.string.untitled)
    val noSection = if (board.hasSections) stringResource(R.string.no_section) else board.name
    val names = board.columns.map { col -> col.head?.let { if (it is PartHead.Section) it.name.ifEmpty { untitled } else headingText(it) } ?: noSection }
    val goNow by rememberUpdatedState<(Int) -> Unit> { go(it, center = true) }
    // @feature:views.phone-bar-strips
    DisposableEffect(ui, board, names) {
        val mine = BarSections(board.columns.mapIndexed { i, col -> BarChoice(col.key, ChoiceKind.Section, names[i]) }) { key ->
            now.columns.indexOfFirst { it.key == key }.takeIf { it >= 0 }?.let { goNow(columnIndex(now, it)) }
        }
        ui?.barSections = mine
        onDispose { if (ui?.barSections === mine) ui?.barSections = null }
    }
    val there by remember { derivedStateOf { seen.value > 0f } }
    if (!there) return
    // The column in the middle when it opens: marked (the web's `here`).
    val here = if (open) {
        val info = state.layoutInfo
        val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
        info.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - middle) }?.index
    } else {
        null
    }
    Box(modifier) {
        val back = chrome?.let { steppedBack(it) }
        JumpButton({ seen.value }, stringResource(R.string.jump_menu), LucidePaths.ChevronsLeftRight, { back?.value ?: 1f }) { open = !open }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("jump-menu"),
        ) {
            board.columns.forEachIndexed { i, col ->
                val index = columnIndex(board, i)
                // (By its key on the board as it is when tapped: a column that's gone since does nothing.)
                fun goTo() {
                    val at = now.columns.indexOfFirst { it.key == col.key }
                    if (at < 0) open = false else go(columnIndex(now, at), center = true)
                }
                val name = names[i]
                val on = index == here
                DropdownMenuItem(
                    text = { Txt(name, if (on) Type.rowSemibold else Type.row, c.foreground) },
                    trailingIcon = { Txt(col.count.toString(), Type.count, c.mutedForeground) },
                    onClick = { goTo() },
                    modifier = Modifier
                        .height(44.dp)
                        .testTag("jump-column-${col.key}")
                        .semantics { selected = on }
                        .then(if (on) Modifier.background(c.capsule) else Modifier),
                    contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
                )
            }
            if (board.columns.isNotEmpty()) HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Arrow(LucidePaths.ArrowLeftToLine, stringResource(R.string.jump_first_column), "jump-first", state.canScrollBackward) { go(0, center = false) }
                Arrow(LucidePaths.ArrowRightToLine, stringResource(R.string.jump_last_column), "jump-last", state.canScrollForward) {
                    go(maxOf(0, state.layoutInfo.totalItemsCount - 1), center = false)
                }
            }
        }
    }
}
