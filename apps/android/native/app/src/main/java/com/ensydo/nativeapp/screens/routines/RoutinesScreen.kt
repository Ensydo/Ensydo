package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.withFrameNanos
import com.ensydo.nativeapp.ui.AddPick
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.addButton
import com.ensydo.nativeapp.ui.stayingHeight
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.plusCell
import com.ensydo.nativeapp.ui.plusRoutine
import com.ensydo.nativeapp.ui.plusTarget
import com.ensydo.nativeapp.ui.atLarge
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.stateDescription
import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.ui.BackToTop
import com.ensydo.nativeapp.ui.LocalTapAgain
import com.ensydo.nativeapp.ui.rememberPlaceAgain
import com.ensydo.nativeapp.ui.ViewTabs
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.navigationBars
import com.ensydo.nativeapp.ui.EnsydoSheet
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.HeadingNameField
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.listMargin
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.screens.list.EndsOnly
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SubtitleTap
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.barGrown
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.HeldSheet
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Flame
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.SheetDone
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.tap
import java.time.DayOfWeek
import java.time.format.TextStyle as JTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive

/**
 * The Routines page (`HabitsPage.svelte` at phone width): the groups in the core's order, in the
 * view picked from the header's View menu ([RoutinesViewMenu], kept on this device): Table
 * (`HabitTable.svelte`: each routine a row of its name and its last days, as many as fit beside
 * the names, `routines-days.ts` `tableDays`), Week, Month and Year (a card each with that history,
 * `HabitCard.svelte`; Month's two side by side) or Compact (a line each, `ListHabitRow.svelte`).
 * A tap on a row's name or a card opens its details in a sheet (`HabitLayer.svelte`:
 * [RoutineLayer]); a tap on a day or a card's check checks it in through the core, which may ask
 * first (a sheet over the day: [RoutineDaySheet]) or toast with an Undo once it's written; a hold
 * on the check opens the day's Add sheet.
 */
// @feature:habits.page
@Composable
fun RoutinesScreen(vm: RoutinesViewModel, layer: RoutineLayerViewModel, ui: Chrome, local: Boolean = false) {
    val state by vm.state.collectAsState()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    // A reminder's row opened this routine (the web's `openReminder`: `habits.show`).
    LaunchedEffect(ui.openRoutine) {
        ui.openRoutine?.let {
            open = it
            ui.openRoutine = null
        }
    }
    // @feature:habits.page
    // A routine's All routines: its rows shown again.
    LaunchedEffect(ui.showRoutineRows) {
        ui.showRoutineRows?.let {
            vm.showRows(it)
            ui.showRoutineRows = null
        }
    }
    val look by vm.look.collectAsState()
    var viewMenu by remember { mutableStateOf(false) }
    // @feature:habits.sidebar
    // Which routines the page shows, in a sheet (the web's phone Layers; kept across a rotation).
    var layers by rememberSaveable { mutableStateOf(false) }
    // What the marks mean, in a sheet (the web's phone RoutinesLegend).
    var legend by rememberSaveable { mutableStateOf(false) }
    // Today as the page last said it, read at the tap (the lambdas stay the same between models).
    val today by rememberUpdatedState((state as? ScreenState.Ready)?.model?.today)
    // @feature:habits.categories
    // (the view model's: a name being typed stays through a rotation)
    val categories = layer.categories
    LaunchedEffect(layer) { layer.categoriesAdded.collect(categories::added) }
    // @feature:habits.categories
    // The routine whose Move to category… (TalkBack's, which can't drag) is open.
    var filing by rememberSaveable { mutableStateOf<String?>(null) }
    val categoryName by rememberUpdatedState(stringResource(R.string.habit_category))
    val layersModel by vm.layers.collectAsState()
    val folded by vm.folded.collectAsState()
    val foldedGroups by vm.groupFolds.folded.collectAsState()
    // @feature:habits.sidebar
    // A wide window has Layers beside the page (the web's sidebar); a phone in its sheet.
    val side = LocalConfiguration.current.screenWidthDp.dp >= PHONE
    // @feature:habits.page
    // The bar's Routines tapped again: back to the top, then the next view (6zRmgfRH), as Upcoming's.
    val shown = look?.view ?: RoutinesView.Table
    val again = rememberPlaceAgain(ui) { vm.setView(RoutinesView.entries[(shown.ordinal + 1) % RoutinesView.entries.size]) }
    CompositionLocalProvider(LocalTapAgain provides again) { Row(Modifier.fillMaxSize()) {
        if (side) RoutinesPanel(layersModel, folded, vm)
        Box(Modifier.weight(1f).fillMaxHeight()) {
            RoutinesContent(
                state,
                ui,
                rememberLazyListState(),
                categories = categories,
                onNewCategory = remember(layer) {
                    {
                        vm.showNewCategory()
                        categories.add(categoryName)
                    }
                },
                onFile = remember(layer) { { id: String, cat: String? -> layer.file(id, cat) } },
                onFileSheet = remember { { id: String -> filing = id } },
                onOpen = remember { { id: String -> open = id } },
                onDay = remember(layer) { { id: String, date: String -> layer.checkin(id, date, Taps.tableDay()) } },
                onCardDay = remember(layer) { { id: String, date: String -> layer.checkin(id, date, Taps.day()) } },
                onRing = remember(layer) { { id: String -> today?.let { layer.checkin(id, it, Taps.ring()) } } },
                onHold = remember(layer) { { id: String -> today?.let { layer.add(id, it) } } },
                onRestore = remember(layer) { { id: String -> layer.set(id, RoutineSet.Archived(false)) } },
                onView = remember { { viewMenu = true } },
                views = { RoutinesViewTabs(shown, vm::setView) },
                onLayers = if (side) null else remember { { layers = true } },
                folded = foldedGroups,
                onToggleFold = vm.groupFolds::toggle,
                viewMenu = {
                    RoutinesViewMenu(
                        viewMenu,
                        look?.view ?: RoutinesView.Table,
                        onDismiss = { viewMenu = false },
                        look?.days ?: RoutinesDays.Auto,
                        vm::setDays,
                        look?.by ?: RoutinesGroupBy.Category,
                        vm::setBy,
                        look?.descriptions ?: false,
                        vm::setDescriptions,
                        onLegend = { legend = true },
                    ) { v ->
                        viewMenu = false
                        vm.setView(v)
                    }
                },
            )
            RoutineLayer(layer, ui, open, { open = it }, local)
        }
    } }
    RoutineLayersSheet(layers && !side, layersModel, folded, vm, vm::setTodayOnly) { layers = false }
    RoutinesLegendSheet(legend) { legend = false }
    RoutineFileSheet(filing, layer) { filing = null }
}

