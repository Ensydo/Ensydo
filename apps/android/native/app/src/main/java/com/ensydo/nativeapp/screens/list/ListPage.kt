package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.HEAD_UNDER
import com.ensydo.nativeapp.ui.aboutInHeader
import com.ensydo.nativeapp.ui.SUNK_STAYS
import com.ensydo.nativeapp.ui.STUCK
import com.ensydo.nativeapp.ui.sticks
import com.ensydo.nativeapp.ui.rememberStuckHead
import com.ensydo.nativeapp.ui.SectionHeads
import android.content.res.Configuration
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.size
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import com.ensydo.nativeapp.ui.plusGroupOf
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.LocalRowDrag
import com.ensydo.nativeapp.ui.RowDrag
import com.ensydo.nativeapp.ui.rememberHaptics
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import com.ensydo.nativeapp.screens.board.COLUMN_WIDTH
import com.ensydo.nativeapp.screens.board.isPhone
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineLayer
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.RoutineFaces
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.rememberRoutineFaces
import com.ensydo.nativeapp.screens.routines.Taps
import com.ensydo.nativeapp.screens.routines.routineBlock
import com.ensydo.nativeapp.screens.routines.routineItems
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.notes.LocalNoteLinks
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesDraft
import com.ensydo.nativeapp.notes.NotesEditor
import com.ensydo.nativeapp.notes.SaveNotes
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.screens.LeaveWhenGone
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.PageLoading
import com.ensydo.nativeapp.screens.board.BoardColumns
import com.ensydo.nativeapp.screens.board.BoardJumpMenu
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.screens.board.jumpSpot
import com.ensydo.nativeapp.screens.board.underHeader
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.HeaderCard
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.IslandSection
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.rememberRowGlide
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.ClockAlert
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Pin
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.plusSpotOf
import com.ensydo.nativeapp.ui.plusTarget
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale
import kotlinx.coroutines.delay
import androidx.compose.foundation.lazy.itemsIndexed
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.GROUP_MARGIN
import com.ensydo.nativeapp.ui.GROUP_PAD
import com.ensydo.nativeapp.ui.Grounded
import com.ensydo.nativeapp.ui.GroupHead
import com.ensydo.nativeapp.ui.GroupPlace
import com.ensydo.nativeapp.ui.GroupedPage
import com.ensydo.nativeapp.ui.LocalGroupLook
import com.ensydo.nativeapp.ui.LocalRowGround
import com.ensydo.nativeapp.ui.PageGroups
import com.ensydo.nativeapp.ui.SECTION_GAP
import com.ensydo.nativeapp.ui.above
import com.ensydo.nativeapp.ui.RowRoom
import com.ensydo.nativeapp.ui.dragPlaces
import com.ensydo.nativeapp.ui.groundFill
import com.ensydo.nativeapp.ui.groupGlide
import com.ensydo.nativeapp.ui.groupPlace
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.pageInset
import com.ensydo.nativeapp.ui.pageLine
import com.ensydo.nativeapp.ui.pageTone
import com.ensydo.nativeapp.ui.rememberPageGroups
import com.ensydo.nativeapp.ui.rowArrives
import com.ensydo.nativeapp.ui.rememberUnfolded
import com.ensydo.nativeapp.ui.rowGlides
import com.ensydo.nativeapp.ui.rowLeaves
import com.ensydo.nativeapp.ui.LayoutKeys
import com.ensydo.nativeapp.core.StartMarks
import com.ensydo.nativeapp.ui.HeldSheet
import kotlin.math.roundToInt

/** A section heading's height; the sticky heading is placed by it. */
internal val HEAD_HEIGHT = 40.dp

/** A heading's icon, or a list's mark in its place: it grows with the name (the web's `--section-icon`). */
@Composable
internal fun headingIcon(): Dp = with(LocalDensity.current) { 18.sp.toDp() }

/** The smaller ones beside the name, ⋯, + and the fold arrow (the web's `--section-mark`). */
@Composable
internal fun headingMark(): Dp = with(LocalDensity.current) { 14.sp.toDp() }

/** The height of its row, which grows with a phone's large text. */
@Composable
private fun headingHeight(onGroup: Boolean): Dp {
    val line = with(LocalDensity.current) { Type.listSection.lineHeight.toDp() }
    val least = if (LocalGroupLook.current == null) HEAD_HEIGHT else if (onGroup) HEAD_HEIGHT + 4.dp else HEAD_HEIGHT + 2.dp
    return maxOf(least, line + 8.dp)
}

/** The items above a list's first heading: the page's header and the filter bar. */
private const val ITEMS_ABOVE = 3

/** A list's page from its view model: the screen's state in, taps out. */
@Composable
fun ListPageScreen(
    vm: ListViewModel,
    ui: Chrome,
    head: PageHead,
    tag: String,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onPainted: () -> Unit = {},
    below: Boolean = false,
    onDrop: ((id: String, slot: DropSlot) -> Unit)? = null,
    onDescribe: (String, String?) -> Unit = { _, _ -> },
    notesCore: NotesCore = UniffiNotesCore(""),
    routines: RoutineLayerViewModel? = null,
    local: Boolean = false,
    onMissing: () -> Unit = {},
) {
    val state by vm.state.collectAsState()
    // (A list in the trash has a model still.)
    LeaveWhenGone(state, below, onMissing) { it.trashed }
    // ⋮ offers the list's description while its page is on screen.
    val described = (state as? ScreenState.Ready)?.model?.description?.isNotBlank()
    LaunchedEffect(ui, described) { ui.listDescribed = described }
    DisposableEffect(ui) { onDispose { ui.listDescribed = null } }
    // The first content is on its way to the screen: the cold-start report waits for it.
    if (state is ScreenState.Ready) LaunchedEffect(Unit) {
        StartMarks.mark("composed")
        onPainted()
    }
    val folded by vm.folded.collectAsState()
    val sections = remember(vm) { SectionActions(vm::renameSection, vm::moveSection, vm::deleteSection, vm::addSection, vm.added) }
    val look by vm.look.collectAsState()
    val board by vm.board.collectAsState()
    val columnWidth by vm.columnWidth.collectAsState()
    // A routine's details over the page while one is open (its id).
    var routineOpen by rememberSaveable { mutableStateOf<String?>(null) }
    val routineTaps = rememberListRoutineTaps(state, routines, ui) { routineOpen = it }
    // @feature:views.page-filter
    val shownModel = (state as? ScreenState.Ready)?.model
    val pageFilter = rememberPageFilter(ui, look?.filter?.query.orEmpty(), vm::setQuery, available = shownModel?.board != true, slow = shownModel?.windowed == true)
    // @feature:keys.layout
    LayoutKeys(ui, shownModel?.board, vm::setLayout)
    // @feature:tasks.subtask-fold
    LaunchedEffect(ui.reveal) { ui.reveal?.let(vm::unfoldFor) }
    Box(Modifier.fillMaxSize()) {
    CompositionLocalProvider(LocalPickDoneKind provides remember(vm) { vm::doneKind }, LocalFoldSubtasks provides vm::toggleSubtasks) { ListContent(
        state = state,
        folded = folded,
        ui = ui,
        head = head,
        tag = tag,
        listState = listState,
        onOpenTask = onOpenTask,
        onCheck = onCheck,
        onCycleDone = vm::cycleDone,
        onSetDone = vm::setDoneMode,
        onReset = vm::reset,
        onToggleFold = vm::toggleFold,
        onView = vm::setView,
        onResetView = vm::resetView,
        onUseForNew = vm::useForNewLists,
        onWindow = vm::window,
        sections = sections,
        onDrop = onDrop,
        filter = look?.filter ?: ListFilter(),
        onFilter = vm::setFilter,
        onTags = vm::allTags,
        onDescribe = onDescribe,
        notesCore = notesCore,
        board = board,
        onLayout = vm::setLayout,
        columnWidth = columnWidth,
        onColumnWidth = vm::setColumnWidth,
        onColumnWidthDrag = vm::dragColumnWidth,
        routineTaps = routineTaps,
        pageFilter = pageFilter,
    ) }
    if (routines != null) RoutineLayer(routines, ui, routineOpen, { routineOpen = it }, local, all = true)
    }
}

/**
 * What a list's routine rows do (`ListHabits.svelte`): check in on the list's day, open the
 * details over the page ([onOpen]), Join, and the heading's + makes one in this list.
 */
