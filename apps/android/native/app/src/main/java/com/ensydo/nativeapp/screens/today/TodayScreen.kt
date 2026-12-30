package com.ensydo.nativeapp.screens.today

import androidx.compose.ui.unit.Dp
import com.ensydo.nativeapp.screens.list.LocalPickDoneKind
import com.ensydo.nativeapp.screens.list.CompletedHeading
import com.ensydo.nativeapp.screens.list.over
import com.ensydo.nativeapp.ui.StuckHead
import androidx.compose.runtime.State
import com.ensydo.nativeapp.ui.GroupPlace
import com.ensydo.nativeapp.ui.noPlaces
import com.ensydo.nativeapp.ui.STUCK
import com.ensydo.nativeapp.ui.sticks
import com.ensydo.nativeapp.ui.rememberStuckHead
import com.ensydo.nativeapp.ui.SectionHeads
import com.ensydo.nativeapp.screens.list.ChipTaps
import com.ensydo.nativeapp.screens.list.FilterBar
import com.ensydo.nativeapp.screens.list.rememberChipTaps
import com.ensydo.nativeapp.screens.smart.ColumnDrop
import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import com.ensydo.nativeapp.screens.list.HeadingIconButton
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.list.headingIcon
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.runtime.derivedStateOf
import com.ensydo.nativeapp.ui.IslandSection
import com.ensydo.nativeapp.screens.list.PageJump
import com.ensydo.nativeapp.screens.list.SectionJumpMenu
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.headIsland
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.sectionTone
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.headingText
import com.ensydo.nativeapp.screens.list.PageFilter
import com.ensydo.nativeapp.screens.list.rememberPageFilter
import com.ensydo.nativeapp.screens.list.PageFilterInSight
import com.ensydo.nativeapp.screens.list.underHead
import com.ensydo.nativeapp.screens.smart.SmartViewCard
import com.ensydo.nativeapp.ui.HeaderMenu
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.lucide.Star
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineLayer
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.RoutineFaces
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.rememberRoutineFaces
import com.ensydo.nativeapp.screens.routines.Taps
import com.ensydo.nativeapp.screens.routines.routineBlock
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.ui.tap
import androidx.compose.foundation.lazy.LazyListItemInfo
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.onboarding.GetStartedSlot
import com.ensydo.nativeapp.screens.onboarding.getStartedShows
import com.ensydo.nativeapp.screens.onboarding.TodayEmpty
import com.ensydo.nativeapp.RowArea
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.plusTarget
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalListMargin
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PageLoading
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.screens.calendar.EventSheet
import com.ensydo.nativeapp.screens.calendar.EventRowView
import com.ensydo.nativeapp.screens.calendar.NowLine
import com.ensydo.nativeapp.screens.calendar.heldEvent
import com.ensydo.nativeapp.screens.calendar.nowBefore
import androidx.compose.runtime.produceState
import kotlinx.coroutines.delay
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import com.ensydo.nativeapp.screens.calendar.BETWEEN
import com.ensydo.nativeapp.screens.calendar.afterLine
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.screens.list.partTone
import com.ensydo.nativeapp.ui.Grounded
import com.ensydo.nativeapp.ui.GroupHead
import com.ensydo.nativeapp.ui.GroupedPage
import com.ensydo.nativeapp.ui.PageGroups
import com.ensydo.nativeapp.ui.above
import com.ensydo.nativeapp.ui.RowRoom
import com.ensydo.nativeapp.ui.groupGlide
import com.ensydo.nativeapp.ui.rememberUnfolded
import com.ensydo.nativeapp.ui.groupPlace
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.pageLine
import com.ensydo.nativeapp.ui.pageInset
import com.ensydo.nativeapp.ui.pageTone
import com.ensydo.nativeapp.ui.rememberPageGroups
import com.ensydo.nativeapp.ui.rowArrives
import com.ensydo.nativeapp.ui.rowGlides
import com.ensydo.nativeapp.ui.rowLeaves
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import com.ensydo.nativeapp.screens.list.DragScroll
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.screens.list.nearestSlot
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LocalRowDrag
import com.ensydo.nativeapp.ui.RowDrag
import com.ensydo.nativeapp.ui.rememberHaptics
import com.ensydo.nativeapp.ui.LayoutKeys
import androidx.compose.ui.geometry.Offset

/**
 * Today, from its view model: the screen's state in, taps out. The routines due today check in on
 * Today's day and open their details over it, through [routines] ([RoutineLayer]).
 */
