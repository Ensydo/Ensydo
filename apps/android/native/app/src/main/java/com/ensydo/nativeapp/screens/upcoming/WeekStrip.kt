package com.ensydo.nativeapp.screens.upcoming

import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.PagerFocus
import com.ensydo.nativeapp.ui.focusTurns
import com.ensydo.nativeapp.ui.onlyInSight
import com.ensydo.nativeapp.ui.readOn
import com.ensydo.nativeapp.ui.LocalFilterGround
import androidx.compose.ui.graphics.Color
import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.FlingBehavior
import androidx.compose.foundation.gestures.ScrollScope
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import com.ensydo.nativeapp.ui.LocalFiltersThere
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarDaysModel
import com.ensydo.nativeapp.screens.calendar.CalendarModel
import com.ensydo.nativeapp.screens.calendar.DaysDay
import com.ensydo.nativeapp.screens.calendar.ItemKind
import com.ensydo.nativeapp.screens.calendar.MonthItem
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Grip
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lerpF
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.FontWeights
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** The strip's pages, this week's in the middle. */
internal const val STRIP_PAGES = 200
internal const val STRIP_CENTRE = STRIP_PAGES / 2

/** Where [WeekStrip] has its days from (the core's calendar), and where a day the list doesn't have opens. */
@Immutable
class StripSource(
    /** The week with a day in it (`YYYY-MM-DD`; null: today's), from the settings' first weekday, while it's drawn. */
    val weekOf: @Composable (String?) -> ScreenState<CalendarDaysModel>,
    /** The month (`YYYY-MM`; null: today's), in whole weeks. */
    val monthOf: @Composable (String?) -> ScreenState<CalendarModel>,
    /** The calendar at a day: a past one, or one whose items Upcoming doesn't list. */
    val onCalendar: (String) -> Unit,
)

/** A day of the strip: what's planned on it ([count]), and whether a task is among it ([tasks]). */
@Immutable
data class StripDay(
    val date: String,
    val day: Int,
    /** 0 = Sunday. */
    val weekday: Int,
    val today: Boolean,
    val count: Int,
    val tasks: Boolean,
    /** In the month that shows; a week's days all are. */
    val inMonth: Boolean = true,
)

/** Not done yet (or not declined): it counts for a day's dots. */
private val MonthItem.planned: Boolean get() = !done

/** A task Upcoming can list (a repeat to come isn't one yet). */
private val MonthItem.listed: Boolean get() = planned && (kind == ItemKind.Task || kind == ItemKind.Deadline)

internal fun DaysDay.strip() = StripDay(
    date = date,
    day = day,
    weekday = weekday,
    today = today,
    count = spans.count { it.planned } + untimed.count { it.planned } + blocks.count { it.item.planned },
    tasks = spans.any { it.listed } || untimed.any { it.listed } || blocks.any { it.item.listed },
)

/** The month's weeks: a day's bars and what the core left out of a crowded one count too. */
internal fun CalendarModel.strip(): List<List<StripDay>> = weeks.map { week ->
    week.days.mapIndexed { i, d ->
        StripDay(
            date = d.date,
            day = d.day,
            weekday = weekdays[i],
            today = d.today,
            count = d.items.count { it.planned } + d.barLines.size + d.more,
            tasks = d.items.any { it.listed } || week.bars.any { it.taskId != null && i in it.start..it.end },
            inMonth = d.inMonth,
        )
    }
}

/**
 * The strip's pages: [anchor]'s (null: today's) in the middle, the others as the core names them, a
 * page's `prev` and `next` ([named]), as the calendar's.
 */
@Stable
internal class StripPages {
    var pager by mutableStateOf(middle())
        private set
    var anchor by mutableStateOf<String?>(null)
        private set
    private val starts = mutableStateMapOf<Int, String>()

    private fun middle() = PagerState(currentPage = STRIP_CENTRE) { STRIP_PAGES }

    /** Whether [page]'s neighbour has named it yet. */
    fun known(page: Int) = page == STRIP_CENTRE || starts[page] != null

    /** What to ask the core for on [page]. */
    fun keyAt(page: Int): String? = if (page == STRIP_CENTRE) anchor else starts[page]