@Composable
private fun rememberListRoutineTaps(
    state: ScreenState<ListModel>,
    layer: RoutineLayerViewModel?,
    ui: Chrome,
    onOpen: (String) -> Unit,
): RoutineTaps {
    val model = (state as? ScreenState.Ready)?.model
    val today = model?.today.orEmpty()
    val listId = model?.id
    val open by rememberUpdatedState(onOpen)
    return remember(layer, today, listId, ui) {
        if (layer == null) {
            RoutineTaps()
        } else {
            RoutineTaps(
                check = { r -> if (today.isNotEmpty()) layer.checkin(r.id, today, Taps.ring()) },
                skip = { r -> if (today.isNotEmpty()) layer.checkin(r.id, today, Taps.skip()) },
                open = { open(it) },
                join = { layer.join(it) },
                // (Not in an area: a routine can't go there.)
                add = { ui.openRoutineEditor(RoutineEditing.New(list = listId)) }.takeUnless { model?.area == true },
                screens = layer.screens,
            )
        }
    }
}

/** The list's page for a state: stateless, so previews and the screenshot test draw it from a fixed model. */
@Composable
fun ListContent(
    state: ScreenState<ListModel>,
    folded: Set<String>,
    ui: Chrome,
    head: PageHead,
    tag: String,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onCycleDone: () -> Unit,
    onSetDone: (DoneMode) -> Unit,
    onReset: () -> Unit,
    onToggleFold: (String) -> Unit,
    onView: (ViewConfig) -> Unit,
    onResetView: (ViewConfig?) -> Unit = {},
    onUseForNew: (ViewConfig) -> Unit = {},
    onWindow: (Int, Int) -> Unit = { _, _ -> },
    sections: SectionActions? = null,
    onDrop: ((id: String, slot: DropSlot) -> Unit)? = null,
    filter: ListFilter = ListFilter(),
    onFilter: ((ListFilter) -> ListFilter) -> Unit = {},
    onTags: (Boolean) -> Unit = {},
    viewMoreOpen: Boolean = false,
    onDescribe: (String, String?) -> Unit = { _, _ -> },
    notesCore: NotesCore = UniffiNotesCore(""),
    board: ScreenState<BoardModel> = ScreenState.Loading,
    onLayout: ((String) -> Unit)? = null,
    columnWidth: Int? = null,
    onColumnWidth: ((Int) -> Unit)? = null,
    onColumnWidthDrag: (Int) -> Unit = {},
    routineTaps: RoutineTaps = RoutineTaps(),
    pageFilter: PageFilter? = null,
) {
    val model = (state as? ScreenState.Ready)?.model
    // Who checked in to the list's routines today: its people, watched once (a board watches its own).
    val faces = rememberRoutineFaces(if (model?.board == true) emptyList() else model?.routines.orEmpty(), routineTaps.screens)
    // A board's columns' width: the slider's while it's dragged, else the core's (the list's own, else the device's).
    val width = columnWidth ?: model?.options?.columnWidth ?: COLUMN_WIDTH
    val menus = remember(sections) { sections?.let(::SectionMenus) }
    // A section added from a column's ⋯ opens for renaming once the core has made it.
    LaunchedEffect(menus) { menus?.let { m -> m.actions.added.collect { m.added(it) } } }
    // @feature:tasks.add-hold-menu
    AddSectionHere(ui, menus?.takeIf { model?.canAddSection == true })
    val density = LocalDensity.current
    val inset = pageInset()
    val line = pageLine()
    // A list with a live link: the mark by its title, in its colour, else the primary text's.
    val linkMark = model?.takeIf { it.link }?.let { m -> m.color?.let { LocalColors.current.tint(it) } ?: LocalColors.current.primaryText }
    val shown = if (model != null) head.copy(title = model.name, linkMark = linkMark) else head

    val insetPx = with(density) { inset.roundToPx() }
    // The section under the pill (C3b, 3KkysFsI): the part whose range covers the grown pill's
    // bottom. Only its key is read here, so the page recomposes when it changes, not per frame.
    val linePx = with(density) { line.roundToPx() }
    val staying = headerLook() == SUNK_STAYS
    SectionInSight(model, folded, menus, listState, linePx, covers = staying)
    // (A row's section stays over it there.)
    RevealTask(ui, model, folded, listState, if (staying) linePx + with(density) { headingHeight(true).roundToPx() } else linePx, onToggleFold, onWindow)
    val starts = remember(model, folded) { model?.takeIf { !it.board }?.let { partStarts(it, folded) }.orEmpty() }
    val currentKey by remember(starts, linePx) {
        derivedStateOf { sectionAt(listState.layoutInfo.visibleItemsInfo, linePx) { index, _ -> starts.lastOrNull { it.first <= index }?.second } }
    }
    val currentPart = currentKey?.let { k -> model?.parts?.firstOrNull { it.key == k } }
    var sectionsOpen by remember { mutableStateOf(false) }

    // The list as groups (P8CiNqqg): each part's colour, from the model once. A board has its own look.
    val c = LocalColors.current
    val tones = remember(model, c) {
        model?.takeIf { !it.board }?.let { m -> m.parts.associate { it.key to c.partTone(it.head, m.color) } + (ROUTINES_GROUP to null) }.orEmpty()
    }
    val groups = rememberPageGroups(tones, c.tone(model?.color)?.fill ?: c.pageTone(head))?.takeIf { model?.board != true }
    val headed by rememberUpdatedState(groups?.look?.headed)

    // A long list is read by windows: which of the core's items the rows on screen are, for the
    // view model to read around them (a walk over the parts, not the rows; on a scroll's frame).
    val shownModel by rememberUpdatedState(model)
    val shownFolded by rememberUpdatedState(folded)
    val unfolded = rememberUnfolded(folded)
    LaunchedEffect(listState) {
        snapshotFlow {
            // (Not while a task is looked for all over the list: [RevealTask].)
            val m = shownModel?.takeIf { it.windowed && ui.reveal == null }
            val visible = listState.layoutInfo.visibleItemsInfo
            if (m == null || visible.isEmpty()) null else coreRange(m, shownFolded, visible.first().index, visible.last().index)
        }.collect { range -> if (range != null) onWindow(range.first, range.last + 1) }
    }

    // A row dragged into place: the task and its part, the finger (root y) and the slot it would drop in.
    var dragging by remember { mutableStateOf<Pair<String, String>?>(null) }
    // The dragged row is a subtask going out of its parent (tasks.unnest), read when it lifts.
    var draggingOut by remember { mutableStateOf(false) }
    var draggingDone by remember { mutableStateOf(false) }
    var draggingAlone by remember { mutableStateOf(false) }
    var slot by remember { mutableStateOf<DropSlot?>(null) }
    // The lifted row's item (its key and height): the rows make room where it would drop. Its index
    // and top are read from the layout each time (rows load or sync in during a drag), the last
    // known ones kept while it's scrolled off.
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
    // After a drop, the rows keep making room until the moved order arrives (the core answers a
    // few frames later), then the shifts and the rows' placement animation stop in that same frame,
    // so the rows don't glide back and then forward again (dZMelzwY).
    var landing by remember { mutableStateOf<Any?>(null) }
    val gap = remember {
        val settled = derivedStateOf { landing != null && shownModel !== landing }
        DropGap(
            shifts = derivedStateOf {
                val s = slot?.takeUnless { it == CHECKS_OFF }
                val l = lifted
                if (s == null || l == null || settled.value) {
                    emptyMap()
                } else {
                    dropShifts(listState.layoutInfo.visibleItemsInfo.map { Shown(it.key, it.index, it.offset) }, liftedPlace()[0], l.second, s.y)
                }
            },
            settled = settled,
            rest = derivedStateOf {
                val s = slot?.takeUnless { it == CHECKS_OFF }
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
                val s = slot?.takeUnless { it == CHECKS_OFF }
                val key = lifted?.first as? String
                val m = shownModel
                val h = headed
                if (h == null || s == null || key == null || m == null || settled.value) emptyMap() else liftPlaces(m, shownFolded, key, s, h)
            },
            placed = ::parked,
        )
    }
    // An open task over Completed: nothing makes room, Completed is lit (the web's `#overDone`).
    val overDone = remember { derivedStateOf { slot == CHECKS_OFF } }
    // The title of the section you're in, under a header that stays (6aetNYqr).
    val fold by rememberUpdatedState(onToggleFold)
    val doneTo by rememberUpdatedState(onSetDone)
    val taps by rememberUpdatedState(routineTaps)
    val heads = remember(model, folded, starts, groups, menus, gap) {
        model?.takeIf { !it.board }?.let { m ->
            val routines = ITEMS_ABOVE until ITEMS_ABOVE + routineItems(m.routines, routinesFoldKey(m) in folded)
            val parts = m.parts.associateBy { it.key }
            SectionHeads(
                sectionOf = { index, _ -> if (index in routines) ROUTINES_GROUP else starts.lastOrNull { it.first <= index }?.second },
                indexOf = { k -> if (k == ROUTINES_GROUP) routines.first.takeIf { !routines.isEmpty() } else starts.firstOrNull { it.second == k }?.first },
                shift = gap::shown,
                folded = { k -> if (k == ROUTINES_GROUP) routinesFoldKey(m) in folded else parts[k]?.let { isFolded(m, it, folded) } == true },
                cap = { groups?.cap(it) },
            ) { k, places ->
                val part = parts[k]
                if (k == ROUTINES_GROUP) {
                    GroupHead(groups, k, alone = routinesFoldKey(m) in folded, key = STUCK, moved = places) { RoutinesHeading(m, folded, { fold(it) }, taps.add) }
                } else if (part != null) {
                    GroupHead(groups, k, alone = isFolded(m, part, folded) || part.rows.isEmpty(), key = STUCK, moved = places) {
                        PartHeading(m, part, folded, { fold(it) }, { doneTo(it) }, menus, Modifier.testTag("section-$k").litOver(k, overDone), editable = false)
                    }
                }
            }
        }
    }
    val getStarted = com.ensydo.nativeapp.screens.onboarding.getStartedShows(ui.start)
    val stuck = rememberStuckHead(ui, listState, heads)
    val stuckNow by rememberUpdatedState(stuck)
    // (The model still on screen is the one from before the drop: Completed is offered until the new one is here.)
    val offer = rememberDoneOffer(!draggingDone && (dragging != null || (landing != null && landing === model)))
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
    // Off the list: on the bar's Browse, or onto another list in Browse (tasks.move).
    val listDrop = LocalListDrop.current
    var away by remember { mutableStateOf(false) }
    var gone by remember { mutableStateOf(false) }
    val haptics = rememberHaptics()
    fun aim() {
        val m = shownModel ?: return
        val (id, from) = dragging ?: return
        val info = listState.layoutInfo
        val items = info.visibleItemsInfo.map { LaidOut(it.key, it.offset, it.offset + it.size) }
        val y = (finger - listTop).toInt() + info.viewportStartOffset
        val h = lifted?.second ?: 0
        val seen = stuckNow.over(items)
        val next = if (!draggingDone && overDone(seen, y)) CHECKS_OFF else nearestGap(dropSlots(m, shownFolded, from, seen, id.takeIf { draggingOut }, draggingDone, own = items), y, liftedPlace()[1], h)
        if (next != null && next.copy(y = 0) != slot?.copy(y = 0)) haptics.tick()
        slot = next
    }
    val drop by rememberUpdatedState(onDrop)
    // One of the selected tasks dragged takes the others along.
    val picked by rememberUpdatedState(LocalRowSelection.current.picked)
    fun along(id: String) = if (id in picked) (picked - id).toList() else emptyList()
    // Let go, the row glides from the finger into the gap (on the page: the new order may make it another item).
    val glide = rememberRowGlide()
    val rowDrag = remember(onDrop != null) {
        if (onDrop == null) {
            null
        } else {
            RowDrag(
                can = { id -> shownModel?.let { m -> m.parts.any { canDrag(m, it.key, id) } } == true },
                start = { id ->
                    val m = shownModel
                    val part = m?.parts?.firstOrNull { canDrag(m, it.key, id) }?.key
                    if (part != null) {
                        dragging = id to part
                        draggingOut = draggedOut(m, part, id)
                        draggingDone = m.parts.first { it.key == part }.rows.let { it[it.indexOfTask(id)].task.done }
                        draggingAlone = goesAlone(m, part, id)
                        landing = null
                        lifted = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == "$part/$id" }?.let {
                            liftedAt[0] = it.index
                            liftedAt[1] = it.offset
                            it.key to it.size
                        }
                        listDrop?.start(id, alone = draggingAlone)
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
                    // Let go where a subtask started, it stays one (the web's `staysNested`).
                    // @feature:tasks.drag-reorder
                    if (!moved && dropped && d != null && s == CHECKS_OFF) {
                        // Checked off where it is: its row leaves as with its checkbox.
                        clearLift()
                        listDrop?.checkOff(d.first)
                    } else if (!moved && dropped && d != null && s != null && !s.stays) {
                        // Back at its own place nothing moves and no new order comes: nothing to wait for.
                        val with = if (draggingAlone) emptyList() else along(d.first)
                        val stays = shownModel?.let { m -> if (with.isEmpty()) keepsPlace(m, d.first, s) else sortedInPlace(m, d.second, s) } == true
                        if (stays) clearLift() else landing = shownModel
                        drop?.invoke(d.first, s.copy(with = with))
                    } else {
                        clearLift()
                    }
                },
                step = { id, up -> shownModel?.let { dropStep(it, id, up) }?.let { s -> { drop?.invoke(id, s) } } },
                glide = glide,
                rest = { if (gone) null else gap.rest.value?.second?.toFloat() ?: 0f },
                waits = { landing != null },
                // @feature:areas.page
                tried = { id -> shownModel?.let { com.ensydo.nativeapp.screens.area.sublistOf(it, id) }?.let(ui.dragOff) },
            )
        }
    }
    DragScroll(listState, insetPx, { listTop }, { finger.takeIf { dragging != null && !away } }, ::aim, stuck)

    // The list's ⋮ (Edit, Archive, Delete) works on the model on screen.
    DisposableEffect(ui, model) {
        ui.listShown = model?.takeUnless { it.area }
        onDispose { if (ui.listShown === model) ui.listShown = null }
    }

    // The model went (another account, the core closing): the View options over it go too.
    LaunchedEffect(model == null) {
        if (model == null && ui.headerMenu == HeaderMenu.View) ui.headerMenu = null
    }

    val look = headerLook()
    // Every heading the pill can name (Pinned, a grouped list's groups, sections, Completed), and
    // for Browse slid left the sections alone.
    val jump = remember(model, folded, linePx) {
        model?.takeIf { !it.board }?.let { m ->
            PageJump(
                m.parts.count { it.head != null },
                linePx,
                { currentKey },
                { k -> headingIndex(m, folded, k) },
                jumpSections(m).map { BarChoice(it.key, ChoiceKind.Section, it.name) },
            ) { m.parts.mapNotNull { p -> p.head?.let { JumpSection(p.key, headingText(it), p.open) } } }
        }
    }
    PageFilterInSight(pageFilter, listState)
    // The list's description: under its title in a header that has it, else the page's first item.
    val notes: (@Composable (Boolean) -> Unit)? = model?.let { m -> { head -> ListNotes(m.id, m.description, ui.describe, onDescribe, notesCore, m.linked, head, onOpenTask) } }
    val abouts = aboutInHeader(look)
    // A board's row of columns, kept here for its jump menu (BoardJumpMenu).
    val boardState = rememberLazyListState()
    Box(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalRowDrag provides rowDrag) { GroupedPage(groups) {
            Page(
                shown,
                ui,
                listState,
                Modifier.testTag(tag).onGloballyPositioned { listTop = it.positionInRoot().y },
                onView = if (model != null) ({ ui.headerMenu = HeaderMenu.View }) else null,
                flat = look,
                filters = model?.takeIf { look != null && it.chips.any }?.let { m -> { FilterBar(m.chips, ChipTaps(filter, onCycleDone, onReset, onFilter, onTags)) } },
                about = notes?.takeIf { abouts }?.let { n -> { n(true) } },
                underHead = if (abouts) pageFilter.underHead() else null,
                section = currentPart?.let { p -> p.head?.let { headIsland(p.key, it, if (it is PartHead.Section) sectionTone(model?.color) else null) } },
                onSection = { sectionsOpen = true },
                sectionMenu = jump?.let { j -> { SectionJumpMenu(j, listState, sectionsOpen) { sectionsOpen = false } } },
                // @feature:views.jump-menu
                jump = jump,
                stuck = stuck,
                // A board's columns keep the room under them themselves (6zRmgfRH).
                bottom = 0.dp.takeIf { model?.board == true },
                margin = model?.board != true,
            ) {
                if (model != null) {
                    // Always an item (an empty one without a description), so the rows' indices stay put.
                    item(key = "description", contentType = "description") {
                        androidx.compose.foundation.layout.Column { if (model.inbox) com.ensydo.nativeapp.screens.onboarding.GetStartedSlot(ui.start, ui.below); if (model.tour) com.ensydo.nativeapp.screens.onboarding.TourBanner { ui.endTour(model.id) }; if (!abouts) PageFilterAbove(pageFilter) { notes?.invoke(false) } }
                    }
                    item(key = "filters", contentType = "filters") {
                        // (A header of its own has them: an empty item then, for the same reason.)
                        if (look == null) FilterBar(model.chips, ChipTaps(filter, onCycleDone, onReset, onFilter, onTags))
                    }
                    if (model.board) {
                        // A board fills the page under its header: its columns scroll on their own.
                        val b = (board as? ScreenState.Ready)?.model
                        if (b != null) item(key = "board", contentType = "board") {
                            BoardColumns(
                                b,
                                tone = sectionTone(model.color),
                                showDone = model.options.doneMode != DoneMode.Off,
                                ui = ui,
                                onOpenTask = onOpenTask,
                                onCheck = onCheck,
                                // @feature:board.cards
                                onDrop = onDrop?.let { d -> { id, s -> d(id, s.copy(with = along(id))) } },
                                menus = menus,
                                onAddSection = menus?.takeIf { model.canAddSection }?.let { m -> m::addAtEnd },
                                columnWidth = width,
                                // @feature:board.habits-column
                                routineTaps = routineTaps,
                                state = boardState,
                                modifier = underHeader(insetPx),
                            )
                        }
                    } else {
                        list(model, folded, unfolded, ui, onOpenTask, onCheck, onToggleFold, onSetDone, menus, routineTaps, faces, gap, groups, overDone, offer, topped = model.tour || model.inbox && getStarted)
                    }
                } else if (state is ScreenState.Loading) {
                    // No frame from the core yet: a spinner, not an empty list (SMWFkjgF).
                    // @feature:lists.loading
                    item(key = "loading", contentType = "loading") { PageLoading() }
                }
            }
        } }

        // A board's jump menu goes by its columns, not the page's list. (Phones only, as the web's.)
        // @feature:views.jump-menu
        val boardShown = (board as? ScreenState.Ready)?.model?.takeIf { model?.board == true && it.columns.isNotEmpty() }
        if (boardShown != null && isPhone()) BoardJumpMenu(boardShown, boardState, Modifier.align(Alignment.BottomEnd).then(jumpSpot()), ui)

        // View options: the web's phone card, from the header's View button.
        val options = model?.options
        HeaderCard(open = ui.headerMenu == HeaderMenu.View && options != null, onDismiss = { ui.headerMenu = null }, width = VIEW_CARD_WIDTH, aboveBar = true, side = ui.headSide) {
            // (Closing after the model went: the last options it had.)
            val last = rememberLast(options) ?: return@HeaderCard
            ViewOptionsCard(
                last, onView, onResetView, onUseForNew, moreOpen = viewMoreOpen, board = model?.board == true, onLayout = onLayout, notebook = model?.notebook?.takeIf { !model.area },
                // A phone's columns are its width: only a tablet's take a width (the web's slider, there for any width).
                columnWidth = if (isPhone()) null else width,
                onColumnWidth = onColumnWidth,
                onColumnWidthDrag = onColumnWidthDrag,
            )
        }
    }

    // A section's ⋯ (wACw0oRv), from the model on screen: one that went (deleted elsewhere) closes it.
    val openPart = menus?.open?.let { id -> model?.parts?.firstOrNull { (it.head as? PartHead.Section)?.id == id } }
    val open = openPart?.head as? PartHead.Section
    LaunchedEffect(menus?.open != null && open == null) { if (open == null) menus?.open = null }
    // A tablet's board drops its column's ⋯ down from the ⋯ itself (BoardView); else the sheet.
    val dropdown = model?.board == true && !isPhone()
    // How many: a board's column's own count (as its tablet dropdown shows), else the section's open tasks.
    val count = (board as? ScreenState.Ready)?.model?.takeIf { model?.board == true }?.columns
        ?.firstOrNull { (it.head as? PartHead.Section)?.id == open?.id }?.count ?: openPart?.open ?: 0
    HeldSheet(open?.takeIf { !dropdown && menus != null }?.let { it to count }, onDismiss = { menus?.open = null }) { (section, tasks) ->
        SectionMenu(section.name, tasks, section.first, section.last, sideways = model?.board == true, adds = model?.canAddSection == true) { menus?.pick(section, it) }
    }
}