@Composable
fun TodayScreen(
    vm: TodayViewModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routines: RoutineLayerViewModel? = null,
    local: Boolean = false,
    /** The new navigation's: the routines as circles, "Routines ›" opening them all; null: rows. */
    onAllRoutines: (() -> Unit)? = null,
    /** What the circles say when none is due. */
    hint: RoutineHintViewModel? = null,
    /** A task let go on another group: the core's batch `dropToday` value for it ([TodayModel.drops]). */
    onDrop: ((id: String, to: Any) -> Unit)? = null,
    /** A card let go in another column of the view's board: the core's batch `dropColumn`. */
    onDropColumn: ((ColumnDrop) -> Unit)? = null,
    /** Overdue's Reschedule: the day picked ([RescheduleSheet]). */
    onReschedule: ((to: String) -> Unit)? = null,
) {
    val state by vm.state.collectAsState()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val folded by vm.routinesFolded.collectAsState()
    val scheduleFolded by vm.scheduleFold.folded.collectAsState()
    val folds by vm.folds.folded.collectAsState()
    // Today as a board (View options' Layout, Sk7dTdLv): the core's columns in place of the day's list.
    // @feature:views.smart-board
    val boardState by vm.board.collectAsState()
    val asBoard = vm.showsBoard.collectAsState().value
    val today = (if (asBoard) (boardState as? ScreenState.Ready)?.model?.today else (state as? ScreenState.Ready)?.model?.date).orEmpty()
    val taps = remember(routines, today, ui) {
        if (routines == null) {
            RoutineTaps()
        } else {
            RoutineTaps(
                check = { r -> if (today.isNotEmpty()) routines.checkin(r.id, today, Taps.ring()) },
                skip = { r -> if (today.isNotEmpty()) routines.checkin(r.id, today, Taps.skip()) },
                open = { open = it },
                join = { routines.join(it) },
                // + makes one of the user's own (`ListHabits.svelte` without a list).
                add = { ui.openRoutineEditor(RoutineEditing.New()) },
                screens = routines.screens,
            )
        }
    }
    val noneDue = hint?.none?.collectAsState()?.value ?: NoneDue.Hidden
    // The "now" line between the day's events moves with the clock, once a minute (the web's).
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(MINUTE_MS - System.currentTimeMillis() % MINUTE_MS)
            value = System.currentTimeMillis()
        }
    }
    var openEvent by rememberSaveable { mutableStateOf<String?>(null) }
    // @feature:views.page-filter
    val pageFilter = rememberPageFilter(ui, vm.look, vm::setQuery, slow = (state as? ScreenState.Ready)?.model?.windowed == true)
    // @feature:tags.filter
    val chips = rememberChipTaps(vm.look, vm::cycleDone, vm::resetFilter, vm::setFilter, vm::allTags)
    // @feature:keys.layout
    LayoutKeys(ui, onLayout = vm::setLayout)
    // @feature:board.column-width
    val columnWidth by vm.columnWidth.collectAsState()
    Box(Modifier.fillMaxSize()) {
        if (asBoard) TodayBoard(boardState, ui, onOpenTask, onCheck, vm::showDone, taps, pageFilter, chips = chips, onOpenEvent = { openEvent = it }, onDropColumn = onDropColumn, columnWidth = columnWidth) else CompositionLocalProvider(LocalPickDoneKind provides remember(vm) { vm::doneKind }) { TodayContent(
            state,
            ui,
            rememberLazyListState(),
            onOpenTask,
            onCheck,
            taps,
            folded,
            vm::toggleRoutines,
            scheduleFolded = scheduleFolded,
            onFoldSchedule = vm.scheduleFold::toggle,
            now = now,
            onOpenEvent = { openEvent = it },
            onWindow = vm::window,
            onView = { ui.headerMenu = HeaderMenu.View },
            chips = chips,
            onAllRoutines = onAllRoutines,
            noneDue = noneDue,
            onCloseHint = { hint?.close() },
            pageFilter = pageFilter,
            onDrop = onDrop,
            onReschedule = onReschedule,
            onDoneOff = { vm.setDoneMode(DoneMode.Off) },
            folded = folds,
            onToggleFold = vm.folds::toggle,
        ) }
        // View options (4jaNp1Lu): Today's sort, grouping and Overdue place, kept on this device.
        val options = if (asBoard) (boardState as? ScreenState.Ready)?.model?.board?.options else (state as? ScreenState.Ready)?.model?.options
        SmartViewCard(
            ui,
            options,
            vm::setView,
            overdue = true,
            board = asBoard,
            onLayout = vm::setLayout,
            columnWidth = columnWidth,
            onColumnWidth = vm::setColumnWidth,
            onColumnWidthDrag = vm::dragColumnWidth,
        )
        if (routines != null) RoutineLayer(routines, ui, open, { open = it }, local, all = true)
    }
    EventSheet(openEvent, { key -> heldEvent(key, vm::holdEvent, vm::releaseEvent) }, vm::makeEventTask, onDismiss = { openEvent = null })
}

private const val MINUTE_MS = 60_000L

/**
 * Today's page for a state: stateless, so previews and the screenshot test draw it from a fixed
 * model. The day's calendar events come first, under Schedule (the web's `ScheduleBlock`), then
 * the routines due today, then each section is a heading and its rows; a row is the list's
 * [TaskRowView]. [now] places the "now" line between the events.
 */