    /** What [page] turned out to be; null until it has been read. */
    fun startAt(page: Int): String? = starts[page]

    fun named(page: Int, start: String, prev: String, next: String) {
        starts[page - 1] = prev
        starts[page] = start
        starts[page + 1] = next
    }

    /** Goes to the page [has] is true of: a neighbour slides in when [slide], anything else is there at once, from [anchor]. */
    suspend fun show(anchor: String?, slide: Boolean, has: (String) -> Boolean) {
        val page = pager.currentPage
        if (starts[page]?.let(has) == true) {
            // (A slide here that another day cut short is finished.)
            if (slide && pager.currentPageOffsetFraction != 0f) pager.animateScrollToPage(page)
            return
        }
        val near = if (slide) listOf(page - 1, page + 1).firstOrNull { p -> starts[p]?.let(has) == true } else null
        if (near != null) {
            pager.animateScrollToPage(near)
        } else if (anchor != this.anchor || page != STRIP_CENTRE) {
            this.anchor = anchor
            starts.clear()
            pager = middle()
        }
    }
}

/** Whether the strip shows other days than the page is at (it was swiped, or opened), and the way back; [WeekStrip] sets both. */
internal class StripPlace {
    var away: () -> Boolean = { false }
    var back: suspend () -> Unit = {}
}

/** Whether [date] is in the week from [start]. */
internal fun inWeek(start: String, date: String): Boolean = date >= start && date <= LocalDate.parse(start).plusDays(6).toString()

/** What the strip measures: a day's circle is 34 dp and grows with its number from 1.5x text on. */
@Immutable
internal class StripSizes(val circle: Dp) {
    /** A day: its circle, 3, its dots. */
    val row = circle + 3.dp + DOT
}

@Composable
private fun stripSizes(): StripSizes {
    val circle = with(LocalDensity.current) { maxOf(34.dp, 23.sp.toDp()) }
    return remember(circle) { StripSizes(circle) }
}

private val DOT = 4.dp

/** Between the weekdays and the days, and between the month's rows. */
private val ROW_GAP = 4.dp

/** No more dots than this under a day. */
private const val MOST_DOTS = 3

/** How fast a finger lets go for the strip to go its way (dp a second). */
private val FLING = 400.dp

/**
 * The week over Upcoming's list: each day with its weekday, its number ([selected]'s in a filled
 * circle, today's else blue) and a dot for each thing planned on it, up to three. It stays put
 * while the list scrolls; a swipe sideways shows the next or previous week, and another day
 * selected brings its week. Pulled down (or by its handle) it's the month, swiped by months; pulled
 * up, the handle, Back or a day picked closes it to the week of the day it was at.
 */
