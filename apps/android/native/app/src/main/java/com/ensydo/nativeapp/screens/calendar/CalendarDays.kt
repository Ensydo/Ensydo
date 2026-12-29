package com.ensydo.nativeapp.screens.calendar

import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.State
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import com.ensydo.nativeapp.ui.FocusHome
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.LocalPlusHost
import androidx.compose.ui.layout.findRootCoordinates
import com.ensydo.nativeapp.ui.PlusOnto
import com.ensydo.nativeapp.ui.PlusSlots
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Ico
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.produceState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.roundToInt
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.ripple
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.Type
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import com.ensydo.nativeapp.ui.is24Hour
import com.ensydo.nativeapp.ui.timeLabel
import com.ensydo.nativeapp.ui.listMargin
import java.util.Locale
import kotlinx.coroutines.launch

/** An hour of the time grid (the web's phone `HOUR`, 3 rem). */
internal val HOUR = 48.dp
/** The hour labels' gutter. */
private val GUTTER = 46.dp
/** [GUTTER], or wider where larger letters' or longer hours (German's "9 Uhr AM") need it. */
private val LocalGutter = compositionLocalOf { GUTTER }

/** From here on letters are as wide as they're high (Chinese, Japanese, Korean). */
private const val WIDE = '\u2E80'

@Composable
private fun gutterFor(labels: List<String>): Dp {
    val density = LocalDensity.current
    // (Short ones, "9 AM" and "09", fit as they are: nothing to measure.)
    if (density.fontScale <= 1f && labels.all { l -> l.length <= 5 && l.all { it < WIDE } }) return GUTTER
    val measurer = rememberTextMeasurer()
    return remember(labels, density) { with(density) { maxOf(GUTTER, labels.maxOf { measurer.measure(it, Type.micro).size.width }.toDp() + 8.dp) } }
}

/** Half an hour label's height: what puts its middle on the hour's line. */
private val HALF_LABEL: Dp @Composable get() = with(LocalDensity.current) { maxOf(7.dp, 7.sp.toDp()) }
/** Room at the grid's right edge. */
private val EDGE = 4.dp
/** A block's least height in the hour grid: a line of its text, larger letters' too. */
private val CHIP: Dp @Composable get() = with(LocalDensity.current) { maxOf(15.dp, 15.sp.toDp()) }

/** A chip in the all-day area and its line, in sp: larger text makes them taller (see the month's). */
private val ALL_DAY_CHIP: Dp @Composable get() = with(LocalDensity.current) { 15.sp.toDp() }
private val ALL_DAY_LINE: Dp @Composable get() = ALL_DAY_CHIP + 1.dp
/** The most chip lines the all-day area shows before "+n". */
private const val ALL_DAY_LINES = 3

@Composable
private fun locale(): Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()

/** An hour as the locale labels one on its own ("9 AM", "09"), on the clock Settings › General picked ([is24Hour]). */
@Composable
internal fun hourLabel(hour: Int): String {
    val locale = locale()
    val h24 = is24Hour()
    val f = remember(locale, h24) {
        DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, if (h24) "H" else "h"), locale)
    }
    return LocalTime.of(hour, 0).format(f)
}

/** "9:00 AM" or "09:00" as the locale writes times on the picked clock ([timeLabel]), for minutes from midnight. */
@Composable
internal fun clock(minutes: Int): String = timeLabel(String.format(Locale.ROOT, "%02d:%02d", (minutes / 60) % 24, minutes % 60))

@Composable
private fun weekdayName(weekday: Int): String =
    DayOfWeek.of(if (weekday == 0) 7 else weekday).getDisplayName(java.time.format.TextStyle.SHORT, locale())

/**
 * Day and 3 days (the web's phone time grid): each day's name and number, an all-day area with the
 * run's bars and each day's untimed chips, then 24 hours with the timed blocks where the core put
 * them (start, end, column of columns). Only the drawing is done here.
 *
 * A task held and dragged goes where it's let go: a block or an all-day chip to another hour or
 * day, or up into the all-day row (the web's `grab`: Kotlin says where the finger is, the core
 * snaps and writes). An empty hour tapped adds a task there, held and dragged down one that long
 * (`startMaking`); the all-day row tapped, one that day.
 */