@Composable
fun TodayContent(
    state: ScreenState<TodayModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routineTaps: RoutineTaps = RoutineTaps(),
    routinesFolded: Boolean = false,
    onFoldRoutines: () -> Unit = {},
    /** The Schedule's events folded away under its heading (the web's `schedule:today`). */
    scheduleFolded: Boolean = false,
    /** The Schedule's heading tapped: folds or unfolds it; null: it doesn't fold. */
    onFoldSchedule: (() -> Unit)? = null,
    now: Long = System.currentTimeMillis(),
    onOpenEvent: (String) -> Unit = {},
    onWindow: (Int, Int) -> Unit = { _, _ -> },
    /** The header's View button (View options); null: none. */
    onView: (() -> Unit)? = null,
    /** The filter chips' taps. */
    chips: ChipTaps = ChipTaps(),
    /** Draws the routines as circles ([RoutineCircles]); null: rows under a heading that folds. */
    onAllRoutines: (() -> Unit)? = null,
    /** What the circles say when none is due today, and the hint's ×. */
    noneDue: NoneDue = NoneDue.Hidden,
    onCloseHint: () -> Unit = {},
    /** The page filter (⋮'s Filter tasks): its field under the title while it's open. */
    pageFilter: PageFilter? = null,
    /** A task let go on another group: the core's batch `dropToday` value for it ([TodayModel.drops]). */
    onDrop: ((id: String, to: Any) -> Unit)? = null,
    /** Overdue's Reschedule: the day picked ([RescheduleSheet]); null: no Reschedule. */
    onReschedule: ((to: String) -> Unit)? = null,
    /** Completed's heading tapped: the section goes, the chip off (SmartView.svelte's DoneSection); null: none. */
    onDoneOff: (() -> Unit)? = null,
    /** The groups folded away, by their key ([TodayModel.foldKey]). */
    folded: Set<String> = emptySet(),
    /** A group's heading tapped: folds or unfolds it; null: none folds. */
    onToggleFold: ((key: String) -> Unit)? = null,
) {
    val c = LocalColors.current
    val today = (state as? ScreenState.Ready)?.model?.date
    // @feature:tasks.reschedule
    var rescheduling by remember { mutableStateOf(false) }
    val reschedule = onReschedule?.takeIf { ((state as? ScreenState.Ready)?.model?.reschedule ?: 0) > 0 }?.let { { rescheduling = true } }
    val head = PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.amber500, subtitle = longDate(today))
    val whole = (state as? ScreenState.Ready)?.model
    // The groups folded away without their rows: everything below lays out what's left.
    // @feature:views.sort-group
    val ready = remember(whole, folded) { whole?.folded(folded) }
    val unfolded = rememberUnfolded(folded)
    // A row dragged to another group (tasks.drag-reorder): the task and its group; while it's held,
    // every shown list and This Evening show, the empty ones too (the web's `groupSlots`).
    var dragging by remember { mutableStateOf<Pair<String, String>?>(null) }
    // Who checked in to today's routines: each list's people, watched once per list.
    val faces = rememberRoutineFaces((state as? ScreenState.Ready)?.model?.routines.orEmpty(), routineTaps.screens)
    // The section under the pill (C3b, 3KkysFsI): each heading's list item, and the part an item on
    // screen is in from its key; only the section's key is read here, not every frame.
    val model = remember(ready, dragging != null) { if (dragging != null) ready?.dragging() else ready }
    val density = LocalDensity.current
    val line = pageLine()
    val linePx = with(density) { line.roundToPx() }
    // The day as groups (P8CiNqqg): each one's colour, from the model once.
    val tones = remember(model, c) { model?.let { m -> m.groups.associate { it.key to c.groupTone(it) } + (SCHEDULE to null) + (ROUTINES to null) }.orEmpty() }
    val groups = rememberPageGroups(tones, c.pageTone(head))
    val topped = getStartedShows(ui.start)
    // (The circles are one item, as the folded block's heading; so is what stands in their place.)
    val scheduleOpened = rememberUnfolded(scheduleFolded)
    val routinesOpened = rememberUnfolded(routinesFolded)
    val oneItem = routinesFolded || onAllRoutines != null
    val circles = onAllRoutines?.let { all -> Circles(all, noneDue, onCloseHint) }
    val empty = circles != null && noneDue != NoneDue.Hidden
    val layout = remember(model, oneItem, now, empty, scheduleFolded) { model?.let { todayLayout(it, oneItem, now, empty, scheduleFolded) } }
    val heads = layout?.heads.orEmpty()
    // (Today's heading item holds the room above it: its section starts that much further down.)
    val roomOf = remember(model, groups, empty, topped, density) {
        { k: String -> model?.let { m -> with(density) { roomAbove(m, k, groups, empty, topped).roundToPx() } } ?: 0 }
    }
    val currentKey by remember(model, linePx, roomOf) {
        derivedStateOf { model?.let { m -> todaySectionAt(listState.layoutInfo.visibleItemsInfo, linePx, roomOf) { todaySectionOf(m, it) } } }
    }
    var sectionsOpen by remember { mutableStateOf(false) }
    // Which of the core's items the rows on screen are, for the view model to read around them.
    val shown by rememberUpdatedState(model?.takeIf { it.windowed }?.let { m -> layout?.let { m to it } })
    LaunchedEffect(listState) {
        snapshotFlow {
            val (m, l) = shown ?: return@snapshotFlow null
            val visible = listState.layoutInfo.visibleItemsInfo
            if (visible.isEmpty()) null else coreRange(m, l, visible.first().index, visible.last().index)
        }.collect { range -> if (range != null) onWindow(range.first, range.last + 1) }
    }
    // The title of the section you're in, under a header that stays (6aetNYqr).
    val foldSchedule by rememberUpdatedState(onFoldSchedule)
    val foldRoutines by rememberUpdatedState(onFoldRoutines)
    val taps by rememberUpdatedState(routineTaps)
    val move by rememberUpdatedState(reschedule)
    val doneOff by rememberUpdatedState(onDoneOff)
    val fold by rememberUpdatedState(onToggleFold)
    // What tapping a group's heading does: folds it, or for Completed turns its chip off.
    val headTap = remember { { m: TodayModel, g: TodayGroup -> if (g.section == TodaySection.Done) doneOff else fold?.let { f -> m.foldKey(g)?.let { k -> { f(k) } } } } }
    val sections = remember(model, heads, groups, scheduleFolded, routinesFolded, circles == null, empty, topped) {
        model?.let { m ->
            SectionHeads(
                sectionOf = { _, key -> todaySectionOf(m, key) },
                // (The circles have no title.)
                indexOf = { k -> heads[k].takeIf { k != ROUTINES || circles == null } },
                above = { k -> roomAbove(m, k, groups, empty, topped) },
                folded = { k -> k == SCHEDULE && scheduleFolded || k == ROUTINES && routinesFolded || m.groups.any { it.key == k && it.folded } },
                cap = { groups?.cap(it) },
            ) { k, places ->
                when (k) {
                    SCHEDULE -> ScheduleHead(groups, scheduleFolded, foldSchedule?.let { { foldSchedule?.invoke() } }, STUCK, places)
                    ROUTINES -> GroupHead(groups, k, alone = routinesFolded, key = STUCK, moved = places) { RoutinesHead(routinesFolded, { foldRoutines() }, taps.add) }
                    else -> m.groups.firstOrNull { it.key == k }?.let { SectionTitle(it, groups, move, headTap(m, it), STUCK, places) }
                }
            }
        }
    }
    val stuck = rememberStuckHead(ui, listState, sections)
    val rowDrag = todayDrag(listState, ready, onDrop, { dragging }, { dragging = it }, stuck)
    val look = headerLook()
    // @feature:views.jump-menu
    val jump = remember(model, layout, linePx, roomOf) {
        model?.let { m ->
            PageJump(layout?.order.orEmpty().size, linePx, { currentKey }, { k -> heads[k] }, room = roomOf) { todayJumpSections(m, layout?.order.orEmpty()) }
        }
    }
    PageFilterInSight(pageFilter, listState)
    GroupedPage(groups) { Page(
        head,
        ui,
        listState,
        Modifier.testTag(Route.Today.tag).onGloballyPositioned { rowDrag?.listTop = it.positionInRoot().y },
        flat = look,
        filters = model?.takeIf { look != null && it.chips.any }?.let { m -> { FilterBar(m.chips, chips) } },
        onView = onView,
        underHead = pageFilter.underHead(),
        section = model?.let { m -> currentKey?.let { todayIsland(m, it) } },
        onSection = { sectionsOpen = true },
        sectionMenu = jump?.let { j -> { SectionJumpMenu(j, listState, sectionsOpen) { sectionsOpen = false } } },
        jump = jump,
        stuck = stuck,
        overlay = {
            // Where a lifted row would drop: a line under the group's heading.
            rowDrag?.slot?.let { s -> DropLine { (s.y - listState.layoutInfo.viewportStartOffset).toFloat() } }
        },
    ) {
        when {
            // No frame from the core yet: a spinner, as a list's (SGDiVQ6Z).
            // @feature:lists.loading
            state == ScreenState.Loading -> item(key = "loading", contentType = "loading") { PageLoading() }
            model != null -> {
                // @feature:onboarding.get-started
                item(key = "start", contentType = "start") { GetStartedSlot(ui.start, ui.below) }
                // The filter chips (the web's filter bar above the Schedule), while it has anything to say.
                // (In the header where it has a look of its own; an empty item then, so the rows' indices stay put.)
                if (model.chips.any) {
                    item(key = "filter-bar", contentType = "filter-bar") { if (look == null) FilterBar(model.chips, chips) }
                }
                schedule(model.events, now, onOpenEvent, groups, scheduleFolded, scheduleOpened, onFoldSchedule)
                today(model, ui, onOpenTask, onCheck, routineTaps, faces, routinesFolded, routinesOpened, onFoldRoutines, groups, circles, rowDrag?.let { it::forGroup }, reschedule, headTap, unfolded, topped)
            }
        }
    } }
    if (onReschedule != null) {
        // Nothing left to move (done elsewhere meanwhile): it closes, and stays closed.
        LaunchedEffect(reschedule == null) { if (reschedule == null) rescheduling = false }
        RescheduleSheet(rescheduling && reschedule != null, ready?.reschedule ?: 0, onReschedule) { rescheduling = false }
    }
}

