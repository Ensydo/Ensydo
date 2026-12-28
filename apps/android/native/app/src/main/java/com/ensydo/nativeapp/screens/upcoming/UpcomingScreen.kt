package com.ensydo.nativeapp.screens.upcoming

import com.ensydo.nativeapp.ui.HEAD_TAKEN
import com.ensydo.nativeapp.ui.LEAST_TITLE
import com.ensydo.nativeapp.screens.list.LocalPickDoneKind
import com.ensydo.nativeapp.screens.list.CompletedHeading
import com.ensydo.nativeapp.screens.list.over
import androidx.compose.runtime.State
import com.ensydo.nativeapp.ui.GroupPlace
import com.ensydo.nativeapp.ui.STUCK
import com.ensydo.nativeapp.ui.sticks
import com.ensydo.nativeapp.ui.rememberStuckHead
import com.ensydo.nativeapp.ui.SectionHeads
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.runtime.DisposableEffect
import com.ensydo.nativeapp.screens.list.ChipTaps
import com.ensydo.nativeapp.screens.list.FilterBar
import com.ensydo.nativeapp.screens.list.rememberChipTaps
import com.ensydo.nativeapp.screens.smart.ColumnDrop
import com.ensydo.nativeapp.ui.plusGroupOf
import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.lazy.LazyListItemInfo
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import com.ensydo.nativeapp.screens.list.DragScroll
import com.ensydo.nativeapp.screens.list.DROP_ANSWER_MS
import com.ensydo.nativeapp.screens.list.DropGap
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.Shown
import com.ensydo.nativeapp.screens.list.dropRest
import com.ensydo.nativeapp.screens.list.dropShift
import com.ensydo.nativeapp.screens.list.dropShifts
import com.ensydo.nativeapp.screens.list.liftPlaces
import com.ensydo.nativeapp.screens.list.nearestGap
import kotlinx.coroutines.delay
import com.ensydo.nativeapp.screens.list.LaidOut
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LocalRowDrag
import com.ensydo.nativeapp.ui.RowDrag
import com.ensydo.nativeapp.ui.rememberHaptics
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PageFilter
import com.ensydo.nativeapp.screens.list.rememberPageFilter
import com.ensydo.nativeapp.screens.list.PageFilterInSight
import com.ensydo.nativeapp.screens.list.underHead
import com.ensydo.nativeapp.screens.calendar.DayInGroup
import com.ensydo.nativeapp.screens.calendar.EventSheet
import com.ensydo.nativeapp.screens.calendar.ScheduleDayView
import com.ensydo.nativeapp.screens.calendar.heldEvent
import com.ensydo.nativeapp.screens.calendar.minuteClock
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.smart.SmartViewCard
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.PageJump
import com.ensydo.nativeapp.screens.list.SectionJumpMenu
import com.ensydo.nativeapp.screens.list.headIsland
import com.ensydo.nativeapp.screens.list.indexOfTask
import com.ensydo.nativeapp.screens.list.headingText
import com.ensydo.nativeapp.screens.list.sectionAt
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.screens.smart.SmartBoardPage
import com.ensydo.nativeapp.ui.PageLoading
import com.ensydo.nativeapp.ui.PagePin
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.rememberRowGlide
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import androidx.compose.foundation.lazy.itemsIndexed
import com.ensydo.nativeapp.screens.calendar.SCHEDULE_GROUP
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
import com.ensydo.nativeapp.ui.BackToTop
import com.ensydo.nativeapp.ui.TapAgain
import com.ensydo.nativeapp.ui.sunk
import com.ensydo.nativeapp.ui.pageInset
import com.ensydo.nativeapp.ui.pageLine
import com.ensydo.nativeapp.ui.rememberPageGroups
import com.ensydo.nativeapp.ui.rowArrives
import com.ensydo.nativeapp.ui.rowGlides
import com.ensydo.nativeapp.ui.rowLeaves
import com.ensydo.nativeapp.ui.LayoutKeys

/** Upcoming's page header: its name, icon and colour, and what it holds. */
@Composable
private fun upcomingHead(): PageHead =
    PageHead(stringResource(R.string.view_upcoming), LucidePaths.CalendarRange, LocalColors.current.red500, subtitle = stringResource(R.string.view_upcoming_subtitle))

