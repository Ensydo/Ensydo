package com.ensydo.nativeapp.ui.dates

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Hourglass
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.launch

/**
 * The When sheet's month (the web's DueCalendar on the phone, `large`, 4dqBWOL5): the month's name
 * on the left, back, today's month and forward on the right, the weekdays, and six weeks of days
 * filling the width, the neighbouring months' days quieter but pickable. The picked day is a
 * filled circle (the deadline's red), today's number in the today colour. With [start] and
 * [deadline] (the date not being picked), that one is marked (the start amber, the deadline red,
 * with an hourglass) and the days between them shaded. A swipe sideways turns the month.
 *
 * Only the shown month is built, from [YearMonth] alone: nothing is read on the main thread.
 * TalkBack reads each day by its full date and whether it's picked, and turns the month with the
 * title's actions or the buttons.
 */
// @feature:tasks.due-date
@Composable
internal fun MonthPicker(
    /** The picked day, `YYYY-MM-DD`; null: none. */
    selected: String?,
    /** Picking a deadline: the picked day is red. */
    deadline: Boolean,
    tag: String,
    /** Today (`YYYY-MM-DD`, the core's); null: the device's. */
    today: String? = null,
    /** The task's start, marked while the deadline is picked. */
    start: String? = null,
    /** The task's deadline, marked while the start is picked. */
    due: String? = null,
    /** The week's first day (0 Sunday, 1 Monday). */
    firstDay: Int = 1,
    onPick: (String) -> Unit,
) {
    val c = LocalColors.current
    val locale = locale()
    val todayDate = remember(today) { today?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now() }
    val picked = remember(selected) { selected?.let { runCatching { LocalDate.parse(it) }.getOrNull() } }
    // The month shown: the picked day's, else today's (as "YYYY-MM", so a rotation keeps it).
    var shownKey by rememberSaveable { mutableStateOf(YearMonth.from(picked ?: todayDate).toString()) }
    val shown = YearMonth.parse(shownKey)
    val motion = LocalMotion.current
    val scope = rememberCoroutineScope()
    val slide = remember { Animatable(0f) }
    val travel = with(LocalDensity.current) { 32.dp.toPx() }
    val haptic = LocalHapticFeedback.current
    // Another month slides in from its side (the web's month-in); a day in the shown month doesn't.
    fun toMonth(next: YearMonth) {
        val dir = next.compareTo(shown).coerceIn(-1, 1)
        shownKey = next.toString()
        if (dir == 0 || motion.reduced) return
        scope.launch {
            slide.snapTo(dir * travel)
            slide.animateTo(0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out))
        }
    }
    // The core's answer (or a tile) moves the picked day: its month comes into view. Only a new
    // pick does (the last one kept across a rotation, which would else take back the month browsed).
    var applied by rememberSaveable { mutableStateOf(selected) }
    LaunchedEffect(selected) {
        if (selected == applied) return@LaunchedEffect
        applied = selected
        picked?.let { YearMonth.from(it) }?.takeIf { it != shown }?.let { toMonth(it) }
    }
    val span = if (start != null && due != null && start < due) start to due else null
    val weekdays = remember(firstDay, locale) {
        (0 until 7).map { k -> java.time.DayOfWeek.of(((firstDay + k + 6) % 7) + 1).let { it.getDisplayName(TextStyle.SHORT_STANDALONE, locale).take(2) to it.getDisplayName(TextStyle.FULL_STANDALONE, locale) } }
    }
    val days = remember(shown, firstDay) { monthDays(shown, firstDay) }
    val title = remember(shown, locale) { pattern(locale, "MMMMyyyy").format(shown) }
    val prev = stringResource(R.string.month_previous)
    val next = stringResource(R.string.month_next)
    val goToday = stringResource(R.string.calendar_go_today)
    val names = remember(locale) { pattern(locale, "EEEEdMMMMyyyy") }
    val todayWord = stringResource(R.string.day_today)
    val startWord = stringResource(R.string.month_day_start)
    val deadlineWord = stringResource(R.string.deadline)
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).testTag(tag)) {
        Row(Modifier.fillMaxWidth().heightIn(min = HEAD), verticalAlignment = Alignment.CenterVertically) {
            // The month's name turns it with TalkBack's actions (a focusable node: the grid isn't one).
            Txt(
                title,
                Type.sheetTitle,
                c.foreground,
                Modifier.weight(1f).padding(start = 4.dp).semantics {
                    heading()
                    customActions = listOf(
                        CustomAccessibilityAction(prev) { toMonth(shown.minusMonths(1)); true },
                        CustomAccessibilityAction(next) { toMonth(shown.plusMonths(1)); true },
                    )
                }.testTag("$tag-title"),
                maxLines = 1,
            )
            NavButton(prev, "$tag-prev", onClick = { toMonth(shown.minusMonths(1)) }) { Ico(LucidePaths.ChevronLeft, c.mutedForeground, 18.dp) }
            val onToday = shown == YearMonth.from(todayDate)
            NavButton(goToday, "$tag-today", Modifier.alpha(if (onToday) 0.4f else 1f), onClick = { toMonth(YearMonth.from(todayDate)) }) {
                Box(Modifier.size(10.dp).border(1.5.dp, c.mutedForeground, CircleShape))
            }
            NavButton(next, "$tag-next", onClick = { toMonth(shown.plusMonths(1)) }) { Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp) }
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = WEEKDAYS), verticalAlignment = Alignment.CenterVertically) {
            for ((short, full) in weekdays) {
                Txt(short, Type.xs, c.mutedForeground, Modifier.weight(1f).clearAndSetSemantics { contentDescription = full }, align = TextAlign.Center, maxLines = 1)
            }
        }
        var swiped = 0f
        Column(
            Modifier
                .fillMaxWidth()
                .graphicsLayer {
                    translationX = slide.value
                    alpha = 1f - abs(slide.value) / travel
                }
                // @feature:tasks.date-picker-swipe
                // A swipe sideways turns the month; up and down still move the sheet.
                .pointerInput(shown) {
                    detectHorizontalDragGestures(
                        onDragStart = { swiped = 0f },
                        onDragEnd = {
                            if (abs(swiped) >= 40.dp.toPx()) {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                toMonth(shown.plusMonths(if (swiped < 0) 1 else -1))
                            }
                        },
                    ) { change, dx ->
                        change.consume()
                        swiped += dx
                    }
                }
                .semantics { collectionInfo = CollectionInfo(rowCount = 6, columnCount = 7) }
                .testTag("$tag-days"),
        ) {
            for (week in days.chunked(7)) {
                // (As tall as its tallest day: the circle, or a larger text's number.)
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    for (d in week) {
                        val iso = d.toString()
                        Day(
                            d,
                            picked = d == picked,
                            today = d == todayDate,
                            outside = YearMonth.from(d) != shown,
                            deadline = deadline,
                            mark = when {
                                !deadline && iso == due && d != picked -> Mark.Deadline
                                deadline && iso == start && d != picked -> Mark.Start
                                else -> null
                            },
                            shade = span?.let { (a, b) -> shadeOf(iso, a, b) },
                            label = names.format(d),
                            // TalkBack: what the day's colours say (today, the start, the deadline).
                            state = listOfNotNull(
                                todayWord.takeIf { d == todayDate },
                                startWord.takeIf { iso == start },
                                deadlineWord.takeIf { iso == due },
                            ).joinToString(", "),
                            tag = "$tag-day-$iso",
                            modifier = Modifier.weight(1f),
                        ) { onPick(iso) }
                    }
                }
            }
        }
    }
}