/** What Today's routines draw with as circles. */
private class Circles(val onAll: () -> Unit, val none: NoneDue, val onClose: () -> Unit)
/** The line where a lifted row would drop, centred on [y] (the list's offset space, read when drawn). */
@Composable
private fun DropLine(y: () -> Float) {
    val c = LocalColors.current
    Box(
        Modifier
            .fillMaxWidth()
            .graphicsLayer { translationY = y() - 1.dp.toPx() }
            .padding(horizontal = 16.dp + LocalListMargin.current)
            .height(2.dp)
            .background(c.primary, RoundedCornerShape(1.dp))
            .testTag("drop-line"),
    )
}

/**
 * A Today row's drag ([todayDrag]): each group's [RowDrag] ([forGroup]: its rows lift knowing
 * their group, nothing is looked up on a press), where the line goes ([slot]).
 */
private class TodayDragState(
    private val start: (id: String, group: String) -> Unit,
    private val move: (Offset) -> Unit,
    private val end: (Boolean) -> Unit,
) {
    var slot by mutableStateOf<DropSlot?>(null)
    var listTop by mutableFloatStateOf(0f)
    var finger by mutableFloatStateOf(0f)
    var away by mutableStateOf(false)

    /** Aims again (the page scrolled under the finger). */
    var aimAgain: () -> Unit = {}

    private val groups = HashMap<String, RowDrag>()

    /** The drag of group [key]'s rows; none for Completed's. */
    fun forGroup(key: String): RowDrag? = if (key == DONE) null else groups.getOrPut(key) { RowDrag({ true }, { id -> start(id, key) }, move, { dropped, _ -> end(dropped) }) }
}

/** Completed's group key ([TodayModel.groups]): its rows don't lift. */
private const val DONE = "done"

/**
 * Today's row drag (tasks.drag-reorder), as Upcoming's: a held row lifts, the page shows every
 * group it can go to, and let go under a heading it's dropped there ([onDrop] with the core's
 * `drop`); off the page onto Browse it goes to that list. Null without [onDrop].
 */
@Composable
private fun todayDrag(
    listState: LazyListState,
    ready: TodayModel?,
    onDrop: ((String, Any) -> Unit)?,
    dragging: () -> Pair<String, String>?,
    setDragging: (Pair<String, String>?) -> Unit,
    stuck: StuckHead? = null,
): TodayDragState? {
    val stuckNow by rememberUpdatedState(stuck)
    val density = LocalDensity.current
    val insetPx = with(density) { pageInset().roundToPx() }
    val listDrop by rememberUpdatedState(LocalListDrop.current)
    val haptics by rememberUpdatedState(rememberHaptics())
    val drop by rememberUpdatedState(onDrop)
    val held by rememberUpdatedState(ready)
    val state = remember(onDrop != null) {
        if (onDrop == null) return@remember null
        lateinit var st: TodayDragState
        fun aim() {
            val m = held ?: return
            val from = dragging()?.second ?: return
            val info = listState.layoutInfo
            val items = info.visibleItemsInfo.map { LaidOut(it.key, it.offset, it.offset + it.size) }
            val y = (st.finger - st.listTop).toInt() + info.viewportStartOffset
            val next = nearestSlot(todaySlots(m, from, stuckNow.over(items)), y)
            if (next != null && next.part != st.slot?.part) haptics.tick()
            st.slot = next
        }
        st = TodayDragState(
            start = { id, group ->
                setDragging(id to group)
                // A subtask with a row of its own goes alone (the web's `#withOthers`).
                val rows = held?.groups?.firstOrNull { it.key == group }?.rows
                listDrop?.start(id, alone = rows?.firstOrNull { it.id == id }?.parent != null)
            },
            move = { p ->
                st.finger = p.y
                val lit = listDrop?.lit
                st.away = listDrop?.move(p) == true
                if (st.away) {
                    st.slot = null
                    if (listDrop?.lit != lit && listDrop?.lit != null) haptics.tick()
                } else {
                    aim()
                }
            },
            end = { dropped ->
                val d = dragging()
                val s = st.slot
                setDragging(null)
                st.slot = null
                st.away = false
                val moved = listDrop?.end(dropped && d != null) == true
                val to = s?.let { held?.drops?.get(it.part) }
                if (!moved && dropped && d != null && to != null) drop?.invoke(d.first, to)
            },
        )
        st.also { it.aimAgain = ::aim }
    } ?: return null
    DragScroll(listState, insetPx, { state.listTop }, { state.finger.takeIf { dragging() != null && !state.away } }, { state.aimAgain() }, stuck)
    return state
}