/** Week | Month | Year | Table | Compact under the header, as Upcoming's views ([ViewTabs]): the [shown] one chosen. */
// @feature:habits.page
@Composable
internal fun RoutinesViewTabs(shown: RoutinesView, onPick: (RoutinesView) -> Unit) {
    val views = RoutinesView.entries
    ViewTabs(views.map { viewLabel(it) }, views.indexOf(shown), "habits-views", views.map { "habits-view-" + it.core }) { onPick(views[it]) }
}

/** Where a routine is filed, from its Move to category… (`HabitsPage.svelte`'s drag, for TalkBack): its details' choices. */
// @feature:habits.categories
@Composable
private fun RoutineFileSheet(id: String?, layer: RoutineLayerViewModel, onDismiss: () -> Unit) {
    HeldSheet(id, onDismiss) { at ->
        val m = (rememberRoutine(at, layer::details) as? ScreenState.Ready)?.model ?: return@HeldSheet
        RoutineFile(m.fileIn, m.category, m.shared) { cat ->
            onDismiss()
            layer.file(at, cat)
        }
    }
}

/**
 * Which routines the page shows, beside it on a wide window (the web's sidebar in Routines,
 * `HabitsSidebar.svelte`): the same rows as a phone's Layers sheet, the page's colour, scrolling
 * on their own.
 */
// @feature:habits.sidebar
@Composable
internal fun RoutinesPanel(
    model: RoutineLayersModel?,
    folded: Set<String>,
    onAct: (LayerAct) -> Unit,
    onTodayOnly: (Boolean) -> Unit,
    onToggle: (RoutineLayerRow) -> Unit,
    onSolo: (RoutineLayerRow) -> Unit,
    onFold: (String) -> Unit,
) {
    val c = LocalColors.current
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    Column(
        Modifier
            .width(PANEL)
            .fillMaxHeight()
            .background(c.sidebar)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(top = 12.dp)
            .testTag("habits-layers-panel"),
    ) {
        if (model != null) RoutineLayers(model, onAct, onTodayOnly, onToggle = onToggle, onSolo = onSolo, folded = folded, onFold = onFold)
        // Clear of the bar at the bottom.
        Spacer(Modifier.height(nav + 96.dp + barGrown()))
    }
}

@Composable
private fun RoutinesPanel(model: RoutineLayersModel?, folded: Set<String>, vm: RoutinesViewModel) =
    RoutinesPanel(model, folded, { vm.act(it) }, vm::setTodayOnly, vm::toggle, vm::solo, vm::fold)

/** The side panel's width (the web's sidebar, 16 rem). */
private val PANEL = 256.dp

/** Which routines the page shows, in a sheet (the web's phone `HabitsLayers`). */
// @feature:habits.sidebar
@Composable
private fun RoutineLayersSheet(
    visible: Boolean,
    model: RoutineLayersModel?,
    folded: Set<String>,
    vm: RoutinesViewModel,
    onTodayOnly: (Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        SheetHead(stringResource(R.string.habits_shown_title), end = { SheetDone(onClick = onDismiss) })
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = 12.dp).testTag("habits-layers-sheet")) {
            if (model != null) RoutineLayers(model, { vm.act(it) }, onTodayOnly, onToggle = vm::toggle, onSolo = vm::solo, folded = folded, onFold = vm::fold, sheet = true)
        }
    }
}

/** What a tap on the page does: each goes to the core through the screen. */
@androidx.compose.runtime.Immutable
private class PageTaps(
    /** A table day. */
    val onDay: (id: String, date: String) -> Unit,
    /** A day of a card's week or month. */
    val onCardDay: (id: String, date: String) -> Unit,
    /** A card's or a line's check: today's ring. */
    val onRing: (id: String) -> Unit,
    /** A hold on the check: today's Add sheet. */
    val onHold: (id: String) -> Unit,
    val onOpen: (String) -> Unit,
    val onRestore: (id: String) -> Unit,
)

