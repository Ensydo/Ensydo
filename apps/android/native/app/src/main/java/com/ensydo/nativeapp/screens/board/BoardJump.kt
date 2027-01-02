package com.ensydo.nativeapp.screens.board

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.screens.list.INSET
import com.ensydo.nativeapp.screens.list.JumpButton
import com.ensydo.nativeapp.screens.list.JumpEnd
import com.ensydo.nativeapp.screens.list.JumpEntry
import com.ensydo.nativeapp.screens.list.JumpHold
import com.ensydo.nativeapp.screens.list.JumpPanel
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.REVEAL_MS
import com.ensydo.nativeapp.screens.list.headingText
import com.ensydo.nativeapp.ui.Bar
import com.ensydo.nativeapp.ui.BarSections
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalBarShape
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.devOn
import com.ensydo.nativeapp.ui.endRoom
import com.ensydo.nativeapp.ui.lucide.ArrowLeftToLine
import com.ensydo.nativeapp.ui.lucide.ArrowRightToLine
import com.ensydo.nativeapp.ui.lucide.ChevronsLeftRight
import com.ensydo.nativeapp.ui.scrollTo
import com.ensydo.nativeapp.ui.steppedBack
import kotlin.math.abs
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Where the jump menu's button sits on a phone: 12 dp left of the bar's +, bottoms level (the web's).
 * With [DevSwitches.JumpAbovePlus] 12 dp above the +, their circles' edges in line.
 */
@Composable
fun jumpSpot(): Modifier {
    val shape = LocalBarShape.current
    if (devOn(DevSwitches.JumpAbovePlus)) {
        return Modifier.padding(end = Bar.edge - INSET, bottom = Bar.bottom() + Bar.top(shape) + 12.dp - INSET)
    }
    return Modifier.padding(
        end = Bar.edge + Bar.plus + 12.dp,
        bottom = Bar.bottom() + Bar.plusRise(shape),
    )
}

/**
 * The room a board's column scrolls on under its last card, a list page's ([endRoom]): the cards run
 * on under the bar, and the last one can be scrolled clear of the + and of the button above it
 * ([DevSwitches.JumpAbovePlus]). [columnGround] keeps it off the cards' grey.
 */
@Composable
internal fun columnRoom(): Dp = endRoom(isPhone() && devOn(DevSwitches.JumpAbovePlus))

/**
 * The grey box round a column with cards, whose last child is [list]. It ends with the last card, not
 * with the room under that ([columnRoom]), read as it's drawn; with more cards to come it runs on past
 * the column's end, so nothing is rounded there. [more]: how much lower the last card is drawn (px), for the
 * room + dragged over the column makes.
 */
internal fun Modifier.columnGround(list: LazyListState, color: Color, more: () -> Float = { 0f }): Modifier =
    clip(RoundedCornerShape(topStart = CARDS_RADIUS, topEnd = CARDS_RADIUS)).drawBehind {
        val radius = CARDS_RADIUS.toPx()
        val info = list.layoutInfo
        val last = info.visibleItemsInfo.lastOrNull()
        val top = size.height - info.viewportSize.height
        val end = more() + when {
            info.totalItemsCount == 0 -> top + CARDS_PAD.toPx()
            last == null || last.index < info.totalItemsCount - 1 -> size.height + radius
            else -> top + last.offset + last.size + CARDS_PAD.toPx()
        }
        drawRoundRect(color, size = Size(size.width, end.coerceIn(0f, size.height + radius)), cornerRadius = CornerRadius(radius))
    }

/**
 * Whether the jump menu's button steps aside: for a message, which takes its place beside the +. Above
 * the + ([DevSwitches.JumpAbovePlus]) only for one as wide as the page, and while the + is dragged past it.
 */
@Composable
internal fun jumpAside(ui: Chrome?): Boolean {
    if (ui == null) return false
    val above = devOn(DevSwitches.JumpAbovePlus)
    // (Whether, not where: a drag's every move composes nothing.)
    val aside by remember(ui, above) { derivedStateOf { if (above) (ui.messageUp && !ui.plusHere) || ui.plus.at != null else ui.messageUp } }
    return aside
}

/**
 * The card a move's toast shows where it went ([Chrome.reveal]) on a board, once it's there: its
 * column comes to the middle, scrolls to it, and it flashes (the web's `revealTask`). [below]: how
 * much of the board is off the screen (px), its [page]'s header not folded.
 */
// @feature:tasks.undo
@Composable
internal fun RevealCard(ui: Chrome, board: BoardModel, state: LazyListState, drag: BoardDrag, page: LazyListState?, below: () -> Float) {
    val id = ui.reveal
    val now by rememberUpdatedState(board)
    val motion = LocalMotion.current
    val under by rememberUpdatedState(with(LocalDensity.current) { bottomRoom().roundToPx() })
    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val place = withTimeoutOrNull(REVEAL_MS) { snapshotFlow { cardPlace(now, id) }.filterNotNull().first() }
        if (place != null) {
            // (A frame first: the row may not be laid out yet.)
            withFrameNanos { }
            state.toMiddle(columnIndex(now, place.first), motion)
            // The column's own list is made as it comes into sight. (A card under the bar isn't seen.)
            val list = now.columns.getOrNull(place.first)?.let { drag.lists[it.key] }
            val shown = list?.layoutInfo
            val at = place.second + (now.columns.getOrNull(place.first)?.first ?: 0)
            val seen = shown?.visibleItemsInfo?.any { it.index == at && it.offset >= shown.viewportStartOffset && it.offset + it.size <= shown.viewportEndOffset - under - below() } == true
            if (list != null && !seen) {
                // The header first, as under a finger: else a column's last cards stay behind the bar.
                if (motion.reduced) page?.scrollBy(below()) else page?.animateScrollBy(below())
                if (motion.reduced) list.scrollToItem(at) else list.animateScrollToItem(at)
            }
            ui.flash = id to System.nanoTime()
        }
        ui.reveal = null
    }
}