/** The View options card's width (the web's `min(22rem, 100vw - 1.5rem)`). */
private val VIEW_CARD_WIDTH = 352.dp

/** [value], or the last one that wasn't null. */
@Composable
private fun <T : Any> rememberLast(value: T?): T? {
    val last = remember { arrayOfNulls<Any>(1) }
    if (value != null) last[0] = value
    @Suppress("UNCHECKED_CAST")
    return last[0] as T?
}

/**
 * A list's description (ListDescription, GiCPzQ4c), under its title: shown when it has one, as on
 * the web's phone, or once ⋮'s Add description opened it ([describe] changed: it takes the focus).
 * Written as the card writes a task's notes: once typing pauses and when the page goes, and the
 * core's echo of a write, or another device's change, doesn't reopen it over what's typed ([NotesDraft]).
 */
@Composable
internal fun ListNotes(
    id: String,
    description: String,
    describe: Long,
    /** Written, typed over the second (null when not known). */
    onDescribe: (String, String?) -> Unit,
    core: NotesCore,
    /** The tasks it links to: their chips' titles; one tapped opens with [onOpenTask]. */
    linked: Map<String, LinkedTask> = emptyMap(),
    /** Under the title in its header, where the subtitle of a page with one is: it starts where the title does. */
    inHeader: Boolean = false,
    onOpenTask: (TaskRow) -> Unit = {},
) {
    // The nonce when the page came: only a later pick opens it.
    val first = remember(id) { describe }
    val opened = describe != first
    val notes = remember(id) { NotesDraft() }
    notes.take(description)
    SaveNotes(notes) { md -> onDescribe(md, notes.from) }
    val shown = notes.shown ?: ""
    val app = LocalNoteLinks.current
    val open by rememberUpdatedState(onOpenTask)
    val links = remember(app, linked) { app.of(linked) { open(TaskRow(it.id, it.title, it.done, it.listId)) } }
    if (shown.isBlank() && !opened && !notes.wrote) return
    key(id, describe) {
        remember { notes.reopen() }
        NotesEditor(
            markdown = notes.shown ?: "",
            revision = notes.revision,
            onChange = notes::typed,
            onWriting = { notes.writing = it },
            core = core,
            links = links,
            autofocus = opened,
            modifier = Modifier.padding(start = if (inHeader) HEAD_UNDER else 16.dp, end = 16.dp, bottom = if (inHeader) 0.dp else 8.dp).testTag("list-notes"),
        )
    }
}