// @feature:calendar.views
@Composable
internal fun DaysGrid(
    model: CalendarDaysModel,
    bottom: Dp,
    now: () -> LocalTime,
    modifier: Modifier = Modifier,
    onMove: (String, String, Int?) -> Unit = { _, _, _ -> },
    onResize: (String, Int) -> Unit = { _, _ -> },
    onAdd: (CalendarSpot) -> Unit = {},
) {
    val c = LocalColors.current
    val add by rememberUpdatedState(onAdd)
    // @feature:calendar.plan-mode
    val plan by rememberUpdatedState(LocalPlan.current)
    val free = c.success.copy(alpha = 0.08f) // Green, not grey: grey hours read as blocked.
    val move by rememberUpdatedState(onMove)
    val days by rememberUpdatedState(model.days)
    val haptic = LocalHapticFeedback.current
    val line = c.border.copy(alpha = c.border.alpha * 0.8f)
    val n = model.days.size.coerceAtLeast(1)
    val density = LocalDensity.current
    // The grid opens an hour and a half before now when today is shown (the web's), else at 7:00.
    val opensAt = remember(model.from) {
        if (model.days.any { it.today }) now().let { (it.hour * 60 + it.minute - 90).coerceAtLeast(0) } else 7 * 60
    }
    // @feature:calendar.plan-mode
    // TalkBack: a day's free stretches (drawn, not nodes) as its head's actions: while a task
    // waits, it goes to one's start; else To schedule opens for it.
    val placing = plan?.state?.placing != null
    val stretches = model.days.map { d ->
        val name = "${weekdayName(d.weekday)} ${d.day}"
        val ui = plan?.takeIf { it.showing } ?: return@map emptyList()
        d.plan?.gaps.orEmpty().map { g ->
            val label = if (placing) stringResource(R.string.calendar_place_at, clock(g.start), name)
            else stringResource(R.string.calendar_plan_free, clock(g.start), clock(g.end), name)
            CustomAccessibilityAction(label) {
                if (ui.placeAt(d.date, g.start) != true) ui.openSlot(d.date, g.start)
                true
            }
        }
    }
    // @feature:calendar.pinch-zoom
    val zoom = LocalCalendarZoom.current ?: remember { CalendarZoom() }
    // Read here, so a pinch's frame composes the grid again (its labels, lines, blocks and the now
    // line at the new height). Not deferred to layout and drawing on purpose: a pinch is a short
    // gesture over at most three days' blocks, and the hour labels thin out with the zoom
    // (`step`), which composition decides.
    val hour = zoom.hour
    // (For the gestures, which outlive a zoom.)
    val hourAt = rememberUpdatedState(hour)
    // Zoomed far out, every second or third hour has its line and label (the web's `hourStep`).
    val step = if (hour < 18.dp) 3 else if (hour < 30.dp) 2 else 1
    val scroll = rememberScrollState(with(density) { (hour * (opensAt / 60f) - 10.dp).roundToPx().coerceAtLeast(0) })
    val geo = remember { DaysGeo() }
    val lift = remember { Lift() }
    LiftSettles(lift, model)
    val hourPx = with(density) { hour.toPx() }
    // Where a drag would land, for its ghost; a new task being dragged out.
    var aim by remember { mutableStateOf<Aim?>(null) }
    var making by remember { mutableStateOf<Making?>(null) }
    // A new task's finger, in minutes (not state: only the quarter hour it's in is drawn).
    val makingEnd = remember { floatArrayOf(0f) }
    // The finger, in the overlay box's coordinates, as a day and a minute (less [grab] minutes:
    // where the held item's top goes), or a day's all-day row when it's above the hours. Null
    // outside both (the day names, the gutter, past an edge): a drop there moves nothing.
    fun aimAt(finger: Offset, grab: Float): Aim? {
        val box = lift.at ?: return null
        val hours = geo.hours ?: return null
        val view = geo.view ?: return null
        val p = hours.localPositionOf(box, finger)
        if (p.x < 0f || p.x >= hours.size.width) return null
        val day = (p.x / hours.size.width * n).toInt().coerceIn(0, days.size - 1)
        val v = view.localPositionOf(box, finger)
        if (v.y >= view.size.height) return null
        if (v.y < 0f) {
            val row = geo.allDay ?: return null
            return if (row.localPositionOf(box, finger).y < 0f) null else Aim(day, null)
        }
        return Aim(day, (p.y / hourPx * 60 - grab).roundToInt())
    }
    // @feature:tasks.add-drag-plus
    // + dragged from the bar: the quarter hour or all-day row under the finger, where its ghost shows.
    val plusHost = LocalPlusHost.current
    // Read only by what shows it, so a new quarter hour (at an edge, nearly each frame) doesn't
    // compose the days and their blocks again.
    val plusAt = remember { mutableStateOf<Aim?>(null) }
    val plusAllDay by remember { derivedStateOf { plusAt.value?.takeIf { it.minute == null }?.day } }
    val plusAim by rememberUpdatedState<(Offset) -> Aim?> { aimAt(it, 0f) }
    val slots = remember(plusHost) {
        object : PlusSlots {
            override fun aim(finger: Offset): CalendarSpot? {
                val box = lift.at?.takeIf { it.isAttached } ?: return null
                geo.view?.let { plusHost?.plus?.top = it.boundsInRoot().top }
                val to = plusAim(box.localPositionOf(box.findRootCoordinates(), finger))?.takeIf { it.day in days.indices }
                plusAt.value = to?.drawn()
                return plusAt.value?.let { CalendarSpot(days[it.day].date, it.minute, quarter = it.minute != null) }
            }

            override fun clear() {
                plusAt.value = null
            }
        }
    }
    PlusOnto(slots, scroll) { plusAt.value?.minute != null }
    val newTask = stringResource(R.string.new_task)
    // (For TalkBack's actions, said only when asked for.)
    val resources = LocalContext.current.resources
    val dayNames = model.days.map { "${weekdayName(it.weekday)} ${it.day}" }
    val hourLabels = List(24) { hourLabel(it) }
    val gutter = gutterFor(hourLabels)
    val halfLabel = HALF_LABEL
    CompositionLocalProvider(LocalHour provides hour, LocalGutter provides gutter) { Box(modifier.fillMaxSize().onPlaced { lift.at = it }) {
        // @feature:keys.calendar
        // From the all-day row too, which else turns the day with these keys (J, K and the arrows do).
        val paging = rememberCoroutineScope()
        Column(Modifier.fillMaxSize().onPreviewKeyEvent { e ->
            val by = if (e.key == Key.PageDown) 0.85f else if (e.key == Key.PageUp) -0.85f else return@onPreviewKeyEvent false
            if (e.type == KeyEventType.KeyDown) paging.launch { scroll.scrollBy(by * scroll.viewportSize) }
            true
        }.testTag("calendar-days")) {
            Row(Modifier.fillMaxWidth().padding(start = gutter, end = EDGE)) {
                model.days.forEachIndexed { i, day -> DayHead(day, model.routines, Modifier.weight(1f), stretches[i]) }
            }
            AllDay(
                model,
                lift,
                geo,
                // (Only while something is held: a drag cancelled leaves its last aim behind.)
                target = plusAllDay ?: aim?.takeIf { it.minute == null && (lift.held != null || geo.held != null) }?.day,
                ghost = lift.held?.title ?: geo.held ?: newTask,
                onTap = { add(CalendarSpot(it, null)) },
                onAim = { aim = aimAt(it, 0f)?.drawn() },
                onDrop = { item, finger ->
                    aim = null
                    val to = aimAt(finger, 0f)
                    // Let go on the all-day row of the day it's on: nothing to move.
                    val home = to != null && to.minute == null && days[to.day].untimed.any { it.key == item.key }
                    val moves = to != null && !home && item.taskId != null
                    if (moves) move(item.taskId, days[to.day].date, to.minute)
                    // Its copy lies on the hours until the core has it there, and scrolls with them.
                    if (moves && to.minute != null) {
                        val at = scroll.value
                        val view = geo.view
                        val y = lift.at?.let { view?.localPositionOf(it, finger)?.y }
                        lift.along = { (at - scroll.value).toFloat().takeIf { by -> view == null || y == null || y + by in 0f..view.size.height.toFloat() } }
                    }
                    moves
                },
                onMove = onMove,
            )
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().onPlaced { geo.view = it }) {
                val col = (maxWidth - gutter - EDGE) / n
                // All 24 hours on screen at the least (the web's `minHour`).
                val least = ((maxHeight - bottom) / 24).value
                SideEffect { zoom.min = least }
                val anchor = remember { PinchAnchor() }
                // TalkBack zooms from an hour's label (a node it can focus; the scroller isn't one).
                val zooming = zoomActions(zoom, scroll, anchor)
                // Each hour label's actions, its zoom and a new task at it on each day: made once
                // for these days, labels and zoom, not on each composition of the grid (looking up
                // the strings again and handing every label new semantics to work out).
                val hourActions = remember(zooming, model.days, dayNames, hourLabels, resources) {
                    hourLabels.mapIndexed { h, label ->
                        zooming + model.days.mapIndexed { i, day ->
                            CustomAccessibilityAction(resources.getString(R.string.calendar_add_at, label, dayNames[i])) {
                                add(CalendarSpot(day.date, h * 60))
                                true
                            }
                        }
                    }
                }
                Box(Modifier.fillMaxWidth().pinchHours(zoom, scroll, anchor).verticalScroll(scroll).padding(bottom = bottom)) {
                    Box(Modifier.fillMaxWidth().height(hour * 24)) {
                        for (h in step until 24 step step) {
                            Txt(
                                hourLabels[h],
                                Type.micro,
                                c.mutedForeground,
                                Modifier.width(gutter - 6.dp).offset(y = hour * h - halfLabel).graphicsLayer {
                                    // (Where +'s time stands, beside it, the hour's own would touch it.)
                                    alpha = if (plusAt.value?.minute?.let { hour * (abs(it - h * 60) / 60f) < halfLabel * 2 } == true) 0f else 1f
                                }.semantics {
                                    // A new task at this hour, TalkBack's way to drop + here.
                                    customActions = hourActions[h]
                                }.testTag("calendar-hour-label"),
                                align = TextAlign.End,
                            )
                        }
                        PlusTime(plusAt)
                        Box(
                            Modifier.padding(start = gutter, end = EDGE).fillMaxSize()
                                .onPlaced { geo.hours = it }
                                // @feature:calendar.add-task
                                // An empty hour tapped: a new task at the half hour under the finger
                                // (the core picks it from the minute); a block's own tap stops it.
                                .pointerInput(model.days) {
                                    detectTapGestures { at ->
                                        val i = (at.x / size.width * n).toInt()
                                        if (i in model.days.indices) {
                                            val minute = (at.y / hourAt.value.toPx() * 60).toInt()
                                            // Plan mode: a task waiting goes to the half hour tapped.
                                            if (plan?.placeAt(model.days[i].date, halfHourOf(minute)) != true) {
                                                add(CalendarSpot(model.days[i].date, minute))
                                            }
                                        }
                                    }
                                }
                                // Held and dragged down: a new task that long (let go where it was
                                // held: the tap's, a task with no length).
                                .pointerInput(model.days) {
                                    detectDragGesturesAfterLongPress(
                                        onDragStart = { at ->
                                            val i = (at.x / size.width * n).toInt().coerceIn(0, model.days.size - 1)
                                            val m = at.y / hourAt.value.toPx() * 60
                                            makingEnd[0] = m
                                            making = Making(i, m, shown(m.roundToInt()), moved = false)
                                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                        },
                                        onDragEnd = {
                                            val mk = making
                                            making = null
                                            if (mk != null && mk.moved) {
                                                add(CalendarSpot(model.days[mk.day].date, mk.start.toInt(), makingEnd[0].roundToInt()))
                                            }
                                        },
                                        onDragCancel = { making = null },
                                    ) { change, by ->
                                        change.consume()
                                        makingEnd[0] += by.y / hourAt.value.toPx() * 60
                                        // (Equal: no new frame for a move within the quarter hour.)
                                        making = making?.copy(end = shown(makingEnd[0].roundToInt()), moved = true)
                                    }
                                }
                                .testTag("calendar-hours")
                                .drawBehind {
                                    val w = 1.dp.toPx()
                                    for (h in step until 24 step step) {
                                        val y = hour.toPx() * h
                                        drawLine(line, Offset(0f, y), Offset(size.width, y), w)
                                    }
                                    for (i in 0 until n) {
                                        val x = col.toPx() * i + w / 2
                                        drawLine(line, Offset(x, 0f), Offset(x, size.height), w)
                                    }
                                    // Plan mode: each day's free stretches.
                                    if (plan?.showing == true) {
                                        model.days.forEachIndexed { i, day ->
                                            day.plan?.let { freeStretches(it.gaps, col.toPx() * i, col.toPx(), hour.toPx(), free) }
                                        }
                                    }
                                },
                        ) {
                            // Now: under the blocks, so an event at this minute isn't struck through;
                            // its dot at the column's edge stays in sight (the web's).
                            val today = model.days.indexOfFirst { it.today }
                            if (today >= 0) key(model.days[today].date) { NowLine(now, Modifier.offset(x = col * today).width(col)) }
                            model.days.forEachIndexed { i, day ->
                                for (b in day.blocks) {
                                    val id = b.item.taskId?.takeIf { b.item.kind == ItemKind.Task }
                                    val chip = CHIP
                                    // The finger where it's let go: a day and minutes, or the all-day row; the core snaps them.
                                    val held = id?.let {
                                        Held(
                                            aim = { finger, grab ->
                                                // A block shows its own place on the hours: only the all-day row is lit.
                                                aimAt(finger, grab).let { a ->
                                                    aim = a?.takeIf { it.minute == null }
                                                    geo.held = if (a?.minute == null) b.item.title else null
                                                }
                                            },
                                            drop = { finger, grab ->
                                                aim = null
                                                geo.held = null
                                                aimAt(finger, grab)?.let { to -> onMove(it, model.days[to.day].date, to.minute) }
                                            },
                                            // From the edge as drawn: a short block or a point is CHIP tall.
                                            stretch = { dy ->
                                                val drawn = maxOf(if (b.point) 0f else (b.end - b.start).toFloat(), chip / hour * 60)
                                                onResize(it, (b.start + drawn + dy / hourPx * 60).roundToInt())
                                            },
                                            cancel = {
                                                aim = null
                                                geo.held = null
                                            },
                                        )
                                    }
                                    key(b.item.key) { Block(b, Modifier.offset(x = col * i).width(col), held, lift, blockMoves(b, day.date, onMove, onResize)) }
                                }
                            }
                            // An all-day chip over the hours: where its top would go.
                            val over = aim?.takeIf { lift.held != null }?.minute
                            if (over != null && aim != null) {
                                Ghost(
                                    lift.held?.title.orEmpty(),
                                    clock(over),
                                    Modifier.offset(x = col * aim!!.day, y = hour * (over / 60f)).width(col).height(CHIP),
                                )
                            }
                            PlusGhost(plusAt, col)
                            making?.let { mk ->
                                val start = newShown(mk.start)
                                val end = if (mk.moved) maxOf(start + 15, mk.end + 15).coerceAtMost(24 * 60) else start + 30
                                Ghost(
                                    "",
                                    "${clock(start)}–${clock(end)}",
                                    Modifier.offset(x = col * mk.day, y = hour * (start / 60f)).width(col).height(hour * ((end - start) / 60f)),
                                )
                            }
                        }
                    }
                }
            }
        }
        LiftOverlay(lift)
    } }
}