/** A day's mark: the date not being picked (the start amber, the deadline red). */
private enum class Mark { Start, Deadline }

/** Where a day is in the shaded span: inside it, or its first or last (shaded on the inner half). */
private enum class Shade { Inside, First, Last }

private fun shadeOf(day: String, from: String, to: String): Shade? = when {
    day == from -> Shade.First
    day == to -> Shade.Last
    day > from && day < to -> Shade.Inside
    else -> null
}

@Composable
private fun Day(
    date: LocalDate,
    picked: Boolean,
    today: Boolean,
    outside: Boolean,
    deadline: Boolean,
    mark: Mark?,
    shade: Shade?,
    label: String,
    state: String,
    tag: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val soft = c.destructiveSoft
    Box(
        modifier
            .fillMaxHeight()
            .drawBehind {
                val brush = when (shade) {
                    Shade.Inside -> SolidColor(soft)
                    Shade.First -> halfBrush(Color.Transparent, soft)
                    Shade.Last -> halfBrush(soft, Color.Transparent)
                    null -> return@drawBehind
                }
                if (mark == null) return@drawBehind drawRect(brush)
                // A ringed day is one tone inside its ring: the span stops at it, not half way through.
                val circle = Path().apply { addOval(Rect(center, DAY.toPx() / 2)) }
                clipPath(circle, ClipOp.Difference) { drawRect(brush) }
            }
            .selectable(selected = picked, interactionSource = null, indication = ripple(bounded = false, radius = DAY / 2), role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                if (state.isNotEmpty()) stateDescription = state
            }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        val fill = when {
            picked -> if (deadline) c.destructive else c.state
            mark == Mark.Start -> c.warning.copy(alpha = 0.1f)
            mark == Mark.Deadline -> soft
            else -> Color.Transparent
        }
        val ring = when (mark) {
            Mark.Start -> c.warning
            Mark.Deadline -> c.destructive
            null -> null
        }
        Box(
            Modifier
                .size(DAY)
                .background(fill, CircleShape)
                .then(if (ring != null) Modifier.border(1.5.dp, ring, CircleShape) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            val ink = when {
                picked -> if (deadline) c.onDestructive else c.stateForeground
                mark == Mark.Start -> c.warning
                mark == Mark.Deadline -> c.destructive
                today -> c.today
                outside -> c.mutedForeground
                else -> c.foreground
            }
            val bold = picked || today || mark != null
            Txt(date.dayOfMonth.toString(), if (bold) Type.rowSemibold else Type.row, ink, Modifier.clearAndSetSemantics {}, align = TextAlign.Center)
        }
        if (mark == Mark.Deadline) {
            Box(Modifier.align(Alignment.TopEnd).padding(end = 2.dp).clearAndSetSemantics {}) { Ico(LucidePaths.Hourglass, c.destructive, 10.dp) }
        }
    }
}

@Composable
private fun NavButton(label: String, tag: String, modifier: Modifier = Modifier, onClick: () -> Unit, icon: @Composable () -> Unit) {
    PressBox(
        onClick = onClick,
        modifier = modifier.size(NAV).semantics { contentDescription = label }.testTag(tag),
        shape = CircleShape,
    ) { icon() }
}

/**
 * The six weeks the month shows, from the [firstDay] (0 Sunday, 1 Monday) on or before its first:
 * 42 days, the neighbouring months' included (the web's `fixedWeeks`).
 */
internal fun monthDays(month: YearMonth, firstDay: Int): List<LocalDate> {
    val first = month.atDay(1)
    // java.time's Monday is 1 … Sunday 7; the week's first day as 0 Sunday … 6 Saturday.
    val back = (first.dayOfWeek.value % 7 - firstDay + 7) % 7
    val from = first.minusDays(back.toLong())
    return List(42) { from.plusDays(it.toLong()) }
}

private val HEAD = 36.dp
private val NAV = 36.dp
private val WEEKDAYS = 24.dp
/** A week's row, and the picked day's circle (the web's h-9.5). */
private val DAY = 38.dp

/** Half [left], half [right], with a hard edge: a shaded span's first or last day. */
private fun halfBrush(left: Color, right: Color) = Brush.horizontalGradient(0f to left, 0.5f to left, 0.5f to right, 1f to right)