private fun LazyListScope.list(
    model: ListModel,
    folded: Set<String>,
    /** Those just opened ([rememberUnfolded]). */
    unfolded: Set<String>,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onToggleFold: (String) -> Unit,
    onSetDone: (DoneMode) -> Unit,
    menus: SectionMenus?,
    routineTaps: RoutineTaps,
    faces: RoutineFaces,
    gap: DropGap = DropGap(),
    groups: PageGroups? = null,
    /** An open task is over Completed: it's lit. */
    overDone: State<Boolean> = mutableStateOf(false),
    /** An open task is dragged: Completed takes it, also before there is one. */
    offer: DoneOffer? = null,
    /** A card (Get started, the tour's banner) stands above it all. */
    topped: Boolean = false,
) {
    // @feature:habits.in-list
    val routinesKey = routinesFoldKey(model)
    routineBlock("routines", model.routines, routinesKey in folded, routineTaps, faces, groups, ROUTINES_GROUP, unfolded = routinesKey in unfolded, plus = ui.takeUnless { model.inbox || model.archived }) {
        RoutinesHeading(model, folded, onToggleFold, routineTaps.add)
    }
    // The first tasks have no heading: room, so they don't read as routines (as after Pinned).
    if (gapAfterRoutines(model)) item(key = "after:routines", contentType = "gap") { Spacer(groupGlide().height(groups?.look?.between ?: PINNED_GAP)) }
    if (isEmpty(model)) {
        item(key = "empty") {
            Box(Modifier.plusTarget(ui, PlusSpot.End, above = true)) {
                // @feature:areas.page
                if (model.area) com.ensydo.nativeapp.screens.area.AreaEmpty { ui.sheet = com.ensydo.nativeapp.ui.SheetKind.NewList } else com.ensydo.nativeapp.screens.onboarding.ListEmpty(model.inbox, model.notebook, ui.newTaskWith)
            }
        }
    }
    var bare = false
    var first = !topped && model.routines.isEmpty() && !isEmpty(model)
    for (part in model.parts) {
        val isFolded = isFolded(model, part, folded)
        val above = groups.above(first, bare)
        bare = part.head != null && (isFolded || part.rows.isEmpty())
        if (gapBefore(part)) item(key = "gap:" + part.key, contentType = "gap") { Spacer(groupGlide(gap.still).dropShift("gap:" + part.key, gap).height(landed(above, gap))) }
        if (part.head != null || part.rows.isNotEmpty()) first = false
        if (part.head != null) {
            item(key = "head:" + part.key, contentType = "head") {
                Box(groupGlide(gap.still).dropShift("head:" + part.key, gap).plusTarget(ui, plusSpotOf(part.head, isFolded)).sticks(part.key)) {
                    GroupHead(groups, part.key, alone = isFolded || part.rows.isEmpty(), key = "head:" + part.key, moved = gap.places) {
                        PartHeading(model, part, folded, onToggleFold, onSetDone, menus, Modifier.testTag("section-" + part.key).litOver(part.key, overDone))
                    }
                }
            }
        }
        if (!isFolded) itemsIndexed(part.rows, key = { _, it -> part.key + "/" + it.task.id }, contentType = { _, it -> if (it.placeholder) "placeholder" else "task" }) { i, row ->
            // A row of a long list not read yet: its room, until its window comes.
            val key = part.key + "/" + row.task.id
            val place = groupPlace(i, part.rows.size, groups?.look?.headed == true && part.head != null)
            if (row.placeholder) {
                Grounded(groups, part.key, place, key, gap.places) { RowRoom(ROW_HEIGHT, Modifier.dropShift(key, gap)) }
                return@itemsIndexed
            }
            Grounded(groups, part.key, place, key, gap.places) { SwipeRow(
                task = row.task,
                ui = ui,
                onCheck = onCheck,
                inset = INDENT * row.depth,
                modifier = Modifier
                    .animateItem(
                        fadeInSpec = rowArrives(ui, row.task.id, foldKey(model, part) in unfolded),
                        placementSpec = rowGlides(gap.still),
                        fadeOutSpec = rowLeaves(groups, gap.landing.value),
                    )
                    .dropShift(key, gap)
                    .litOver(part.key, overDone),
            ) { FoldsOf(row) {
                TaskRowView(
                    task = row.task,
                    ui = ui,
                    onOpen = { onOpenTask(row.task) },
                    onCheck = onCheck,
                    // View options: the title's lines and the description's start, as the core says.
                    lines = model.options.lines,
                    description = row.description,
                    // A notebook's note: its first lines, each on its own (notes.notebook).
                    descriptionLines = if (model.notebook) 3 else 1,
                    plus = row.plus,
                    // Sorted or grouped another way: into the row's group (Pinned takes it at its end).
                    plusGroup = if (row.plus || row.depth > 0 || part.head == PartHead.Pinned) null else plusGroupOf(part.head),
                    // Subtasks sit under their parent, indented (in a group: the row's content only).
                    modifier = if (groups == null) Modifier.padding(start = INDENT * row.depth) else Modifier,
                    depth = if (groups == null) 0 else row.depth,
                    sub = row.depth > 0,
                )
            } } }
        }
        if (gapAfter(part)) item(key = "after:" + part.key, contentType = "gap") { Spacer(groupGlide(gap.still).dropShift("after:" + part.key, gap).plusTarget(ui, PlusSpot.Pinned.takeIf { !isFolded }, above = true).fillMaxWidth().height(PINNED_GAP)) }
    }
    if (offer?.present == true && offersDone(model)) {
        item(key = "gap:$DONE", contentType = "gap") { Spacer(Modifier.offerRoom(offer).height(SECTION_GAP)) }
        item(key = "head:$DONE", contentType = "head") {
            Box(Modifier.animateItem(placementSpec = null, fadeOutSpec = null).offerRoom(offer)) {
                PartHeadingRow(PartHead.Completed, folded = true, onTap = null, Modifier.testTag("complete-drop").litOver(DONE, overDone))
            }
        }
    }
}