/**
 * Where a task dragged out of group [from] can drop among the laid-out [items]: under the heading
 * of every other group that takes one (a list's, This Evening). Today is sorted by date, so a drop
 * goes to the group, not a place in it.
 */
internal fun todaySlots(model: TodayModel, from: String, items: List<LaidOut>): List<DropSlot> = items.mapNotNull { item ->
    val key = (item.key as? String)?.removePrefix("head:")?.takeIf { it != item.key } ?: return@mapNotNull null
    if (key == from || key !in model.drops) null else DropSlot(key, null, item.bottom)
}

private fun LazyListScope.today(
    model: TodayModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routineTaps: RoutineTaps,
    faces: RoutineFaces,
    routinesFolded: Boolean,
    routinesOpened: Boolean,
    onFoldRoutines: () -> Unit,
    groups: PageGroups?,
    circles: Circles?,
    /** Each group's rows' drag (tasks.drag-reorder), by the group's key. */
    dragOf: ((String) -> RowDrag?)? = null,
    /** Overdue's Reschedule button's tap; null: none. */
    reschedule: (() -> Unit)? = null,
    /** What tapping a group's heading does; null: nothing. */
    headTap: (TodayModel, TodayGroup) -> (() -> Unit)? = { _, _ -> null },
    /** The groups just unfolded ([rememberUnfolded]). */
    unfolded: Set<String> = emptySet(),
    /** Get started stands above it all. */
    topped: Boolean = false,
) {
    val noneDue = circles != null && circles.none != NoneDue.Hidden
    // With Overdue on top, the groups up to it go above the routines (the web's `overdueFirst`).
    val split = model.aboveRoutines
    for (group in model.groups.subList(0, split)) group(group, model.options.lines, ui, onOpenTask, onCheck, groups, model.options.group != "list", dragOf?.invoke(group.key), reschedule, headTap(model, group), model.foldKey(group) in unfolded, roomAbove(model, group.key, groups, noneDue, topped))
    // @feature:habits.today-strip
    val above = roomAbove(model, ROUTINES, groups, noneDue, topped)
    if (circles == null) {
        routineBlock(ROUTINES, model.routines, routinesFolded, routineTaps, faces, groups, above = above, unfolded = routinesOpened, plus = ui, spots = { todaySpots(model.routines, it) }, below = ::todayBelow) {
            RoutinesHead(routinesFolded, onFoldRoutines, routineTaps.add)
        }
    } else if (model.routines.isNotEmpty() || noneDue) {
        item(key = "$ROUTINES:head", contentType = "routine-circles") {
            RoutineCircles(model.routines, routineTaps, circles.onAll, groupGlide().padding(top = above), faces, circles.none, circles.onClose, tuck = model.groups.getOrNull(split)?.headed != false, plus = ui)
        }
    }
    // @feature:onboarding.empty-states
    if (model.empty) item(key = "empty") { Box(Modifier.plusTarget(ui, PlusSpot.End, above = true)) { TodayEmpty(model.allDone, ui.newTask) } }
    for (group in model.groups.subList(split, model.groups.size)) group(group, model.options.lines, ui, onOpenTask, onCheck, groups, model.options.group != "list", dragOf?.invoke(group.key), reschedule, headTap(model, group), model.foldKey(group) in unfolded, roomAbove(model, group.key, groups, noneDue, topped))
}

/** The room above the title of section [key] in its item: none for the page's first, nor for the Schedule; [topped]: Get started stands above it. */
private fun roomAbove(model: TodayModel, key: String, groups: PageGroups?, noneDue: Boolean, topped: Boolean): Dp = when (key) {
    SCHEDULE -> 0.dp
    ROUTINES -> groups.above(first = !topped && model.events.count == 0 && model.aboveRoutines == 0)
    else -> groups.above(first = !topped && startsWith(model, key, noneDue))
}

/** The section at [line], as `sectionAt`: one starts at its title, below the [room] above it in its item. */
internal fun todaySectionAt(visible: List<LazyListItemInfo>, line: Int, room: (String) -> Int, sectionOf: (Any) -> String?): String? {
    var at: LazyListItemInfo? = null
    for (v in visible) {
        val key = v.key as? String
        val above = if (key == "$ROUTINES:head" || key?.startsWith("head:") == true) sectionOf(key)?.let(room) ?: 0 else 0
        if (v.offset + above > line) break
        at = v
    }
    return at?.let { sectionOf(it.key) }
}

/** Whether the group of [key] is the page's first: nothing (the Schedule, the routines or what says [noneDue], an empty state) stands before it. */
private fun startsWith(model: TodayModel, key: String, noneDue: Boolean): Boolean =
    model.events.count == 0 && (model.aboveRoutines > 0 || model.routines.isEmpty() && !noneDue) && !model.empty && model.groups.firstOrNull()?.key == key