/** Column [index] to the board's middle, in one move, where a swipe's snap leaves it. */
internal suspend fun LazyListState.toMiddle(index: Int, motion: Motion) {
    val info = layoutInfo
    val size = info.visibleItemsInfo.firstOrNull { it.index == index }?.size ?: info.visibleItemsInfo.firstOrNull()?.size ?: return
    // (An item's offset 0 is at the row's padding.)
    val offset = -((info.viewportSize.width - size) / 2 - info.beforeContentPadding)
    if (motion.reduced) scrollToItem(index, offset) else animateScrollToItem(index, offset)
}

/** The column nearest the board's middle; null: nothing is laid out. */
internal fun LazyListState.inMiddle(): Int? {
    val info = layoutInfo
    val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
    return info.visibleItemsInfo.minByOrNull { abs(it.offset + it.size / 2 - middle) }?.index
}

/** The column and the place in it of task [id]'s card, or of the card it's a subtask on; null: it isn't on the board (yet). */
internal fun cardPlace(board: BoardModel, id: String): Pair<Int, Int>? {
    board.columns.forEachIndexed { i, col ->
        val at = col.cards.indexOfFirst { card -> card.id == id || card.subtasks.any { !it.placeholder && it.task.id == id } }
        if (at >= 0) return i to at
    }
    return null
}

/** Where [column] is in [BoardColumns]' row: after the Schedule and the routines' columns while there are any. */
internal fun columnIndex(board: BoardModel, column: Int): Int =
    column + (if (board.schedule.isEmpty()) 0 else 1) + if (board.routines.isEmpty()) 0 else 1

/**
 * A board's jump menu (feature `views.jump-menu`, the web's `JumpMenu.svelte` on a board): the
 * round button, there while the board is wider than the screen ([state] is its row of columns,
 * [BoardColumns]' `state`), and its panel ([ColumnsJump]). With [ui], Browse slid left offers the
 * same columns; with [chrome], it steps back while a finger scrolls.
 */
// @feature:views.jump-menu
@Composable
fun BoardJumpMenu(board: BoardModel, state: LazyListState, modifier: Modifier = Modifier, ui: Chrome? = null, chrome: Chrome? = ui) {
    val motion = LocalMotion.current
    val scope = rememberCoroutineScope()
    // The board as it is now: a tap that lands after it changed goes by it, not the menu's.
    val now by rememberUpdatedState(board)
    // To a column ([center]: [toMiddle]); to the first or the last: to the board's end. Nothing while
    // the row isn't laid out (it left the screen) or past its end.
    fun go(index: Int, center: Boolean) {
        if (index !in 0 until state.layoutInfo.totalItemsCount) return
        scope.launch { if (center) state.toMiddle(index, motion) else state.scrollTo(index, motion) }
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
    // The column in the middle: marked (the web's `here`).
    fun here(): Int? {
        val index = state.inMiddle() ?: return null
        return now.columns.indices.firstOrNull { columnIndex(now, it) == index }
    }
    ColumnsJump(
        state,
        chrome,
        { board.columns.mapIndexed { i, col -> JumpEntry("jump-column-${col.key}", names[i], col.count) } },
        ::here,
        // (By its key on the board as it is when tapped: a column that's gone since does nothing.)
        { i ->
            val key = board.columns.getOrNull(i)?.key
            val to = now.columns.indexOfFirst { it.key == key }
            if (to >= 0) go(columnIndex(now, to), center = true)
        },
        { go(0, center = false) },
        { go(maxOf(0, state.layoutInfo.totalItemsCount - 1), center = false) },
        modifier,
    )
}

/**
 * The jump button of a row of columns that [scroll]s, and its panel, as a list's ([JumpPanel]): the
 * [columns] with their counts (one picked comes to the middle), then to the first and to the last
 * column (greyed when there's nowhere to go).
 */
// @feature:views.jump-menu
@Composable
internal fun ColumnsJump(
    scroll: ScrollableState,
    chrome: Chrome?,
    columns: @Composable () -> List<JumpEntry>,
    here: () -> Int?,
    onPick: (Int) -> Unit,
    onFirst: () -> Unit,
    onLast: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shows by remember(scroll) { derivedStateOf { scroll.canScrollBackward || scroll.canScrollForward } }
    val hold = remember { JumpHold() }
    val seen = animateFloatAsState(if ((shows && !jumpAside(chrome)) || hold.open) 1f else 0f, LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "board-jump")
    val there by remember { derivedStateOf { seen.value > 0f } }
    if (!there) return
    var at by remember { mutableStateOf(Rect.Zero) }
    Box(modifier.onGloballyPositioned { at = it.boundsInWindow() }) {
        val back = chrome?.let { steppedBack(it) }
        JumpButton({ seen.value }, stringResource(R.string.jump_menu), LucidePaths.ChevronsLeftRight, { back?.value ?: 1f }, hold)
        JumpPanel(
            hold,
            { at },
            columns,
            here,
            { i ->
                hold.close()
                onPick(i)
            },
            JumpEnd(LucidePaths.ArrowLeftToLine, stringResource(R.string.jump_first_column), "jump-first", { scroll.canScrollBackward }) {
                hold.close()
                onFirst()
            },
            JumpEnd(LucidePaths.ArrowRightToLine, stringResource(R.string.jump_last_column), "jump-last", { scroll.canScrollForward }) {
                hold.close()
                onLast()
            },
        )
    }
}