/**
 * The Completed heading a dragged task is offered. After the drop its room closes while the
 * rows glide: gone at once, a list scrolled to its end would jump down by it (1SXsBHPp).
 */
internal class DoneOffer(val on: Boolean, private val left: Animatable<Float, AnimationVector1D>, private val open: State<Boolean>) {
    val present get() = on || open.value
    val room get() = if (on) 1f else left.value
}

@Composable
internal fun rememberDoneOffer(on: Boolean): DoneOffer {
    val motion = LocalMotion.current
    val left = remember { Animatable(0f) }
    val open = remember { derivedStateOf { left.value > 0f } }
    LaunchedEffect(on) {
        if (on) left.snapTo(1f) else left.animateTo(0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out))
    }
    return remember(on) { DoneOffer(on, left, open) }
}

/** [offer]'s part of the height; no longer offered, it's only room. */
private fun Modifier.offerRoom(offer: DoneOffer): Modifier =
    (if (offer.on) this else clearAndSetSemantics {}.drawWithContent {}).layout { m, k ->
        val p = m.measure(k)
        layout(p.width, (p.height * offer.room).roundToInt()) { p.place(0, 0) }
    }

/** Completed lit while an open task is dragged over it: a quiet tint over it (the web's `bg-selection`). */
@Composable
internal fun Modifier.litOver(part: String, over: State<Boolean>): Modifier {
    if (part != DONE) return this
    val tint = LocalColors.current.state.copy(alpha = LIT)
    return drawWithContent {
        drawContent()
        if (over.value) drawRect(tint)
    }
}

/** How strong [litOver]'s tint is. */
private const val LIT = 0.14f

private val INDENT = 24.dp

/**
 * Where a lifted row would drop (dZMelzwY): how far each item moves ([shifts]), whether the
 * dropped order has just arrived ([settled]: the shifts end at once) and whether a drop is waiting
 * for it ([landing]: the rows' placement doesn't animate, the shifts already showed the move) with
 * the let-go row in the gap ([rest]: its item and how far that is from its place).
 */
class DropGap(
    val shifts: State<Map<Any, Int>> = mutableStateOf(emptyMap()),
    val settled: State<Boolean> = mutableStateOf(false),
    val landing: State<Boolean> = mutableStateOf(false),
    val rest: State<Pair<Any, Int>?> = mutableStateOf(null),
    /** In groups: the rows and headings beside the lifted row and its gap, by item key, where they'd stand after the drop. */
    val places: State<Map<Any, GroupPlace>> = mutableStateOf(emptyMap()),
    /** The let-go row was laid out anew while it stands in the gap: its own top in the root, without its shift. */
    val placed: (Float) -> Unit = {},
) {
    /** The items' ways to their shifts, by key ([dropShift]). */
    internal val gliding = HashMap<Any, () -> Float>()

    /** How many headings' rooms glide to another height ([landed]). */
    internal var rooms by mutableIntStateOf(0)

    /** Placement doesn't animate: the shifts showed the move, or a heading's room carries what's below it. */
    internal val still: Boolean get() = landing.value || rooms > 0

    /** How far the item of [key] is drawn from its place now, px. */
    internal fun shown(key: Any): Int = gliding[key]?.invoke()?.toInt() ?: shifts.value[key] ?: 0
}

/** The places ([DropGap.places]) while the row of item [key] (`<part>/<task>`) is lifted over [slot]. */
internal fun liftPlaces(model: ListModel, folded: Set<String>, key: String, slot: DropSlot, headed: Boolean): Map<Any, GroupPlace> =
    liftPlaces(model.parts, key, slot, headed, shut = { isFolded(model, it, folded) })