/** Where the hours and their window are, for a drag's finger (set once placed, never state). */
private class DaysGeo {
    var hours: LayoutCoordinates? = null
    var view: LayoutCoordinates? = null
    var allDay: LayoutCoordinates? = null

    /** A block's title while it's dragged over the all-day row, for its ghost there. */
    var held: String? by mutableStateOf(null)
}

/** Where a drag would land: day [day] of the run, at [minute] (unsnapped), or its all-day row (null). */
private data class Aim(val day: Int, val minute: Int?) {
    /** At the quarter hour it'd go, to draw it (a move within one is no new frame). */
    fun drawn() = copy(minute = minute?.let(::shown))
}

/** A new task dragged out on day [day], from [start] minutes (unsnapped) to the quarter hour [end] is. */
private data class Making(val day: Int, val start: Float, val end: Int, val moved: Boolean)

/** A minute as the core snaps a drop (`calendar::snapped`), only to draw where it'll go. */
internal fun shown(minute: Int): Int = (Math.round(minute / 15f) * 15).coerceIn(0, 24 * 60 - 15)

/** A new task's start as the core picks it (`calendar::new_at`), only to draw it. */
private fun newShown(minute: Float): Int = ((minute / 30).toInt() * 30).coerceIn(0, 24 * 60 - 30)