// @feature:views.upcoming
@Composable
internal fun WeekStrip(
    source: StripSource,
    selected: String?,
    today: String?,
    onPick: (StripDay) -> Unit,
    modifier: Modifier = Modifier,
    pull: StripPull = rememberSaveable(saver = StripPull.Kept) { StripPull() },
    place: StripPlace = remember { StripPlace() },
) {
    val sizes = stripSizes()
    val motion = LocalMotion.current
    val slide = !motion.reduced
    val scope = rememberCoroutineScope()
    val month by remember(pull) { derivedStateOf { pull.at > 0f } }
    val there = LocalFiltersThere.current
    BackHandler(enabled = pull.open && there()) { scope.launch { pull.go(false, motion) } }

    // The week and the month that show: both held, so the one is there when the other gives way to it.
    val weeks = remember { StripPages() }
    val months = remember { StripPages() }
    val week = weeks.pager.currentPage.let { p -> if (weeks.known(p)) (source.weekOf(weeks.keyAt(p)) as? ScreenState.Ready)?.model else null }
    val grid = months.pager.currentPage.let { p -> if (months.known(p)) (source.monthOf(months.keyAt(p)) as? ScreenState.Ready)?.model else null }
    val rows = remember(grid) { grid?.strip().orEmpty() }

    // The day the strip is at: its week is the month's row that stays while it opens and closes.
    var home by remember { mutableStateOf(selected ?: today) }
    LaunchedEffect(selected) { if (selected != null) home = selected }
    // Another week swiped to: the selected day in it, else its middle (a week over two months is the one with more of it).
    val settled = weeks.startAt(weeks.pager.settledPage)
    LaunchedEffect(settled, month) {
        if (month || settled == null || home?.let { inWeek(settled, it) } == true) return@LaunchedEffect
        home = selected?.takeIf { inWeek(settled, it) } ?: LocalDate.parse(settled).plusDays(3).toString()
    }
    // Another month swiped to: the selected day in it, else today, else its first.
    LaunchedEffect(grid?.month, month) {
        val shown = grid?.month ?: return@LaunchedEffect
        if (!month || rows.rowOf(home) != null) return@LaunchedEffect
        home = listOf(selected, today).firstOrNull { it?.startsWith(shown) == true } ?: "$shown-01"
    }
    LaunchedEffect(home, month) {
        val day = home ?: return@LaunchedEffect
        val its = day.take(7)
        // (A day beside the open month is in its last or first row: the month stays until it's closed.)
        if (!month || rows.rowOf(day) == null) months.show(its.takeIf { it != today?.take(7) }, slide && month) { it == its }
        weeks.show(day.takeIf { it != today }, slide && !month) { inWeek(it, day) }
    }

    SideEffect {
        val day = selected ?: today
        place.away = { pull.open || settled != null && day != null && !inWeek(settled, day) }
        place.back = {
            home = day
            pull.go(false, motion)
        }
    }

    val pick: (StripDay) -> Unit = { day ->
        onPick(day)
        if (pull.open) scope.launch { pull.go(false, motion) }
    }
    val density = LocalDensity.current
    val label = with(density) { 20.sp.toPx() + 8.dp.toPx() }
    // Whole pixels, as the rows are laid out: fractions would add up and cut the last row's dots.
    val row = with(density) { sizes.row.roundToPx().toFloat() }
    val pitch = row + with(density) { ROW_GAP.roundToPx() }
    // A month has four to six weeks: swiped to one with more or fewer, the strip grows or shrinks to it.
    val lines = animateFloatAsState(if (rows.isEmpty()) 5f else rows.size.toFloat(), motion.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "strip-rows")
    val fling = with(density) { FLING.toPx() }
    // (A scrollable, so what it doesn't take of a finger's way up scrolls the page it's on.)
    val touch = remember { MutableInteractionSource() }
    LaunchedEffect(touch, pull) { touch.interactions.collect { if (it is DragInteraction.Start) pull.take() } }
    val pulled = remember(pull) { ScrollableState { pull.drag(it) } }
    val ends = remember(pull, fling, motion) {
        object : FlingBehavior {
            override suspend fun ScrollScope.performFling(initialVelocity: Float): Float {
                if (pull.at == 0f && initialVelocity <= 0f) {
                    pull.shut()
                    return initialVelocity
                }
                pull.settle(initialVelocity, fling, motion)
                return 0f
            }
        }
    }
    SideEffect { pull.range = label + pitch * (maxOf(rows.size, 4) - 1) }
    Column(
        modifier
            .fillMaxWidth()
            .testTag("upcoming-week")
            .scrollable(pulled, Orientation.Vertical, flingBehavior = ends, interactionSource = touch),
    ) {
        if (month) {
            // The month's name comes in over the weekdays.
            Box(Modifier.fillMaxWidth().openHeight { label * pull.at }.clipToBounds().graphicsLayer { alpha = pull.at }) {
                Txt(grid?.month?.let { monthName(it) }.orEmpty(), Type.bodyMedium, stripInks().quiet, Modifier.padding(start = 16.dp).testTag("upcoming-month"))
            }
        }
        Weekdays(
            week?.days?.map { it.weekday } ?: grid?.weekdays.orEmpty(),
            // Its column is today's only in its own week.
            if (month) null else week?.days?.firstOrNull { it.today }?.weekday,
        )
        Spacer(Modifier.height(ROW_GAP))
        Box(Modifier.fillMaxWidth().openHeight { lerpF(row, lines.value * pitch - (pitch - row), pull.at) }.clipToBounds().testTag("upcoming-week-days")) {
            if (month) {
                val at = rows.rowOf(home) ?: 0
                MonthPages(
                    months,
                    source,
                    grid,
                    sizes,
                    selected,
                    pick,
                    // The week's own row stays where it is while the others come out around it.
                    Modifier.offset { IntOffset(0, -(at * pitch * (1f - pull.at)).roundToInt()) },
                )
            } else {
                WeekPages(weeks, source, week, sizes, selected, pick)
            }
        }
        val handle = stringResource(if (pull.open) R.string.upcoming_show_week else R.string.upcoming_show_month)
        Box(
            Modifier
                .align(Alignment.CenterHorizontally)
                .size(96.dp, 31.dp)
                .tap { scope.launch { pull.go(!pull.open, motion) } }
                .semantics { contentDescription = handle }
                .testTag("upcoming-week-grip"),
            contentAlignment = Alignment.TopCenter,
        ) { Grip(Modifier.padding(top = 19.dp), width = 36.dp) }
    }
}