/** A group of Today: its heading (none for grouping none) and its rows, cut to [lines] title lines (View options). */
private fun LazyListScope.group(
    group: TodayGroup,
    lines: Int,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    groups: PageGroups?,
    showList: Boolean,
    /** Its rows' drag (tasks.drag-reorder); null: none. */
    drag: RowDrag?,
    /** Overdue's Reschedule button's tap; null: none. */
    reschedule: (() -> Unit)? = null,
    /** Its heading's tap; null: none. */
    onTap: (() -> Unit)? = null,
    /** Just unfolded: its rows come in. */
    unfolded: Boolean = false,
    /** The room above its heading. */
    above: Dp,
) {
    if (group.headed) item(key = "head:" + group.key, contentType = "head") { Box(groupGlide()) { SectionHead(group, groups, above, reschedule, onTap) } }
    itemsIndexed(group.rows, key = { _, it -> group.key + "/" + it.id }, contentType = { _, it -> if (TodayRows.isPlaceholder(it)) "placeholder" else "task" }) { i, t ->
        val place = groupPlace(i, group.rows.size, group.headed && groups?.look?.headed == true)
        // A row outside the window read so far: its room, until its window comes.
        if (TodayRows.isPlaceholder(t)) {
            Grounded(groups, group.key, place) { RowRoom(ROW_HEIGHT) }
            return@itemsIndexed
        }
        Grounded(groups, group.key, place) {
            CompositionLocalProvider(LocalRowDrag provides drag) {
                SwipeRow(
                    task = t,
                    ui = ui,
                    onCheck = onCheck,
                    modifier = Modifier.animateItem(fadeInSpec = rowArrives(ui, t.id, unfolded), placementSpec = rowGlides(), fadeOutSpec = rowLeaves(groups)),
                ) {
                    TaskRowView(
                        task = t,
                        ui = ui,
                        onOpen = { onOpenTask(t) },
                        onCheck = onCheck,
                        // Each row says its list, unless the group's heading names it (SmartView.svelte).
                        showList = showList || group.section == TodaySection.Done,
                        plusGroup = group.plus,
                        lines = lines,
                        // @feature:lists.color-on-tasks
                        tinted = true,
                    )
                }
            }
        }
    }
}

/**
 * A heading of Today: the same as a list's sections' ([HeadingRow], the web's `SectionHeader` in
 * TaskGroups): Pinned, Overdue and Completed as a list's groups, a list's in its icon and colour,
 * This evening with its moon. The room [above] it, as above a list's sections.
 */
@Composable
private fun SectionHead(group: TodayGroup, groups: PageGroups?, above: Dp, reschedule: (() -> Unit)? = null, onTap: (() -> Unit)? = null) {
    Column {
        Spacer(Modifier.height(above))
        Box(Modifier.sticks(group.key)) { SectionTitle(group, groups, reschedule, onTap) }
    }
}

/** [SectionHead] without the gap; [onTap] folds it (Completed's: its chip off); [key], [places]: as [GroupHead]'s. */
@Composable
private fun SectionTitle(group: TodayGroup, groups: PageGroups?, reschedule: (() -> Unit)?, onTap: (() -> Unit)?, key: Any = group.key, places: State<Map<Any, GroupPlace>> = noPlaces) {
    val c = LocalColors.current
    val tag = Modifier.testTag("section-" + group.key)
    GroupHead(groups, group.key, alone = group.rows.isEmpty(), key = key, moved = places) { when (group.section) {
        TodaySection.Pinned -> PartHeadingRow(PartHead.Pinned, folded = group.folded, onTap = onTap, modifier = tag)
        TodaySection.Overdue -> PartHeadingRow(
            PartHead.Group("overdue", null, 0, 0, null, null), folded = group.folded, onTap = onTap, modifier = tag,
            // @feature:tasks.reschedule
            end = reschedule?.let { r -> { RescheduleButton(r) } },
        )
        TodaySection.Done -> CompletedHeading(group.completed, onTap, tag, chips = key != STUCK)
        // Another grouping's (a day, a priority, a tag), as a view's group.
        TodaySection.Group -> group.head?.let { PartHeadingRow(it, folded = group.folded, onTap = onTap, modifier = tag) }
        TodaySection.Evening -> HeadingRow(
            stringResource(R.string.this_evening), folded = group.folded, onTap = onTap, modifier = tag,
            icon = LucidePaths.Moon, iconColor = c.mutedForeground,
        )
        TodaySection.List -> HeadingRow(
            group.name.orEmpty(), folded = group.folded, onTap = onTap, modifier = tag,
            tone = sectionTone(group.color, group.inbox),
            lead = { ListMark(group.inbox, group.color, group.icon, size = headingIcon()) },
        )
    } }
}

/** The colour of a group of Today: its heading's own, or its list's; null: the page's. Completed is quiet. */
private fun EnsydoColors.groupTone(g: TodayGroup): Color? = when (g.section) {
    TodaySection.Pinned -> violet500
    TodaySection.Overdue -> destructive
    TodaySection.Done -> mutedForeground
    TodaySection.Evening -> null
    TodaySection.List -> tone(g.color)?.fill ?: if (g.inbox) info else primary
    // Another grouping's (a day, a priority, a tag), as a view's group.
    TodaySection.Group -> partTone(g.head, null)
}

/** The section a list item of Today is in, from its [key]: Schedule, the routines, a group; null for the page's header. */
internal fun todaySectionOf(model: TodayModel, key: Any): String? {
    val k = key as? String ?: return null
    return when {
        k == "head:schedule" || k == "now" || k.startsWith("event:") -> SCHEDULE
        k == "$ROUTINES:head" || k.startsWith("$ROUTINES/") -> ROUTINES
        k.startsWith("head:") -> k.removePrefix("head:")
        else -> model.groups.firstOrNull { k.startsWith(it.key + "/") }?.key
    }
}

/**
 * Where Today's items are, as [TodayContent] lays them out: each heading's list item ([heads]:
 * the Schedule's, the routines', each group's that has one), each group's first row's ([rowsAt]),
 * and the headed sections in the page's order ([order], for its sections' menu). The circles' block
 * is one item also without any routine, when it says so ([todayLayout]'s `noneDue`).
 */