/** The page for a state: stateless, for previews and the screenshot test. */
@Composable
fun RoutinesContent(
    state: ScreenState<RoutinesModel>,
    ui: Chrome,
    listState: LazyListState,
    onDay: (id: String, date: String) -> Unit = { _, _ -> },
    onCardDay: (id: String, date: String) -> Unit = { _, _ -> },
    onRing: (id: String) -> Unit = {},
    onHold: (id: String) -> Unit = {},
    onRestore: (id: String) -> Unit = {},
    /** The header's View button: the view switch. */
    onView: (() -> Unit)? = null,
    /** The view switch's menu, anchored to the View button ([RoutinesViewMenu]). */
    viewMenu: (@Composable () -> Unit)? = null,
    /** The views under the header ([RoutinesViewTabs]); null: none (a preview). */
    views: (@Composable () -> Unit)? = null,
    /** The line under the title opens which routines the page shows; null: it only says what the page is. */
    onLayers: (() -> Unit)? = null,
    /** The category headings' ⋯ and their names typed; null: none (a preview). */
    categories: CategoryMenus? = null,
    /** New category, in the header's + and + held; null: + makes only a routine. */
    onNewCategory: (() -> Unit)? = null,
    /** A routine dragged onto a category files it there (null: out of its own); null: nothing drags. */
    onFile: ((id: String, category: String?) -> Unit)? = null,
    /** A routine's Move to category… (TalkBack): its file sheet. */
    onFileSheet: ((id: String) -> Unit)? = null,
    /** The groups folded away, by their key. */
    folded: Set<String> = emptySet(),
    /** A group's heading tapped: folds or unfolds it; null: none folds. */
    onToggleFold: ((key: String) -> Unit)? = null,
    onOpen: (String) -> Unit,
) {
    val c = LocalColors.current
    val choose = stringResource(R.string.habits_shown_title)
    val head = PageHead(
        stringResource(R.string.view_habits), LucidePaths.Repeat, c.mutedForeground,
        subtitle = shownRoutines((state as? ScreenState.Ready)?.model, onLayers),
        onSubtitle = remember(choose, onLayers) { onLayers?.let { SubtitleTap(choose, it) } },
    )
    val taps = remember(onDay, onCardDay, onRing, onHold, onOpen, onRestore) { PageTaps(onDay, onCardDay, onRing, onHold, onOpen, onRestore) }
    val fontScale = LocalDensity.current.fontScale
    // The ideas a page without routines offers.
    val ideas: (RoutineGiven) -> Unit = { ui.openRoutineEditor(RoutineEditing.New(given = it)) }
    val none = (state as? ScreenState.Ready)?.model?.any == false
    // @feature:habits.categories
    val fileNow by rememberUpdatedState(onFile)
    val drag = if (onFile == null) null else remember { RoutineDrag { id, cat -> fileNow?.invoke(id, cat) } }
    val files = remember(drag, onFileSheet) { Files(drag, onFileSheet) }
    BoxWithConstraints(
        Modifier.fillMaxSize().onGloballyPositioned { at ->
            drag?.let { it.overlay = at.positionInRoot(); it.listTop = it.overlay.y }
        },
    ) {
        val model = (state as? ScreenState.Ready)?.model
        val room = maxWidth - 16.dp - listMargin() * 2
        // (a phone by the window's width, as the web's viewport: beside a tablet's panel the page is narrower)
        val grid = cardGrid(model?.view ?: RoutinesView.Table, room, fontScale, LocalConfiguration.current.screenWidthDp.dp)
        // @feature:habits.table-swipe-days
        // Table: its days and how many fit; the rest pan, header and rows together (another choice starts at today).
        val table = model?.takeIf { it.view == RoutinesView.Table }?.let { tableDays(it.daysChoice, it.days.size, room) }
        val column = with(LocalDensity.current) { COLUMN.toPx() }
        val pan = rememberDaysPan(model?.daysChoice?.core, table?.let { column * (it.days - it.shown) })
        // (Without a routine on the page a category wouldn't be seen on it.)
        val picks = addPicks(ui, onNewCategory.takeIf { model != null && model.any && !model.allHidden })
        DisposableEffect(ui, picks) {
            ui.addHere = picks.takeIf { it.size > 1 }
            onDispose { if (ui.addHere === picks) ui.addHere = null }
        }
        if (categories != null) NewCategoryInSight(categories, model, folded, if (model?.view == RoutinesView.Table || model?.view == RoutinesView.Compact) 1 else grid.columns, listState)
        // The bar's Routines tapped again ([RoutinesScreen]): back to the top first.
        LocalTapAgain.current?.let { BackToTop(it, listState) }
        Page(
            head.takeIf { !none } ?: head.copy(subtitle = null), ui, listState, Modifier.testTag(Route.Routines.tag),
            onView = onView, viewMenu = viewMenu,
            add = addButton(picks),
            more = false,
            // The views in the header, as Upcoming's.
            filters = views,
            // @feature:views.jump-menu
            jump = EndsOnly,
        ) {
            when (state) {
                ScreenState.Loading, ScreenState.Missing -> Unit
                // Not a blank page that looks like it's still loading.
                ScreenState.Failed -> item(key = "failed") { EmptyState(stringResource(R.string.crash_happened)) }
                is ScreenState.Ready -> routines(state.model, c, grid, room, taps, categories, ideas, table, pan, files, folded, onToggleFold, ui)
            }
        }
        // (Made in a folded one: it opens, so the new routine is seen.)
        val toggle by rememberUpdatedState(onToggleFold)
        val foldedNow by rememberUpdatedState(folded)
        val groupsNow by rememberUpdatedState(model?.groups.orEmpty())
        LaunchedEffect(ui) {
            snapshotFlow { ui.landing?.spot }.collect { spot ->
                groupsNow.firstOrNull { spot != null && endSpot(it) == spot && it.key in foldedNow }?.let { toggle?.invoke(it.key) }
            }
        }
        if (drag != null) RoutineDragLayer(drag, model?.groups.orEmpty(), listState)
    }
}