/** As tall as [height] says (px), read while it's laid out, so opening the strip composes nothing. */
private fun Modifier.openHeight(height: () -> Float) = layout { measurable, constraints ->
    val h = height().roundToInt().coerceAtLeast(0)
    val placeable = measurable.measure(constraints.copy(minHeight = h, maxHeight = h))
    layout(placeable.width, h) { placeable.place(0, 0) }
}

/** The month's name in the app's language, as the calendar's title has it. */
@Composable
private fun monthName(month: String): String {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    return YearMonth.parse(month).month.getDisplayName(TextStyle.FULL_STANDALONE, locale).replaceFirstChar { it.titlecase(locale) }
}

/** The week of these [date] is in; null in none. */
private fun List<List<StripDay>>.rowOf(date: String?): Int? = indexOfFirst { week -> week.any { it.date == date } }.takeIf { it >= 0 }

@Composable
private fun MonthPages(
    months: StripPages,
    source: StripSource,
    now: CalendarModel?,
    sizes: StripSizes,
    selected: String?,
    onPick: (StripDay) -> Unit,
    modifier: Modifier,
) {
    key(months.pager) {
        val pager = months.pager
        val keyed = remember { PagerFocus() }
        HorizontalPager(
            pager,
            modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true).height((sizes.row + ROW_GAP) * 6),
            beyondViewportPageCount = 1,
            verticalAlignment = Alignment.Top,
        ) { page ->
            if (!months.known(page)) return@HorizontalPager
            val model = (source.monthOf(months.keyAt(page)) as? ScreenState.Ready)?.model ?: now?.takeIf { page == pager.currentPage }
            if (model != null) {
                LaunchedEffect(model.month, model.prev, model.next) { months.named(page, model.month, model.prev, model.next) }
                val rows = remember(model) { model.strip() }
                Column(Modifier.fillMaxWidth().onlyInSight(pager, page).focusTurns(pager, page, keyed), verticalArrangement = Arrangement.spacedBy(ROW_GAP)) {
                    for (week in rows) Days(week, sizes, selected, onPick)
                }
            }
        }
    }
}

@Composable
private fun WeekPages(weeks: StripPages, source: StripSource, now: CalendarDaysModel?, sizes: StripSizes, selected: String?, onPick: (StripDay) -> Unit) {
    // Another anchor is another run of pages.
    key(weeks.pager) {
        val pager = weeks.pager
        val keyed = remember { PagerFocus() }
        HorizontalPager(pager, Modifier.fillMaxWidth().height(sizes.row), beyondViewportPageCount = 1) { page ->
            if (!weeks.known(page)) return@HorizontalPager
            // (The strip holds the page that shows already: no empty frame when it's drawn anew.)
            val model = (source.weekOf(weeks.keyAt(page)) as? ScreenState.Ready)?.model ?: now?.takeIf { page == pager.currentPage }
            if (model != null) {
                LaunchedEffect(model.from, model.prev, model.next) { weeks.named(page, model.from, model.prev, model.next) }
                val days = remember(model) { model.days.map { it.strip() } }
                Box(Modifier.onlyInSight(pager, page).focusTurns(pager, page, keyed)) { Days(days, sizes, selected, onPick) }
            }
        }
    }
}

