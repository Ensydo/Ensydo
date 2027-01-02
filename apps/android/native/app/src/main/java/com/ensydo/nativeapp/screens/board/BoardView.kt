package com.ensydo.nativeapp.screens.board

import com.ensydo.nativeapp.ui.LIFT_SCALE
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.dragCopy
import com.ensydo.nativeapp.ui.onlyDrawn
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.FlingBehavior
import androidx.compose.foundation.gestures.ScrollScope
import androidx.compose.foundation.gestures.TargetedFlingBehavior
import androidx.compose.foundation.gestures.snapping.SnapLayoutInfoProvider
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListItemInfo
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.toSize
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.HeadingIconButton
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.isToday
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.DONE
import com.ensydo.nativeapp.screens.list.DROP_ANSWER_MS
import com.ensydo.nativeapp.screens.list.SectionDropdown
import com.ensydo.nativeapp.screens.list.litOver
import com.ensydo.nativeapp.screens.list.SectionMenuButton
import com.ensydo.nativeapp.screens.list.SectionMenus
import com.ensydo.nativeapp.screens.list.SectionNameField
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.routines.ListRoutineRow
import com.ensydo.nativeapp.screens.routines.RoutineFaces
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.rememberRoutineFaces
import com.ensydo.nativeapp.screens.routines.routineBelow
import com.ensydo.nativeapp.screens.routines.routineSpots
import com.ensydo.nativeapp.screens.today.todayBelow
import com.ensydo.nativeapp.screens.today.todaySpots
import com.ensydo.nativeapp.ui.Beside
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.FingerScrolls
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalBesideTask
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalColumns
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PlusGroup
import com.ensydo.nativeapp.ui.PlusOutline
import com.ensydo.nativeapp.ui.PlusRoom
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.PlusTurns
import com.ensydo.nativeapp.ui.RowShows
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.barGrown
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.plusColumn
import com.ensydo.nativeapp.ui.plusGroupOf
import com.ensydo.nativeapp.ui.plusRoutine
import com.ensydo.nativeapp.ui.plusTarget
import com.ensydo.nativeapp.ui.rememberColumnRoom
import com.ensydo.nativeapp.ui.rememberHaptics
import kotlinx.coroutines.flow.first
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import kotlin.math.abs
import kotlin.math.withSign
import kotlinx.coroutines.delay

/** A column's room: what the core's columns hold, and the Completed column after them. */
private sealed interface Shown {
    val key: String

    /** A smart view's calendar events, before all others ([ScheduleColumn]). */
    data object Schedule : Shown {
        override val key get() = "schedule"
    }

    /** The list's routines, before the tasks' columns (the web's `ListHabits` `column`). */
    data object Routines : Shown {
        override val key get() = "routines"
    }

    data class Tasks(val column: BoardColumn) : Shown {
        override val key get() = column.key
    }

    /** The board's last column: + Add section ([add]) on top, the Completed column ([done]) under it. */
    data class End(val add: Boolean, val done: List<TaskRow>?) : Shown {
        override val key get() = "end"
    }
}

/**
 * A list's board (the web's `BoardView.svelte` on a phone): a row of columns, each as wide as most
 * of the screen and snapping to its middle, each scrolling its own cards. The Completed column
 * comes last while the core offers it ([BoardModel.doneColumn]) and has tasks, and on a phone
 * only while the Completed chip is on ([showDone]), as the web's. The column in view is the
 * one the bottom bar's + adds to ([Chrome.boardSection]). The list's routines have a
 * column before the tasks' while it has any, their rows the list page's ([routineTaps]); a smart
 * view's calendar events one before that, or the top of their day's column ([onOpenEvent]: a tap).
 */