/** Upcoming from its view model: the screen's state in, taps out. */
// @feature:views.upcoming
@Composable
fun UpcomingScreen(
    vm: UpcomingViewModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onDropDay: ((id: String, day: Any) -> Unit)? = null,
    listState: LazyListState = rememberLazyListState(),
    switcher: (@Composable () -> Unit)? = null,
    strip: StripSource? = null,
    /** A card let go in another column of the view's board: the core's batch `dropColumn`. */
    onDropColumn: ((ColumnDrop) -> Unit)? = null,
    /** The bar's Upcoming tapped again: back to the top first. */
    again: TapAgain? = null,
) {
    val state by vm.state.collectAsState()
    var openEvent by rememberSaveable { mutableStateOf<String?>(null) }
    // Upcoming as a board (View options' Layout, Sk7dTdLv): the core's columns in place of the list.
    // @feature:views.smart-board
    val boardState by vm.board.collectAsState()
    val asBoard = vm.showsBoard.collectAsState().value
    // @feature:board.column-width
    val columnWidth by vm.columnWidth.collectAsState()
    val scheduleFolded by vm.scheduleFold.folded.collectAsState()
    val folds by vm.folds.folded.collectAsState()
    // @feature:views.page-filter
    val pageFilter = rememberPageFilter(ui, vm.look, vm::setQuery, slow = (state as? ScreenState.Ready)?.model?.windowed == true)
    // @feature:tags.filter
    val chips = rememberChipTaps(vm.look, vm::cycleDone, vm::resetFilter, vm::setFilter, vm::allTags)
    // @feature:keys.layout
    LayoutKeys(ui, onLayout = vm::setLayout)
    Box(Modifier.fillMaxSize()) {
        if (asBoard) {
            if (again != null) BackToTop(again, listState)
            SmartBoardPage(
                boardState, upcomingHead(), Route.Upcoming.tag, ui, listState, onOpenTask, onCheck, vm::showDone,
                empty = { EmptyState(stringResource(R.string.empty_all)) },
                onView = { ui.headerMenu = HeaderMenu.View },
                pageFilter = pageFilter,
                onOpenEvent = { openEvent = it },
                onDropColumn = onDropColumn,
                columnWidth = columnWidth,
                chips = chips,
            )
        } else CompositionLocalProvider(LocalPickDoneKind provides remember(vm) { vm::doneKind }) { UpcomingContent(
            state, ui, listState, onOpenTask, onCheck, vm::window, onDropDay = onDropDay, onOpenEvent = { openEvent = it },
            scheduleFolded = scheduleFolded,
            onFoldSchedule = vm.scheduleFold::toggle,
            onView = { ui.headerMenu = HeaderMenu.View },
            chips = chips,
            switcher = switcher,
            strip = strip,
            pageFilter = pageFilter,
            again = again,
            onDoneOff = { vm.setDoneMode(DoneMode.Off) },
            foldedGroups = folds,
            onToggleFold = vm.folds::toggle,
        ) }
        // View options (4jaNp1Lu): Upcoming's sort and grouping, kept on this device.
        val options = if (asBoard) (boardState as? ScreenState.Ready)?.model?.board?.options else (state as? ScreenState.Ready)?.model?.options
        SmartViewCard(
            ui,
            options,
            vm::setView,
            board = asBoard,
            onLayout = vm::setLayout,
            columnWidth = columnWidth,
            onColumnWidth = vm::setColumnWidth,
            onColumnWidthDrag = vm::dragColumnWidth,
        )
    }
    EventSheet(openEvent, { key -> heldEvent(key, vm::holdEvent, vm::releaseEvent) }, vm::makeEventTask, onDismiss = { openEvent = null })
}

/**
 * Upcoming's page for a state: stateless, so previews and the screenshot test draw it from a fixed
 * model. Each group is the list's heading (overdue in red, a day with its date and how far off it
 * is, later, no date) over its rows; the pill names the group under it, as a list's (C3b). The rows of a window not read yet are placeholders of a row's height. Above them, the
 * calendars' events of the week under Schedule (the web's `ScheduleBlock` with seven days), by
 * day; the "now" line among today's moves with the clock (read in today's item only; [now] fixes
 * it, for the screenshots), a tap on one opens it ([onOpenEvent]).
 */