@Immutable
internal class TodayLayout(val heads: Map<String, Int>, val rowsAt: Map<String, Int>, val order: List<String>)

internal fun todayLayout(model: TodayModel, routinesFolded: Boolean, now: Long, noneDue: Boolean = false, scheduleFolded: Boolean = false): TodayLayout {
    val heads = HashMap<String, Int>()
    val rowsAt = HashMap<String, Int>()
    val order = ArrayList<String>()
    // The page's header, Get started's place, and the filter chips under it.
    var i = 2 + if (model.chips.any) 1 else 0
    val ev = model.events
    if (ev.count > 0) {
        heads[SCHEDULE] = i
        order.add(SCHEDULE)
        i += 1 + if (scheduleFolded) 0 else ev.chips.size + ev.rows.size + ev.rows.indices.count { nowBefore(ev.rows, it, now) }
    }
    fun groups(from: Int, to: Int) {
        for (g in model.groups.subList(from, to)) {
            if (g.headed) {
                heads[g.key] = i++
                order.add(g.key)
            }
            rowsAt[g.key] = i
            i += g.rows.size
        }
    }
    val split = model.aboveRoutines
    groups(0, split)
    if (model.routines.isEmpty() && noneDue) {
        heads[ROUTINES] = i++
        order.add(ROUTINES)
    }
    if (model.routines.isNotEmpty()) {
        heads[ROUTINES] = i
        order.add(ROUTINES)
        i += 1 + if (routinesFolded) 0 else model.routines.size
    }
    if (model.empty) i++
    groups(split, model.groups.size)
    return TodayLayout(heads, rowsAt, order)
}

/** Each of Today's headings' list item, as [TodayContent] lays them out (for its sections' menu). */
internal fun todayHeadings(model: TodayModel, routinesFolded: Boolean, now: Long, noneDue: Boolean = false): Map<String, Int> =
    todayLayout(model, routinesFolded, now, noneDue).heads

/**
 * The core's items (`TodayGroup.at` on) the rows among list items [first] to [last] are, as
 * [today] lays them out ([layout]: [todayLayout]); null when none is a row.
 */
internal fun coreRange(model: TodayModel, layout: TodayLayout, first: Int, last: Int): IntRange? {
    var lo = Int.MAX_VALUE
    var hi = -1
    for (g in model.groups) {
        val rowsAt = layout.rowsAt[g.key] ?: continue
        val a = maxOf(first, rowsAt)
        val b = minOf(last, rowsAt + g.rows.size - 1)
        if (a <= b && g.at >= 0) {
            lo = minOf(lo, g.at + a - rowsAt)
            hi = maxOf(hi, g.at + b - rowsAt)
        }
    }
    return if (hi < 0) null else lo..hi
}

/** A one-line task row's height (ui/ListScreen.kt `TaskRow`), a placeholder's. */
private val ROW_HEIGHT = 44.dp

/** Today's sections in its menu (C3b): each headed one in the page's [order] (the Schedule, the routines, each group with its count). */
@Composable
private fun todayJumpSections(model: TodayModel, order: List<String>): List<JumpSection> = order.mapNotNull { key ->
    when (key) {
        SCHEDULE -> JumpSection(SCHEDULE, stringResource(R.string.schedule), model.events.count)
        ROUTINES -> JumpSection(ROUTINES, stringResource(R.string.list_habits), model.routines.size)
        else -> model.groups.firstOrNull { it.key == key }?.let { g -> JumpSection(g.key, todayName(g), g.size) }
    }
}

@Composable
private fun todayName(g: TodayGroup): String = when (g.section) {
    TodaySection.Pinned -> stringResource(R.string.group_pinned)
    TodaySection.Overdue -> stringResource(R.string.overdue)
    TodaySection.Done -> stringResource(R.string.view_completed)
    TodaySection.Evening -> stringResource(R.string.this_evening)
    TodaySection.List -> g.name.orEmpty()
    TodaySection.Group -> g.head?.let { headingText(it) }.orEmpty()
}

/** The pill's section row for Today's section [key], as its heading draws it. */
@Composable
private fun todayIsland(model: TodayModel, key: String): IslandSection? {
    val c = LocalColors.current
    return when (key) {
        SCHEDULE -> IslandSection(key, stringResource(R.string.schedule), c.foreground, LucidePaths.CalendarDays, c.mutedForeground)
        ROUTINES -> IslandSection(key, stringResource(R.string.list_habits), c.foreground, LucidePaths.Repeat, c.mutedForeground)
        else -> {
            val g = model.groups.firstOrNull { it.key == key } ?: return null
            when (g.section) {
                TodaySection.Pinned -> headIsland(key, PartHead.Pinned)
                TodaySection.Overdue -> headIsland(key, PartHead.Group("overdue", null, 0, 0, null, null))
                TodaySection.Done -> headIsland(key, PartHead.Completed)
                TodaySection.Group -> g.head?.let { headIsland(key, it) }
                TodaySection.Evening -> IslandSection(key, todayName(g), c.foreground, LucidePaths.Moon, c.mutedForeground)
                TodaySection.List -> IslandSection(key, todayName(g), sectionTone(g.color, g.inbox) ?: c.foreground, lead = { ListMark(g.inbox, g.color, g.icon, size = 16.dp) })
            }
        }
    }
}

private const val SCHEDULE = "schedule"
private const val ROUTINES = "routines"

/** The routines' heading: "Routines", folded by a tap, + for a new one of the user's own. */
@Composable
private fun RoutinesHead(folded: Boolean, onFold: () -> Unit, add: (() -> Unit)?) {
    val c = LocalColors.current
    val label = stringResource(R.string.habit_new)
    HeadingRow(
        stringResource(R.string.list_habits),
        folded,
        onFold,
        Modifier.testTag("habits-heading"),
        icon = LucidePaths.Repeat,
        iconColor = c.mutedForeground,
        end = add?.let { a -> { HeadingIconButton(LucidePaths.Plus, label, "list-habits-add", c.mutedForeground, a) } },
    )
}