/** What the page adds, a routine and ([onCategory]) a category: its header's + and + held offer them. */
// @feature:habits.categories
@Composable
private fun addPicks(ui: Chrome, onCategory: (() -> Unit)?): List<AddPick> {
    val routine = stringResource(R.string.habit_new)
    val category = stringResource(R.string.habit_new_category)
    val now by rememberUpdatedState(onCategory)
    return remember(ui, routine, category, onCategory != null) {
        listOfNotNull(
            AddPick("add:routine", routine, LucidePaths.Repeat) { ui.openRoutineEditor(RoutineEditing.New()) },
            if (onCategory == null) null else AddPick("add:category", category, LucidePaths.Rows3) { now?.invoke() },
        )
    }
}

/** The line under the title: which routines show, and the way to choose them ([onLayers]); without that, or until it's known, what the page is. */
// @feature:habits.sidebar
@Composable
private fun shownRoutines(model: RoutinesModel?, onLayers: (() -> Unit)?): String = when {
    onLayers == null || model == null -> stringResource(R.string.habits_subtitle)
    model.shown == model.total -> stringResource(R.string.routines_shown_all)
    else -> pluralStringResource(R.plurals.routines_shown, model.total, model.shown, model.total)
}

/** How the page's routines are filed: dragged ([drag]) or from TalkBack's Move to category… ([sheet]). */
@androidx.compose.runtime.Immutable
private class Files(val drag: RoutineDrag?, val sheet: ((String) -> Unit)?)

/** How the cards sit: [columns] side by side, [dense] (phones' Month: smaller, one thing under the name). */
@androidx.compose.runtime.Immutable
internal data class CardGrid(val columns: Int, val dense: Boolean)

/** A phone, as the web's `phone`: narrower than a tablet (Android's compact width). */
internal val PHONE = 600.dp

/** The cards' gap. */
private val CARD_GAP = 8.dp

/**
 * The cards' grid in [width] for [view], as `HabitsPage.svelte`'s: on a phone (a [window] narrower
 * than [PHONE]) Month's cards two side by side and dense (one a row past 1.3× the font size, so
 * names aren't cut: sxMMh4jY); otherwise as many as fit at least 16 rem wide (growing with the
 * font), Year's 22 rem.
 */
internal fun cardGrid(view: RoutinesView, width: Dp, fontScale: Float, window: Dp = width): CardGrid {
    if (view == RoutinesView.Month && window < PHONE) return CardGrid(if (fontScale > 1.3f) 1 else 2, dense = true)
    val least = if (view == RoutinesView.Year) 352.dp else 256.dp * fontScale
    val n = ((width + CARD_GAP) / (least + CARD_GAP)).toInt().coerceAtLeast(1)
    return CardGrid(n, dense = false)
}


private fun LazyListScope.routines(
    model: RoutinesModel,
    c: EnsydoColors,
    grid: CardGrid,
    /** The cards' width in all. */
    room: Dp,
    taps: PageTaps,
    categories: CategoryMenus?,
    ideas: ((RoutineGiven) -> Unit)?,
    table: TableDays?,
    pan: DaysPan,
    files: Files,
    folded: Set<String>,
    onToggleFold: ((String) -> Unit)?,
    ui: Chrome,
) {
    if (!model.any) {
        if (ideas != null) item(key = "ideas") { RoutineIdeas(ideas) }
        else item(key = "empty") { EmptyState(stringResource(R.string.habits_empty)) }
        return
    }
    if (model.allHidden) {
        item(key = "hidden") { EmptyState(stringResource(R.string.habits_all_hidden)) }
        return
    }
    val view = model.view
    if (view == RoutinesView.Table && table != null) item(key = "days", contentType = "days") { DaysHeader(model.days, c, table, pan) }
    val columns = grid.columns
    val pitch = (room + CARD_GAP) / columns
    for (g in model.groups) {
        val heading = heading(g.head, model.headed)
        // @feature:tasks.add-drag-plus
        val end = if (heading && (g.key in folded || g.routines.isEmpty())) endSpot(g) else null
        if (heading) item(key = "group:" + g.key, contentType = "group") { Box(Modifier.plusTarget(ui, end)) { GroupHeading(g, c, categories, files.drag, g.key in folded, onToggleFold?.let { { it(g.key) } }) } }
        // @feature:habits.categories
        if (heading && g.key in folded) continue
        when (view) {
            RoutinesView.Table -> items(g.routines, key = { g.key + "/" + it.id }, contentType = { "routine" }) { r ->
                val (before, after) = groupSpots(g, r.id)
                RoutineRow(r, c, Modifier.plusRoutine(ui, r.id, before, after).padding(horizontal = 8.dp, vertical = 1.dp), table ?: TableDays(r.recent.size, r.recent.size), pan, onDay = { taps.onDay(r.id, it) }, drag = files.drag, onFile = files.sheet, below = belowIn(g, r.id, ui)) { taps.onOpen(r.id) }
            }
            RoutinesView.Compact -> items(g.routines, key = { g.key + "/" + it.id }, contentType = { "line" }) { r ->
                val (before, after) = groupSpots(g, r.id)
                RoutineLine(r, c, Modifier.plusRoutine(ui, r.id, before, after).padding(horizontal = 8.dp), { taps.onRing(r.id) }, { taps.onHold(r.id) }, files.drag, files.sheet, belowIn(g, r.id, ui)) { taps.onOpen(r.id) }
            }
            else -> {
                // A row of cards an item (one card a row on a phone but Month's two), keyed by its
                // first routine: a routine that comes or goes moves the rows after it, not their keys.
                val rows = (g.routines.size + columns - 1) / columns
                items(rows, key = { i -> g.key + "/" + g.routines[i * columns].id }, contentType = { "cards:" + view.core }) { i ->
                    val from = i * columns
                    val n = minOf(columns, g.routines.size - from)
                    CardRow(columns, Modifier.padding(horizontal = 8.dp, vertical = 4.dp), n = n, cell = { k, m ->
                        val r = g.routines[from + k]
                        val (before, after) = groupSpots(g, r.id)
                        // (In one column they part as rows do; side by side by a card, but below the last when its row is full.)
                        val by = if (columns == 1) {
                            Modifier.plusRoutine(ui, r.id, before, after)
                        } else {
                            val next = after?.takeIf { k < columns - 1 }
                            Modifier.plusTarget(ui, after.takeIf { next == null }).plusCell(ui, r.id, before?.copy(across = true), next?.copy(across = true), pitch)
                        }
                        RoutineCard(
                            r, view, model.today, model.days, model.month, c, m.then(by),
                            dense = grid.dense,
                            onDay = { taps.onCardDay(r.id, it) },
                            onRing = { taps.onRing(r.id) },
                            onHold = { taps.onHold(r.id) },
                            drag = files.drag,
                            onFile = files.sheet,
                            below = belowIn(g, r.id, ui),
                        ) { taps.onOpen(r.id) }
                    })
                }
            }
        }
    }
    // Dragged out of a category, a routine shared with the user goes back among those shared with
    // them: with none there, that heading isn't on the page, so it comes while it's wanted.
    val lifted = files.drag?.let { it.held ?: it.dropped }
    if (lifted != null && SHARED in lifted.drops && model.groups.none { it.key == SHARED }) {
        item(key = "group:$SHARED", contentType = "group") { GroupHeading(RoutineGroup(SHARED, GroupHead.Shared, emptyList()), c, categories, files.drag) }
    }
    if (model.archived.isNotEmpty()) {
        item(key = "archived", contentType = "group") { Archived(model.archived, c, taps.onOpen, taps.onRestore) }
    }
}

