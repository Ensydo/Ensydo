package com.ensydo.nativeapp.screens.calendar

import com.ensydo.nativeapp.ui.atLarge
import android.content.res.Resources
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import com.ensydo.nativeapp.ui.PagerFocus
import com.ensydo.nativeapp.ui.focusTurns
import com.ensydo.nativeapp.ui.onlyInSight
import com.ensydo.nativeapp.ui.searchButton
import com.ensydo.nativeapp.ui.rememberHeadScroll
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.fitWords
import com.ensydo.nativeapp.ui.headSize
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.turnTo
import com.ensydo.nativeapp.ui.HeadPage
import com.ensydo.nativeapp.ui.HeadScroll
import com.ensydo.nativeapp.ui.TapAgain
import androidx.compose.animation.core.AnimationSpec
import java.time.LocalDate
import kotlinx.coroutines.coroutineScope
import com.ensydo.nativeapp.ui.HeadButton
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.PlusNowhere
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.layout.findRootCoordinates
import com.ensydo.nativeapp.ui.PlusOnto
import com.ensydo.nativeapp.ui.PlusSlots
import com.ensydo.nativeapp.ui.KeyTargets
import com.ensydo.nativeapp.ui.KeyAct
import com.ensydo.nativeapp.ui.CalendarKeysOn
import com.ensydo.nativeapp.ui.CalendarKeys
import android.content.res.Configuration
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.saveable.rememberSaveable
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.EllipsisVertical
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.Repeat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.barGrown
import com.ensydo.nativeapp.ui.dateFormat
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import java.time.DayOfWeek
import java.time.YearMonth
import java.util.Locale
import kotlin.math.floor
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject

/** What the calendar shows at once on a phone (the web's `PhoneRange`): days a page, and its name. */
enum class CalendarRange(val count: Int, val label: Int, val tag: String) {
    Schedule(14, R.string.calendar_schedule, "schedule"),
    Day(1, R.string.calendar_day, "day"),
    ThreeDays(3, R.string.calendar_three_days, "3day"),
    Week(7, R.string.calendar_week, "week"),
    Month(0, R.string.calendar_month, "month"),
}

/**
 * A host's own switch between views, under the header in place of the view menu's: the [views] it
 * offers, and [content] drawing it for the one shown (Day too: a day opened from the month).
 */
class ViewSwitcher(val views: List<CalendarRange>, val content: @Composable (shown: CalendarRange, onPick: (CalendarRange) -> Unit) -> Unit)

/** The calendar from its view model: a page per month or run of days, swiped sideways, today's in the middle. */
// @feature:calendar.views
@Composable
fun CalendarScreen(
    vm: CalendarViewModel,
    onAdd: (CalendarSpot) -> Unit = {},
    onOpen: (TaskRow) -> Unit = {},
    /** The host's switch between views, in place of the view menu's. */
    switcher: ViewSwitcher? = null,
    /** False: the host keeps the status bar's room, so the header doesn't add it. */
    statusInset: Boolean = true,
    onRoutine: (id: String, date: String, ring: Boolean) -> Unit = { _, _, _ -> },
    /** The day it opens at (in Day when its view is the month, as a day tapped there); null: today. */
    openAt: String? = null,
    /** Where its hardware keys go (the page's [Chrome.keys]); null: none (a preview). */
    keys: KeyTargets? = null,
    /** Plan's bar came up (true) or went, the calendar with it: it lies where the + is. */
    onPlanBar: (Boolean) -> Unit = {},
    /** The bar's place tapped again: back to today from another day, or from hours that scrolled the header away. */
    again: TapAgain? = null,
) {
    val pager = rememberPagerState(initialPage = CENTRE) { PAGES }
    val head = rememberHeadScroll()
    // The view chosen last (kept on the device); known at once but for the first open after the
    // app started, when nothing is drawn until it's read.
    val kept = vm.range.collectAsState().value ?: return
    // @feature:calendar.pinch-zoom
    // The hours' zoom as pinched on this device (read with the view, kept when a pinch ends).
    // Every calendar screen shows the same zoom: one pinched in another is followed here.
    val keptZoom by vm.zoom.collectAsState()
    val zoom = remember { CalendarZoom(keptZoom, vm::keepZoom) }
    LaunchedEffect(keptZoom) { zoom.follow(keptZoom) }
    // The clock ticks only while the app is on screen (Plan's half hours, the day's end).
    LifecycleStartEffect(vm) {
        vm.shown(true)
        onStopOrDispose { vm.shown(false) }
    }
    // One a host's switch doesn't offer (Day or Schedule, chosen before): its first.
    val chosen = if (switcher == null || kept in switcher.views) kept else switcher.views.first()
    var anchor by rememberSaveable { mutableStateOf(openAt) }
    // A day opened from the month: Day at it, not the calendar's view; Back goes to the month again.
    var peeking by rememberSaveable { mutableStateOf(openAt != null) }
    // Plan mode: a task picked in Schedule or Month waits for an hour in Day, for this visit.
    var placingIn by rememberSaveable { mutableStateOf(false) }
    val range = if (placingIn || peeking && chosen == CalendarRange.Month) CalendarRange.Day else chosen
    val scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    // @feature:calendar.plan-mode
    val planState = rememberPlanState()
    val shownRange by rememberUpdatedState(range)
    val plan = remember(planState) {
        PlanUi(planState, vm::place) {
            if (shownRange == CalendarRange.Schedule || shownRange == CalendarRange.Month) {
                placingIn = true
                scope.launch { pager.scrollToPage(CENTRE) }
            }
        }
    }
    val pickRange = { r: CalendarRange ->
        // By a host's switch from a day opened in the month back to the month: where it was, as Back.
        if (switcher == null || !peeking || r != chosen) {
            vm.choose(r)
            anchor = null
        }
        peeking = false
        placingIn = false
    }
    // @feature:keys.calendar
    // D W M X A (1 to 5) its views, P Plan, J K and the arrows a page later or earlier, L what
    // shows, T a new task on the page's day (the web's).
    val asks = remember(range, anchor) { CalendarAsks() }
    val addDay = {
        asks.days["${range.tag}:$anchor:${pager.currentPage}"]?.let { (days, today) -> dayToAdd(days, today) }?.let { onAdd(CalendarSpot(it, null)) }
    }
    CalendarKeysOn(keys, calendarKeys(switcher, planState, pickRange, onLayers = { asks.layers++ }, onAddDay = { addDay() }) { by -> scope.launch { pager.turnTo(pager.currentPage + by, motion) } })
    BackHandler(enabled = range != chosen) {
        peeking = false
        placingIn = false
        scope.launch { pager.scrollToPage(CENTRE) }
    }
    // @feature:views.upcoming
    if (again != null) {
        val whole = headBack()
        SideEffect {
            again.away = { anchor != null || range != chosen || pager.targetPage != CENTRE || head.at > 0f }
            again.back = {
                val turned = anchor != null || range != chosen
                anchor = null
                peeking = false
                placingIn = false
                coroutineScope {
                    launch { head.whole(whole) }
                    if (turned) pager.scrollToPage(CENTRE) else pager.turnTo(CENTRE, motion)
                }
            }
        }
    }
    CompositionLocalProvider(LocalCalendarZoom provides zoom) { CalendarContent(
        pager,
        monthOf = { month -> heldMonth(vm, month) },
        range = range,
        anchor = anchor,
        onRange = pickRange,
        onAnchor = { anchor = it },
        onDay = { day ->
            anchor = day
            peeking = true
        },
        daysOf = { from -> heldDays(vm, from, range.count) },
        onMove = vm::move,
        onMoveDay = vm::moveToDay,
        onResize = vm::resize,
        onAdd = onAdd,
        onOpen = onOpen,
        eventOf = { key -> heldEvent(vm, key) },
        onMakeTask = vm::makeTask,
        layersOf = { heldLayers(vm) },
        onLayers = vm::layers,
        switcher = switcher,
        statusInset = statusInset,
        onCheck = vm::setDone,
        onRoutine = onRoutine,
        plan = plan,
        planOf = { heldPlan(vm, planState.on || planState.sheet || planState.placing != null) },
        onPlanBar = onPlanBar,
        asks = asks,
        scroll = head,
    ) }
}

