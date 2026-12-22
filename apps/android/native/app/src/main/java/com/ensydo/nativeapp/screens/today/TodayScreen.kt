package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.ui.devOn
import com.ensydo.nativeapp.ui.DevSwitches
import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.Alignment
import com.ensydo.nativeapp.screens.list.HeadingIconButton
import com.ensydo.nativeapp.screens.list.HeadingRow
import com.ensydo.nativeapp.screens.list.headingIcon
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.runtime.derivedStateOf
import com.ensydo.nativeapp.ui.IslandSection
import com.ensydo.nativeapp.screens.list.SectionJumpMenu
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.headIsland
import com.ensydo.nativeapp.screens.list.sectionAt
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.SECTION_GAP
import com.ensydo.nativeapp.screens.list.sectionTone
import com.ensydo.nativeapp.screens.list.DoneChipBar
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.headingText
import com.ensydo.nativeapp.screens.list.PageFilter
import com.ensydo.nativeapp.screens.list.rememberPageFilter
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
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.lucide.ChevronRight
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
import com.ensydo.nativeapp.screens.onboarding.TodayEmpty
import com.ensydo.nativeapp.RowArea
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PageLoading
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.EnsydoTokens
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
import com.ensydo.nativeapp.ui.LocalGroupLook
import com.ensydo.nativeapp.ui.PageGroups
import com.ensydo.nativeapp.ui.RowRoom
import com.ensydo.nativeapp.ui.groupGlide
import com.ensydo.nativeapp.ui.groupPlace
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.pageLine
import com.ensydo.nativeapp.ui.pageTone
import com.ensydo.nativeapp.ui.rememberPageGroups
import com.ensydo.nativeapp.ui.rowLeaves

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
) {
    val state by vm.state.collectAsState()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val folded by vm.routinesFolded.collectAsState()
    // Today as a board (View options' Layout, Sk7dTdLv): the core's columns in place of the day's list.
    // @feature:views.smart-board
    val boardState by vm.board.collectAsState()
    // (Behind the developer switch while it's made: off, a look kept as a board is the list.)
    val boardOn = devOn(DevSwitches.SmartBoard)
    LaunchedEffect(vm, boardOn) { vm.allowBoard(boardOn) }
    val asBoard = vm.showsBoard.collectAsState().value
    val today = (if (asBoard) (boardState as? ScreenState.Ready)?.model?.today else (state as? ScreenState.Ready)?.model?.date).orEmpty()
    val taps = remember(routines, today, ui) {
        if (routines == null) {
            RoutineTaps()
        } else {
            RoutineTaps(
                check = { r -> if (today.isNotEmpty()) routines.checkin(r.id, today, Taps.ring()) },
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
    Box(Modifier.fillMaxSize()) {
        if (asBoard) TodayBoard(boardState, ui, onOpenTask, onCheck, vm::showDone, taps, pageFilter) else TodayContent(
            state,
            ui,
            rememberLazyListState(),
            onOpenTask,
            onCheck,
            taps,
            folded,
            vm::toggleRoutines,
            now = now,
            onOpenEvent = { openEvent = it },
            onWindow = vm::window,
            onView = { ui.headerMenu = HeaderMenu.View },
            onCycleDone = vm::cycleDone,
            onAllRoutines = onAllRoutines,
            noneDue = noneDue,
            onCloseHint = { hint?.close() },
            pageFilter = pageFilter,
        )
        // View options (4jaNp1Lu): Today's sort, grouping and Overdue place, kept on this device.
        val options = if (asBoard) (boardState as? ScreenState.Ready)?.model?.board?.options else (state as? ScreenState.Ready)?.model?.options
        SmartViewCard(ui, options, vm::setView, overdue = true, board = asBoard, onLayout = if (boardOn) vm::setLayout else null)
        if (routines != null) RoutineLayer(routines, ui, open, { open = it }, local)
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
    now: Long = System.currentTimeMillis(),
    onOpenEvent: (String) -> Unit = {},
    onWindow: (Int, Int) -> Unit = { _, _ -> },
    /** The header's View button (View options); null: none. */
    onView: (() -> Unit)? = null,
    /** The Completed chip's tap. */
    onCycleDone: () -> Unit = {},
    /** Draws the routines as circles ([RoutineCircles]); null: rows under a heading that folds. */
    onAllRoutines: (() -> Unit)? = null,
    /** What the circles say when none is due today, and the hint's ×. */
    noneDue: NoneDue = NoneDue.Hidden,
    onCloseHint: () -> Unit = {},
    /** The page filter (⋮'s Filter tasks): its field under the title while it's open. */
    pageFilter: PageFilter? = null,
) {
    val c = LocalColors.current
    val today = (state as? ScreenState.Ready)?.model?.date
    val head = PageHead(stringResource(R.string.view_today), LucidePaths.CalendarCheck, c.amber500, subtitle = longDate(today))
    // Who checked in to today's routines: each list's people, watched once per list.
    val faces = rememberRoutineFaces((state as? ScreenState.Ready)?.model?.routines.orEmpty(), routineTaps.screens)
    // The section under the pill (C3b, 3KkysFsI): each heading's list item, and the part an item on
    // screen is in from its key; only the section's key is read here, not every frame.
    val model = (state as? ScreenState.Ready)?.model
    val density = LocalDensity.current
    val line = pageLine()
    val linePx = with(density) { line.roundToPx() }
    // The day as groups (P8CiNqqg): each one's colour, from the model once.
    val tones = remember(model, c) { model?.let { m -> m.groups.associate { it.key to c.groupTone(it) } + (SCHEDULE to null) + (ROUTINES to null) }.orEmpty() }
    val groups = rememberPageGroups(tones, c.pageTone(head))
    // (Today's heading item holds the gap above it: its section starts a gap further down.)
    val gapPx = with(density) { (groups?.look?.between ?: SECTION_GAP).roundToPx() }
    // (The circles are one item, as the folded block's heading; so is what stands in their place.)
    val oneItem = routinesFolded || onAllRoutines != null
    val circles = onAllRoutines?.let { all -> Circles(all, noneDue, onCloseHint) }
    val empty = circles != null && noneDue != NoneDue.Hidden
    val layout = remember(model, oneItem, now, empty) { model?.let { todayLayout(it, oneItem, now, empty) } }
    val heads = layout?.heads.orEmpty()
    val currentKey by remember(model, linePx, gapPx) {
        derivedStateOf { model?.let { m -> sectionAt(listState.layoutInfo.visibleItemsInfo, linePx - gapPx) { _, key -> todaySectionOf(m, key) } } }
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
    CompositionLocalProvider(LocalGroupLook provides groups?.look) { Page(
        head,
        ui,
        listState,
        Modifier.testTag(Route.Today.tag),
        flat = headerLook(),
        onView = onView,
        underHead = pageFilter.underHead(),
        section = model?.let { m -> currentKey?.let { todayIsland(m, it) } },
        onSection = { sectionsOpen = true },
        sectionMenu = model?.let { m ->
            {
                SectionJumpMenu({ todayJumpSections(m, layout?.order.orEmpty()) }, { k -> heads[k] }, listState, linePx - gapPx, currentKey, sectionsOpen) { sectionsOpen = false }
            }
        },
    ) {
        when (state) {
            // No frame from the core yet: a spinner, as a list's (SGDiVQ6Z).
            // @feature:lists.loading
            ScreenState.Loading -> item(key = "loading", contentType = "loading") { PageLoading() }
            ScreenState.Missing, ScreenState.Failed -> Unit
            is ScreenState.Ready -> {
                // The Completed chip (the web's filter bar above the Schedule), while it has anything to say.
                if (state.model.doneChip) {
                    item(key = "filter-bar", contentType = "filter-bar") { DoneChipBar(state.model.doneCount, state.model.options.doneMode, onCycleDone) }
                }
                schedule(state.model.events, now, onOpenEvent, groups)
                today(state.model, ui, onOpenTask, onCheck, routineTaps, faces, routinesFolded, onFoldRoutines, groups, circles)
            }
        }
    } }
}

/** What Today's routines draw with as circles. */
private class Circles(val onAll: () -> Unit, val none: NoneDue, val onClose: () -> Unit)

private fun LazyListScope.today(
    model: TodayModel,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    routineTaps: RoutineTaps,
    faces: RoutineFaces,
    routinesFolded: Boolean,
    onFoldRoutines: () -> Unit,
    groups: PageGroups?,
    circles: Circles?,
) {
    // With Overdue on top, the groups up to it go above the routines (the web's `overdueFirst`).
    val split = model.aboveRoutines
    for (group in model.groups.subList(0, split)) group(group, model.options.lines, ui, onOpenTask, onCheck, groups, model.options.group != "list")
    // @feature:habits.today-strip
    val above = groups?.look?.between?.takeIf { model.events.count > 0 } ?: 0.dp
    if (circles == null) {
        routineBlock(ROUTINES, model.routines, routinesFolded, routineTaps, faces, groups, above = above) {
            RoutinesHead(routinesFolded, onFoldRoutines, routineTaps.add)
        }
    } else if (model.routines.isNotEmpty() || circles.none != NoneDue.Hidden) {
        item(key = "$ROUTINES:head", contentType = "routine-circles") {
            RoutineCircles(model.routines, routineTaps, circles.onAll, groupGlide(groups).padding(top = above), faces, circles.none, circles.onClose)
        }
    }
    // @feature:onboarding.empty-states
    if (model.empty) item(key = "empty") { TodayEmpty(model.allDone, ui.newTask) }
    for (group in model.groups.subList(split, model.groups.size)) group(group, model.options.lines, ui, onOpenTask, onCheck, groups, model.options.group != "list")
}

/** A group of Today: its heading (none for grouping none) and its rows, cut to [lines] title lines (View options). */
private fun LazyListScope.group(
    group: TodayGroup,
    lines: Int,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    groups: PageGroups?,
    showList: Boolean,
) {
    if (group.headed) item(key = "head:" + group.key, contentType = "head") { Box(groupGlide(groups)) { SectionHead(group, groups) } }
    itemsIndexed(group.rows, key = { _, it -> group.key + "/" + it.id }, contentType = { _, it -> if (TodayRows.isPlaceholder(it)) "placeholder" else "task" }) { i, t ->
        val place = groupPlace(i, group.rows.size, group.headed && groups?.look?.headed == true)
        // A row outside the window read so far: its room, until its window comes.
        if (TodayRows.isPlaceholder(t)) {
            Grounded(groups, group.key, place) { RowRoom(ROW_HEIGHT) }
            return@itemsIndexed
        }
        Grounded(groups, group.key, place) { SwipeRow(
            task = t,
            ui = ui,
            onCheck = onCheck,
            modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), fadeOutSpec = rowLeaves(groups)),
        ) {
            TaskRowView(
                task = t,
                ui = ui,
                onOpen = { onOpenTask(t) },
                onCheck = onCheck,
                // Each row says its list, unless the group's heading names it (SmartView.svelte).
                showList = showList || group.section == TodaySection.Done,
                lines = lines,
            )
        } }
    }
}

/**
 * A heading of Today: the same as a list's sections' ([HeadingRow], the web's `SectionHeader` in
 * TaskGroups): Pinned, Overdue and Completed as a list's groups, a list's in its icon and colour,
 * This evening with its moon. A gap above it, as above a list's sections.
 */
@Composable
private fun SectionHead(group: TodayGroup, groups: PageGroups?) {
    val c = LocalColors.current
    val tag = Modifier.testTag("section-" + group.key)
    Column {
        Spacer(Modifier.height(groups?.look?.between ?: SECTION_GAP))
        GroupHead(groups, group.key, alone = group.rows.isEmpty()) { when (group.section) {
            TodaySection.Pinned -> PartHeadingRow(PartHead.Pinned, folded = false, onTap = null, modifier = tag)
            TodaySection.Overdue -> PartHeadingRow(PartHead.Group("overdue", null, 0, 0, null, null), folded = false, onTap = null, modifier = tag)
            TodaySection.Done -> PartHeadingRow(PartHead.Completed, folded = false, onTap = null, modifier = tag)
            // Another grouping's (a day, a priority, a tag), as a view's group.
            TodaySection.Group -> group.head?.let { PartHeadingRow(it, folded = false, onTap = null, modifier = tag) }
            TodaySection.Evening -> HeadingRow(
                stringResource(R.string.this_evening), folded = false, onTap = null, modifier = tag,
                icon = LucidePaths.Moon, iconColor = c.mutedForeground,
            )
            TodaySection.List -> HeadingRow(
                group.name.orEmpty(), folded = false, onTap = null, modifier = tag,
                tone = sectionTone(group.color, group.inbox),
                lead = { ListMark(group.inbox, group.color, group.icon, size = headingIcon()) },
            )
        } }
    }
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

internal fun todayLayout(model: TodayModel, routinesFolded: Boolean, now: Long, noneDue: Boolean = false): TodayLayout {
    val heads = HashMap<String, Int>()
    val rowsAt = HashMap<String, Int>()
    val order = ArrayList<String>()
    // The page's header, and the Completed chip under it.
    var i = 1 + if (model.doneChip) 1 else 0
    val ev = model.events
    if (ev.count > 0) {
        heads[SCHEDULE] = i
        order.add(SCHEDULE)
        i += 1 + ev.chips.size + ev.rows.size + ev.rows.indices.count { nowBefore(ev.rows, it, now) }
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
        else -> model.groups.firstOrNull { it.key == key }?.let { g -> JumpSection(g.key, todayName(g), g.rows.size) }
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
private fun LazyListScope.schedule(events: TodayEvents, now: Long, onOpen: (String) -> Unit, groups: PageGroups?) {
    if (events.count == 0) return
    item(key = "head:schedule", contentType = "head") {
        GroupHead(groups, SCHEDULE, alone = false) {
            HeadingRow(
                stringResource(R.string.schedule), folded = false, onTap = null, modifier = Modifier.testTag("section-schedule"),
                icon = LucidePaths.CalendarDays, iconColor = LocalColors.current.mutedForeground,
            )
        }
    }
    val size = events.chips.size + events.rows.size
    val headed = groups?.look?.headed == true
    itemsIndexed(events.chips, key = { _, it -> "event:" + it.key }, contentType = { _, _ -> "event" }) { i, e ->
        Grounded(groups, SCHEDULE, groupPlace(i, size, headed)) { EventRowView(e, onOpen) }
    }
    events.rows.forEachIndexed { i, e ->
        if (nowBefore(events.rows, i, now)) {
            item(key = "now", contentType = "now") { Grounded(groups, SCHEDULE, BETWEEN) { NowLine() } }
        }
        item(key = "event:" + e.key, contentType = "event") { Grounded(groups, SCHEDULE, groupPlace(events.chips.size + i, size, headed).afterLine(nowBefore(events.rows, i, now))) { EventRowView(e, onOpen) } }
    }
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