/** The key of the routines shared with the user (the core's `SHARED_WITH_ME`). */
private const val SHARED = "shared"

/**
 * Where the heading of group [key] is among the page's items ([routines]), [perRow] routines a row;
 * null: it isn't there.
 */
internal fun groupIndex(model: RoutinesModel, folded: Set<String>, perRow: Int, key: String): Int? {
    // The header, and the table's days.
    var i = if (model.view == RoutinesView.Table) 2 else 1
    for (g in model.groups) {
        val heading = heading(g.head, model.headed)
        if (g.key == key) return i.takeIf { heading }
        if (heading) i++
        if (!heading || g.key !in folded) i += (g.routines.size + perRow - 1) / perRow
    }
    return null
}

/** A category whose name is being typed ([CategoryMenus.renaming]: one just made, below the last) is scrolled to when it's out of sight, once. */
// @feature:habits.categories
@Composable
private fun NewCategoryInSight(categories: CategoryMenus, model: RoutinesModel?, folded: Set<String>, perRow: Int, listState: LazyListState) {
    val id = categories.renaming
    val motion = LocalMotion.current
    val inset = with(LocalDensity.current) { stayingHeight().roundToPx() }
    var shownFor by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(id, model, folded) {
        if (id == null) shownFor = null
        if (id == null || model == null || shownFor == id) return@LaunchedEffect
        val at = groupIndex(model, folded, perRow, id) ?: return@LaunchedEffect
        // (Laid out with the model it came with.)
        withFrameNanos { }
        val info = listState.layoutInfo
        val seen = info.visibleItemsInfo.any { it.index == at && it.offset >= info.viewportStartOffset + inset && it.offset + it.size <= info.viewportEndOffset - info.afterContentPadding }
        if (!seen) try {
            if (motion.reduced) listState.scrollToItem(at, -inset) else listState.animateScrollToItem(at, -inset)
        } catch (e: CancellationException) {
            // A new model on the way there starts it again; a finger that took the page over doesn't.
            ensureActive()
        }
        shownFor = id
    }
}

/** Where + makes a new routine by [id] of [g] ([routineSpots]): not among those shared with the user or with people, a new one is shared with nobody yet. */
private fun groupSpots(g: RoutineGroup, id: String): Pair<PlusSpot.Routine?, PlusSpot.Routine?> = when (val h = g.head) {
    GroupHead.Shared, GroupHead.People -> null to null
    GroupHead.None -> routineSpots(g.routines.map { it.id }, id, category = "")
    is GroupHead.Category -> routineSpots(g.routines.map { it.id }, id, h.id)
    GroupHead.Mine, is GroupHead.List -> routineSpots(g.routines.map { it.id }, id)
}

/** The same as TalkBack's action on [id], right below it. */
@Composable
private fun belowIn(g: RoutineGroup, id: String, ui: Chrome): List<CustomAccessibilityAction> =
    routineBelow(ui, ((groupSpots(g, id).first?.at) as? RoutineSpot.Beside)?.copy(before = false))