@Composable
fun UpcomingContent(
    state: ScreenState<UpcomingModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onWindow: (Int, Int) -> Unit = { _, _ -> },
    now: Long? = null,
    onOpenEvent: (String) -> Unit = {},
    /** The Schedule's days folded away under its heading (the web's `schedule:upcoming`). */
    scheduleFolded: Boolean = false,
    /** The Schedule's heading tapped: folds or unfolds it; null: it doesn't fold. */
    onFoldSchedule: (() -> Unit)? = null,
    /** A task let go on another group: the core's batch `dropDay` value for it ([UpcomingModel.drops]). */
    onDropDay: ((id: String, day: Any) -> Unit)? = null,
    /** The header's View button (View options); null: none. */
    onView: (() -> Unit)? = null,
    /** The filter chips' taps. */
    chips: ChipTaps = ChipTaps(),
    /** [UpcomingPlace]'s switch: under the plain header, which stays put then ([PagePin]); in one of its own look, at the top only. */
    switcher: (@Composable () -> Unit)? = null,
    /** With [switcher]: the week under it ([WeekStrip]), from these days. */
    strip: StripSource? = null,
    /** The page filter (⋮'s Filter tasks): its field under the title while it's open. */
    pageFilter: PageFilter? = null,
    /** The bar's Upcoming tapped again: back to the top first. */
    again: TapAgain? = null,
    /** Completed's heading tapped: the section goes, the chip off (SmartView.svelte's DoneSection); null: none. */
    onDoneOff: (() -> Unit)? = null,
    /** The groups folded away, by their key ([UpcomingModel.foldKey]). */
    foldedGroups: Set<String> = emptySet(),
    /** A group's heading tapped: folds or unfolds it; null: none folds. */
    onToggleFold: ((key: String) -> Unit)? = null,
) {
    val c = LocalColors.current
    val look = headerLook()
    PageFilterInSight(pageFilter, listState)
    val head = PageHead(
        stringResource(R.string.view_upcoming),
        LucidePaths.CalendarRange,
        c.red500,
        // (The switch and the week strip say what the page is.)
        subtitle = if (switcher == null) stringResource(R.string.view_upcoming_subtitle) else null,
    )
    // Where large text would cut the title: View options go into ⋮ there.
    val tight = onView != null && switcher != null && titleTight(head.title)
    if (tight) {
        DisposableEffect(ui) {
            ui.viewInMore = true
            onDispose { ui.viewInMore = false }
        }
    }
    val whole = (state as? ScreenState.Ready)?.model
    // The groups folded away without their rows: everything below lays out what's left.
    // @feature:views.sort-group
    val ready = remember(whole, foldedGroups) { whole?.folded(foldedGroups) }
    val unfolded = rememberUnfolded(foldedGroups)
    // A row dragged to another day (tasks.drag-reorder): the task and its part; while it's held,
    // every day of the week, Later and No date show, the empty ones too (the web's `groupSlots`).
    var dragging by remember { mutableStateOf<Pair<String, String>?>(null) }
    // After a drop they stay until the new order arrives, so nothing moves twice ([landing], as a list's).
    var landing by remember { mutableStateOf<UpcomingModel?>(null) }
    val slots = dragging != null || (landing != null && landing === ready)
    // The day tapped in the week strip (until the list is dragged), and one with nothing on it, whose heading shows while it's selected.
    var picked by remember { mutableStateOf<String?>(null) }
    var emptyDay by remember { mutableStateOf<String?>(null) }
    val model = remember(ready, slots, emptyDay) {
        when {
            slots -> ready?.dragging()
            else -> emptyDay?.let { day -> ready?.takeIf { it.options.group == "due" }?.withDay(day) } ?: ready
        }
    }
    val density = LocalDensity.current
    // Under a header that stays put, the rows' own top; else what the pill leaves free.
    val pinned = switcher != null && look == null
    val inset = if (pinned) 0.dp else pageInset()
    val line = if (pinned) PINNED_LINE else pageLine()
    val insetPx = with(density) { inset.roundToPx() }
    // The section under the pill names itself there (C3b, 3KkysFsI): only its key is read here.
    val linePx = with(density) { line.roundToPx() }
    val scheduleOpened = rememberUnfolded(scheduleFolded)
    val starts = remember(model) { model?.let { headStarts(it) }.orEmpty() }
    // The Schedule after the groups (not by date): from its heading on, its section, no group's.
    val scheduleFrom = remember(model) { model?.takeIf { it.events.count > 0 && !it.events.byDay }?.let { scheduleAt(it) } }
    val currentKey by remember(starts, scheduleFrom, linePx) {
        derivedStateOf {
            sectionAt(listState.layoutInfo.visibleItemsInfo, linePx) { index, _ ->
                if (scheduleFrom != null && index >= scheduleFrom) SCHEDULE_GROUP else starts.lastOrNull { it.first <= index }?.second
            }
        }
    }
    val currentPart = currentKey?.let { k -> model?.parts?.firstOrNull { it.key == k } }
    var sectionsOpen by remember { mutableStateOf(false) }
    // The days as groups (P8CiNqqg): each one's colour, from the model once. (Not the page's red: that's Overdue's.)
    val tones = remember(model, c) { model?.let { m -> m.parts.associate { it.key to c.partTone(it.head, null) } + (SCHEDULE_GROUP to null) }.orEmpty() }
    val groups = rememberPageGroups(tones)

    // Which of the core's items the rows on screen are, for the view model to read around them.
    val shown by rememberUpdatedState(model)
    val folded by rememberUpdatedState(scheduleFolded)
    LaunchedEffect(listState) {
        snapshotFlow {
            val m = shown?.takeIf { it.windowed }
            val visible = listState.layoutInfo.visibleItemsInfo
            if (m == null || visible.isEmpty()) null else coreRange(m, visible.first().index, visible.last().index)
        }.collect { range -> if (range != null) onWindow(range.first, range.last + 1) }
    }

    // The week strip's day: the one tapped, else the one the list is at.
    val followed by remember(listState, linePx) {
        derivedStateOf { shown?.let { dayAt(listState.layoutInfo.visibleItemsInfo, linePx, it.today) } }
    }
    val selected = if (strip == null) null else picked ?: followed
    if (strip != null) {
        LaunchedEffect(listState) {
            listState.interactionSource.interactions.collect { if (it is DragInteraction.Start) picked = null }
        }
        LaunchedEffect(selected) { if (selected != emptyDay) emptyDay = null }
    }
    var goal by remember { mutableStateOf<StripGoal?>(null) }
    val reduced = LocalMotion.current.reduced
    // (The strip follows the list again.)
    val stripPlace = remember { StripPlace() }
    if (again != null) BackToTop(again, listState, { picked = null }, { stripPlace.away() }) { stripPlace.back() }
    LaunchedEffect(goal) {
        val date = goal?.date ?: return@LaunchedEffect
        // A heading that comes with the tap is laid out first.
        withFrameNanos {}
        val index = shown?.let { placeOf(it, date, folded) } ?: return@LaunchedEffect
        val offset = if (index == 0) 0 else -linePx
        if (reduced) listState.scrollToItem(index, offset) else listState.animateScrollToItem(index, offset)
    }
    fun pick(day: StripDay) {
        val m = ready ?: return
        val listed = hasPlace(m, day.date, scheduleFolded)
        // Beyond the week ahead, its tasks are under Later.
        val later = day.tasks && UpcomingModel.dayKey(day.date) !in m.drops && m.parts.any { it.key == UpcomingModel.LATER }
        // Nowhere on the page (grouped by something else, it has only the Schedule's days): the calendar has it.
        if (day.date < m.today || !listed && (m.options.group != "due" || !later && day.count > 0)) {
            strip?.onCalendar?.invoke(day.date)
            return
        }
        picked = day.date
        emptyDay = if (!listed && day.count == 0) day.date else null
        goal = StripGoal(day.date)
    }

    var slot by remember { mutableStateOf<DropSlot?>(null) }
    // The lifted row's item (its key and height): the rows make room where it would drop, as a
    // list's (ListPage.kt). Its index and top as last laid out, kept while it's scrolled off.
    var lifted by remember { mutableStateOf<Pair<Any, Int>?>(null) }
    val liftedAt = remember { intArrayOf(0, 0) }
    var listTop by remember { mutableFloatStateOf(0f) }
    val parkedMoves = remember { mutableIntStateOf(0) }
    fun liftedPlace(): IntArray {
        parkedMoves.intValue
        val key = lifted?.first
        listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }?.let { liftedAt[0] = it.index; liftedAt[1] = it.offset }
        return liftedAt
    }
    // Scrolled off, its place is where it's kept (its layout, [top] in the root), not where it was
    // last seen; the list lays it out elsewhere as it's measured again, also once it's let go.
    fun parked(top: Float) {
        if (listState.layoutInfo.visibleItemsInfo.any { it.key == lifted?.first }) return
        val at = (top - listTop).toInt() + listState.layoutInfo.viewportStartOffset
        if (at == liftedAt[1]) return
        liftedAt[1] = at
        parkedMoves.intValue++
    }
    val held by rememberUpdatedState(ready)
    val headed by rememberUpdatedState(groups?.look?.headed)
    val gap = remember {
        val settled = derivedStateOf { landing != null && held !== landing }
        DropGap(
            shifts = derivedStateOf {
                val s = slot
                val l = lifted
                if (s == null || l == null || settled.value) {
                    emptyMap()
                } else {
                    dropShifts(listState.layoutInfo.visibleItemsInfo.map { Shown(it.key, it.index, it.offset) }, liftedPlace()[0], l.second, s.y)
                }
            },
            settled = settled,
            rest = derivedStateOf {
                val s = slot
                val l = lifted
                if (landing == null || s == null || l == null || settled.value) {
                    null
                } else {
                    val (from, top) = liftedPlace()
                    l.first to dropRest(listState.layoutInfo.visibleItemsInfo.map { Shown(it.key, it.index, it.offset) }, from, top, l.second, s.y)
                }
            },
            landing = derivedStateOf { landing != null },
            places = derivedStateOf {
                val s = slot
                val key = lifted?.first as? String
                val m = shown
                val h = headed
                if (h == null || s == null || key == null || m == null || settled.value) emptyMap() else liftPlaces(m.parts, key, s, h, lead = { p -> m.eventsOf(p)?.let { it.events.chips.size + it.events.rows.size } ?: 0 })
            },
            placed = ::parked,
        )
    }
    fun clearLift() {
        slot = null
        lifted = null
        landing = null
    }
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(gap.settled.value, landing) {
        if (gap.settled.value) {
            clearLift()
        } else if (landing != null) {
            written()
            delay(DROP_ANSWER_MS) // Written, and no new order came (refused): glide back.
            clearLift()
        }
    }
    var finger by remember { mutableFloatStateOf(0f) }
    // The title of the section you're in, under a header that stays (6aetNYqr).
    val foldSchedule by rememberUpdatedState(onFoldSchedule)
    val doneOff by rememberUpdatedState(onDoneOff)
    val fold by rememberUpdatedState(onToggleFold)
    val headTap = remember { { m: UpcomingModel, p: ListPart -> if (p.head == PartHead.Completed) doneOff else fold?.let { f -> m.foldKey(p)?.takeIf { p.folded || p.rows.isNotEmpty() }?.let { k -> { f(k) } } } } }
    val nothing = emptyDay?.let { UpcomingModel.dayKey(it) }
    val sections = remember(model, starts, scheduleFolded, groups, gap, nothing) {
        model?.let { m ->
            val first = scheduleAt(m)
            val schedule = first until first + scheduleItems(m.events, scheduleFolded)
            SectionHeads(
                sectionOf = { index, _ -> if (index in schedule) SCHEDULE_GROUP else starts.lastOrNull { it.first <= index }?.second },
                indexOf = { k -> if (k == SCHEDULE_GROUP) first.takeIf { !schedule.isEmpty() } else starts.firstOrNull { it.second == k }?.first },
                above = { k -> if (k == SCHEDULE_GROUP) aboveSchedule(m, groups) else 0.dp },
                shift = gap::shown,
                folded = { k -> if (k == SCHEDULE_GROUP) scheduleFolded else m.parts.any { it.key == k && it.folded } },
                // (The Schedule's days are groups of their own.)
                cap = { k -> if (k == SCHEDULE_GROUP) null else groups?.cap(k) },
            ) { k, places ->
                if (k == SCHEDULE_GROUP) {
                    ScheduleHead(scheduleFolded, foldSchedule?.let { { foldSchedule?.invoke() } })
                } else {
                    m.parts.firstOrNull { it.key == k }?.let { part -> part.head?.let { DayHead(part, it, groups, nothing, headTap(m, part), STUCK, places, m.eventsOf(part) != null) } }
                }
            }
        }
    }
    val stuck = rememberStuckHead(ui, listState, sections)
    val stuckNow by rememberUpdatedState(stuck)
    // Off the page: on the bar's Browse, or onto another list in Browse (tasks.move).
    val listDrop = LocalListDrop.current
    var away by remember { mutableStateOf(false) }
    var gone by remember { mutableStateOf(false) }
    val haptics = rememberHaptics()
    fun aim() {
        val m = shown ?: return
        val from = dragging?.second ?: return
        val info = listState.layoutInfo
        val items = info.visibleItemsInfo.map { LaidOut(it.key, it.offset, it.offset + it.size) }
        val y = (finger - listTop).toInt() + info.viewportStartOffset
        val h = lifted?.second ?: 0
        val origin = liftedPlace()[1]
        // Nearest its own place, it goes back there: letting go changes nothing (as on the web).
        val next = nearestGap(daySlots(m, from, stuckNow.over(items)) + DropSlot(from, null, origin), y, origin, h)?.takeIf { it.part != from }
        if (next?.part != slot?.part) haptics.tick()
        slot = next
    }
    val drop by rememberUpdatedState(onDropDay)
    // Let go, the row glides from the finger into the gap (on the page: the new order may make it another item).
    val glide = rememberRowGlide()
    val rowDrag = remember(onDropDay != null) {
        if (onDropDay == null) {
            null
        } else {
            RowDrag(
                can = { id -> held?.let { partOf(it, id) } != null },
                start = { id ->
                    val part = held?.let { partOf(it, id) }
                    if (part != null) {
                        dragging = id to part
                        landing = null
                        lifted = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == "$part/$id" }?.let {
                            liftedAt[0] = it.index
                            liftedAt[1] = it.offset
                            it.key to it.size
                        }
                        // A subtask with a row of its own goes alone (the web's `#withOthers`).
                        val rows = held?.parts?.firstOrNull { it.key == part }?.rows
                        listDrop?.start(id, alone = rows?.let { it[it.indexOfTask(id)].task.parent } != null)
                    }
                },
                move = { p ->
                    finger = p.y
                    val lit = listDrop?.lit
                    away = listDrop?.move(p) == true
                    if (away) {
                        slot = null
                        if (listDrop?.lit != lit && listDrop?.lit != null) haptics.tick()
                    } else {
                        aim()
                    }
                },
                end = { dropped, top ->
                    liftedPlace()
                    parked(top)
                    val d = dragging
                    val s = slot
                    dragging = null
                    away = false
                    val moved = listDrop?.end(dropped && d != null) == true
                    gone = moved
                    val day = s?.let { shown?.drops?.get(it.part) }
                    if (!moved && dropped && d != null && day != null) {
                        landing = held
                        drop?.invoke(d.first, day)
                    } else {
                        clearLift()
                    }
                },
                glide = glide,
                rest = { if (gone) null else gap.rest.value?.second?.toFloat() ?: 0f },
                waits = { landing != null },
            )
        }
    }
    DragScroll(listState, insetPx, { listTop }, { finger.takeIf { dragging != null && !away } }, ::aim, stuck)

    val bar = model?.chips?.takeIf { look != null && it.any }
    val controls: (@Composable () -> Unit)? = if (look == null || switcher == null && bar == null) null else ({
        Column {
            switcher?.invoke()
            if (strip != null) WeekStrip(strip, selected, ready?.today, ::pick, place = stripPlace)
            if (bar != null) FilterBar(bar, chips)
        }
    })
    // @feature:views.jump-menu
    val jump = remember(model, starts, scheduleFrom, linePx) {
        model?.let { m ->
            // The Schedule after the groups (not by date: its days are groups then) is one to go to as well.
            val schedule = scheduleFrom
            fun here() = currentKey
            PageJump(
                m.parts.count { it.head != null } + if (schedule != null) 1 else 0,
                linePx,
                ::here,
                { k -> if (k == SCHEDULE_GROUP) schedule else starts.firstOrNull { it.second == k }?.first },
            ) {
                val groupsOf = m.parts.mapNotNull { p -> p.head?.let { JumpSection(p.key, headingText(it), p.open) } }
                if (schedule == null) groupsOf else groupsOf + JumpSection(SCHEDULE_GROUP, stringResource(R.string.schedule), m.events.count)
            }
        }
    }
    CompositionLocalProvider(LocalRowDrag provides rowDrag) { GroupedPage(groups) {
        Page(
            head,
            ui,
            listState,
            Modifier.testTag(Route.Upcoming.tag).onGloballyPositioned { if (!pinned) listTop = it.positionInRoot().y },
            flat = look,
            filters = controls,
            onView = onView.takeIf { !tight },
            pin = switcher?.takeIf { pinned }?.let { switch ->
                PagePin {
                    // Its bottom is the rows' top, where a dragged one's finger is measured from.
                    Column(Modifier.fillMaxWidth().onGloballyPositioned { listTop = it.positionInRoot().y + it.size.height }) {
                        switch()
                        if (strip != null) WeekStrip(strip, selected, ready?.today, ::pick, place = stripPlace)
                    }
                }
            },
            underHead = pageFilter.underHead(),
            stuck = stuck,
            section = currentPart?.takeIf { !pinned }?.let { p -> p.head?.let { headIsland(p.key, it) } },
            onSection = { sectionsOpen = true },
            sectionMenu = jump?.let { j -> { SectionJumpMenu(j, listState, sectionsOpen) { sectionsOpen = false } } },
            jump = jump,
        ) {
            if (model != null) {
                // The Completed chip (the web's filter bar above the Schedule), while it has anything to say.
                // (In the header where it has a look of its own; an empty item then, so the rows' indices stay put.)
                if (model.chips.any) {
                    item(key = "filter-bar", contentType = "filter-bar") { if (look == null) FilterBar(model.chips, chips) }
                }
                upcoming(model, ui, onOpenTask, onCheck, groups, gap, nothing, headTap, unfolded, now, onOpenEvent)
                // Grouped otherwise than by date, the week's events follow the groups (6zRmgfRH).
                schedule(model.events, now, onOpenEvent, groups, scheduleFolded, scheduleOpened, onFoldSchedule, aboveSchedule(model, groups))
            } else if (state is ScreenState.Loading) {
                // No frame from the core yet: a spinner, as a list's (SGDiVQ6Z).
                // @feature:lists.loading
                item(key = "loading", contentType = "loading") { PageLoading() }
            }
        }
    } }
}