/** Where + would add on the hours. */
// @feature:tasks.add-drag-plus
@Composable
private fun PlusGhost(at: State<Aim?>, col: Dp) {
    val aim = at.value ?: return
    val start = aim.minute ?: return
    val hour = LocalHour.current
    Ghost(
        stringResource(R.string.new_task),
        clock(start),
        Modifier.offset(x = col * aim.day, y = hour * (start / 60f)).width(col).height(hour / 2),
    )
}

/** Its time beside the hours too: + covers much of the ghost. */
@Composable
private fun PlusTime(at: State<Aim?>) {
    val start = at.value?.minute ?: return
    val c = LocalColors.current
    Txt(
        // (No AM or PM: the gutter has no room, and the hours above and below say it.)
        clock(start).filter { it.isDigit() || !it.isLetter() && !it.isWhitespace() }.trim('.'),
        Type.micro,
        c.foreground,
        Modifier.width(LocalGutter.current - 6.dp).offset(y = LocalHour.current * (start / 60f) - HALF_LABEL).background(c.background).testTag("calendar-plus-time"),
        align = TextAlign.End,
    )
}

/** Where something dragged on the hours would go: its time and title (the web's drop preview and new task's outline). */
@Composable
private fun Ghost(title: String, time: String, modifier: Modifier) {
    val c = LocalColors.current
    Box(
        modifier
            .padding(horizontal = 1.dp)
            .background(c.selection, RoundedCornerShape(3.dp))
            .border(2.dp, c.state, RoundedCornerShape(3.dp))
            .padding(horizontal = 4.dp, vertical = 1.dp)
            .testTag("calendar-drop-ghost"),
    ) {
        Txt(if (title.isEmpty()) time else "$time · $title", Type.chipMedium, c.foreground)
    }
}

