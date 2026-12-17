package com.ensydo.nativeapp.screens.calendar

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import java.time.DayOfWeek
import java.time.YearMonth
import java.util.Locale
import kotlin.math.floor
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject

/** The calendar from its view model: a month a page, swiped sideways, this month's in the middle. */
// @feature:calendar.views
@Composable
fun CalendarScreen(vm: CalendarViewModel) {
    val pager = rememberPagerState(initialPage = CENTRE) { PAGES }
    CalendarContent(pager) { month -> heldMonth(vm, month) }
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

/** The pager's pages: this month's in the middle, about eight years either way. */
private const val PAGES = 200
private const val CENTRE = PAGES / 2

/**
 * The calendar's page for the months [monthOf] gives (a month as `YYYY-MM`, null for this one's):
 * stateless, so previews and the screenshot test draw it from fixed models. Pages other than the
 * middle one are the months before and after the core's `thisMonth`.
 */
@Composable
fun CalendarContent(pager: PagerState, monthOf: @Composable (String?) -> ScreenState<CalendarModel>) {
    val c = LocalColors.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val scope = rememberCoroutineScope()
    val centre = (monthOf(null) as? ScreenState.Ready)?.model
    val monthAt = { page: Int ->
        if (page == CENTRE) null else centre?.let { YearMonth.parse(it.thisMonth).plusMonths((page - CENTRE).toLong()).toString() }
    }
    Column(Modifier.fillMaxSize().background(c.background).testTag(Route.Calendar.tag)) {
        // The month, then Today (the web's phone header; its month menu, Layers, View and Plan aren't built yet).
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = status + 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val shown = if (pager.currentPage == CENTRE) centre?.thisMonth else monthAt(pager.currentPage)
            Txt(
                shown?.let { monthName(it) }.orEmpty(),
                Type.title,
                c.foreground,
                Modifier.weight(1f).padding(start = 8.dp, end = 4.dp).testTag("calendar-title"),
            )
            if (centre != null) {
                val label = stringResource(R.string.day_today)
                // A stock Material 3 icon button (ui/Material.kt styles it from the web's tokens).
                IconButton(
                    onClick = { scope.launch { pager.animateScrollToPage(CENTRE) } },
                    modifier = Modifier.testTag("calendar-today").semantics { contentDescription = label },
                ) {
                    TodayIcon(centre.today.takeLast(2).trimStart('0'), c.foreground)
                }
            }
        }
        HorizontalPager(
            state = pager,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            beyondViewportPageCount = 1,
            key = { it },
        ) { page ->
            val month = monthAt(page)
            if (page == CENTRE || month != null) {
                val state = monthOf(month)
                if (state is ScreenState.Ready) MonthGrid(state.model, Modifier.padding(bottom = nav + BAR_ROOM))
            }
        }
    }
}

/** What the nav bar covers at the bottom (the web's 5.25 rem over the safe area). */
private val BAR_ROOM = 84.dp

/** The month's name in the app's language, first letter upper case, without its year (the web's phone title). */
@Composable
private fun monthName(month: String): String {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    return YearMonth.parse(month).month.getDisplayName(java.time.format.TextStyle.FULL_STANDALONE, locale)
        .replaceFirstChar { it.titlecase(locale) }
}

/** Lucide's calendar with today's date in it (the web's TodayIcon). */
@Composable
private fun TodayIcon(day: String, color: Color) {
    Box(Modifier.size(24.dp)) {
        Ico(LucidePaths.CalendarDays.take(4), color, 24.dp)
        Txt(day, Type.todayIcon, color, Modifier.align(Alignment.TopCenter).offset(y = 9.8.dp), align = TextAlign.Center)
    }
}

/** A week's day number row (1.375 rem) and a chip's line (1 rem: 15 px and a 1 px gap). */
private val DAY_HEAD = 22.dp
private val LINE = 16.dp
private val CHIP = 15.dp

/**
 * The month (the web's `phoneMonth`): weekday names, then its weeks, all as tall as each other.
 * A week fits as many chip lines as its height has room for; its bars take the first lines, and a
 * day shows what's left of its items in order, "+n" for the rest. Only the fitting is done here:
 * which items, in which order and colour, are the core's.
 */
// @feature:calendar.views
@Composable
private fun MonthGrid(model: CalendarModel, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val line = c.border.copy(alpha = c.border.alpha * 0.8f)
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    Column(modifier.fillMaxSize().testTag("calendar-month")) {
        Row(Modifier.fillMaxWidth()) {
            for (d in model.weekdays) {
                // Two letters, as the web has them.
                val name = DayOfWeek.of(if (d == 0) 7 else d).getDisplayName(java.time.format.TextStyle.SHORT, locale).take(2)
                Txt(name, Type.micro, c.mutedForeground, Modifier.weight(1f).padding(vertical = 4.dp), align = TextAlign.Center)
            }
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().drawBehind { drawLine(line, Offset.Zero, Offset(size.width, 0f), 1.dp.toPx()) },
        ) {
            for (week in model.weeks) Week(week, model.month, line, Modifier.weight(1f))
        }
    }
}