/** Where + dragged onto the heading of [g], shown without its routines, makes a new one: at its end. */
private fun endSpot(g: RoutineGroup): PlusSpot? = when (val h = g.head) {
    is GroupHead.Category -> PlusSpot.Routine(RoutineSpot.In(h.id))
    else -> g.routines.lastOrNull()?.let { groupSpots(g, it.id).second }
}

/** A category always has its heading; the other groups once [headed]; the routines without a category none. */
private fun heading(head: GroupHead, headed: Boolean) = when (head) {
    GroupHead.None -> false
    is GroupHead.Category -> true
    else -> headed
}

/** A weekday's narrow name (0 = Sunday), in the app's language. */
@Composable
internal fun weekdayLetter(weekday: Int): String =
    DayOfWeek.of(if (weekday == 0) 7 else weekday).getDisplayName(JTextStyle.NARROW, LocalConfiguration.current.locales[0])

/** The table's days: the weekday's letter over the day of the month, today's in the text's colour; panned with the rows' ([DaysWindow]). */
@Composable
private fun DaysHeader(days: List<DayHead>, c: EnsydoColors, table: TableDays, pan: DaysPan) {
    Box(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 4.dp), contentAlignment = Alignment.CenterEnd) {
        DaysWindow(table, pan, "routine-days-head") { back ->
            days.getOrNull(days.lastIndex - back)?.let { d ->
                Column(Modifier.width(DAY), horizontalAlignment = Alignment.CenterHorizontally) {
                    Txt(weekdayLetter(d.weekday), RoutineType.micro, c.mutedForeground)
                    Txt(
                        d.day.toString(),
                        if (d.today) RoutineType.microSemibold else RoutineType.micro,
                        if (d.today) c.foreground else c.mutedForeground,
                    )
                }
            }
        }
    }
}

/**
 * A group's heading (`SectionHeader`): its name and how many, no line; a category's
 * with its ⋯ ([CategoryMenuButton]) when [categories] are managed here, and its name typed in
 * place while it's renamed. [onTap] folds its routines away, or shows them again: a chevron while [folded].
 */
@Composable
private fun GroupHeading(g: RoutineGroup, c: EnsydoColors, categories: CategoryMenus?, drag: RoutineDrag? = null, folded: Boolean = false, onTap: (() -> Unit)? = null) {
    val name = when (val h = g.head) {
        is GroupHead.Category -> h.name.ifEmpty { stringResource(R.string.untitled) }
        is GroupHead.List -> h.name
        GroupHead.Shared -> stringResource(R.string.routines_shared_with_me)
        GroupHead.Mine -> stringResource(R.string.habit_only_me)
        GroupHead.People -> stringResource(R.string.routines_shared_with_people)
        GroupHead.None -> ""
    }
    val category = (g.head as? GroupHead.Category)?.takeIf { categories != null }
    // @feature:habits.categories
    // A routine held over it goes here: the heading lights (the web's `drop`), and above the first
    // category "No category" shows while no routine is without one (`HabitNoCategoryDrop`).
    val lit = drag != null && drag.over == g.key
    val noneHere = drag != null && drag.noneAbove == g.key
    Column(Modifier.fillMaxWidth()) {
        if (noneHere) {
            Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp).height(HEADING_ROOM), contentAlignment = Alignment.BottomStart) {
                val on = drag?.over == RoutineDrag.NONE
                Txt(
                    stringResource(R.string.habit_drop_no_category),
                    Type.xs,
                    if (on) c.foreground else c.mutedForeground,
                    Modifier
                        .padding(bottom = 4.dp)
                        .background(if (on) c.selection else c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.row))
                        .padding(horizontal = 8.dp, vertical = 2.dp)
                        .testTag("habit-drop-no-category"),
                )
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                // (the ⋯'s target reaches to the edge's 16 dp)
                .padding(start = 8.dp, end = if (category != null) 0.dp else 8.dp, top = if (noneHere) 0.dp else if (category != null) 32.dp else 40.dp, bottom = if (category != null) 0.dp else 8.dp)
                .background(if (lit) c.selection else Color.Transparent, RoundedCornerShape(EnsydoTokens.radius.row))
                .padding(start = 8.dp, end = if (category != null) 4.dp else 8.dp)
                .testTag("routine-group")
                .semantics { if (lit) selected = true },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (category != null && categories != null && categories.renaming == category.id) {
                // @feature:habits.categories
                HeadingNameField(
                    categories.draft,
                    { categories.draft = it },
                    stringResource(R.string.habit_category_name),
                    "category-name-field",
                    Type.listSection,
                ) { categories.renamed(category.id, it) }
            } else {
                Row(
                    Modifier
                        .weight(1f)
                        .then(if (onTap != null) Modifier.tap(onClick = onTap) else Modifier)
                        .testTag("routine-group-head")
                        .semantics(mergeDescendants = true) {
                            heading()
                            if (onTap != null) if (folded) expand { onTap(); true } else collapse { onTap(); true }
                        },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Txt(name, Type.listSection, c.foreground, Modifier.weight(1f, fill = false))
                    if (g.routines.isNotEmpty() || g.head is GroupHead.Category) {
                        Spacer(Modifier.width(6.dp))
                        Txt(g.routines.size.toString(), Type.xs, c.mutedForeground)
                    }
                    if (folded) {
                        Spacer(Modifier.width(6.dp))
                        Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp)
                    }
                }
            }
            if (category != null && categories != null) {
                CategoryMenuButton(
                    category.id,
                    expanded = categories.open == category.id,
                    up = category.up,
                    down = category.down,
                    onOpen = { categories.open = category.id },
                    onDismiss = { categories.open = null },
                ) { categories.pick(category.id, category.name, it) }
            }
        }
    }
}