/**
 * The time of day now as a line across today's column, moved on each minute. Past midnight the
 * column is yesterday's until the core's next days come (its `tick`), so the line goes then.
 */
// @feature:calendar.views
@Composable
private fun NowLine(now: () -> LocalTime, modifier: Modifier) {
    val hour = LocalHour.current
    val c = LocalColors.current
    val minute by produceState<Int?>(now().let { it.hour * 60 + it.minute }, now) {
        while (true) {
            delay(60_000L - System.currentTimeMillis() % 60_000L)
            val next = now().let { it.hour * 60 + it.minute }
            if (next < (value ?: 0)) {
                value = null
                return@produceState
            }
            value = next
        }
    }
    val at = minute ?: return
    Box(
        modifier.offset(y = hour * (at / 60f) - 1.dp).height(2.dp).testTag("calendar-now").drawBehind {
            drawRect(c.today)
            drawCircle(c.today, 4.dp.toPx(), Offset(0f, size.height / 2))
        },
    )
}

@Composable
private fun DayHead(day: DaysDay, routines: List<RingRoutine>, modifier: Modifier, stretches: List<CustomAccessibilityAction> = emptyList()) {
    val c = LocalColors.current
    // @feature:calendar.plan-mode
    // A task waiting to be placed: the day's head puts it there, all day.
    val plan = LocalPlan.current
    val placing = plan?.state?.placing != null
    Column(
        modifier.then(
            if (plan != null && placing) {
                val label = stringResource(R.string.calendar_place_all_day)
                Modifier.clickable(interactionSource = null, indication = FocusRing, role = Role.Button, onClickLabel = label) {
                    plan.placeAt(day.date, null)
                }
            } else {
                Modifier
            },
        ).then(
            // Plan mode: its free stretches, on the day read as one (TalkBack focuses it).
            if (stretches.isNotEmpty()) Modifier.semantics(mergeDescendants = true) { customActions = stretches } else Modifier,
        ).testTag("calendar-day-head").padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Txt(weekdayName(day.weekday), Type.micro, if (day.today) c.today else c.mutedForeground)
        Box(
            // (Larger letters make it larger, or its number falls outside.)
            Modifier.size(with(LocalDensity.current) { maxOf(26.dp, 26.sp.toDp()) }).then(if (day.today) Modifier.background(c.today, CircleShape) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            Txt(day.day.toString(), Type.rowMedium, if (day.today) c.background else c.foreground)
        }
        // @feature:calendar.routine-rings
        RingBeside(day.ring, routines, day.date, day.today)
        if (plan?.showing == true) day.plan?.let { BookedLine(it.booked, Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp)) }
    }
}

/**
 * The bars over the run, then each day's untimed chips under them, [ALL_DAY_LINES] lines at most.
 * Always there, as the web's (a day's row at least [ALL_DAY_MIN] tall): a tap on a day's empty
 * room adds a task that day, and a task dragged here goes there all day ([target] lit, with
 * [ghost], the title of what's held). A task's chip held and dragged goes where it's let go.
 */
@Composable
private fun AllDay(
    model: CalendarDaysModel,
    lift: Lift,
    geo: DaysGeo,
    target: Int?,
    ghost: String?,
    onTap: (String) -> Unit,
    onAim: (Offset) -> Unit,
    onDrop: (MonthItem, Offset) -> Boolean,
    onMove: (String, String, Int?) -> Unit,
) {
    val c = LocalColors.current
    val tap by rememberUpdatedState(onTap)
    val barLines = model.bars.maxOfOrNull { it.line + 1 } ?: 0
    val addLabels = model.days.map { stringResource(R.string.calendar_all_day_add, "${weekdayName(it.weekday)} ${it.day}") }
    BoxWithConstraints(Modifier.onPlaced { geo.allDay = it }.fillMaxWidth().padding(start = LocalGutter.current, end = EDGE, bottom = 4.dp).testTag("calendar-all-day")) {
        val col = maxWidth / model.days.size.coerceAtLeast(1)
        Row(Modifier.fillMaxWidth().padding(top = ALL_DAY_LINE * barLines)) {
            for ((i, day) in model.days.withIndex()) {
                val shown = if (day.untimed.size > ALL_DAY_LINES) ALL_DAY_LINES - 1 else day.untimed.size
                Column(
                    Modifier
                        .weight(1f)
                        .heightIn(min = ALL_DAY_MIN)
                        .then(if (target == i) Modifier.background(c.accent, RoundedCornerShape(6.dp)) else Modifier)
                        // @feature:calendar.add-task
                        .pointerInput(day.date) { detectTapGestures { tap(day.date) } }
                        // TalkBack: the same tap, said (the cell's chips are nodes of their own).
                        .semantics {
                            contentDescription = addLabels[i]
                            role = Role.Button
                            onClick { tap(day.date); true }
                        }
                        .padding(horizontal = 1.dp, vertical = 2.dp)
                        .testTag("calendar-all-day-cell"),
                    verticalArrangement = Arrangement.spacedBy(1.dp),
                ) {
                    for (item in day.untimed.take(shown)) {
                        // Keyed: a chip held keeps its gesture when the day's chips change under it.
                        key(item.key) {
                            val chip = Modifier.fillMaxWidth().height(ALL_DAY_CHIP).opens(item.task(), item.event())
                            // @feature:calendar.drag-move
                            val moves = chipMoves(item, day.date, onMove)
                            Item(item, if (moves.isNotEmpty()) chip.semantics { customActions = moves }.lifts(item, lift, onAim, onDrop) else chip)
                        }
                    }
                    val more = day.untimed.size - shown
                    if (more > 0) Txt("+$more", Type.chip, c.mutedForeground, Modifier.padding(horizontal = 2.dp))
                    if (target == i && ghost != null) DropChip(ghost)
                }
            }
        }
        for (bar in model.bars) {
            Bar(
                bar,
                Modifier
                    .offset(x = col * bar.start + 1.dp, y = ALL_DAY_LINE * bar.line)
                    .width(col * (bar.end - bar.start + 1) - 2.dp)
                    .height(ALL_DAY_CHIP)
                    .opens(bar.task(), bar.event()),
            )
        }
    }
}