/** Whether search, View options and ⋮ leave too little of the header for [title], as small as a title gets. */
@Composable
private fun titleTight(title: String): Boolean {
    val density = LocalDensity.current
    val width = LocalConfiguration.current.screenWidthDp.dp
    val measurer = rememberTextMeasurer()
    val sunk = sunk(headerLook())
    return remember(title, width, density, sunk) {
        val room = with(density) { (width - if (sunk) HEAD_TAKEN else HEADER_TAKEN).toPx() }
        measurer.measure(title, Type.title.copy(fontSize = LEAST_TITLE), softWrap = false, maxLines = 1).size.width > room
    }
}

/** What Upcoming's header holds beside its title: its insets and icon (60), three buttons (132). */
private val HEADER_TAKEN = 192.dp

/** The part of [model] task [id]'s row is in, null when it isn't read. */
private fun partOf(model: UpcomingModel, id: String): String? =
    model.parts.firstOrNull { p -> p.rows.indexOfTask(id) >= 0 }?.key

/**
 * Where a task dragged out of part [from] can drop among the laid-out [items]: under the heading of
 * every other day, Later and No date (Upcoming is sorted by date, so a drop goes to the group, not
 * a place in it).
 */
internal fun daySlots(model: UpcomingModel, from: String, items: List<LaidOut>): List<DropSlot> {
    // A day's events stand under its heading (6zRmgfRH): the drop opens under them.
    val under = items.mapNotNull { item -> (item.key as? String)?.removePrefix("events:")?.takeIf { it != item.key }?.let { it to item.bottom } }.toMap()
    return items.mapNotNull { item ->
        val key = (item.key as? String)?.removePrefix("head:")?.takeIf { it != item.key } ?: return@mapNotNull null
        if (key == from || key !in model.drops) null else DropSlot(key, null, under[key] ?: item.bottom)
    }
}