/** A routine's row: its icon, name and streak (a tap opens its details), then its days (a tap checks one in; not a routine the user only watches). */
// @feature:habits.past-days
@Composable
internal fun RoutineRow(
    r: Routine,
    c: EnsydoColors,
    modifier: Modifier = Modifier,
    /** Its days: all of the table's, in a window that [pan] moves when they don't fit (without one, all show). */
    table: TableDays = TableDays(r.recent.size, r.recent.size),
    pan: DaysPan? = null,
    onDay: (date: String) -> Unit = {},
    /** @feature:habits.categories: its name held, the row is dragged onto a category; none in its copy. */
    drag: RoutineDrag? = null,
    /** Its Move to category… for TalkBack (the file sheet). */
    onFile: ((String) -> Unit)? = null,
    /** Its Add a routine below for TalkBack ([routineBelow]). */
    below: List<CustomAccessibilityAction> = emptyList(),
    onOpen: () -> Unit,
) {
    val ink = c.routineInk(r.color)
    // The row is washed with the routine's colour, light and dark (6zRmgfRH; dark as the cards' wash).
    val wash = ink.ink.copy(alpha = if (c.dark) 0.07f else 0.05f)
    val actions = daysActions(table, pan) + moveToCategory(stringResource(R.string.habit_move_to_category), r, onFile) + below
    // The row is what's lifted; its name is what's held (its days move sideways).
    val whole = remember { arrayOfNulls<LayoutCoordinates>(2) }
    Box(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .onPlaced { whole[0] = it }
                .lifts(drag, r, skip = { p -> !nameHit(whole, p) }) { RoutineRow(r, c, Modifier, table, pan) {} }
                .background(wash, RoundedCornerShape(EnsydoTokens.radius.row))
                .padding(vertical = 2.dp)
                .testTag("routine"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                Modifier
                    .weight(1f)
                    .heightIn(min = 36.dp)
                    .onPlaced { whole[1] = it }
                    .tap { onOpen() }
                    // TalkBack moves the days from here: the window is no stop of its own.
                    .semantics { if (actions.isNotEmpty()) customActions = actions }
                    .padding(horizontal = 8.dp)
                    .testTag("routine-name"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                RoutineIcon(r.icon, ink.icon, 18.dp)
                // Its description after the name, when the View menu shows them: the name keeps most of the room.
                Txt(r.name.ifEmpty { stringResource(R.string.untitled) }, Type.body, c.foreground, Modifier.weight(7f, fill = false), maxLines = atLarge())
                r.description?.let { Txt(it, Type.xs, c.mutedForeground, Modifier.weight(3f, fill = false).testTag("routine-row-description"), maxLines = 1) }
                val streak = r.streak?.toInt() ?: 0
                if (r.kind == "build" && streak > 0) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Ico(LucidePaths.Flame, c.warning, 12.dp)
                        Spacer(Modifier.width(2.dp))
                        Txt(streak.toString(), Type.xs, c.mutedForeground)
                    }
                }
            }
            DaysWindow(table, pan) { back ->
                r.recent.getOrNull(r.recent.lastIndex - back)?.let { d ->
                    val tap = if (r.watching) Modifier else Modifier.tap { onDay(d.date) }
                    DayMark(d, back == 0, r.kind, ink, c, DAY, DayShape, tap.saysDay(d, r.name, r.recent.last().date).testTag("routine-day").semantics { dayDate = d.date })
                }
            }
        }
    }
}

/** A press at [p] in [whole]'s first (the row) lands on its second (the name). */
private fun nameHit(whole: Array<LayoutCoordinates?>, p: Offset): Boolean {
    val (row, name) = whole
    if (row == null || name == null || !row.isAttached || !name.isAttached) return false
    return row.localBoundingBoxOf(name).contains(p)
}

/**
 * The archived routines, folded at the bottom: a tap unfolds them. A row opens the routine's
 * details; "Take out of the archive" restores it (`HabitsPage.svelte`'s archived rows).
 */
// @feature:habits.archive-delete
@Composable
internal fun Archived(rows: List<ArchivedRoutine>, c: EnsydoColors, onOpen: (String) -> Unit, onRestore: (String) -> Unit) {
    var unfolded by rememberSaveable { mutableStateOf(false) }
    val folded = stringResource(if (unfolded) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
    Column(Modifier.fillMaxWidth().padding(top = 24.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 36.dp).tap { unfolded = !unfolded }.semantics { stateDescription = folded }.padding(horizontal = 16.dp).testTag("routines-archived"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(if (unfolded) LucidePaths.ChevronDown else LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
            Spacer(Modifier.width(6.dp))
            Txt(stringResource(R.string.habit_archived), Type.rowMedium, c.mutedForeground)
            Spacer(Modifier.width(6.dp))
            Txt(rows.size.toString(), Type.xs, c.mutedForeground)
        }
        if (unfolded) {
            for (a in rows) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 36.dp)
                            .tap { onOpen(a.id) }
                            .padding(horizontal = 8.dp)
                            .testTag("routine-archived"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        RoutineIcon(a.icon, c.routineInk(a.color).icon, 18.dp)
                        Txt(a.name.ifEmpty { stringResource(R.string.untitled) }, Type.body, c.mutedForeground, Modifier.weight(1f, fill = false), maxLines = atLarge())
                    }
                    TextButton({ onRestore(a.id) }, Modifier.testTag("routine-restore")) { Text(stringResource(R.string.habit_unarchive)) }
                }
            }
        }
    }
}