internal fun liftPlaces(parts: List<ListPart>, key: String, slot: DropSlot, headed: Boolean, shut: (ListPart) -> Boolean = { false }, lead: (ListPart) -> Int = { 0 }): Map<Any, GroupPlace> {
    val from = key.substringBefore('/')
    val id = key.substringAfter('/')
    val out = HashMap<Any, GroupPlace>()
    for (part in parts) {
        if (part.key != from && part.key != slot.part) continue
        val size = if (shut(part)) 0 else part.rows.size
        val removed = if (part.key == from) part.rows.indexOfTask(id).takeIf { it in 0 until size } else null
        val at = when {
            part.key != slot.part -> null
            slot.end -> size
            slot.stays -> removed
            slot.before == null -> 0
            else -> part.rows.indexOfTask(slot.before).coerceIn(0, size)
        }
        // What stands in the group above its rows (Upcoming's day's events, 6zRmgfRH) keeps its place: the gap opens under it.
        val n = lead(part)
        for ((i, place) in dragPlaces(size + n, removed?.plus(n), at?.plus(n), headed && part.head != null)) {
            if (i in 0 until n) continue
            out[if (i < 0) "head:" + part.key else part.key + "/" + part.rows[i - n].task.id] = place
        }
    }
    return out
}

/** The routines' block's group. */
private const val ROUTINES_GROUP = "routines"

/** The colour of a part's group: its heading's own (pinned, overdue, a priority), else the list's ([color]); null: the page's. Completed and what has none are quiet. */
internal fun EnsydoColors.partTone(head: PartHead?, color: String?): Color? = when {
    head is PartHead.Pinned -> violet500
    head is PartHead.Completed -> mutedForeground
    head is PartHead.Group && head.kind == "overdue" -> destructive
    head is PartHead.Group && head.kind == "priority" -> priority(head.priority) ?: mutedForeground
    head is PartHead.Group && (head.kind == "noTag" || head.kind == "noDate") -> mutedForeground
    // An area's list: its own colour.
    head is PartHead.Sublist -> tone(head.color)?.fill
    else -> tone(color)?.fill
}

/** How long a drop waits for its new order before the rows glide back. */
internal const val DROP_ANSWER_MS = 1000L

/** Moves an item by its shift while a row is lifted, gliding (the rows making room, dZMelzwY). */
@Composable
internal fun Modifier.dropShift(key: Any, gap: DropGap): Modifier {
    // Only this item's own shift is read, so a change elsewhere doesn't recompose it.
    val target by remember(key, gap) { derivedStateOf { (gap.shifts.value[key] ?: 0).toFloat() } }
    val y = remember { Animatable(0f) }
    val spec = LocalMotion.current.tween<Float>(EnsydoTokens.duration.move, easing = Ease.Out)
    // The new order arrived: the shift ends in the frame the rows take their new places.
    val snap = gap.settled.value
    // The let-go row stands in the gap at once: its way there from the finger is the row's own ([RowGlide]).
    val rest by remember(key, gap) { derivedStateOf { gap.rest.value?.takeIf { it.first == key }?.second?.toFloat() } }
    LaunchedEffect(target, rest) {
        val at = rest
        if (at != null) y.snapTo(at) else if (snap) y.snapTo(target) else y.animateTo(target, spec)
    }
    val shown = { if (gap.settled.value) 0f else rest ?: y.value }
    DisposableEffect(key, gap) {
        gap.gliding[key] = shown
        onDispose { if (gap.gliding[key] === shown) gap.gliding.remove(key) }
    }
    // Measured outside the shift, or the row would follow its own answer.
    val placed = if (rest != null) Modifier.onGloballyPositioned { gap.placed(it.positionInRoot().y) } else Modifier
    return then(placed).graphicsLayer { translationY = shown() }
}

/** [room], which a drop may change (the first section's, once tasks stand above it or no more): it glides there, as nothing else moves what's below then. */
@Composable
private fun landed(room: Dp, gap: DropGap): Dp {
    val shown by animateDpAsState(room, if (gap.landing.value) LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out) else snap(), label = "headRoom")
    val glides = shown != room
    DisposableEffect(glides, gap) {
        if (glides) gap.rooms++
        onDispose { if (glides) gap.rooms-- }
    }
    return shown
}

/** A one-line task row's height (ui/ListScreen.kt `TaskRow`: 7 + 30 + 7 dp), a placeholder's. */
private val ROW_HEIGHT = 44.dp

/** The room below the Pinned block and the routines (the web's mb-4). */
private val PINNED_GAP = 16.dp

/** The routines' block's fold key (`ListHabits.svelte` `habits:<list>`). */
internal fun routinesFoldKey(model: ListModel) = "habits:" + model.id

/** The list items the routines' block takes, before the parts, with the room after it. */
private fun routinesAbove(model: ListModel, folded: Set<String>) =
    routineItems(model.routines, routinesFoldKey(model) in folded) + if (gapAfterRoutines(model)) 1 else 0

/** Whether the tasks right after the routines have no heading, which would set them apart. */
internal fun gapAfterRoutines(model: ListModel): Boolean {
    if (model.routines.isEmpty()) return false
    val first = model.parts.firstOrNull { it.head != null || it.rows.isNotEmpty() }
    return first != null && first.head == null
}

/** The fold key of a part: the section's id, `<list>:pinned`, a group's ([groupFoldKey]); null where a part can't fold. */
internal fun foldKey(model: ListModel, part: ListPart): String? = when (val h = part.head) {
    PartHead.Pinned -> model.id + ":pinned"
    is PartHead.Section -> h.id
    // @feature:views.sort-group
    is PartHead.Group -> groupFoldKey(model.id, model.options.group, h)
    else -> null
}

internal fun isFolded(model: ListModel, part: ListPart, folded: Set<String>): Boolean =
    foldKey(model, part)?.let { it in folded } ?: false

internal fun gapBefore(part: ListPart) = part.head != null

internal fun gapAfter(part: ListPart) = part.head is PartHead.Pinned

/**
 * Where each part starts among the list items, in order (its heading, or its first row without
 * one; after the page's header and the filter bar), with its key while it has a heading: the
 * section a list item is in (C3b) is the last start at or before it.
 */
internal fun partStarts(model: ListModel, folded: Set<String>): List<Pair<Int, String?>> {
    val out = ArrayList<Pair<Int, String?>>()
    walk(model, folded) { part, index -> out.add(index to part.key.takeIf { part.head != null }) }
    return out
}

// (Completed's picked kind may have no tasks: its others are still there, with the chips.)
private fun isEmpty(model: ListModel) = model.parts.all { it.rows.isEmpty() && it.head !is PartHead.Section && it.head !is PartHead.Sublist && it.completed == null }

/**
 * The core's items (`ListPart.at` on) the rows among list items [first] to [last] are, as [list]
 * lays them out; null when none is a row (headings only, or read whole).
 */
internal fun coreRange(model: ListModel, folded: Set<String>, first: Int, last: Int): IntRange? {
    var lo = Int.MAX_VALUE
    var hi = -1
    var i = ITEMS_ABOVE + routinesAbove(model, folded)
    if (isEmpty(model)) i++
    for (part in model.parts) {
        if (gapBefore(part)) i++
        if (part.head != null) i++
        if (!isFolded(model, part, folded)) {
            val a = maxOf(first, i)
            val b = minOf(last, i + part.rows.size - 1)
            if (a <= b && part.at >= 0) {
                lo = minOf(lo, part.at + a - i)
                hi = maxOf(hi, part.at + b - i)
            }
            i += part.rows.size
        }
        if (gapAfter(part)) i++
    }
    return if (hi < 0) null else lo..hi
}

/** Calls [on] with each part and the list index of its heading, as [list] lays the items out. */
internal fun walk(model: ListModel, folded: Set<String>, on: (ListPart, Int) -> Unit) {
    var i = ITEMS_ABOVE + routinesAbove(model, folded)
    if (isEmpty(model)) i++
    for (part in model.parts) {
        if (gapBefore(part)) i++
        on(part, i)
        if (part.head != null) i++
        if (!isFolded(model, part, folded)) i += part.rows.size
        if (gapAfter(part)) i++
    }
}