/** What's dragged over a day's all-day row or a month's day, where it would go (the web's `dropGhost`). */
@Composable
internal fun DropChip(title: String, modifier: Modifier = Modifier.height(ALL_DAY_CHIP)) {
    val c = LocalColors.current
    Pill(
        title.ifEmpty { stringResource(R.string.untitled) },
        Look(c.selection, c.foreground, Type.chipMedium, dashed = c.state),
        false,
        RoundedCornerShape(2.dp),
        modifier.fillMaxWidth().testTag("calendar-drop-chip"),
    )
}

/** A day's all-day row's least height (the web's `min-h-6`): room to tap and to drop on. */
private val ALL_DAY_MIN = 24.dp

/** Opens a task's card: the calendar's host gives it (App's `openTask`). */
internal val LocalOpenTask = staticCompositionLocalOf<(TaskRow) -> Unit> { {} }

/** A task's chip, bar or block as the row its card opens on (an event's has none). */
internal fun MonthItem.task(): TaskRow? = taskId?.let { TaskRow(it, title, done, listId) }

internal fun MonthBar.task(): TaskRow? = taskId?.let { TaskRow(it, title, false, listId) }

/** Moves a task to another day, its time kept (a month's chip dropped): the calendar page gives it. */
internal val LocalMoveToDay = staticCompositionLocalOf<(String, String) -> Unit> { { _, _ -> } }

/** Opens an event's details by its key: the calendar page gives it. */
internal val LocalOpenEvent = staticCompositionLocalOf<(String) -> Unit> { {} }

/** The event's key, to open its details (a task's, a deadline's or a repeat's: none). */
internal fun MonthItem.event(): String? = key.takeIf { kind == ItemKind.Event }

internal fun MonthBar.event(): String? = key.takeIf { taskId == null }

/** A tap on a chip, bar or row opens its task's card or its event's details. */
// @feature:calendar.views
// @feature:calendar.events
@Composable
internal fun Modifier.opens(task: TaskRow?, event: String?): Modifier {
    val open = LocalOpenTask.current
    val details = LocalOpenEvent.current
    return when {
        task != null -> then(FocusHome).clickable { open(task) }
        event != null -> then(FocusHome).clickable { details(event) }
        else -> this
    }
}

/**
 * What a task's block does when held and dragged: [aim] as it moves and [drop] when let go, with
 * the finger in the grid's overlay box and the minutes between the block's top and the finger;
 * held by its bottom edge, [stretch] with the finger's travel in px.
 */
private class Held(val aim: (Offset, Float) -> Unit, val drop: (Offset, Float) -> Unit, val stretch: (Float) -> Unit, val cancel: () -> Unit)

/**
 * A timed block at its place in its day's column. A task's block [held] and dragged follows the
 * finger and is moved where it's let go; held by its bottom edge, it's stretched or shortened.
 * The travel is read in the layout phase, so a drag recomposes only when it starts and ends.
 */