/**
 * The week's events (the web's `ScheduleBlock` with seven days): a Schedule heading with how many,
 * then each day with events under its own heading, as one item each.
 */
// @feature:calendars.events-in-today
private fun LazyListScope.schedule(events: UpcomingEvents, now: Long?, onOpen: (String) -> Unit, groups: PageGroups?, folded: Boolean, unfolded: Boolean, onFold: (() -> Unit)?, above: Dp) {
    if (events.count == 0 || events.byDay) return
    item(key = "head:schedule", contentType = "head") {
        Column(groupGlide()) {
            Spacer(Modifier.height(above))
            Box(Modifier.sticks(SCHEDULE_GROUP)) { ScheduleHead(folded, onFold) }
        }
    }
    if (folded) return
    events.days.forEachIndexed { i, d ->
        item(key = "schedule:" + d.date, contentType = "schedule-day") {
            Box(groupGlide(unfolded = unfolded).padding(top = if (i > 0) DAY_GAP else 0.dp)) {
                // Only today's day reads the clock: a minute's tick redraws it alone.
                val clock = if (d.days == 0L) now ?: minuteClock() else null
                ScheduleDayView(d.date, d.days, d.events.chips, d.events.rows, clock, onOpen, groups)
            }
        }
    }
}

/** The room above the Schedule's heading: none when no group or empty state comes before it. */
private fun aboveSchedule(model: UpcomingModel, groups: PageGroups?): Dp = groups.above(first = model.parts.isEmpty() && !model.empty)