/** The routines' block's heading: folded by a tap, + for a new one in this list. */
@Composable
private fun RoutinesHeading(model: ListModel, folded: Set<String>, onToggleFold: (String) -> Unit, add: (() -> Unit)?) {
    val key = routinesFoldKey(model)
    HeadingRow(
        stringResource(R.string.list_habits),
        key in folded,
        { onToggleFold(key) },
        Modifier.testTag("habits-heading"),
        icon = LucidePaths.Repeat,
        iconColor = LocalColors.current.mutedForeground,
        end = add?.let { a ->
            { HeadingIconButton(LucidePaths.Plus, stringResource(R.string.habit_add_to_list, model.name), "list-habits-add", LocalColors.current.mutedForeground, a) }
        },
    )
}

/**
 * A section's heading (phone): its name and a chevron while folded, no line after it (UDPRrLfh).
 * Tapping folds it; Completed's turns the Completed chip off.
 */
@Composable
private fun PartHeading(
    model: ListModel,
    part: ListPart,
    folded: Set<String>,
    onToggleFold: (String) -> Unit,
    onSetDone: (DoneMode) -> Unit,
    menus: SectionMenus?,
    modifier: Modifier = Modifier,
    editable: Boolean = true,
) {
    val head = part.head ?: return
    // @feature:areas.page
    if (head is PartHead.Sublist) return com.ensydo.nativeapp.screens.area.SublistHeading(head, part.open, modifier)
    // (Tapping it turns the Completed chip off; [editable]: not the one that stays under the header.)
    if (head is PartHead.Completed) return CompletedHeading(part.completed, { onSetDone(DoneMode.Off) }, modifier, chips = editable)
    val key = foldKey(model, part)
    val isFolded = key != null && key in folded
    val section = (head as? PartHead.Section)?.takeIf { menus != null }
    val renaming = section != null && editable && menus?.renaming == section.id
    val tap: (() -> Unit)? = when {
        renaming -> null
        key != null -> ({ onToggleFold(key) })
        else -> null
    }
    PartHeadingRow(
        head, isFolded, tap, modifier,
        tone = if (head is PartHead.Section) sectionTone(model.color) else null,
        title = if (renaming && section != null) ({ menus?.let { m -> SectionNameField(m) { m.renamed(section, it) } } }) else null,
        end = if (section != null && menus != null) ({ SectionMenuButton(section.id) { menus.open = section.id } }) else null,
    )
}

/** A section heading's ⋯ at its end: faint, the heading's quietest part (`SectionHeader.svelte`). */
// @feature:sections.manage
@Composable
internal fun SectionMenuButton(id: String, onClick: () -> Unit) =
    HeadingIconButton(LucidePaths.Ellipsis, stringResource(R.string.section_menu), "section-menu-$id", onClick = onClick)

/**
 * A heading's icon button at its end (`SectionHeader.svelte`'s `action`): a section's ⋯, the
 * routines' block's +. A 36 dp target around a small icon in [color].
 */
@Composable
internal fun HeadingIconButton(
    icon: List<String>,
    label: String,
    tag: String,
    color: Color = LocalRowGround.current?.tint?.hint ?: LocalColors.current.subtleForeground,
    onClick: () -> Unit,
    size: Dp = headingMark(),
) {
    Box(
        Modifier
            .size(36.dp)
            .tap(onClick = onClick)
            .semantics { contentDescription = label }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Ico(icon, color, size)
    }
}

/**
 * A heading's row (a list's section, a group of a list or of Upcoming, an area's list): its icon
 * or [lead], its name, a [count] (an area's list's open tasks; a section's is in its ⋯), a day's
 * date and distance, a chevron while [folded]; no line. [onTap]: what tapping it does (TalkBack:
 * [tapLabel]); null: nothing.
 */