@Composable
private fun Block(b: DayBlock, modifier: Modifier, held: Held?, lift: Lift, moves: List<CustomAccessibilityAction>) {
    val c = LocalColors.current
    val haptic = LocalHapticFeedback.current
    // A new Held each time the grid is drawn; the gestures keep running across them.
    val now by rememberUpdatedState(held)
    val open by rememberUpdatedState(LocalOpenTask.current)
    val details by rememberUpdatedState(LocalOpenEvent.current)
    val task by rememberUpdatedState(b.item.task())
    val event by rememberUpdatedState(b.item.event())
    val minutes = if (b.point) 0 else (b.end - b.start)
    val time = if (b.point) clock(b.start) else "${clock(b.start)}–${clock(b.end)}"
    val said = listOfNotNull(time, doneWord(b.item)).joinToString(", ")
    val hour = LocalHour.current
    val hourAt = rememberUpdatedState(hour)
    val chip = CHIP
    val height = if (b.point) chip else maxOf(chip, hour * (minutes / 60f))
    // Kept after a drop until the core's next model moves the block, or a moment after it's written when it doesn't.
    var travel by remember { mutableStateOf(Offset.Zero) }
    var stretch by remember { mutableFloatStateOf(0f) }
    var lifted by remember { mutableStateOf(false) }
    var drops by remember { mutableIntStateOf(0) }
    // Where it was held, in the grid's overlay box, and how far below its top (minutes).
    val self = remember { arrayOfNulls<LayoutCoordinates>(1) }
    var from by remember { mutableStateOf(Offset.Zero) }
    var grab by remember { mutableFloatStateOf(0f) }
    // In the same frame as the new place, so the block isn't drawn moved twice.
    remember(b) {
        if (!lifted) {
            travel = Offset.Zero
            stretch = 0f
        }
        b
    }
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(drops) {
        if (drops == 0) return@LaunchedEffect
        written()
        delay(DROP_SETTLES_MS)
        if (!lifted) {
            travel = Offset.Zero
            stretch = 0f
        }
    }
    // Over the other blocks while held (they're its siblings across the run's days).
    BoxWithConstraints(modifier.zIndex(if (lifted) 1f else if (isBeside(b.item.taskId)) 0.5f else 0f)) {
        val w = maxWidth / b.columns.coerceAtLeast(1)
        Box(
            Modifier
                .offset(x = w * b.column + 1.dp, y = hour * (b.start / 60f))
                // A tap on a block opens its task or its event, and isn't a tap on the empty
                // hour behind it (no new task there).
                .then(
                    if (task == null && event == null) {
                        // (A repeat not a task yet opens nothing, and takes the tap all the same.)
                        Modifier.pointerInput(Unit) { detectTapGestures { } }
                    } else {
                        Modifier.tap { task?.let { open(it) } ?: event?.let { details(it) } }
                    },
                )
                // TalkBack: when it is, which only its place in the grid shows, and a drag's moves.
                .semantics(mergeDescendants = true) {
                    stateDescription = said
                    if (moves.isNotEmpty()) customActions = moves
                }
                .width(w - 2.dp)
                .onPlaced { self[0] = it }
                .layout { m, k ->
                    val h = (height.roundToPx() + stretch.roundToInt()).coerceAtLeast(chip.roundToPx())
                    val p = m.measure(k.copy(minHeight = h, maxHeight = h))
                    layout(p.width, h) { p.place(0, 0) }
                }
                .then(
                    if (held == null) {
                        Modifier
                    } else {
                        Modifier.pointerInput(Unit) {
                            // One gesture for the block (a strip of its own would be stretched to a
                            // whole touch target): held near its bottom edge, it resizes.
                            var resizing = false
                            detectDragGesturesAfterLongPress(
                                onDragStart = { at ->
                                    resizing = at.y >= size.height - minOf(EDGE_GRIP.toPx(), size.height / 3f)
                                    from = self[0]?.let { me -> lift.at?.localPositionOf(me, at) } ?: Offset.Zero
                                    grab = at.y / hourAt.value.toPx() * 60
                                    travel = Offset.Zero
                                    stretch = 0f
                                    lifted = true
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                },
                                onDragEnd = {
                                    // Held and let go without moving: nothing to write (the web's
                                    // `moved`; else a 10:10 block would be snapped to 10:15).
                                    val slop = viewConfiguration.touchSlop
                                    val moved = if (resizing) abs(stretch) > slop else travel.getDistance() > slop
                                    if (!moved) {
                                        now?.cancel()
                                        travel = Offset.Zero
                                        stretch = 0f
                                    } else if (resizing) {
                                        now?.stretch(stretch)
                                    } else {
                                        now?.drop(from + travel, grab)
                                    }
                                    lifted = false
                                    drops++
                                },
                                onDragCancel = {
                                    now?.cancel()
                                    travel = Offset.Zero
                                    stretch = 0f
                                    lifted = false
                                },
                            ) { change, by ->
                                change.consume()
                                if (resizing) {
                                    stretch += by.y
                                } else {
                                    travel += by
                                    now?.aim(from + travel, grab)
                                }
                            }
                        }
                    },
                )
                // After the gesture's own, so the finger's travel isn't read from where it moved to.
                .offset { IntOffset(travel.x.roundToInt(), travel.y.roundToInt()) }
                .besideRing(b.item.taskId, 3.dp, gap = 2.dp)
                .testTag("calendar-block"),
        ) {
            Pill(
                b.item.title.ifEmpty { stringResource(R.string.untitled) },
                lookOf(c, b.item),
                b.item.done,
                RoundedCornerShape(3.dp),
                Modifier.fillMaxSize(),
                align = if (b.point) Alignment.CenterStart else Alignment.TopStart,
                inner = PaddingValues(horizontal = 4.dp, vertical = if (b.point) 0.dp else 2.dp),
            )
        }
    }
}

/** How far up from a task's block's bottom edge a hold resizes it (at most a third of it). */
private val EDGE_GRIP = 10.dp

/** Once a drop is written, how long the block or chip stays where it was let go when no new model moves it. */
internal const val DROP_SETTLES_MS = 700L

@Composable
private fun Item(item: MonthItem, modifier: Modifier) {
    val c = LocalColors.current
    Pill(
        item.title.ifEmpty { stringResource(R.string.untitled) },
        lookOf(c, item),
        item.done,
        RoundedCornerShape(2.dp),
        modifier.besideRing(item.taskId, 2.dp).then(doneWord(item)?.let { Modifier.semantics { stateDescription = it } } ?: Modifier).testTag("calendar-month-item"),
    )
}

/** "done" for a completed task, which only its line through says; null for the rest (a declined event has the line too). */
@Composable
private fun doneWord(item: MonthItem): String? = if (item.done && item.kind == ItemKind.Task) stringResource(R.string.habit_state_done) else null

/**
 * Schedule (the web's phone agenda, `agendaOf`): the run's days in order, each with what covers it
 * whole, its untimed items, then its timed ones with their time. Rows in the core's order.
 */