// @feature:board.columns
@Composable
fun BoardColumns(
    board: BoardModel,
    showDone: Boolean,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    modifier: Modifier = Modifier,
    onDrop: ((id: String, slot: DropSlot) -> Unit)? = null,
    menus: SectionMenus? = null,
    /** + Add section, and a column ⋯'s Add section left and right; null when the list can't get one (`canAddSection`). */
    onAddSection: ((name: String) -> Unit)? = null,
    columnWidth: Int? = null,
    routineTaps: RoutineTaps = RoutineTaps(),
    /** The columns' names' colour: the list's ([com.ensydo.nativeapp.screens.list.sectionTone]); null: the foreground. */
    tone: Color? = null,
    /** The row of columns' scroll: given, a [BoardJumpMenu] beside the board moves it. */
    state: LazyListState = rememberLazyListState(),
    /** The page the board is on: its header folds before the cards scroll ([headerFirst]) and before a card behind the bar is shown. */
    page: LazyListState? = null,
    /** + dragged among the routines makes a new one there (not in an archived list, nor the Inbox). */
    takesRoutines: Boolean = routineTaps.add != null,
    onOpenEvent: (String) -> Unit = {},
    /** The icon of the day today's column (Today's own); null: none, as the other days' (Upcoming). */
    todayIcon: List<String>? = null,
) {
    // Who checked in to the board's routines today: its list's people, watched once.
    val faces = rememberRoutineFaces(board.routines, routineTaps.screens)
    // On a phone, the Completed column shows only while the Completed chip is on (the web's).
    val doneOpen = showDone || !isPhone()
    // + Add section only while the columns are the sections (the web's `!drag.groupMode`).
    val add = onAddSection != null && board.options.group == "section"
    val shown = remember(board, doneOpen, add) {
        val done = board.done.takeIf { board.doneColumn && doneOpen && it.isNotEmpty() }
        listOfNotNull(Shown.Schedule.takeIf { board.schedule.isNotEmpty() }, Shown.Routines.takeIf { board.routines.isNotEmpty() }) +
            board.columns.map { Shown.Tasks(it) } + if (add || done != null) listOf(Shown.End(add, done)) else emptyList()
    }
    val width = columnWidth(columnWidth)
    // The column in view (the one nearest the start once snapped): the +'s new task goes to its end.
    val viewed by remember(state, shown) {
        derivedStateOf {
            // The column nearest the board's middle (where columns snap).
            val info = state.layoutInfo
            val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
            // Only the tasks' columns (the web's `sectionInSight`): over the routines', the first of them.
            val nearest = info.visibleItemsInfo
                .filter { shown.getOrNull(it.index) is Shown.Tasks }
                .minByOrNull { abs(it.offset + it.size / 2 - middle) }
            (nearest?.let { shown.getOrNull(it.index) } as? Shown.Tasks)?.column
        }
    }
    val inView = viewed?.section
    LaunchedEffect(ui, inView) { ui.boardSection = inView }
    DisposableEffect(ui) { onDispose { ui.boardSection = null } }
    val drag = remember { BoardDrag() }
    OpensFirst(state, shown.firstOrNull()?.key, held = drag.card != null)
    // (Read at the tap.)
    val inSight by rememberUpdatedState { viewed?.let { drag.lists[it.key] } }
    DisposableEffect(ui, drag) {
        val column = { inSight() }
        ui.boardList = column
        onDispose { if (ui.boardList === column) ui.boardList = null }
    }
    drag.onScrolls = { ui.listDragging = it }
    val cards = board.options.view.cards == true
    val pad = with(LocalDensity.current) { if (cards) CARDS_PAD.toPx() else 0f }
    SideEffect {
        drag.columns = board.columns
        drag.sort = board.options.sort
        drag.pad = pad
    }
    // In the same frame as its new place, so a dropped card isn't drawn twice.
    remember(board) {
        drag.shownIn(board.columns)
        board
    }
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(drag.dropped) {
        if (drag.dropped == null) return@LaunchedEffect
        written()
        delay(DROP_ANSWER_MS)
        drag.settle()
    }
    var origin by remember { mutableStateOf(Offset.Zero) }
    // Where the bar begins, however far down the board goes on under it or, its page's header not folded, off the screen.
    var screen by remember { mutableIntStateOf(0) }
    var bottom by remember { mutableFloatStateOf(0f) }
    RevealCard(ui, board, state, drag, page) { (bottom - screen).coerceAtLeast(0f) }
    val fling = rememberColumnFling(state)
    // A drag's edge scroll leaves the board between columns: once it's dropped, it snaps to the nearest.
    var dragged by remember { mutableStateOf(false) }
    LaunchedEffect(drag.card == null) {
        if (drag.card != null) dragged = true
        else if (dragged) state.scroll { with(fling) { performFling(0f) } }
    }
    val under = with(LocalDensity.current) { bottomRoom().toPx() }
    val clear by rememberUpdatedState { screen - under }
    val haptics = rememberHaptics()
    // A card held and let go still is selected, as a row is.
    val hold = LocalRowSelection.current.hold
    val edge = with(LocalDensity.current) { EDGE.toPx() }
    val lifted = drag.card
    // Held near the board's sides, it scrolls to the next column; near a column's top or bottom, that column scrolls.
    if (lifted != null) {
        LaunchedEffect(Unit) {
            // How far to scroll the board (x) and the column under the finger (y) a frame: 0 away from the sides.
            fun push(): Offset {
                // On Quick edit or Browse, the board stays still under it.
                if (drag.away) return Offset.Zero
                val left = origin.x
                val right = left + state.layoutInfo.viewportSize.width
                val dx = when {
                    drag.finger.x < left + edge && state.canScrollBackward -> -SPEED
                    drag.finger.x > right - edge && state.canScrollForward -> SPEED
                    else -> 0f
                }
                val key = drag.slot()?.key
                val box = key?.let { drag.bounds[it] }
                val list = key?.let { drag.lists[it] }
                val dy = when {
                    box == null || list == null -> 0f
                    drag.finger.y < box.top + edge && list.canScrollBackward -> -SPEED
                    drag.finger.y > minOf(box.bottom, clear()) - edge && list.canScrollForward -> SPEED
                    else -> 0f
                }
                return Offset(dx, dy)
            }
            while (true) {
                // Frames only while it's held near a side.
                snapshotFlow { push() != Offset.Zero }.first { it }
                withFrameNanos { }
                val p = push()
                if (p.x != 0f) state.dispatchRawDelta(p.x)
                if (p.y != 0f) drag.slot()?.key?.let { drag.lists[it] }?.dispatchRawDelta(p.y)
            }
        }
    }
    // + held at the board's side turns it too, a column at a time.
    val motion = LocalMotion.current
    PlusTurns(
        ui, rememberCoroutineScope(),
        board = { Rect(origin, state.layoutInfo.viewportSize.toSize()) },
        can = { if (it < 0) state.canScrollBackward else state.canScrollForward },
    ) { way -> state.inMiddle()?.let { state.toMiddle((it + way).coerceIn(shown.indices), motion) } }
    Box(
        modifier
            .fillMaxWidth()
            .then(if (page != null) Modifier.headerFirst(page) else Modifier)
            .onGloballyPositioned {
                origin = it.positionInRoot()
                screen = it.findRootCoordinates().size.height
                bottom = origin.y + it.size.height
            }
            .then(if (onDrop != null) Modifier.boardDrag(drag, { origin }, haptics::press, onDrop, hold = { hold }, listDrop = LocalListDrop.current) else Modifier),
    ) {
        LazyRow(
            Modifier.fillMaxSize().testTag("board"),
            state = state,
            contentPadding = PaddingValues(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            flingBehavior = fling,
        ) {
            items(shown, key = { it.key }, contentType = { if (it is Shown.Tasks) "column" else it.key }) { col ->
                when (col) {
                    Shown.Schedule -> ScheduleColumn(board.schedule, cards, ui, onOpenEvent, Modifier.width(width), page)
                    Shown.Routines -> RoutinesColumn(board.routines, board.id.isEmpty(), routineAddLabel(board.id, board.name), routineTaps, faces, ui, Modifier.width(width), takesRoutines, page, cards)
                    is Shown.Tasks -> TasksColumn(board, col.column, cards, board.options.lines, board.options.view, ui, onOpenTask, onCheck, drag, menus, onAddSection != null, Modifier.width(width), tone, page, onOpenEvent, todayIcon)
                    is Shown.End -> Column(Modifier.width(width).fillMaxHeight().testTag("board-end")) {
                        if (col.add && onAddSection != null) AddSection(onAddSection)
                        col.done?.let {
                            DisposableEffect(drag) { onDispose { drag.doneBounds = null } }
                            // An open card let go on it is checked off: lit under it.
                            val over = remember(drag) { derivedStateOf { drag.overDone } }
                            DoneColumn(
                                it, ui, onOpenTask, onCheck,
                                Modifier.fillMaxWidth().weight(1f).onGloballyPositioned { at -> drag.doneBounds = Rect(at.positionInRoot(), at.size.toSize()) }.litOver(DONE, over),
                            )
                        }
                    }
                }
            }
        }
        if (lifted != null) {
            // Where it would go: a line in that column.
            val slot by remember { derivedStateOf { drag.slot() } }
            slot?.let { sl ->
                val box = drag.bounds[sl.key]
                if (box != null) {
                    Box(
                        Modifier
                            .graphicsLayer { translationX = box.left - origin.x; translationY = sl.lineY - origin.y - 1.dp.toPx() }
                            .width(with(LocalDensity.current) { box.width.toDp() })
                            .padding(horizontal = 12.dp)
                            .height(2.dp)
                            .background(LocalColors.current.primary, RoundedCornerShape(1.dp))
                            .testTag("drop-line"),
                    )
                }
            }
        }
        // The lifted card, following the finger; dropped, it stays on its column until the core's board has it.
        (lifted ?: drag.dropped?.takeUnless { drag.outOfSight })?.let { shownCard ->
            Box(
                Modifier
                    .graphicsLayer {
                        val at = drag.copyAt()?.minus(origin)
                        alpha = if (at == null) 0f else 1f
                        translationX = at?.x ?: 0f
                        translationY = at?.y ?: 0f
                        scaleX = LIFT_SCALE
                        scaleY = LIFT_SCALE
                        shadowElevation = 8.dp.toPx()
                        shape = RoundedCornerShape(CARD_RADIUS)
                        clip = true
                    }
                    .dragCopy(LocalListDrop.current, lifted != null, inset = 0.dp, corner = CARD_RADIUS, at = { drag.finger - drag.grip }, grip = { drag.grip.y })
                    .width(if (cards) width - CARDS_PAD * 2 else width)
                    .background(LocalColors.current.background)
                    .onlyDrawn("lifted-${shownCard.id}"),
            ) {
                BoardCardView(shownCard, cards, board.options.lines, board.options.view, ui, {}, { _, _ -> }, copy = true)
            }
        }
    }
}

/** How near a side a lifted card scrolls the board or its column, and how far a frame. */
private val EDGE = 48.dp
private const val SPEED = 18f

/** How much of a column a slow pull goes to turn to the next one: the calendar's pages turn as early. */
internal const val TURN = 0.25f

/** A phone's flick this fast (a second) turns a column, however short: a small slow nudge stays below. */
private val FLICK = 125.dp

/** Compose's own limit for a snap: a fling below it goes to the nearest. */
private val QUICK = 400.dp

/**
 * The board's fling: it snaps a column to the middle. A quick swipe goes on to the next one (stock);
 * let go slowly, the column turns once it was pulled past a quarter ([TURN]), not only past half.
 * On a phone it turns one column however fast the swipe was, and for a gentle one too ([gentleFlicks]); a tablet's, with several in sight, runs on.
 */
@Composable
private fun rememberColumnFling(state: LazyListState): FlingBehavior {
    val quick = with(LocalDensity.current) { QUICK.toPx() }
    val phone = isPhone()
    val provider = remember(state, quick, phone) { ColumnSnap(state, quick, one = phone) }
    LaunchedEffect(provider) { snapshotFlow { state.isScrollInProgress }.collect { if (!it) provider.rested() } }
    val snap = rememberSnapFlingBehavior(provider)
    return if (phone) gentleFlicks(snap) else snap
}

/**
 * [snap] on a phone's board: a gentle flick (from [FLICK]) turns a column too, as on the website (XGaGiSrD).
 * Compose lets only one from [QUICK] turn, with no way to say otherwise: so it's told a gentle one was that fast.
 */
@Composable
internal fun gentleFlicks(snap: TargetedFlingBehavior): TargetedFlingBehavior {
    val density = LocalDensity.current
    return remember(snap, density) {
        val gentle = with(density) { FLICK.toPx()..QUICK.toPx() }
        object : TargetedFlingBehavior {
            override suspend fun ScrollScope.performFling(initialVelocity: Float, onRemainingDistanceUpdated: (Float) -> Unit): Float {
                val speed = if (abs(initialVelocity) in gentle) gentle.endInclusive.withSign(initialVelocity) else initialVelocity
                return with(snap) { performFling(speed, onRemainingDistanceUpdated) }
            }
        }
    }
}

/** Below [quick] (px/s) a fling is a slow let-go: Compose's own limit for a snap. With [one] a fling goes no further than the next column. */
private class ColumnSnap(
    private val state: LazyListState,
    private val quick: Float,
    private val one: Boolean,
    private val stock: SnapLayoutInfoProvider = SnapLayoutInfoProvider(state, SnapPosition.Center),
) : SnapLayoutInfoProvider by stock {
    /** The column in the middle when the board last stood still, and how far from the middle it was. */
    private var from: Pair<Int, Float>? = null

    /** How far [item]'s middle is from the board's: what scrolls it there. */
    private fun away(item: LazyListItemInfo): Float =
        state.layoutInfo.let { item.offset + item.size / 2f - (it.viewportStartOffset + it.viewportEndOffset) / 2f }

    fun rested() {
        from = state.layoutInfo.visibleItemsInfo.minByOrNull { abs(away(it)) }?.let { it.index to away(it) }
    }

    /** How far a fling runs before it snaps: past other columns, where it may. */
    override fun calculateApproachOffset(velocity: Float, decayOffset: Float): Float =
        if (one) 0f else stock.calculateApproachOffset(velocity, decayOffset)

    override fun calculateSnapOffset(velocity: Float): Float {
        val (index, was) = from ?: return stock.calculateSnapOffset(velocity)
        val items = state.layoutInfo.visibleItemsInfo
        val start = items.firstOrNull { it.index == index }
        if (abs(velocity) >= quick || start == null) return stock.calculateSnapOffset(velocity)
        val pulled = (was - away(start)) / start.size
        if (abs(pulled) !in TURN..1f) return stock.calculateSnapOffset(velocity)
        val next = items.firstOrNull { it.index == index + if (pulled > 0) 1 else -1 }
        return next?.let(::away) ?: stock.calculateSnapOffset(velocity)
    }
}

/**
 * A board's item in its page: the page's height less [insetPx] (the header's room, what stays over
 * it once it scrolled up), the board at its top. (A height under the item's own, `fillParentMaxHeight`'s,
 * was centred in it: room above and below the columns, 6zRmgfRH.)
 */
internal fun LazyItemScope.underHeader(insetPx: Int): Modifier = Modifier
    .layout { m, k ->
        val p = m.measure(k)
        val h = (p.height - insetPx).coerceAtLeast(0)
        layout(p.width, h) { p.place(0, 0) }
    }
    .fillParentMaxHeight()
    .layout { m, k ->
        val h = (k.maxHeight - insetPx).coerceAtLeast(0)
        val p = m.measure(k.copy(minHeight = h, maxHeight = h))
        layout(p.width, k.maxHeight) { p.place(0, 0) }
    }

/**
 * Columns on a [page] whose header folds first: a drag or a fling up scrolls it away before the
 * cards, as on a list's page; back down the cards go first, then the header comes (XGaGiSrD).
 */
@Composable
internal fun Modifier.headerFirst(page: LazyListState): Modifier = nestedScroll(remember(page) { HeaderFirst(page) })

private class HeaderFirst(private val page: LazyListState) : NestedScrollConnection {
    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
        if (available.y < 0f) Offset(0f, -page.dispatchRawDelta(-available.y)) else Offset.Zero
}

/** A phone's width (the web's `shell.phone`), not a tablet's: the window's, so a board stays as it is when a task opens beside it. */
@Composable
internal fun isPhone(): Boolean = LocalColumns.current.count == 1 && LocalConfiguration.current.screenWidthDp < 600

/** A column's width: most of a phone's screen (the web's `85vw`), else the web's default column. */
@Composable
internal fun columnWidth(chosen: Int?): Dp {
    val most = LocalConfiguration.current.screenWidthDp.dp * 0.85f
    if (isPhone()) return most
    val own = (chosen ?: COLUMN_WIDTH).dp
    // (Beside an open task the next column still shows.)
    return if (LocalBesideTask.current != null) min(own, most) else own
}

/** A column's width on a tablet (dp): the default and the range View options' Column width offers (the web's `board-column-width.ts`). */
const val COLUMN_WIDTH = 320
const val MIN_COLUMN_WIDTH = 200
const val MAX_COLUMN_WIDTH = 640

/** The bottom's room under a page that lays itself out, and what the bottom bar takes of one that runs on under it. */
@Composable
internal fun bottomRoom(): Dp = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + 96.dp + barGrown()

// @feature:board.cards
@Composable
private fun TasksColumn(
    board: BoardModel,
    column: BoardColumn,
    cards: Boolean,
    lines: Int,
    view: ViewConfig,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    drag: BoardDrag,
    menus: SectionMenus?,
    adds: Boolean,
    modifier: Modifier,
    tone: Color?,
    page: LazyListState?,
    onOpenEvent: (String) -> Unit,
    todayIcon: List<String>?,
) {
    val c = LocalColors.current
    // (Saved with the page: the column is where it was after a task, another page or a restart.)
    val list = rememberLazyListState()
    DisposableEffect(drag, column.key, list) {
        drag.lists[column.key] = list
        onDispose { if (drag.lists[column.key] === list) drag.lists.remove(column.key) }
    }
    FingerScrolls(list) { drag.onScrolls(it) }
    val room = rememberColumnRoom(ui, column.key, list, page)
    DisposableEffect(column.key) { onDispose { drag.bounds.remove(column.key) } }
    // The tasks without a section: named after the list while it has none, else "No section".
    val head = column.head ?: PartHead.Section("", if (board.hasSections) stringResource(R.string.no_section) else board.name)
    // The column's grey runs to its last card, one rounded box (the web's); the cards run on under the bottom bar.
    Column(modifier.fillMaxHeight().testTag("column-${column.key}")) {
        Column(Modifier.columnBox(cards, list) { room.shiftAt(ui, Float.POSITIVE_INFINITY) }) {
            // A section's column: its ⋯ (rename, move, delete) and its name edited in place, as a list's section heading.
            // @feature:board.columns
            val section = (column.head as? PartHead.Section)?.takeIf { menus != null }
            PartHeadingRow(
                head, folded = false, onTap = null,
                // An empty section takes + by its name: it has no card to go beside.
                modifier = Modifier.plusTarget(ui, PlusSpot.Section(column.section.orEmpty()).takeIf { column.cards.isEmpty() && board.options.group == "section" }),
                tone = tone.takeIf { head is PartHead.Section },
                title = if (section != null && menus?.renaming == section.id) ({ SectionNameField(menus) { menus.renamed(section, it) } }) else null,
                end = if (section != null && menus != null) ({ ColumnMenu(section, column.count, menus, adds) }) else null,
                background = if (cards) c.cardsColumn else c.background,
                icon = todayIcon.takeIf { isToday(head) },
            )
            ColumnCards(ui, room, list, cards, Modifier.weight(1f, fill = false).onGloballyPositioned { drag.bounds[column.key] = Rect(it.positionInRoot(), it.size.toSize()) }) {
                // The day's events, one item: the cards' places start after it ([BoardColumn.first]).
                // @feature:calendars.events-in-today
                column.events?.let { day ->
                    item(key = "events", contentType = "events") {
                        // Without a card to go beside, + goes below them, into this day.
                        val spot = plusGroupOf(column.head)?.takeIf { column.cards.isEmpty() }?.let { PlusSpot.Next(Beside(null, before = false, group = it)) }
                        DayEvents(day, cards, onOpenEvent, Modifier.plusTarget(ui, spot))
                    }
                }
                items(column.cards, key = { it.id }, contentType = { "card" }) { card ->
                    // The lifted card's place stays, faint, until the core's board has it elsewhere.
                    Box(Modifier.graphicsLayer { alpha = if ((drag.card ?: drag.dropped)?.id == card.id) 0.35f else 1f }) {
                        BoardCardView(card, cards, lines, view, ui, onOpenTask, onCheck, plusGroupOf(column.head))
                    }
                }
            }
        }
    }
}

/** A column's grey, while the board shows [cards] ([columnGround]; [more] of it while rows part). */
@Composable
internal fun Modifier.columnBox(cards: Boolean, list: LazyListState, more: () -> Float = { 0f }): Modifier =
    if (cards) columnGround(list, LocalColors.current.cardsColumn, more) else this

/** A column's [content], its cards in the grey ([cards]) or its rows, with the [room] they make for + dragged over them. */
// @feature:tasks.add-drag-plus
@Composable
internal fun ColumnCards(ui: Chrome, room: PlusRoom, list: LazyListState, cards: Boolean, modifier: Modifier, content: LazyListScope.() -> Unit) {
    val pad = if (cards) CARDS_PAD else 0.dp
    val gap = if (cards) CARD_GAP else 0.dp
    // (A page's outline is 8 dp from its edges; a column's as wide as its cards.)
    val side = if (cards) CARDS_PAD - 8.dp else 0.dp
    Box(modifier.fillMaxWidth()) {
        LazyColumn(
            Modifier.fillMaxWidth().plusColumn(ui, room, list, side, gap),
            state = list,
            contentPadding = PaddingValues(start = pad, end = pad, bottom = pad + columnRoom()),
            verticalArrangement = Arrangement.spacedBy(gap),
            content = content,
        )
        PlusOutline(ui, room, side)
    }
}

/** The + of list [id]'s routines column, named [name]: (a smart view's board, Today's, has no list: one of the user's own.) */
@Composable
internal fun routineAddLabel(id: String, name: String): String =
    if (id.isEmpty()) stringResource(R.string.habit_new) else stringResource(R.string.habit_add_to_list, name)

/**
 * A list's (or an area's) [routines] as a column before the tasks' (`ListHabits.svelte` `column`):
 * its heading a section's (a board's columns don't fold) with the + ([addLabel]) that makes one
 * in this list, and the list page's routine rows, each on a card while the board shows [cards].
 * Tasks aren't dropped here; + is, where it [takesPlus], for a new routine there.
 */
// @feature:board.habits-column @feature:areas.board
@Composable
internal fun RoutinesColumn(routines: List<ListRoutine>, today: Boolean, addLabel: String, taps: RoutineTaps, faces: RoutineFaces, ui: Chrome, modifier: Modifier, takesPlus: Boolean = false, page: LazyListState? = null, cards: Boolean = false) {
    val c = LocalColors.current
    val list = rememberLazyListState()
    FingerScrolls(list) { ui.listDragging = it }
    val room = rememberColumnRoom(ui, "routines", list, page)
    val plus = ui.takeIf { takesPlus }
    Column(modifier.fillMaxHeight().testTag("habits-column")) {
        Column(Modifier.columnBox(cards, list) { room.shiftAt(ui, Float.POSITIVE_INFINITY) }) {
            val add = taps.add
            HeadingRow(
                stringResource(R.string.list_habits),
                folded = false,
                onTap = null,
                modifier = Modifier.testTag("habits-heading"),
                icon = LucidePaths.Repeat,
                iconColor = c.mutedForeground,
                end = add?.let { a -> { HeadingIconButton(LucidePaths.Plus, addLabel, "list-habits-add", c.mutedForeground, a) } },
                background = if (cards) c.cardsColumn else c.background,
            )
            ColumnCards(ui, room, list, cards, Modifier.weight(1f, fill = false)) {
                items(routines, key = { it.id }, contentType = { "routine" }) { r ->
                    // (A list's are in its order; Today's in the user's own, the done ones last.)
                    val (before, after) = if (today) todaySpots(routines, r) else routineSpots(routines.map { it.id }, r.id)
                    val below = if (today) todayBelow(r) else RoutineSpot.Beside(r.id, before = false)
                    Box(Modifier.plusRoutine(plus, r.id, before, after).cardBox(cards)) { ListRoutineRow(r, taps, faces[r.listId].orEmpty(), below = routineBelow(plus, below)) }
                }
            }
        }
    }
}

/**
 * A column's ⋯: a phone's opens the page's sheet ([menus]); a tablet's drops a stock menu down
 * from the ⋯ itself, as the web's SectionHeader off a phone.
 */
// @feature:board.columns
@Composable
private fun ColumnMenu(section: PartHead.Section, count: Int, menus: SectionMenus, adds: Boolean) {
    val phone = isPhone()
    Box {
        SectionMenuButton(section.id) { menus.open = section.id }
        if (!phone) {
            SectionDropdown(
                expanded = menus.open == section.id,
                count = count,
                first = section.first,
                last = section.last,
                sideways = true,
                adds = adds,
                onDismiss = { if (menus.open == section.id) menus.open = null },
            ) { menus.pick(section, it) }
        }
    }
}

/**
 * A card: its task's row and its subtasks' under it, on white while the board shows cards (the web's
 * `[data-board-card]`). [plusGroup]: its column's, which + let go beside the card adds in. [copy]: the
 * one under the finger, whose place on the board is another's.
 */
@Composable
internal fun BoardCardView(card: BoardCard, cards: Boolean, lines: Int, view: ViewConfig, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onCheck: (TaskRow, Boolean) -> Unit, plusGroup: PlusGroup? = null, copy: Boolean = false) {
    val c = LocalColors.current
    val half = if (cards) CARD_GAP / 2 else 0.dp
    val shows = remember(view.card) { RowShows(view.shows("date"), view.shows("tags"), view.shows("people"), view.shows("counts")) }
    Column(
        Modifier
            .fillMaxWidth()
            .testTag("card-${card.id}")
            .cardBox(cards),
    ) {
        TaskRowView(
            task = card.row.task,
            ui = ui,
            onOpen = { onOpenTask(card.row.task) },
            onCheck = onCheck,
            lines = lines,
            shows = shows,
            description = card.row.description,
            plus = card.row.plus,
            plusGroup = plusGroup.takeUnless { card.row.plus },
            above = half,
            under = if (card.subtasks.isEmpty()) half else 0.dp,
            copy = copy,
        )
        // (By task: one ticked off keeps its own row while another before it goes.)
        for (sub in card.subtasks) key(sub.task.id) {
            TaskRowView(
                task = sub.task,
                ui = ui,
                onOpen = { onOpenTask(sub.task) },
                onCheck = onCheck,
                lines = lines,
                shows = shows,
                description = sub.description,
                modifier = Modifier.padding(start = INDENT * sub.depth),
                under = if (sub === card.subtasks.last()) half else 0.dp,
                sub = true,
                copy = copy,
            )
        }
    }
}

/** What's on a column's card, while the board shows [cards]: a task, a routine or an event. */
@Composable
internal fun Modifier.cardBox(cards: Boolean): Modifier =
    if (cards) clip(RoundedCornerShape(CARD_RADIUS)).background(LocalColors.current.cardsCard) else this

/** + Add section, atop the board's last column (`BoardView.svelte`'s `board-end`): a quiet stock text button. */
// @feature:board.columns
@Composable
private fun AddSection(onAdd: (name: String) -> Unit) {
    val c = LocalColors.current
    val name = stringResource(R.string.add_section)
    TextButton({ onAdd(name) }, Modifier.testTag("board-add-section")) {
        Ico(LucidePaths.Plus, c.subtleForeground, 16.dp)
        Spacer(Modifier.width(6.dp))
        Txt(stringResource(R.string.add_section), Type.row, c.subtleForeground)
    }
}

// @feature:board.completed-column
@Composable
private fun DoneColumn(tasks: List<TaskRow>, ui: Chrome, onOpenTask: (TaskRow) -> Unit, onCheck: (TaskRow, Boolean) -> Unit, modifier: Modifier) {
    val c = LocalColors.current
    val list = rememberLazyListState()
    FingerScrolls(list) { ui.listDragging = it }
    Column(modifier.fillMaxHeight().testTag("column-done")) {
        PartHeadingRow(PartHead.Completed, folded = false, onTap = null, background = c.background)
        LazyColumn(Modifier.fillMaxWidth(), list, contentPadding = PaddingValues(bottom = columnRoom())) {
            items(tasks, key = { it.id }, contentType = { "done" }) { t ->
                TaskRowView(task = t, ui = ui, onOpen = { onOpenTask(t) }, onCheck = onCheck)
            }
        }
    }
}

/** A subtask's indent in a card (the list's). */
private val INDENT = 24.dp

/** The web's `--cards-pad`, `--cards-radius`, a card's `rounded-lg` and the gap under it. */
internal val CARDS_PAD = 9.dp
internal val CARDS_RADIUS = 12.dp
private val CARD_RADIUS = 8.dp
internal val CARD_GAP = 6.dp

// Samples ------------------------------------------------------------------------------------------

private fun t(id: String, title: String, done: Boolean = false) = TaskRow(id, title, done, "work")

private fun card(id: String, title: String, vararg subs: String) =
    BoardCard(PartRow(t(id, title), 0), subs.mapIndexed { i, s -> PartRow(t("$id-$i", s), 1) })

/** A board with a "No section" column, two sections (one empty) and completed tasks, for previews and the screenshot test. */
internal val sampleBoard = BoardModel(
    id = "work",
    name = "Work",
    options = ListOptions(
        group = "section", sort = "manual", dir = "asc", doneMode = DoneMode.Off,
        groupings = listOf("section", "due", "priority", "tag"), sortings = listOf("manual", "due", "priority", "title", "changed"),
        view = ViewConfig("section", "manual", "asc", cards = true),
    ),
    hasSections = true,
    columns = listOf(
        BoardColumn("none", "none", null, listOf(card("n1", "Call the landlord")), 1),
        BoardColumn(
            "sec:s1", "sec:s1", PartHead.Section("s1", "Doing", first = true),
            listOf(card("a", "Write the quarterly report", "Collect the numbers", "Draft the summary"), card("b", "Book the flights to Lisbon")),
            2,
        ),
        BoardColumn("sec:s2", "sec:s2", PartHead.Section("s2", "Next week", last = true), emptyList(), 0),
    ),
    done = listOf(t("d1", "Renew the passport", done = true)),
    doneColumn = true,
)