@Composable
private fun Week(week: MonthWeek, month: String, line: Color, modifier: Modifier) {
    BoxWithConstraints(
        modifier.fillMaxWidth().drawBehind {
            val y = size.height - 0.5.dp.toPx()
            drawLine(line, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        }.testTag("calendar-month-week"),
    ) {
        // As many lines as the row has room for under the day's number (the last one "+n" when more don't fit).
        val fit = maxOf(2, floor((maxHeight.value - 24f) / LINE.value).toInt())
        val lines = minOf(fit - 1, week.bars.maxOfOrNull { it.line + 1 } ?: 0)
        val col = maxWidth / 7
        Row(Modifier.fillMaxSize()) {
            week.days.forEachIndexed { i, day -> Day(day, i, lines, fit, line, Modifier.weight(1f).fillMaxHeight()) }
        }
        for (bar in week.bars) {
            if (bar.line >= lines) continue
            Bar(
                bar,
                Modifier
                    .offset(x = col * bar.start + 1.dp, y = DAY_HEAD + LINE * bar.line)
                    .width(col * (bar.end - bar.start + 1) - 2.dp)
                    .height(CHIP),
            )
        }
        week.days.forEachIndexed { i, day -> DayNumber(day, Modifier.offset(x = col * i).width(col)) }
    }
}

@Composable
private fun Day(day: MonthDay, column: Int, lines: Int, fit: Int, line: Color, modifier: Modifier) {
    val c = LocalColors.current
    // Its items start under the bars over this day, not under the week's lowest.
    val own = minOf(lines, (day.barLines.maxOrNull() ?: -1) + 1)
    val hiddenBars = day.barLines.count { it >= lines }
    val room = maxOf(0, fit - own)
    val shown = if (day.items.size > room) maxOf(0, room - 1) else room
    val more = day.items.size - shown + hiddenBars
    Column(
        modifier
            .then(if (day.inMonth) Modifier else Modifier.background(c.muted.copy(alpha = c.muted.alpha * 0.4f)))
            .drawBehind { if (column > 0) drawLine(line, Offset(0.5.dp.toPx(), 0f), Offset(0.5.dp.toPx(), size.height), 1.dp.toPx()) }
            .padding(start = 1.dp, end = 1.dp, top = DAY_HEAD + LINE * own)
            .testTag("calendar-month-day"),
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        for (item in day.items.take(shown)) Chip(item)
        if (more > 0) Txt("+$more", Type.chip.copy(lineHeight = 10.sp), c.mutedForeground, Modifier.padding(horizontal = 2.dp))
    }
}

@Composable
private fun DayNumber(day: MonthDay, modifier: Modifier) {
    val c = LocalColors.current
    Box(modifier.padding(top = 2.dp), contentAlignment = Alignment.TopCenter) {
        Box(
            Modifier.size(20.dp).then(if (day.today) Modifier.background(c.today, CircleShape) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            val ink = when {
                day.today -> Color.White
                !day.inMonth -> c.subtleForeground
                else -> c.foreground
            }
            Txt(day.day.toString(), Type.microNumber, ink)
        }
    }
}

/** How a chip or bar is drawn: the web's `eventTint`, `taskTint`, a deadline's and a repeat's. */
private data class Look(val fill: Color, val ink: Color, val style: TextStyle, val ring: Color? = null, val dashed: Color? = null)

private fun eventLook(c: EnsydoColors, color: String?, free: Boolean): Look {
    // A calendar's colour this app doesn't know is blue, as on the web.
    val tone = c.tone(color) ?: c.tone("blue")!!
    return if (free) {
        Look(tone.fill.copy(alpha = if (c.dark) 0.10f else 0.08f), tone.chip, Type.chip, ring = tone.fill.copy(alpha = 0.4f))
    } else {
        Look(tone.solid, tone.onSolid, Type.chip)
    }
}

private fun taskLook(c: EnsydoColors, color: String?): Look =
    c.tone(color)?.let { Look(it.solid, it.onSolid, Type.chip) } ?: Look(c.neutralSolid, Color.White, Type.chip)

private fun lookOf(c: EnsydoColors, item: MonthItem): Look = when (item.kind) {
    ItemKind.Event -> eventLook(c, item.color, item.free)
    ItemKind.Task -> taskLook(c, item.color)
    ItemKind.Deadline -> Look(Color.Transparent, if (item.due) c.today else c.mutedForeground, Type.chipMedium)
    ItemKind.Ghost -> Look(Color.Transparent, c.mutedForeground, Type.chip.copy(lineHeight = 13.sp), dashed = c.border)
}

@Composable
private fun Chip(item: MonthItem) {
    val c = LocalColors.current
    val look = lookOf(c, item)
    Pill(
        item.title.ifEmpty { stringResource(R.string.untitled) },
        look,
        item.done,
        RoundedCornerShape(2.dp),
        Modifier.fillMaxWidth().height(CHIP).testTag("calendar-month-item"),
    )
}

@Composable
private fun Bar(bar: MonthBar, modifier: Modifier) {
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
private fun Pill(title: String, look: Look, struck: Boolean, shape: RoundedCornerShape, modifier: Modifier) {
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
            .padding(horizontal = 2.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Txt(title, if (struck) look.style.copy(textDecoration = TextDecoration.LineThrough) else look.style, look.ink)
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
        CalendarContent(rememberPagerState(initialPage = CENTRE) { PAGES }) { ScreenState.Ready(sampleMonth) }
    }
}

/** The pager's middle page (this month), for the screenshot test. */
internal const val CALENDAR_CENTRE = CENTRE
internal const val CALENDAR_PAGES = PAGES