/** How the header comes back by itself. */
@Composable
private fun headBack(): AnimationSpec<Float> = LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.InOut)

/** What the calendar shows, while its sheet is open. */
@Composable
private fun heldLayers(vm: CalendarViewModel): ScreenState<CalendarLayersModel> {
    var state by remember { mutableStateOf<StateFlow<ScreenState<CalendarLayersModel>>?>(null) }
    DisposableEffect(Unit) {
        state = vm.holdLayers()
        onDispose { vm.releaseLayers() }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

/** Event [key]'s details while its sheet is open. */
@Composable
private fun heldEvent(vm: CalendarViewModel, key: String): ScreenState<CalendarEventModel> {
    var state by remember(key) { mutableStateOf<StateFlow<ScreenState<CalendarEventModel>>?>(null) }
    DisposableEffect(key) {
        state = vm.holdEvent(key)
        onDispose { vm.releaseEvent(key) }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

/** [month]'s model while the page that asks for it is drawn. */
@Composable
private fun heldMonth(vm: CalendarViewModel, month: String?): ScreenState<CalendarModel> {
    // Held from the effect, so a composition that's dropped before it's applied holds nothing.
    var state by remember(month) { mutableStateOf<StateFlow<ScreenState<CalendarModel>>?>(null) }
    DisposableEffect(month) {
        state = vm.hold(month)
        onDispose { vm.release(month) }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

/** [count] days from [from] while the page that asks for them is drawn. */
@Composable
private fun heldDays(vm: CalendarViewModel, from: String?, count: Int): ScreenState<CalendarDaysModel> {
    var state by remember(from, count) { mutableStateOf<StateFlow<ScreenState<CalendarDaysModel>>?>(null) }
    DisposableEffect(from, count) {
        state = vm.holdDays(from, count)
        onDispose { vm.releaseDays(from, count) }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}

/** The pager's pages: today's in the middle, about eight years of months either way. */
private const val PAGES = 200
private const val CENTRE = PAGES / 2

/**
 * The calendar's page for the months [monthOf] gives (a month as `YYYY-MM`, null for this one's)
 * or the runs of days [daysOf] gives (from a `YYYY-MM-DD`, null for today): stateless, so previews
 * and the screenshot test draw it from fixed models. The middle page is [anchor]'s (null: today's);
 * the others are the months or runs before and after it, as the core names them.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CalendarContent(
    pager: PagerState,
    monthOf: @Composable (String?) -> ScreenState<CalendarModel>,
    range: CalendarRange = CalendarRange.Month,
    anchor: String? = null,
    onRange: (CalendarRange) -> Unit = {},
    onAnchor: (String?) -> Unit = {},
    daysOf: @Composable (String?) -> ScreenState<CalendarDaysModel> = { ScreenState.Loading },
    /** The time of day now (where Day and 3 days open on today); fixed in tests. */
    now: () -> java.time.LocalTime = { java.time.LocalTime.now() },
    /** A task's block dropped: its id, day and top in minutes (unsnapped; the core snaps). */
    onMove: (String, String, Int?) -> Unit = { _, _, _ -> },
    /** A task's chip dropped on another day of the month: its id and the day (its time kept). */
    onMoveDay: (String, String) -> Unit = { _, _ -> },
    /** A task's bottom edge dropped: its id and the edge in minutes (unsnapped). */
    onResize: (String, Int) -> Unit = { _, _ -> },
    /** An empty hour tapped: a new task there (its day and the finger's minute). */
    onAdd: (CalendarSpot) -> Unit = {},
    /** A task's block, bar or row tapped: its card. */
    onOpen: (TaskRow) -> Unit = {},
    /** An event's details by its key, while its sheet is open. */
    eventOf: @Composable (String) -> ScreenState<CalendarEventModel> = { ScreenState.Loading },
    /** An event made a task: its key and "Untitled" in the app's words. */
    onMakeTask: ((String, String) -> Unit)? = null,
    /** What the calendar shows, while its sheet is open. */
    layersOf: @Composable () -> ScreenState<CalendarLayersModel> = { ScreenState.Loading },
    /** Rows shown or hidden, as the layers screen gave them. */
    onLayers: (LayerChanges) -> Unit = {},
    /** A day tapped in the month: that day, in Day. */
    onDay: (String) -> Unit = {},
    /** The host's switch between views, in place of the view menu's. */
    switcher: ViewSwitcher? = null,
    /** False: the host keeps the status bar's room, so the header doesn't add it. */
    statusInset: Boolean = true,
    /** A task's checkbox in the Schedule: its id and whether it's now done. */
    onCheck: (String, Boolean) -> Unit = { _, _ -> },
    /** A routine tapped in a day's ring list: its id, the day, and whether it's a chore's ring tap. */
    onRoutine: (id: String, date: String, ring: Boolean) -> Unit = { _, _, _ -> },
    /** Plan mode, when the calendar offers it. */
    plan: PlanUi? = null,
    /** To schedule while Plan is on or its sheet is open. */
    planOf: @Composable () -> ScreenState<CalendarPlanModel>? = { null },
    /** Plan's bar came up (true) or went, the calendar with it: it lies where the + is. */
    onPlanBar: (Boolean) -> Unit = {},
    /** The keys' L and T ([CalendarAsks]); null: no keys. */
    asks: CalendarAsks? = null,
    /** How far a header of ListHeader.kt's has scrolled away. */
    scroll: HeadScroll = rememberHeadScroll(),
) {
    // The event whose details are open, and whether the layers' sheet is (kept across a rotation).
    var event by rememberSaveable { mutableStateOf<String?>(null) }
    var layers by rememberSaveable { mutableStateOf(false) }
    // @feature:keys.calendar
    if (asks != null) LaunchedEffect(asks.layers) { if (asks.layers > 0) layers = true }
    CompositionLocalProvider(LocalOpenTask provides onOpen, LocalOpenEvent provides { event = it }, LocalCheckTask provides onCheck, LocalRoutineTap provides onRoutine, LocalPlan provides plan, LocalMoveToDay provides onMoveDay) {
        Box(Modifier.fillMaxSize()) {
            CalendarPages(pager, monthOf, range, anchor, onRange, onAnchor, daysOf, now, onMove, onResize, onAdd, onDay, layersOf, onLayers, switcher, statusInset, asks, scroll) { layers = true }
            if (plan != null) {
                // @feature:calendar.plan-mode
                val barUp by rememberUpdatedState(onPlanBar)
                DisposableEffect(plan.showing) {
                    barUp(plan.showing)
                    onDispose { barUp(false) }
                }
                val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                val toSchedule = planOf()
                PlanBars(plan, (toSchedule as? ScreenState.Ready)?.model?.count, Modifier.align(Alignment.BottomCenter).padding(bottom = nav + barRoom() + 8.dp))
                PlanSheet(plan, toSchedule)
            }
        }
    }
    EventSheet(event, eventOf, onMakeTask) { event = null }
    LayersSheet(layers, layersOf, onLayers) { layers = false }
}

/** What the calendar shows, in a sheet (the web's phone one). */
// @feature:calendar.layers
@Composable
private fun LayersSheet(
    visible: Boolean,
    layersOf: @Composable () -> ScreenState<CalendarLayersModel>,
    onChange: (LayerChanges) -> Unit,
    onDismiss: () -> Unit,
) {
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        val state = layersOf()
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (state is ScreenState.Ready) CalendarLayers(state.model, onChange)
            Spacer(Modifier.height(nav + 12.dp))
        }
    }
}

/** Event [key]'s details in a sheet; it closes when the event is gone. */
// @feature:calendar.events
@Composable
internal fun EventSheet(
    key: String?,
    eventOf: @Composable (String) -> ScreenState<CalendarEventModel>,
    /** Make a task of it (the core's `calendar.makeTask`, with "Untitled" in the app's words): the sheet closes. */
    onMakeTask: ((key: String, untitled: String) -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val untitled = stringResource(R.string.untitled)
    EnsydoSheet(visible = key != null, onDismiss = onDismiss) {
        val state = key?.let { eventOf(it) }
        if (state is ScreenState.Missing) LaunchedEffect(key) { onDismiss() }
        // An invitation's text can be longer than the screen.
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (state is ScreenState.Ready) {
                EventDetails(
                    state.model,
                    Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    onMakeTask = onMakeTask?.let { make ->
                        {
                            make(state.model.key, untitled)
                            onDismiss()
                        }
                    },
                )
            }
            Spacer(Modifier.height(nav + 12.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CalendarPages(
    pager: PagerState,
    monthOf: @Composable (String?) -> ScreenState<CalendarModel>,
    range: CalendarRange,
    anchor: String?,
    onRange: (CalendarRange) -> Unit,
    onAnchor: (String?) -> Unit,
    daysOf: @Composable (String?) -> ScreenState<CalendarDaysModel>,
    now: () -> java.time.LocalTime,
    onMove: (String, String, Int?) -> Unit,
    onResize: (String, Int) -> Unit,
    onAdd: (CalendarSpot) -> Unit,
    onDay: (String) -> Unit,
    layersOf: @Composable () -> ScreenState<CalendarLayersModel>,
    onShow: (LayerChanges) -> Unit,
    switcher: ViewSwitcher?,
    statusInset: Boolean,
    asks: CalendarAsks?,
    scroll: HeadScroll,
    onLayers: () -> Unit,
) {
    val c = LocalColors.current
    val status = if (statusInset) WindowInsets.statusBars.asPaddingValues().calculateTopPadding() else 0.dp
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val scope = rememberCoroutineScope()
    val motion = LocalMotion.current
    val month = range == CalendarRange.Month
    // The middle page: the anchor's month or run (null: today's).
    val centreKey = if (month) anchor?.take(7) else anchor
    val centre = if (month) (monthOf(centreKey) as? ScreenState.Ready)?.model else null
    val centreDays = if (month) null else (daysOf(centreKey) as? ScreenState.Ready)?.model
    // The other pages' months or first days, as the core names them: each shown page's prev and next.
    val keys = remember(range, anchor) { mutableStateMapOf<Int, String>() }
    val keyAt = { page: Int -> if (page == CENTRE) centreKey else keys[page] }
    val named = { page: Int, prev: String, next: String ->
        keys.putIfAbsent(page - 1, prev)
        keys.putIfAbsent(page + 1, next)
    }
    val today = centre?.today ?: centreDays?.today
    var picking by remember { mutableStateOf(false) }
    PlusOnto(PlusNowhere)
    val pick = { r: CalendarRange ->
        onRange(r)
        scope.launch { pager.scrollToPage(CENTRE) }
        Unit
    }
    val jump = stringResource(R.string.calendar_jump)
    val first = keyAt(pager.currentPage) ?: centre?.month ?: centreDays?.from
    val look = headerLook()
    val whole = headBack()
    val showHead = { scope.launch { scroll.whole(whole) }; Unit }
    val goToday = {
        showHead()
        if (anchor == null) {
            scope.launch { pager.turnTo(CENTRE, motion) }
        } else {
            onAnchor(null)
            scope.launch { pager.scrollToPage(CENTRE) }
        }
        Unit
    }
    val keyed = remember(pager, range, anchor) { PagerFocus() }
    val pages: @Composable (Modifier) -> Unit = { pagesModifier ->
        HorizontalPager(
            state = pager,
            modifier = pagesModifier,
            beyondViewportPageCount = 1,
            // A slow drag turns the page past a quarter of it, as on the web.
            flingBehavior = PagerDefaults.flingBehavior(pager, snapPositionalThreshold = 0.25f),
            key = { "${range.tag}:$anchor:$it" },
        ) { page ->
            val key = keyAt(page)
            if (page != CENTRE && key == null) return@HorizontalPager
            if (month) {
                val state = monthOf(key)
                if (state is ScreenState.Ready) {
                    LaunchedEffect(state.model.prev, state.model.next) { named(page, state.model.prev, state.model.next) }
                    if (asks != null) SideEffect { asks.days["${range.tag}:$anchor:$page"] = state.model.weeks.flatMap { w -> w.days.map { it.date } } to state.model.today }
                    MonthGrid(
                        state.model,
                        { day ->
                            onDay(day)
                            scope.launch { pager.scrollToPage(CENTRE) }
                        },
                        onAdd,
                        Modifier.onlyInSight(pager, page).focusTurns(pager, page, keyed).padding(bottom = nav + barRoom()),
                    )
                }
            } else {
                Box(Modifier.onlyInSight(pager, page).focusTurns(pager, page, keyed)) {
                    val state = daysOf(key)
                    if (state is ScreenState.Ready) {
                        LaunchedEffect(state.model.prev, state.model.next) { named(page, state.model.prev, state.model.next) }
                        if (asks != null) SideEffect { asks.days["${range.tag}:$anchor:$page"] = state.model.days.map { it.date } to state.model.today }
                        if (range == CalendarRange.Schedule) {
                            Schedule(state.model, nav + barRoom())
                        } else {
                            DaysGrid(state.model, nav + barRoom(), now, onMove = onMove, onResize = onResize, onAdd = onAdd)
                        }
                    }
                }
            }
        }
    }
    if (look != null) {
        // A header of ListHeader.kt's: the switch on it at the top only, the title what's in view.
        // Another view starts under the whole one.
        val shownRange = remember { arrayOf(range) }
        LaunchedEffect(range) {
            if (shownRange[0] != range) showHead()
            shownRange[0] = range
        }
        val title = if (first == null) "" else if (month) monthName(first.take(7)) else daysName(first, range.count)
        val size = headSize()
        val room = LocalConfiguration.current.screenWidthDp.dp - size.taken
        val (style) = fitWords(listOf(title), size.style, room, beside = 0.dp)
        val head = PageHead(title, LucidePaths.CalendarRange, c.red500, titleStyle = style)
        HeadPage(
            look,
            head,
            listOfNotNull(
                searchButton(),
                today?.let { day -> HeadButton(stringResource(R.string.calendar_go_today), "calendar-today", goToday) { TodayIcon(day.takeLast(2).trimStart('0'), it) } },
                viewMenuButton(range, layersOf, onShow, onLayers, pick.takeIf { switcher == null }, LocalPlan.current),
            ),
            scroll,
            Modifier.fillMaxSize().background(c.background).testTag(Route.Calendar.tag),
            // (The month's weeks fill what's left: nothing to scroll.)
            fits = month,
            filters = switcher?.let { { it.content(range, pick) } },
            name = Modifier.clickable(onClickLabel = jump) { picking = true },
        ) { pages(Modifier.fillMaxSize()) }
    } else {
        Column(Modifier.fillMaxSize().background(c.background).testTag(Route.Calendar.tag)) {
            // The month (a tap goes to a date), then the view menu and Today (the web's phone header; the view menu also opens what it shows; Plan isn't built yet).
            Row(
                // (With a host's switch, the page header's own measures: the switch stays put between the host's pages.)
                Modifier.fillMaxWidth().then(
                    if (switcher == null) {
                        Modifier.padding(start = 12.dp, end = 4.dp, top = status + 10.dp, bottom = 10.dp)
                    } else {
                        Modifier.padding(start = 8.dp, end = 4.dp, top = status + 12.dp, bottom = 8.dp).height(44.dp)
                    },
                ),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Txt(
                    first?.let { monthName(it.take(7)) }.orEmpty(),
                    Type.title,
                    c.foreground,
                    Modifier
                        .weight(1f)
                        .padding(start = 8.dp, end = 4.dp)
                        .clickable(onClickLabel = jump) { picking = true }
                        .testTag("calendar-title"),
                )
                LocalPageSearch.current?.let { onSearch ->
                    val label = stringResource(R.string.view_search)
                    IconButton(onClick = onSearch, modifier = Modifier.testTag("page-search").semantics { contentDescription = label }) {
                        Ico(LucidePaths.Search, c.foreground, 20.dp)
                    }
                }
                if (switcher == null) ViewMenu(range, layersOf, onShow, onLayers, onPick = pick)
                if (today != null) {
                    val label = stringResource(R.string.calendar_go_today)
                    // A stock Material 3 icon button (ui/Material.kt styles it from the web's tokens).
                    IconButton(
                        onClick = goToday,
                        modifier = Modifier.testTag("calendar-today").semantics { contentDescription = label },
                    ) {
                        TodayIcon(today.takeLast(2).trimStart('0'), c.foreground)
                    }
                }
                // @feature:calendar.plan-mode
                LocalPlan.current?.let { PlanButton(it) }
                if (switcher != null) ViewMenu(range, layersOf, onShow, onLayers, onPick = null)
            }
            switcher?.content?.invoke(range, pick)
            pages(Modifier.weight(1f).fillMaxWidth())
        }
    }
    // Go to a date: the stock M3 date grid in the app's sheet; a month's page or a run from that day.
    EnsydoSheet(visible = picking, onDismiss = { picking = false }) {
        Txt(stringResource(R.string.calendar_jump), Type.sheetTitle, c.foreground, Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { heading() })
        com.ensydo.nativeapp.ui.dates.Calendar(today, false, "calendar-jump") { date ->
            picking = false
            onAnchor(date)
            scope.launch { pager.scrollToPage(CENTRE) }
        }
        Spacer(Modifier.height(nav + 12.dp))
    }
}

/**
 * The view menu (the web's phone one): Schedule, Day, 3 days, Week, Month, then Show completed and
 * Show declined (switched as the layers are, read from the layers' screen while it's open) and what
 * it shows; a stock M3 menu. Without [onPick] (a host's switch has the views) it's the header's ⋮,
 * with only what's shown.
 */
@Composable
private fun ViewMenu(
    range: CalendarRange,
    layersOf: @Composable () -> ScreenState<CalendarLayersModel>,
    onShow: (LayerChanges) -> Unit,
    onLayers: () -> Unit,
    onPick: ((CalendarRange) -> Unit)?,
) {
    val button = viewMenuButton(range, layersOf, onShow, onLayers, onPick)
    Box {
        IconButton(
            onClick = button.onClick,
            modifier = Modifier.testTag(button.tag).semantics { contentDescription = button.label },
        ) {
            button.icon(LocalColors.current.foreground)
        }
        button.menu?.invoke()
    }
}

/** [ViewMenu]'s button and menu, for a header that draws its buttons itself; [plan]: Plan is in the menu, where the header has no button for it. */
@Composable
private fun viewMenuButton(
    range: CalendarRange,
    layersOf: @Composable () -> ScreenState<CalendarLayersModel>,
    onShow: (LayerChanges) -> Unit,
    onLayers: () -> Unit,
    onPick: ((CalendarRange) -> Unit)?,
    plan: PlanUi? = null,
): HeadButton {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    // Show completed or declined tapped before the layers were read: sent once they are, each
    // turned from what the layers then say (the menu drew them loading, not on or off); dropped
    // when the layers can't be read.
    var pending by remember { mutableStateOf(emptySet<String>()) }
    // The layers are read while the menu is open (or a tap waits for them).
    val layers = if (open || pending.isNotEmpty()) layersOf() else null
    val shows = (layers as? ScreenState.Ready)?.model
    val toggle = { key: String, on: Boolean ->
        onShow(if (on) LayerChanges(emptyList(), listOf(key)) else LayerChanges(listOf(key), emptyList()))
    }
    LaunchedEffect(layers, pending) {
        if (pending.isEmpty()) return@LaunchedEffect
        when (layers) {
            is ScreenState.Ready -> for (key in pending) toggle(key, if (key == "completed") layers.model.completed else layers.model.declined)
            ScreenState.Missing, ScreenState.Failed -> Unit
            else -> return@LaunchedEffect
        }
        pending = emptySet()
    }
    val label = stringResource(if (onPick != null) R.string.calendar_view_menu else R.string.more)
    return HeadButton(label, "calendar-view", { open = true }, menu = {
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = c.popover) {
            if (onPick != null) for (r in CalendarRange.entries) {
                DropdownMenuItem(
                    text = { Txt(stringResource(r.label), Type.row, c.foreground) },
                    onClick = {
                        open = false
                        if (r != range) onPick(r)
                    },
                    trailingIcon = if (r == range) {
                        { Ico(LucidePaths.Check, c.foreground, 16.dp) }
                    } else {
                        null
                    },
                    modifier = Modifier.testTag("calendar-view-${r.tag}").semantics { selected = r == range },
                )
            }
            if (onPick != null) HorizontalDivider(color = c.border)
            // @feature:calendar.plan-mode
            if (plan != null) {
                DropdownMenuItem(
                    text = { Txt(stringResource(R.string.calendar_plan), Type.row, c.foreground) },
                    onClick = {
                        open = false
                        plan.state.on = !plan.state.on
                    },
                    trailingIcon = if (plan.state.on) {
                        { Ico(LucidePaths.Check, c.foreground, 16.dp) }
                    } else {
                        null
                    },
                    modifier = Modifier.testTag("calendar-plan").semantics { toggleableState = ToggleableState(plan.state.on) },
                )
            }
            if (open) {
                // @feature:calendar.layers
                for ((key, label, on) in listOf(
                    Triple("completed", R.string.calendar_show_completed, shows?.completed),
                    Triple("declined", R.string.calendar_show_declined, shows?.declined),
                )) {
                    DropdownMenuItem(
                        text = { Txt(stringResource(label), Type.row, c.foreground, maxLines = atLarge()) },
                        onClick = {
                            open = false
                            if (on == null) pending = pending + key else toggle(key, on)
                        },
                        // Not read yet: loading, neither on nor off.
                        trailingIcon = when (on) {
                            true -> {
                                { Ico(LucidePaths.Check, c.foreground, 16.dp) }
                            }
                            null -> {
                                {
                                    CircularProgressIndicator(
                                        Modifier.size(16.dp).testTag("calendar-show-$key-loading"),
                                        color = c.mutedForeground,
                                        strokeWidth = 2.dp,
                                    )
                                }
                            }
                            false -> null
                        },
                        modifier = Modifier.testTag("calendar-show-$key").semantics { if (on != null) toggleableState = ToggleableState(on) },
                    )
                }
            }
            DropdownMenuItem(
                text = { Txt(stringResource(R.string.calendar_layers), Type.row, c.foreground) },
                onClick = {
                    open = false
                    onLayers()
                },
                modifier = Modifier.testTag("calendar-layers"),
            )
        }
    }) { ink -> Ico(if (onPick != null) LucidePaths.CalendarRange else LucidePaths.EllipsisVertical, ink, 20.dp) }
}

/** What the nav bar covers at the bottom (the web's 5.25 rem over the safe area). */
@Composable
private fun barRoom(): Dp = 84.dp + barGrown()

/** The month's name in the app's language, first letter upper case, without its year (the web's phone title). */
@Composable
private fun monthName(month: String): String {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    return YearMonth.parse(month).month.getDisplayName(java.time.format.TextStyle.FULL_STANDALONE, locale)
        .replaceFirstChar { it.titlecase(locale) }
}

/** [count] days from [from], as the locale writes a span of them ("5 – 11 Jan"). */
@Composable
private fun daysName(from: String, count: Int): String {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    return remember(from, count, locale) {
        val start = java.time.LocalDate.parse(from)
        val ms = { d: java.time.LocalDate -> d.toEpochDay() * 86_400_000L }
        android.icu.text.DateIntervalFormat.getInstance("dMMM", locale)
            .apply { timeZone = android.icu.util.TimeZone.GMT_ZONE }
            .format(android.icu.util.DateInterval(ms(start), ms(start.plusDays(count - 1L))))
    }
}

/** Lucide's calendar with today's date in it (the web's TodayIcon). */
@Composable
private fun TodayIcon(day: String, color: Color) {
    // The date is part of the 24 dp icon: as large whatever the font scale, or it spills out of it.
    val style = with(LocalDensity.current) {
        Type.todayIcon.let { it.copy(fontSize = it.fontSize.value.dp.toSp(), lineHeight = it.lineHeight.value.dp.toSp()) }
    }
    Box(Modifier.size(24.dp)) {
        Ico(LucidePaths.CalendarDays.take(4), color, 24.dp)
        Txt(day, style, color, Modifier.align(Alignment.TopCenter).offset(y = 9.8.dp), align = TextAlign.Center)
    }
}

/**
 * A week's day number row (1.375 rem) and a chip's line (1 rem: 15 px and a 1 px gap), in sp as
 * the web's are in rem: larger text makes them taller (fewer lines fit a day), so no title is cut.
 */
private val DAY_HEAD: Dp @Composable get() = with(LocalDensity.current) { 22.sp.toDp() }
private val LINE: Dp @Composable get() = CHIP + 1.dp
private val CHIP: Dp @Composable get() = with(LocalDensity.current) { 15.sp.toDp() }

/**
 * The month (the web's `phoneMonth`): weekday names, then its weeks, all as tall as each other.
 * A week fits as many chip lines as its height has room for; its bars take the first lines, and a
 * day shows what's left of its items in order, "+n" for the rest. Only the fitting is done here:
 * which items, in which order and colour, are the core's.
 */
// @feature:calendar.views
@Composable
private fun MonthGrid(model: CalendarModel, onDay: (String) -> Unit, onAdd: (CalendarSpot) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val line = c.border.copy(alpha = c.border.alpha * 0.8f)
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    // @feature:calendar.drag-move
    // A task's chip held and dragged to another day goes there, its time kept (the web's month
    // `grab`); the day under the finger is lit.
    val move = LocalMoveToDay.current
    val lift = remember { Lift() }
    val weeksAt = remember { arrayOfNulls<LayoutCoordinates>(1) }
    var target by remember { mutableStateOf<String?>(null) }
    val weeks by rememberUpdatedState(model.weeks)
    fun dayAt(finger: Offset): String? {
        val box = lift.at ?: return null
        val at = weeksAt[0] ?: return null
        val p = at.localPositionOf(box, finger)
        // Outside the weeks (the weekday names, past an edge): no day, and a drop there moves nothing.
        if (p.x < 0f || p.y < 0f || p.x >= at.size.width || p.y >= at.size.height) return null
        val row = (p.y / at.size.height * weeks.size).toInt()
        val col = (p.x / at.size.width * 7).toInt()
        return weeks.getOrNull(row)?.days?.getOrNull(col)?.date
    }
    // @feature:tasks.add-drag-plus
    // + dragged from the bar: the day under the finger, where a new task's chip shows.
    var plusDay by remember { mutableStateOf<String?>(null) }
    val dayUnder by rememberUpdatedState<(Offset) -> String?> { dayAt(it) }
    val slots = remember {
        object : PlusSlots {
            override fun aim(finger: Offset): CalendarSpot? {
                val box = lift.at?.takeIf { it.isAttached } ?: return null
                plusDay = dayUnder(box.localPositionOf(box.findRootCoordinates(), finger))
                return plusDay?.let { CalendarSpot(it, null) }
            }

            override fun clear() {
                plusDay = null
            }
        }
    }
    PlusOnto(slots)
    val newTask = stringResource(R.string.new_task)
    val resources = LocalContext.current.resources
    val drag = MonthDrag(
        lift,
        // (Only while a chip is held: a drag cancelled leaves its last day behind.)
        plusDay ?: target?.takeIf { lift.item != null },
        ghost = lift.item?.title ?: newTask,
        add = { onAdd(CalendarSpot(it, null)) },
        addLabel = newTask,
        said = { day, bars -> monthDaySays(resources, day, bars) },
        locale = locale,
        aim = { target = dayAt(it) },
        drop = { item, finger ->
            target = null
            val day = dayAt(finger)
            // Let go on the day it's already on: nothing to move (the web's `moved` check).
            val home = weeks.any { w -> w.days.any { it.date == day && it.items.any { i -> i.key == item.key } } }
            if (day != null && !home && item.taskId != null) move(item.taskId, day)
        },
    )
    Box(modifier.fillMaxSize().onPlaced { lift.at = it }) {
        MonthWeeks(model, onDay, line, locale, drag, Modifier.onPlacedWeeks(weeksAt))
        LiftOverlay(lift)
    }
}

/** What the month's chips do when held and dragged; [target], the day under the finger, shows [ghost]. [add]: a new task on a day, TalkBack's way. */
private class MonthDrag(
    val lift: Lift,
    val target: String?,
    val ghost: String,
    val add: (String) -> Unit,
    val addLabel: String,
    /** A day in words for TalkBack, with the bars over it ([monthDaySays]). */
    val said: (MonthDay, List<MonthBar>) -> String,
    val locale: Locale,
    val aim: (Offset) -> Unit,
    val drop: (MonthItem, Offset) -> Unit,
)

/** "Tuesday, 15 December, Today, Conference, Call mom, +2": a month's day with all that's on it, also what has no room. */
internal fun monthDaySays(r: Resources, day: MonthDay, bars: List<MonthBar>): String {
    val locale = r.configuration.locales[0]
    val date = LocalDate.parse(day.date).format(dateFormat(locale, "EEEEdMMMM"))
    val untitled = r.getString(R.string.untitled)
    val items = day.items.map { item ->
        val what = when {
            item.kind == ItemKind.Deadline -> R.string.deadline
            item.kind == ItemKind.Ghost -> R.string.calendar_repeats
            item.kind == ItemKind.Task && item.done -> R.string.habit_state_done
            else -> null
        }
        item.title.ifEmpty { untitled } + what?.let { " (${r.getString(it)})" }.orEmpty()
    }
    return buildList {
        add(date)
        if (day.today) add(r.getString(R.string.today))
        bars.mapTo(this) { it.title.ifEmpty { untitled } }
        addAll(items)
        if (day.more > 0) add("+${day.more}")
    }.joinToString(", ")
}

private fun Modifier.onPlacedWeeks(at: Array<LayoutCoordinates?>) = onPlaced { at[0] = it }

@Composable
private fun MonthWeeks(model: CalendarModel, onDay: (String) -> Unit, line: Color, locale: Locale, drag: MonthDrag, weeks: Modifier) {
    val c = LocalColors.current
    Column(Modifier.fillMaxSize().testTag("calendar-month")) {
        Row(Modifier.fillMaxWidth()) {
            for (d in model.weekdays) {
                // Two letters, as the web has them.
                val name = DayOfWeek.of(if (d == 0) 7 else d).getDisplayName(java.time.format.TextStyle.SHORT, locale).take(2)
                Txt(name, Type.micro, c.mutedForeground, Modifier.weight(1f).padding(vertical = 4.dp), align = TextAlign.Center)
            }
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().then(weeks).drawBehind { drawLine(line, Offset.Zero, Offset(size.width, 0f), 1.dp.toPx()) },
        ) {
            for (week in model.weeks) Week(week, line, onDay, drag, Modifier.weight(1f))
        }
    }
}

@Composable
private fun Week(week: MonthWeek, line: Color, onDay: (String) -> Unit, drag: MonthDrag, modifier: Modifier) {
    BoxWithConstraints(
        modifier.fillMaxWidth().drawBehind {
            val y = size.height - 0.5.dp.toPx()
            drawLine(line, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        }.testTag("calendar-month-week"),
    ) {
        // As many lines as the row has room for under the day's number (the last one "+n" when more don't fit).
        val fit = maxOf(2, floor((maxHeight - DAY_HEAD - 2.dp) / LINE).toInt())
        val lines = minOf(fit - 1, week.bars.maxOfOrNull { it.line + 1 } ?: 0)
        val col = maxWidth / 7
        Row(Modifier.fillMaxSize()) {
            week.days.forEachIndexed { i, day ->
                // TalkBack: its date and all that's on it (its number and the bars are drawn over it).
                val said = remember(day, week.bars, drag.locale) { drag.said(day, week.bars.filter { it.over(i) }) }
                Day(day, i, lines, fit, line, drag, Modifier.weight(1f).fillMaxHeight().clickable(role = Role.Button) { onDay(day.date) }.semantics {
                    contentDescription = said
                    customActions = listOf(CustomAccessibilityAction(drag.addLabel) { drag.add(day.date); true })
                })
            }
        }
        for (bar in week.bars) {
            if (bar.line >= lines) continue
            Bar(
                bar,
                Modifier
                    .offset(x = col * bar.start + 1.dp, y = DAY_HEAD + LINE * bar.line)
                    .width(col * (bar.end - bar.start + 1) - 2.dp)
                    .height(CHIP)
                    // (Its days say it.)
                    .semantics(mergeDescendants = true) { hideFromAccessibility() },
            )
        }
        week.days.forEachIndexed { i, day -> DayNumber(day, Modifier.offset(x = col * i).width(col).semantics(mergeDescendants = true) { hideFromAccessibility() }) }
    }
}

@Composable
private fun Day(day: MonthDay, column: Int, lines: Int, fit: Int, line: Color, drag: MonthDrag, modifier: Modifier) {
    val c = LocalColors.current
    // Its items start under the bars over this day, not under the week's lowest.
    val own = minOf(lines, (day.barLines.maxOrNull() ?: -1) + 1)
    val hiddenBars = day.barLines.count { it >= lines }
    val room = maxOf(0, fit - own)
    // `more`: what the core left out of a crowded day (zQK6zDIE).
    val total = day.items.size + day.more
    val shown = minOf(day.items.size, if (total > room) maxOf(0, room - 1) else room)
    val more = total - shown + hiddenBars
    Column(
        modifier
            .then(
                when {
                    drag.target == day.date -> Modifier.background(c.accent)
                    day.inMonth -> Modifier
                    else -> Modifier.background(c.muted.copy(alpha = c.muted.alpha * 0.4f))
                },
            )
            .drawBehind { if (column > 0) drawLine(line, Offset(0.5.dp.toPx(), 0f), Offset(0.5.dp.toPx(), size.height), 1.dp.toPx()) }
            .padding(start = 1.dp, end = 1.dp, top = DAY_HEAD + LINE * own)
            .testTag("calendar-month-day"),
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        for (item in day.items.take(shown)) {
            // Keyed: a chip held keeps its gesture when the day's chips change under it.
            key(item.key) {
                Chip(item, if (item.kind == ItemKind.Task && item.taskId != null) Modifier.lifts(item, drag.lift, drag.aim, drag.drop) else Modifier)
            }
        }
        if (drag.target == day.date) DropChip(drag.ghost, Modifier.height(CHIP))
        if (more > 0) Txt("+$more", Type.chip.copy(lineHeight = 10.sp), c.mutedForeground, Modifier.padding(horizontal = 2.dp))
    }
}

@Composable
private fun DayNumber(day: MonthDay, modifier: Modifier) {
    val c = LocalColors.current
    Box(modifier.padding(top = 2.dp), contentAlignment = Alignment.TopCenter) {
        // In sp, as the row it's in (DAY_HEAD): larger text makes the circle larger, never cut.
        Box(
            Modifier.size(with(LocalDensity.current) { 20.sp.toDp() }).then(if (day.today) Modifier.background(c.today, CircleShape) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            val ink = when {
                day.today -> c.background
                !day.inMonth -> c.subtleForeground
                else -> c.foreground
            }
            Txt(day.day.toString(), Type.microNumber, ink)
        }
    }
}

/**
 * How a chip or bar is drawn: the web's `eventTint`, `taskTint`, a deadline's and a repeat's;
 * [icon] before the title (a deadline's hourglass, a repeat's arrows, as the web's untimed chips),
 * and [said], what TalkBack says for it (the web's `deadline` and `calendar_repeats`).
 */
internal data class Look(
    val fill: Color,
    val ink: Color,
    val style: TextStyle,
    val ring: Color? = null,
    val dashed: Color? = null,
    val icon: List<String>? = null,
    val said: Int? = null,
)

internal fun eventLook(c: EnsydoColors, color: String?, free: Boolean): Look {
    // A calendar's colour this app doesn't know is blue, as on the web.
    val tone = c.tone(color) ?: c.tone("blue")!!
    return if (free) {
        Look(tone.fill.copy(alpha = if (c.dark) 0.10f else 0.08f), tone.chip, Type.chip, ring = tone.fill.copy(alpha = 0.4f))
    } else {
        Look(tone.solid, tone.onSolid, Type.chip)
    }
}

internal fun taskLook(c: EnsydoColors, color: String?): Look =
    c.tone(color)?.let { Look(it.solid, it.onSolid, Type.chip) } ?: Look(c.neutralSolid, Color.White, Type.chip)

internal fun lookOf(c: EnsydoColors, item: MonthItem): Look = when (item.kind) {
    ItemKind.Event -> eventLook(c, item.color, item.free)
    ItemKind.Task -> taskLook(c, item.color)
    ItemKind.Deadline -> Look(Color.Transparent, if (item.due) c.today else c.mutedForeground, Type.chipMedium, icon = LucidePaths.Hourglass, said = R.string.deadline)
    ItemKind.Ghost -> Look(Color.Transparent, c.mutedForeground, Type.chip.copy(lineHeight = 13.sp), dashed = c.border, icon = LucidePaths.Repeat, said = R.string.calendar_repeats)
}

@Composable
private fun Chip(item: MonthItem, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val look = lookOf(c, item)
    Pill(
        item.title.ifEmpty { stringResource(R.string.untitled) },
        look,
        item.done,
        RoundedCornerShape(2.dp),
        modifier.fillMaxWidth().height(CHIP).testTag("calendar-month-item"),
        // (Its day says it, monthDaySays.)
        said = null,
    )
}

@Composable
internal fun Bar(bar: MonthBar, modifier: Modifier) {
    val c = LocalColors.current
    val look = if (bar.taskId == null) eventLook(c, bar.color, bar.free) else taskLook(c, bar.color)
    val start = if (bar.cutStart) 0.dp else 2.dp
    val end = if (bar.cutEnd) 0.dp else 2.dp
    Pill(
        bar.title.ifEmpty { stringResource(R.string.untitled) },
        look,
        false,
        RoundedCornerShape(topStart = start, bottomStart = start, topEnd = end, bottomEnd = end),
        modifier.testTag("calendar-span"),
    )
}

/** A chip's or bar's box: its fill, ring or dashed outline, and its title cut short. */
@Composable
internal fun Pill(
    title: String,
    look: Look,
    struck: Boolean,
    shape: RoundedCornerShape,
    modifier: Modifier,
    align: Alignment = Alignment.CenterStart,
    inner: PaddingValues = PaddingValues(horizontal = 2.dp),
    /** What its icon says. */
    said: String? = look.said?.let { stringResource(it) },
) {
    val outline = look.ring ?: look.dashed
    Box(
        modifier
            .then(if (struck) Modifier.alpha(0.55f) else Modifier)
            .background(look.fill, shape)
            .then(
                if (outline == null) {
                    Modifier
                } else {
                    Modifier.drawBehind {
                        val w = 1.dp.toPx()
                        val r = 2.dp.toPx()
                        drawRoundRect(
                            outline,
                            topLeft = Offset(w / 2, w / 2),
                            size = size.copy(width = size.width - w, height = size.height - w),
                            cornerRadius = CornerRadius(r, r),
                            style = Stroke(w, pathEffect = if (look.dashed != null) PathEffect.dashPathEffect(floatArrayOf(3 * w, 3 * w)) else null),
                        )
                    }
                },
            )
            .padding(inner),
        contentAlignment = align,
    ) {
        val style = if (struck) look.style.copy(textDecoration = TextDecoration.LineThrough) else look.style
        val icon = look.icon
        if (icon == null) {
            Txt(title, style, look.ink)
        } else {
            // The icon as tall as the text's letters: it follows the font scale, as the chip does.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Ico(
                    icon,
                    look.ink,
                    with(LocalDensity.current) { look.style.fontSize.toDp() },
                    modifier = Modifier.testTag("calendar-item-icon"),
                    description = said,
                )
                Txt(title, style, look.ink)
            }
        }
    }
}

/** A December with bars, deadlines, repeats, events and a crowded day, for previews. */
internal val sampleMonth: CalendarModel by lazy {
    val day = { date: String, items: String, lines: String ->
        """{"date":"$date","day":${date.takeLast(2).toInt()},"inMonth":${date.startsWith("2026-12")},"today":${date == "2026-12-15"},"barLines":[$lines],"items":[$items]}"""
    }
    val item = { key: String, kind: String, title: String, color: String?, done: Boolean, due: Boolean ->
        """{"key":"$key","kind":"$kind","taskId":"$key","title":"$title","color":${color?.let { "\"$it\"" }},"free":false,"done":$done,"due":$due}"""
    }
    val dates = (0 until 35).map { java.time.LocalDate.of(2026, 11, 30).plusDays(it.toLong()).toString() }
    val items = mapOf(
        "2026-12-01" to item("water", "task", "Water the plants", "green", false, false) + "," + item("rent", "task", "Pay rent", "green", true, false),
        "2026-12-08" to item("rep", "ghost", "Water the plants", "green", false, false),
        "2026-12-11" to item("dl", "deadline", "Quarterly report", "blue", false, true),
        "2026-12-15" to listOf(
            item("pr", "task", "Review PR", "blue", false, false),
            item("mom", "task", "Call mom", null, false, false),
            item("sync", "event", "Team sync", "violet", false, false),
            item("lunch", "event", "Lunch with Sam", "violet", false, false),
        ).joinToString(","),
    )
    val weeks = dates.chunked(7).mapIndexed { w, days ->
        val bars = if (w == 0) """[{"key":"conf","start":2,"end":3,"line":0,"cutStart":false,"cutEnd":false,"taskId":"conf","title":"Conference","color":"blue","free":false}]""" else "[]"
        val ds = days.joinToString(",") { d -> day(d, items[d].orEmpty(), if (w == 0 && (d == "2026-12-02" || d == "2026-12-03")) "0" else "") }
        """{"days":[$ds],"bars":$bars}"""
    }
    CalendarModel.parse(
        JSONObject(
            """{"screen":"calendar","month":"2026-12","prev":"2026-11","next":"2027-01","thisMonth":"2026-12","today":"2026-12-15",""" +
                """"nextDayAt":null,"weekdays":[1,2,3,4,5,6,0],"weeks":[${weeks.joinToString(",")}]}""",
        ),
    )
}

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun CalendarPreview() {
    EnsydoTheme {
        CalendarContent(rememberPagerState(initialPage = CENTRE) { PAGES }, monthOf = { ScreenState.Ready(sampleMonth) })
    }
}

/** The pager's middle page (this month), for the screenshot test. */
internal const val CALENDAR_CENTRE = CENTRE
internal const val CALENDAR_PAGES = PAGES

/**
 * What the calendar's keys ask of its pages: L the layers' sheet ([layers] counts up), T the day
 * shown ([days]: each page's days and today, by the pager's key, as the page was drawn).
 */
// @feature:keys.calendar
@Stable
class CalendarAsks {
    var layers by mutableIntStateOf(0)
    val days = HashMap<String, Pair<List<String>, String>>()
}

/** The day T adds a task on (the web's `addOnDay`): today if the page shows it, else its first day. */
internal fun dayToAdd(days: List<String>, today: String): String? = if (today in days) today else days.firstOrNull()

/** The calendar's keys ([KeyAct]'s Cal…): a view the host's switch offers ([switcher]), Plan, a page either way, the layers ([onLayers]), a new task on the day shown ([onAddDay]). */
// @feature:keys.calendar
internal fun calendarKeys(
    switcher: ViewSwitcher?,
    plan: PlanState,
    onRange: (CalendarRange) -> Unit,
    onLayers: () -> Unit = {},
    onAddDay: () -> Unit = {},
    onStep: (Int) -> Unit,
) = object : CalendarKeys {
    fun rangeOf(act: KeyAct) = when (act) {
        KeyAct.CalDay -> CalendarRange.Day
        KeyAct.CalWeek -> CalendarRange.Week
        KeyAct.CalMonth -> CalendarRange.Month
        KeyAct.CalDays -> CalendarRange.ThreeDays
        KeyAct.CalSchedule -> CalendarRange.Schedule
        else -> null
    }

    override fun can(act: KeyAct): Boolean {
        val range = rangeOf(act)
        return if (range != null) switcher == null || range in switcher.views else act in setOf(KeyAct.CalPlan, KeyAct.CalEarlier, KeyAct.CalLater, KeyAct.CalLayers, KeyAct.CalAdd)
    }

    override fun run(act: KeyAct) {
        val range = rangeOf(act)
        when {
            range != null -> onRange(range)
            act == KeyAct.CalPlan -> plan.on = !plan.on
            act == KeyAct.CalEarlier -> onStep(-1)
            act == KeyAct.CalLater -> onStep(1)
            act == KeyAct.CalLayers -> onLayers()
            act == KeyAct.CalAdd -> onAddDay()
        }
    }
}