// @feature:calendar.views
@Composable
internal fun Schedule(model: CalendarDaysModel, bottom: Dp, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val locale = locale()
    val heading = remember(locale) { DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "EEEEdMMMM"), locale) }
    // The time column once anything in the run is timed, on every day: the checkboxes line up.
    val timed = model.days.any { it.blocks.isNotEmpty() }
    val plan = LocalPlan.current
    val margin = listMargin()
    LazyColumn(modifier.fillMaxSize().testTag("calendar-schedule"), contentPadding = PaddingValues(start = margin, end = margin, bottom = bottom)) {
        for (day in model.days) {
            item(key = day.date) {
                Column(Modifier.fillMaxWidth().padding(horizontal = if (timed) 8.dp else 4.dp, vertical = 8.dp)) {
                    Row(Modifier.padding(start = 8.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Txt(
                            LocalDate.parse(day.date).format(heading).replaceFirstChar { it.titlecase(locale) },
                            Type.section,
                            if (day.today) c.today else c.foreground,
                            Modifier.weight(1f).semantics { heading() }.testTag("calendar-schedule-day"),
                        )
                        // @feature:calendar.plan-mode
                        // Plan mode: the next days' booked hours where the ring is.
                        val booked = day.plan?.takeIf { plan?.showing == true && it.soon }?.booked
                        if (booked != null) {
                            Txt(
                                if (booked > 0) stringResource(R.string.calendar_booked, hoursText(booked)) else stringResource(R.string.calendar_free),
                                Type.xs,
                                c.mutedForeground,
                                Modifier.padding(end = 8.dp).testTag("calendar-booked"),
                            )
                        } else {
                            // @feature:calendar.routine-rings
                            RingBeside(day.ring, model.routines, day.date, day.today)
                        }
                    }
                    val gaps = day.plan?.takeIf { plan?.showing == true && it.soon }?.gaps.orEmpty()
                    val empty = day.spans.isEmpty() && day.untimed.isEmpty() && day.blocks.isEmpty() && gaps.isEmpty()
                    if (empty) Txt(stringResource(R.string.calendar_nothing), Type.meta, c.subtleForeground, Modifier.padding(start = 12.dp))
                    // A little air between the rows: their colours don't run into each other.
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        for (item in day.spans + day.untimed) AgendaRow(item, timed, null)
                        // Plan mode: the free stretches among the timed rows (first on a tie).
                        var g = 0
                        for (b in day.blocks) {
                            while (g < gaps.size && gaps[g].start <= b.start) GapRow(day.date, gaps[g++])
                            AgendaRow(b.item, timed, b)
                        }
                        while (g < gaps.size) GapRow(day.date, gaps[g++])
                    }
                }
            }
        }
    }
}

/** "45 min", "1 h", "1 h 30 min" (the web's `hoursText`). */
internal fun hoursText(min: Int): String =
    if (min >= 60) "${min / 60} h" + (if (min % 60 != 0) " ${min % 60} min" else "") else "$min min"

/** Ticks or unticks a task (its id): the calendar page gives it. */
internal val LocalCheckTask = staticCompositionLocalOf<(String, Boolean) -> Unit> { { _, _ -> } }

/**
 * A row of the agenda (the web's `agendaRow`), at least 44 high: its start in the time column
 * when the run has one, then the item filled in its colour. An event says its title and times; a
 * task has its checkbox, its title and its length; deadlines and repeats are drawn in their ink.
 */
// @feature:calendar.views
@Composable
private fun AgendaRow(item: MonthItem, timed: Boolean, block: DayBlock?) {
    val c = LocalColors.current
    val look = lookOf(c, item)
    val ink = if (look.fill.alpha > 0.5f) look.ink else if (item.kind == ItemKind.Ghost) c.mutedForeground else look.ink
    Row(Modifier.fillMaxWidth().testTag("calendar-schedule-row"), verticalAlignment = Alignment.CenterVertically) {
        if (timed) {
            Txt(block?.let { clock(it.start) }.orEmpty(), Type.xs, c.mutedForeground, Modifier.width(64.dp * LocalDensity.current.fontScale.coerceIn(1f, 1.5f)).padding(end = 8.dp), align = TextAlign.End)
        }
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 44.dp)
                .background(look.fill, RoundedCornerShape(8.dp))
                .then(if (look.dashed != null || look.ring != null) Modifier.border(1.dp, look.dashed ?: look.ring!!, RoundedCornerShape(8.dp)) else Modifier)
                .opens(item.task(), item.event())
                .padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (item.kind == ItemKind.Task && item.taskId != null) AgendaCheck(item.taskId, item.title.ifEmpty { stringResource(R.string.untitled) }, item.done, ink, if (look.fill.alpha > 0.5f) look.fill else c.background)
            // A deadline's hourglass, a repeat's arrows.
            look.icon?.let { Ico(it, ink, 16.dp, modifier = Modifier.testTag("calendar-item-icon"), description = look.said?.let { s -> stringResource(s) }) }
            Column(Modifier.weight(1f)) {
                Txt(
                    item.title.ifEmpty { stringResource(R.string.untitled) },
                    if (item.done) Type.row.copy(textDecoration = TextDecoration.LineThrough) else Type.row,
                    if (item.done) ink.copy(alpha = 0.75f) else ink,
                    maxLines = atLarge(),
                )
                // A time but no length: the time beside it says it all.
                val sub = when {
                    block == null || block.point -> null
                    item.kind == ItemKind.Event -> "${clock(block.start)}–${clock(block.end)}"
                    else -> hoursText(block.end - block.start)
                }
                if (sub != null) Txt(sub, Type.xs, ink.copy(alpha = 0.75f), Modifier.testTag("calendar-schedule-sub"))
            }
        }
    }
}

/**
 * A task's checkbox on its colour's fill: outlined in the fill's text colour, filled once ticked.
 * Drawn 20 dp in its 20 dp slot (the row's look is the web's), touched and read by TalkBack as a
 * checkbox 48 dp square around it, with its state.
 */
@Composable
private fun AgendaCheck(id: String, name: String, done: Boolean, ink: Color, tick: Color) {
    val check = LocalCheckTask.current
    Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .requiredSize(CHECK_TARGET)
                .toggleable(
                    value = done,
                    interactionSource = null,
                    indication = ripple(bounded = false, radius = 16.dp),
                    role = Role.Checkbox,
                ) { check(id, it) }
                .semantics { contentDescription = name }
                .testTag("calendar-schedule-check"),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier
                    .size(20.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .then(if (done) Modifier.background(ink) else Modifier.border(1.5.dp, ink.copy(alpha = 0.75f), RoundedCornerShape(6.dp))),
                contentAlignment = Alignment.Center,
            ) {
                if (done) Ico(LucidePaths.Check, tick, 14.dp, stroke = 3f)
            }
        }
    }
}

/** A checkbox's touch target (Material's minimum interactive size). */
internal val CHECK_TARGET = 48.dp