/** The 14 days ending 2026-12-16, oldest first, with [states] at their end. */
internal fun sampleDays(vararg states: String): List<RoutineDay> {
    val all = (3..16).map { "2026-12-%02d".format(it) }
    val pad = List(all.size - states.size) { "missed" } + states
    return all.zip(pad) { d, s -> RoutineDay(d, s, pie = if (s == "partial") 216 else null) }
}

private fun sampleRoutine(id: String, name: String, kind: String, color: String?, streak: Double?, vararg states: String) = Routine(
    id = id, name = name, icon = null, color = color, kind = kind, watching = false, done = false, progress = null,
    streak = streak, best = streak, streakUnit = "day", total = 12.0, onTime = null, rate = null, dueIn = null, turn = null,
    recent = sampleDays(*states), often = OftenSays.Daily,
)

/** A page with a routine of each kind, a category and an archived one, for previews and the screenshot test. */
internal val sampleRoutines = RoutinesModel(
    groups = listOf(
        RoutineGroup(
            "",
            GroupHead.None,
            listOf(
                sampleRoutine("s", "Snacks", "avoid", "violet", 8.0, "kept", "kept", "kept", "kept", "kept", "kept"),
                sampleRoutine("w", "Water the plants", "chore", null, null, "none", "none", "none", "none", "none", "open")
                    .copy(turn = "me", yourTurn = true, last = LastDone("Sam", you = false, days = 3)),
            ),
        ),
        RoutineGroup(
            "health",
            GroupHead.Category("Health", null, "health"),
            listOf(
                sampleRoutine("r", "Read", "build", "blue", 3.0, "done", "missed", "done", "done", "done", "open"),
                sampleRoutine("m", "Morning run", "build", null, null, "none", "none", "done", "none", "done", "open"),
            ),
        ),
    ),
    headed = false,
    allHidden = false,
    archived = listOf(ArchivedRoutine("o", "Floss", null, null)),
    any = true,
    shown = 4,
    total = 4,
    // 2026-12-03 is a Thursday (4).
    days = (3..16).map { DayHead("2026-12-%02d".format(it), (it + 1) % 7, it, it == 16) },
)

/** [days] states for the dates of [dates], cycling [states], today and after left to [todayIs] and ahead. */
private fun sampleHistory(dates: List<java.time.LocalDate>, todayIs: String, vararg states: String): List<RoutineDay> {
    val today = java.time.LocalDate.parse("2026-12-16")
    return dates.mapIndexed { i, d ->
        when {
            d.isAfter(today) -> RoutineDay(d.toString(), "none", ahead = true)
            d == today -> RoutineDay(d.toString(), todayIs, pie = if (todayIs == "partial") 180 else null)
            else -> RoutineDay(d.toString(), states[(i * 7 + d.dayOfMonth) % states.size])
        }
    }
}

/** [sampleRoutines] in [view], each routine with the history the core gives that view (today 2026-12-16). */
internal fun sampleRoutines(view: RoutinesView): RoutinesModel {
    val week = (10..16).map { java.time.LocalDate.of(2026, 12, it) }
    val month = (1..31).map { java.time.LocalDate.of(2026, 12, it) }
    // 53 weeks, Monday to Sunday, the last holding today.
    val year = (0 until 53 * 7).map { java.time.LocalDate.of(2026, 12, 20).minusDays((53 * 7 - 1 - it).toLong()) }
    fun fill(r: Routine): Routine {
        val states = when (r.kind) {
            "avoid" -> arrayOf("kept", "kept", "kept", "slip", "kept")
            "chore" -> arrayOf("none", "none", "done", "none", "none", "none", "missed")
            else -> arrayOf("done", "done", "missed", "done", "partial", "done")
        }
        val todayIs = if (r.kind == "avoid") "kept" else "open"
        val fraction = if (r.id == "r") 0.5 else 0.0
        return when (view) {
            RoutinesView.Week -> r.copy(recent = emptyList(), week = sampleHistory(week, todayIs, *states), fraction = fraction)
            RoutinesView.Month -> r.copy(recent = emptyList(), month = sampleHistory(month, todayIs, *states), fraction = fraction)
            RoutinesView.Year -> r.copy(recent = emptyList(), year = sampleHistory(year, todayIs, *states), fraction = fraction)
            RoutinesView.Compact -> r.copy(recent = emptyList(), fraction = fraction)
            RoutinesView.Table -> r
        }
    }
    return sampleRoutines.copy(
        groups = sampleRoutines.groups.map { g -> g.copy(routines = g.routines.map(::fill)) },
        view = view,
        today = "2026-12-16",
        // 2026-12-10 is a Thursday (4).
        days = if (view == RoutinesView.Week) week.map { DayHead(it.toString(), it.dayOfWeek.value % 7, it.dayOfMonth, it.dayOfMonth == 16) } else emptyList(),
        // Weeks from Monday; 2026-12-01 is a Tuesday.
        month = if (view == RoutinesView.Month) MonthHead(listOf(1, 2, 3, 4, 5, 6, 0), 1) else null,
    )
}

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun RoutinesPreview() {
    EnsydoTheme {
        RoutinesContent(ScreenState.Ready(sampleRoutines), remember { Chrome() }, rememberLazyListState()) {}
    }
}