/** The Schedule's heading. (In groups each day is one, so it stands on the page over them.) */
@Composable
private fun ScheduleHead(folded: Boolean, onFold: (() -> Unit)?) = HeadingRow(
    stringResource(R.string.schedule),
    folded = folded,
    onTap = onFold,
    modifier = Modifier.testTag("section-schedule"),
    icon = LucidePaths.CalendarDays,
    iconColor = LocalColors.current.mutedForeground,
)

/** The items [schedule] adds: its heading and a day each (folded: none), or none. */
private fun scheduleItems(events: UpcomingEvents, folded: Boolean) = if (events.count == 0 || events.byDay) 0 else 1 + if (folded) 0 else events.days.size

/** The room between the Schedule's days (the web's gap-2). */
private val DAY_GAP = 8.dp

private fun LazyListScope.upcoming(
    model: UpcomingModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    groups: PageGroups?,
    gap: DropGap,
    /** The part that says nothing is planned: a day without tasks picked in the week strip. */
    nothing: String?,
    /** What tapping a part's heading does; null: nothing. */
    headTap: (UpcomingModel, ListPart) -> (() -> Unit)?,
    /** The groups just unfolded ([rememberUnfolded]). */
    unfolded: Set<String>,
    /** The time now (ms) for today's events (tests); null: the clock's. */
    now: Long?,
    onOpenEvent: (String) -> Unit,
) {
    if (model.empty) item(key = "empty") { EmptyState(stringResource(R.string.empty_all)) }
    val headed = groups?.look?.headed == true
    for (part in model.parts) {
        val h = part.head
        val day = model.eventsOf(part)
        val events = day?.let { it.events.chips.size + it.events.rows.size } ?: 0
        val size = events + part.rows.size
        if (h != null) {
            item(key = "gap:" + part.key, contentType = "gap") { Spacer(groupGlide(gap.landing.value).dropShift("gap:" + part.key, gap).height(groups.above(first = part === model.parts.first() && !model.empty))) }
            item(key = "head:" + part.key, contentType = "head") {
                Box(groupGlide(gap.landing.value).dropShift("head:" + part.key, gap).sticks(part.key)) { DayHead(part, h, groups, nothing, headTap(model, part), "head:" + part.key, gap.places, day != null) }
            }
        }
        // By date, the day's events under its heading, above its tasks (6zRmgfRH), in its group.
        if (day != null) {
            item(key = "events:" + part.key, contentType = "schedule-day") {
                // Only today's day reads the clock: a minute's tick redraws it alone.
                val clock = if (day.days == 0L) now ?: minuteClock() else null
                Box(groupGlide(gap.landing.value).dropShift("events:" + part.key, gap)) {
                    ScheduleDayView(day.date, day.days, day.events.chips, day.events.rows, clock, onOpenEvent, groups, DayInGroup(part.key, size, headed && h != null))
                }
            }
        }
        val opened = model.foldKey(part) in unfolded
        itemsIndexed(part.rows, key = { _, it -> part.key + "/" + it.task.id }, contentType = { _, it -> if (it.placeholder) "placeholder" else "task" }) { i, row ->
            val key = part.key + "/" + row.task.id
            val place = groupPlace(events + i, size, headed && h != null)
            if (row.placeholder) {
                Grounded(groups, part.key, place, key, gap.places) { RowRoom(ROW_HEIGHT, Modifier.dropShift(key, gap)) }
                return@itemsIndexed
            }
            Grounded(groups, part.key, place, key, gap.places) { SwipeRow(
                task = row.task,
                ui = ui,
                onCheck = onCheck,
                modifier = Modifier
                    .animateItem(
                        fadeInSpec = rowArrives(ui, row.task.id, opened),
                        placementSpec = rowGlides(gap.landing.value),
                        fadeOutSpec = rowLeaves(groups, gap.landing.value),
                    )
                    .dropShift(key, gap),
            ) {
                TaskRowView(
                    task = row.task,
                    ui = ui,
                    onOpen = { onOpenTask(row.task) },
                    onCheck = onCheck,
                    // Each row says its list, unless the group's heading names it (SmartView.svelte).
                    showList = model.options.group != "list" || h == PartHead.Completed,
                    plusGroup = plusGroupOf(h),
                    lines = model.options.lines,
                    // @feature:lists.color-on-tasks
                    tinted = true,
                )
            } }
        }
    }
}