private val INSET = 8.dp

/** The strip's colours: the page's, or those of the header it's in; [ground] is today's and the picked day's number on its circle. */
@Immutable
private class StripInks(val ink: Color, val quiet: Color, val today: Color, val ground: Color)

@Composable
private fun stripInks(): StripInks {
    val c = LocalColors.current
    val t = LocalFilterGround.current
    return remember(c, t) {
        when {
            t == null -> StripInks(c.foreground, c.mutedForeground, c.today, c.background)
            // (Today's colour doesn't show on every page's.)
            t.solid -> StripInks(t.ink, t.quiet, t.ink, t.surface)
            else -> StripInks(t.ink, t.quiet, c.today.readOn(t.surface, t.ink), c.background)
        }
    }
}

/** The weekdays' letters ([weekdays], 0 Sunday, in the core's order), [today]'s blue. */
@Composable
private fun Weekdays(weekdays: List<Int>, today: Int?) {
    val inks = stripInks()
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    // Each day says its whole date, so the letters say nothing.
    val line = with(LocalDensity.current) { 16.sp.toDp() }
    Row(Modifier.fillMaxWidth().height(line).padding(horizontal = INSET).clearAndSetSemantics {}) {
        for (d in weekdays) {
            val letter = DayOfWeek.of(if (d == 0) 7 else d).getDisplayName(TextStyle.NARROW_STANDALONE, locale)
            Txt(letter, Type.xs, if (d == today) inks.today else inks.quiet, Modifier.weight(1f), align = TextAlign.Center)
        }
    }
}

/** Seven days side by side. */
@Composable
private fun Days(days: List<StripDay>, sizes: StripSizes, selected: String?, onPick: (StripDay) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().height(sizes.row).padding(horizontal = INSET)) {
        for (day in days) DayCell(day, day.date == selected, sizes, onPick)
    }
}

@Composable
private fun RowScope.DayCell(day: StripDay, selected: Boolean, sizes: StripSizes, onPick: (StripDay) -> Unit) {
    val inks = stripInks()
    val label = dayLabel(day)
    Box(
        Modifier
            .weight(1f)
            .height(sizes.row)
            .alpha(if (day.inMonth) 1f else OTHER_MONTH)
            .selectable(selected = selected, interactionSource = null, indication = FocusRing, role = Role.Button) { onPick(day) }
            .semantics { contentDescription = label }
            // (A day beside its month is in another page too.)
            .testTag(if (day.inMonth) "upcoming-day-" + day.date else "upcoming-day-outside"),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(Modifier.clearAndSetSemantics {}, horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier.size(sizes.circle).then(if (selected) Modifier.background(inks.today, CircleShape) else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                val ink = when {
                    selected -> inks.ground
                    day.today -> inks.today
                    else -> inks.ink
                }
                Txt(day.day.toString(), NUMBER, ink)
            }
            Spacer(Modifier.height(3.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                repeat(minOf(day.count, MOST_DOTS)) { Box(Modifier.size(DOT).background(inks.quiet, CircleShape)) }
            }
        }
    }
}

/** A day outside the month that shows. */
private const val OTHER_MONTH = 0.45f

private val NUMBER = Type.rowTitle.copy(fontWeight = FontWeights.fontMedium, fontFeatureSettings = "tnum")

/** What TalkBack says for a day: "Thursday 17 December, 1 item"; today's starts with "Today", which else only its colour says. */
@Composable
private fun dayLabel(day: StripDay): String {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val format = remember(locale) { DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "EEEEdMMMM"), locale) }
    val date = remember(day.date, format) { LocalDate.parse(day.date).format(format) }
    val planned = if (day.count == 0) stringResource(R.string.upcoming_nothing) else pluralStringResource(R.plurals.upcoming_items, day.count, day.count)
    val said = "$date, $planned"
    return if (day.today) stringResource(R.string.view_today) + ", " + said else said
}