/**
 * The day's events (the web's `ScheduleBlock` for one day): a Schedule heading, those over the
 * whole day, then the day's rows with the "now" line before the first that starts after [now].
 */
// @feature:calendars.events-in-today
private fun LazyListScope.schedule(events: TodayEvents, now: Long, onOpen: (String) -> Unit, groups: PageGroups?, folded: Boolean, unfolded: Boolean, onFold: (() -> Unit)?) {
    if (events.count == 0) return
    item(key = "head:schedule", contentType = "head") {
        // Folded, the heading stands alone (its group's look: a block of its own).
        Box(groupGlide().sticks(SCHEDULE)) { ScheduleHead(groups, folded, onFold) }
    }
    if (folded) return
    val size = events.chips.size + events.rows.size
    val headed = groups?.look?.headed == true
    itemsIndexed(events.chips, key = { _, it -> "event:" + it.key }, contentType = { _, _ -> "event" }) { i, e ->
        Grounded(groups, SCHEDULE, groupPlace(i, size, headed)) { Box(groupGlide(unfolded = unfolded)) { EventRowView(e, onOpen) } }
    }
    events.rows.forEachIndexed { i, e ->
        if (nowBefore(events.rows, i, now)) {
            item(key = "now", contentType = "now") { Grounded(groups, SCHEDULE, BETWEEN) { Box(groupGlide(unfolded = unfolded)) { NowLine() } } }
        }
        item(key = "event:" + e.key, contentType = "event") { Grounded(groups, SCHEDULE, groupPlace(events.chips.size + i, size, headed).afterLine(nowBefore(events.rows, i, now))) { Box(groupGlide(unfolded = unfolded)) { EventRowView(e, onOpen) } } }
    }
}

/** The Schedule's heading; [key], [places]: as [GroupHead]'s. */
@Composable
private fun ScheduleHead(groups: PageGroups?, folded: Boolean, onFold: (() -> Unit)?, key: Any = SCHEDULE, places: State<Map<Any, GroupPlace>> = noPlaces) =
    GroupHead(groups, SCHEDULE, alone = folded, key = key, moved = places) {
        HeadingRow(
            stringResource(R.string.schedule), folded = folded, onTap = onFold, modifier = Modifier.testTag("section-schedule"),
            icon = LucidePaths.CalendarDays, iconColor = LocalColors.current.mutedForeground,
        )
    }

/** A Today with every section, for previews and the screenshot test. */
internal val sampleToday = TodayModel(
    date = "2026-12-16",
    groups = listOf(
        TodayGroup("pinned", TodaySection.Pinned, null, listOf(TaskRow("p1", "Renew the passport", false, "inbox"))),
        TodayGroup("overdue", TodaySection.Overdue, null, listOf(TaskRow("o1", "Send the invoice", false, "work"))),
        TodayGroup(
            "list:inbox",
            TodaySection.List,
            "Inbox",
            listOf(TaskRow("t1", "Call the dentist", false, "inbox"), TaskRow("t2", "Water the plants", false, "inbox")),
            icon = ListGlyph.Lucide(LucidePaths.Inbox),
            inbox = true,
        ),
        TodayGroup(
            "list:work",
            TodaySection.List,
            "Work",
            listOf(TaskRow("t3", "Review the release notes", false, "work")),
            icon = ListGlyph.Lucide(LucidePaths.Star),
            color = "violet",
        ),
        TodayGroup("evening", TodaySection.Evening, null, listOf(TaskRow("e1", "Read a chapter", false, "inbox"))),
        TodayGroup("done", TodaySection.Done, null, listOf(TaskRow("d1", "Morning run", true, "inbox"))),
    ),
    // Completed in their section (the chip's third stop), so the sample has every section.
    options = ListOptions("list", "due", "asc", DoneMode.Section, emptyList(), emptyList()),
    doneCount = 1,
)

private val inboxMark = RowMark(ListGlyph.Lucide(LucidePaths.Inbox), null, true)
private val workMark = RowMark(ListGlyph.Lucide(LucidePaths.Star), "violet", false)

/**
 * Today grouped by priority with Overdue at the bottom (View options, 4jaNp1Lu): the groups headed
 * as a view's, overdue after this evening, as the core orders them.
 */
internal val sampleTodayByPriority = TodayModel(
    date = "2026-12-16",
    groups = listOf(
        TodayGroup("priority:3", TodaySection.Group, null, listOf(TaskRow("t3", "Review the release notes", false, "work", "Work", workMark, RowArea("Office"), "This week")), head = PartHead.Group("priority", null, 0, 3, null, null)),
        TodayGroup("priority:0", TodaySection.Group, null, listOf(TaskRow("t1", "Call the dentist", false, "inbox", "Inbox", inboxMark), TaskRow("t2", "Water the plants", false, "home", "Home", RowMark(ListGlyph.Emoji("🏡"), null, false), RowArea(null))), head = PartHead.Group("priority", null, 0, 0, null, null)),
        TodayGroup("evening", TodaySection.Evening, null, listOf(TaskRow("e1", "Read a chapter", false, "inbox", "Inbox", inboxMark))),
        TodayGroup("overdue", TodaySection.Overdue, null, listOf(TaskRow("o1", "Send the invoice", false, "work", "Work", workMark, RowArea("Office")))),
    ),
    options = ListOptions(
        "priority", "due", "asc", DoneMode.Off, listOf("none", "list", "due", "priority", "tag"), listOf("manual", "due", "priority", "title", "changed"),
        view = com.ensydo.nativeapp.screens.list.ViewConfig("priority", "due", "asc", overdue = "bottom"),
    ),
)

/** [sampleToday] with the routines due today above it. */
internal val sampleTodayWithRoutines = sampleToday.copy(routines = sampleTodayRoutines)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun TodayPreview() {
    EnsydoTheme {
        TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })
    }
}