/** The heading of [part], and that [nothing] is planned: in the heading's item, so the rows' indices stay as the core's. [onTap] folds it (Completed's: its chip off). [key], [places]: as [GroupHead]'s. */
@Composable
private fun DayHead(part: ListPart, head: PartHead, groups: PageGroups?, nothing: String?, onTap: (() -> Unit)?, key: Any, places: State<Map<Any, GroupPlace>>, events: Boolean = false) =
    GroupHead(groups, part.key, alone = part.rows.isEmpty() && !events, key = key, moved = places) {
        Column {
            val tag = Modifier.testTag("section-" + part.key)
            if (head == PartHead.Completed) CompletedHeading(part.completed, onTap, tag, chips = key != STUCK) else PartHeadingRow(head, folded = part.folded, onTap = onTap, modifier = tag)
            if (part.key == nothing && part.rows.isEmpty() && !part.folded && !events) {
                Txt(
                    stringResource(R.string.upcoming_nothing),
                    Type.body,
                    LocalColors.current.mutedForeground,
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("upcoming-nothing"),
                )
            }
        }
    }

/** A one-line task row's height (ui/ListScreen.kt `TaskRow`), a placeholder's. */
private val ROW_HEIGHT = 44.dp

/** Where a group starts under a header that stays put: a heading scrolled to is this far below it. */
private val PINNED_LINE = 8.dp

/** The items above the first part: the page's header, the filter chips and the empty state when there is one. */
private fun itemsAbove(model: UpcomingModel) = 1 + (if (model.chips.any) 1 else 0) + if (model.empty) 1 else 0

/** The list index of the Schedule's heading ([schedule]), after every part. */
internal fun scheduleAt(model: UpcomingModel): Int = walk(model) { _, _ -> }

/**
 * Calls [on] with each part and the list index of its heading (or first row), as [upcoming] lays the items out;
 * the index after the last.
 */
private inline fun walk(model: UpcomingModel, on: (ListPart, Int) -> Unit): Int {
    var i = itemsAbove(model)
    for (part in model.parts) {
        if (part.head != null) i++ // the gap
        on(part, i)
        if (part.head != null) i++
        if (model.eventsOf(part) != null) i++ // the day's events
        i += part.rows.size
    }
    return i
}

/** Each heading's list item index and its part's key, in order: where each section starts. */
internal fun headStarts(model: UpcomingModel): List<Pair<Int, String>> {
    val out = ArrayList<Pair<Int, String>>()
    walk(model) { part, i -> if (part.head != null) out.add(i to part.key) }
    return out
}