@Composable
internal fun PartHeadingRow(
    head: PartHead,
    folded: Boolean,
    onTap: (() -> Unit)?,
    modifier: Modifier = Modifier,
    title: (@Composable RowScope.() -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
    background: Color = LocalColors.current.background,
    /** Drawn before the name in place of the heading's own icon (an area's list: its mark). */
    lead: (@Composable () -> Unit)? = null,
    /** The name's colour for a section of a list (the list's own colour, [sectionTone]). */
    tone: Color? = null,
    folds: Boolean = onTap != null,
    /** The count after its name (an area's list: its open tasks); null or 0: none. */
    count: Int? = null,
    /** What TalkBack says tapping it does (an area's list: Open …). */
    tapLabel: String? = null,
    /** Its counts in words (Completed's, with won't-do tasks). */
    counted: String? = null,
    /** False: what it's in fills its group's ground (Completed's, with chips under it). */
    filled: Boolean = true,
) {
    val look = groupLook(head)
    val hint = if (head is PartHead.Group && head.kind == "day") dayHint(head) else counted
    HeadingRow(
        headingText(head), folded, onTap, modifier,
        icon = look.icon, iconColor = look.iconColor, iconFill = look.fill, tone = look.tone ?: tone, hint = hint,
        title = title, end = end, background = background, lead = lead, folds = folds, count = count, tapLabel = tapLabel, filled = filled,
    )
}

/**
 * A list's sections' names in its colour (`SectionHeader.svelte`: `colorHeading(list.color)`);
 * a by-list group's heading ([inbox]: Today's) the Inbox's colour without one (`text-inbox`);
 * null (the foreground) otherwise, also for a colour the app doesn't know.
 */
@Composable
internal fun sectionTone(color: String?, inbox: Boolean = false): Color? {
    val c = LocalColors.current
    return c.tone(color)?.fill ?: if (inbox) c.info else null
}

/**
 * A heading's row as [PartHeadingRow] draws it, from its parts: [icon] and [name], a [hint], a
 * chevron while [folded] and [end]. Also the routines' block's and Today's headings: every heading is this one.
 */
@Composable
internal fun HeadingRow(
    name: String,
    folded: Boolean,
    onTap: (() -> Unit)?,
    modifier: Modifier = Modifier,
    icon: List<String>? = null,
    iconColor: Color? = null,
    iconFill: Float = 0f,
    tone: Color? = null,
    hint: String? = null,
    title: (@Composable RowScope.() -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
    background: Color = LocalColors.current.background,
    /** Drawn before the name in place of [icon] (an area's list: its mark). */
    lead: (@Composable () -> Unit)? = null,
    /** Whether [onTap] folds its rows away (an area's list opens instead). */
    folds: Boolean = onTap != null,
    /** The count after [name] (`SublistSections.svelte`'s `top.length || ''`); null or 0: none. */
    count: Int? = null,
    /** What TalkBack says tapping it does. */
    tapLabel: String? = null,
    /** Fills its group's ground itself ([PartHeadingRow]). */
    filled: Boolean = true,
) {
    val c = LocalColors.current
    // In groups (P8CiNqqg): over its group in line with the rows, or on it as its top.
    val look = LocalGroupLook.current
    val ground = LocalRowGround.current
    val nameInk = if (ground != null && tone != null) ground.tint.ink ?: tone else tone ?: c.foreground
    val quiet = ground?.tint?.hint ?: c.subtleForeground
    val sides = when {
        look == null -> Modifier.padding(horizontal = 16.dp)
        ground != null -> Modifier.padding(start = GROUP_PAD + 8.dp, end = if (end != null) 4.dp else GROUP_PAD + 8.dp)
        else -> Modifier.padding(start = GROUP_MARGIN + GROUP_PAD + 8.dp, end = if (end != null) GROUP_MARGIN + 4.dp else GROUP_MARGIN + GROUP_PAD + 8.dp)
    }
    Row(
        modifier
            .then(when {
                ground == null -> Modifier
                filled -> Modifier.padding(bottom = ground.look.gap).groundFill(ground, ground.tint.cap).padding(horizontal = GROUP_MARGIN)
                else -> Modifier.padding(horizontal = GROUP_MARGIN)
            })
            .fillMaxWidth()
            .height(headingHeight(ground != null))
            .then(if (ground == null) Modifier.background(background) else Modifier)
            .then(if (onTap != null) Modifier.tap(label = tapLabel, onClick = onTap) else Modifier)
            // TalkBack: a heading to jump by, that says whether its rows are folded away.
            // (A name being edited is a field of its own.)
            .then(
                if (title != null) {
                    Modifier
                } else {
                    Modifier.semantics(mergeDescendants = true) {
                        heading()
                        if (folds && onTap != null) if (folded) expand { onTap(); true } else collapse { onTap(); true }
                    }
                },
            )
            .then(sides),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (lead != null) {
            lead()
            Spacer(Modifier.width(6.dp))
        } else if (icon != null) {
            Ico(icon, (iconColor ?: c.foreground).let { ground?.tint?.icon(it) ?: it }, headingIcon(), fillAlpha = iconFill)
            Spacer(Modifier.width(6.dp))
        }
        if (title != null) {
            title()
            return@Row
        }
        // The name and its hint on one baseline; a long name is cut, not what follows it.
        Row(Modifier.weight(1f)) {
            Txt(name, Type.listSection, nameInk, Modifier.weight(1f, fill = false).alignByBaseline().testTag("heading-name"))
            if (count != null && count > 0) {
                Spacer(Modifier.width(6.dp))
                Txt(count.toString(), Type.xs, quiet, Modifier.alignByBaseline().testTag("heading-count"))
            }
            if (hint != null) {
                Spacer(Modifier.width(6.dp))
                Txt(hint, Type.xs, quiet, Modifier.alignByBaseline())
            }
            if (folded) {
                Spacer(Modifier.width(4.dp))
                Ico(LucidePaths.ChevronRight, quiet, headingMark(), modifier = Modifier.align(Alignment.CenterVertically))
            }
        }
        if (end != null) {
            // (the web's me-1 and gap-1; its 36 px box ends at the row's edge)
            Spacer(Modifier.width(8.dp))
            end()
        }
    }
}

/** The pill's section row (C3b) for a part's heading: its name, icon and colour as the heading draws them ([tone]: a list's section's). */
@Composable
internal fun headIsland(key: String, head: PartHead, tone: Color? = null, lead: (@Composable () -> Unit)? = null): IslandSection {
    val look = groupLook(head)
    val name = headingText(head).ifEmpty { stringResource(R.string.untitled) }
    val mark = lead ?: (head as? PartHead.Sublist)?.let { h -> { com.ensydo.nativeapp.screens.area.SublistMark(h) } }
    return IslandSection(key, name, look.tone ?: tone ?: LocalColors.current.foreground, look.icon, look.iconColor, look.fill, mark)
}

/** A heading's icon and colours (group-look.ts `groupLook`). */
private class GroupLook(val icon: List<String>? = null, val iconColor: Color? = null, val fill: Float = 0f, val tone: Color? = null)

@Composable
private fun groupLook(head: PartHead): GroupLook {
    val c = LocalColors.current
    return when {
        head is PartHead.Pinned -> GroupLook(LucidePaths.Pin, c.violet500, 0.25f, c.pinnedName)
        head !is PartHead.Group -> GroupLook()
        head.kind == "overdue" -> GroupLook(LucidePaths.ClockAlert, c.destructive, tone = c.destructive)
        head.kind == "priority" -> {
            val p = c.priority(head.priority)
            if (p != null) GroupLook(LucidePaths.Flag, p, 1f, p) else GroupLook(LucidePaths.Flag, c.mutedForeground)
        }
        // A tag's own colour isn't in the core's key: the icon stays quiet.
        head.kind == "tag" -> GroupLook(LucidePaths.Tag, c.foreground.copy(alpha = 0.7f))
        head.kind == "noTag" -> GroupLook(LucidePaths.Tag, c.mutedForeground)
        else -> GroupLook()
    }
}

/** A day's date and how far off it is ("Dec 18 · in 2 days"); not for today. */
@Composable
internal fun dayHint(head: PartHead.Group): String? {
    val date = head.date?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return null
    if (head.days <= 0L) return null
    val context = LocalContext.current
    val locale = Locale.getDefault()
    val sameYear = date.minusDays(head.days).year == date.year
    // Tomorrow's heading doesn't name the weekday, the other days' do.
    val parts = (if (sameYear) "MMMd" else "yMMMd") + if (head.days == 1L) "EEE" else ""
    val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, parts)
    val day = date.format(java.time.format.DateTimeFormatter.ofPattern(pattern, locale))
    // Tomorrow's heading already says so.
    if (head.days <= 1L) return day
    val n = head.days.toInt()
    return day + " \u00B7 " + context.resources.getQuantityString(R.plurals.group_in_days, n, n)
}

@Composable
internal fun headingText(head: PartHead): String = when (head) {
    PartHead.Pinned -> stringResource(R.string.group_pinned)
    is PartHead.Section -> head.name
    PartHead.Completed -> stringResource(R.string.view_completed)
    is PartHead.Sublist -> com.ensydo.nativeapp.screens.area.sublistName(head)
    is PartHead.Group -> when (head.kind) {
        "overdue" -> stringResource(R.string.overdue)
        "day" -> when (head.days) {
            0L -> stringResource(R.string.day_today)
            1L -> stringResource(R.string.day_tomorrow)
            else -> head.date?.let { runCatching { LocalDate.parse(it).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault()) }.getOrNull() }.orEmpty()
        }
        "later" -> stringResource(R.string.group_later)
        "noDate" -> stringResource(R.string.no_date)
        "priority" -> priorityLabel(head.priority)
        "tag" -> head.tag.orEmpty()
        "noTag" -> stringResource(R.string.group_no_tag)
        // Today's This Evening, a column of its board (Sk7dTdLv).
        "evening" -> stringResource(R.string.this_evening)
        // A view's group by list (the core names the list).
        "list" -> head.listName.orEmpty()
        // The Notes view's (notes.view).
        "week" -> stringResource(R.string.notes_week)
        "earlier" -> stringResource(R.string.notes_earlier)
        else -> ""
    }
}

@Composable
private fun priorityLabel(p: Int): String = stringResource(
    when (p) {
        3 -> R.string.priority_high
        2 -> R.string.priority_medium
        1 -> R.string.priority_low
        else -> R.string.priority_none
    },
)

// Samples ------------------------------------------------------------------------------------------

private fun t(id: String, title: String, done: Boolean = false) = TaskRow(id, title, done, "work")

/** A list with a Pinned group, a loose task, sections (one empty, one folded) and completed tasks, for previews and the screenshot test. */
internal val sampleList = ListModel(
    id = "work",
    name = "Work",
    color = "violet",
    canAddSection = true,
    options = ListOptions(
        group = "section",
        sort = "manual",
        dir = "asc",
        doneMode = DoneMode.Off,
        groupings = listOf("section", "none", "due", "priority", "tag"),
        sortings = listOf("manual", "due", "priority", "title", "changed"),
        lineChoices = listOf(1, 2, 3, 4, 0),
    ),
    parts = listOf(
        ListPart("pinned", PartHead.Pinned, listOf(PartRow(t("p1", "Prepare the quarterly review"), 0)), 1),
        ListPart("none", null, listOf(PartRow(t("n1", "Reply to the landlord"), 0)), 1),
        ListPart(
            "sec:s1",
            PartHead.Section("s1", "This week", first = true),
            listOf(
                PartRow(t("a1", "Book the venue"), 0),
                PartRow(t("a2", "Confirm the caterer"), 1),
                PartRow(t("a3", "Send the invitations"), 0),
            ),
            2,
        ),
        ListPart("sec:s2", PartHead.Section("s2", "Later"), listOf(PartRow(t("b1", "Plan the offsite"), 0)), 1),
        ListPart("sec:s3", PartHead.Section("s3", "Someday", last = true), emptyList(), 0),
    ),
    doneCount = 3,
)

/** [sampleList] with its completed tasks in a Completed section at the end (the chip's second stop). */
internal val sampleDoneList = sampleList.copy(
    options = sampleList.options.copy(doneMode = DoneMode.Section),
    parts = sampleList.parts + ListPart(
        "done",
        PartHead.Completed,
        listOf(
            PartRow(t("d1", "Order the badges", true), 0),
            PartRow(t("d2", "Call the printer", true), 0),
            PartRow(t("d3", "Write the agenda", true), 0),
        ),
        3,
    ),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ListPreview() {
    EnsydoTheme {
        val c = LocalColors.current
        ListContent(
            ScreenState.Ready(sampleList),
            emptySet(),
            remember { Chrome() },
            PageHead("Work", LucidePaths.List, c.foreground),
            "route-list",
            rememberLazyListState(),
            {}, { _, _ -> }, {}, {}, {}, {}, {},
        )
    }
}