/**
 * The core's items (`ListPart.at` on) the rows among list items [first] to [last] are, as
 * [upcoming] lays them out; null when none is a row.
 */
internal fun coreRange(model: UpcomingModel, first: Int, last: Int): IntRange? {
    var lo = Int.MAX_VALUE
    var hi = -1
    walk(model) { part, i ->
        val rowsAt = (if (part.head != null) i + 1 else i) + if (model.eventsOf(part) != null) 1 else 0
        val a = maxOf(first, rowsAt)
        val b = minOf(last, rowsAt + part.rows.size - 1)
        if (a <= b && part.at >= 0) {
            lo = minOf(lo, part.at + a - rowsAt)
            hi = maxOf(hi, part.at + b - rowsAt)
        }
    }
    return if (hi < 0) null else lo..hi
}

/** A day tapped in the week strip: the list goes there, again for a second tap on the same day. */
private class StripGoal(val date: String)

/**
 * Whether the list has a place of its own for [date]: its day in the Schedule (unless folded) and, grouped by day,
 * its group, or the top for today.
 */
internal fun hasPlace(model: UpcomingModel, date: String, scheduleFolded: Boolean = false): Boolean =
    !scheduleFolded && model.events.days.any { it.date == date } ||
        model.options.group == "due" && (date == model.today || model.parts.any { it.key == UpcomingModel.dayKey(date) })

/**
 * The list item [date] is at, as [schedule] and [upcoming] lay them out: its group's heading, else
 * its day in the Schedule (unless folded), else the top for today and Later for a day beyond the week.
 */
internal fun placeOf(model: UpcomingModel, date: String, scheduleFolded: Boolean = false): Int? {
    val starts = headStarts(model)
    starts.firstOrNull { it.second == UpcomingModel.dayKey(date) }?.let { return it.first }
    // By day the events are in their day's group: no Schedule of their own (6zRmgfRH).
    val event = if (scheduleFolded || model.events.byDay) -1 else model.events.days.indexOfFirst { it.date == date }
    return when {
        event >= 0 -> scheduleAt(model) + scheduleItems(model.events, false) - model.events.days.size + event
        date == model.today -> 0
        else -> starts.firstOrNull { it.second == UpcomingModel.LATER }?.first
    }
}

/**
 * The day the list is at: the one whose items are at [line]; [today] at the top and among what has
 * no day of its own there (pinned, overdue); null in Later, No date and Completed.
 */
internal fun dayAt(items: List<LazyListItemInfo>, line: Int, today: String): String? {
    val first = items.firstOrNull() ?: return today
    if (first.index == 0) return today
    return dayOf((items.lastOrNull { it.offset <= line } ?: first).key as? String ?: return today, today)
}

/** The day of the list item with [key] ([schedule]'s and [upcoming]'s keys), as [dayAt]. */
internal fun dayOf(key: String, today: String): String? {
    val part = key.removePrefix("gap:").removePrefix("head:").removePrefix("events:")
    return when {
        part.startsWith("schedule:") -> part.removePrefix("schedule:")
        part.startsWith("day:") -> part.removePrefix("day:").substringBefore('/')
        part == "schedule" || part.startsWith(UpcomingModel.LATER) || part.startsWith(UpcomingModel.NO_DATE) || part.startsWith(UpcomingModel.DONE) -> null
        else -> today
    }
}

private fun day(date: String, days: Long) = PartHead.Group("day", date, days, 0, null, null)

private fun rows(vararg titles: String) = titles.mapIndexed { i, t -> PartRow(TaskRow(t.lowercase().take(6) + i, t, false, "work"), 0) }

/** An Upcoming with every kind of group, for previews and the screenshot test. */
internal val sampleUpcoming = UpcomingModel(
    today = "2026-12-16",
    parts = listOf(
        ListPart("pinned", PartHead.Pinned, rows("Renew the passport"), 1),
        ListPart("overdue", PartHead.Group("overdue", null, 0, 0, null, null), rows("Send the invoice"), 1),
        ListPart("day:2026-12-17", day("2026-12-17", 1), rows("Call the dentist", "Water the plants"), 2),
        ListPart("day:2026-12-19", day("2026-12-19", 3), rows("Review the release notes"), 1),
        ListPart("later", PartHead.Group("later", null, 0, 0, null, null), rows("Book the summer trip"), 1),
    ),
    doneCount = 0,
)

private fun listHead(name: String) = PartHead.Group("list", null, 0, 0, null, name)

/** Upcoming grouped by list (View options, 4jaNp1Lu), its completed tasks in their section, for the screenshot test. */
internal val sampleUpcomingByList = UpcomingModel(
    today = "2026-12-16",
    parts = listOf(
        ListPart("pinned", PartHead.Pinned, rows("Renew the passport"), 1),
        ListPart("list:work", listHead("Work"), rows("Send the invoice", "Review the release notes"), 2),
        ListPart("list:home", listHead("Home"), rows("Call the dentist", "Water the plants"), 2),
        ListPart("done", PartHead.Completed, listOf(PartRow(TaskRow("done0", "Book the summer trip", true, "home"), 0)), 1),
    ),
    doneCount = 1,
    options = ListOptions("list", "due", "asc", DoneMode.Section, listOf("none", "list", "due", "priority", "tag"), listOf("manual", "due", "priority", "title", "changed")),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun UpcomingPreview() {
    EnsydoTheme {
        UpcomingContent(ScreenState.Ready(sampleUpcoming), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })
    }
}
