package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.lucide.Ban
import com.ensydo.nativeapp.ui.lucide.BrushCleaning
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.SkipForward
import com.ensydo.nativeapp.ui.lucide.Sprout
import com.ensydo.nativeapp.ui.lucide.Target
import com.ensydo.nativeapp.ui.lucideSet
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.TextSizes
import java.text.NumberFormat
import java.time.DayOfWeek
import java.time.format.TextStyle as JTextStyle
import kotlin.math.roundToInt

/**
 * How routines look, shared by the page and the details (`routine-view.ts` `routineFill`, kit.css
 * "Routines' days on the light page", `HabitCheck.svelte`, `routine-kinds.ts`).
 */

/** A routine's colours: [mark] its days and check (the tint's fill, `tint-mark`), [ink] its washes and text, [on] the tick on a mark. */
@Immutable
data class RoutineInk(val mark: Color, val ink: Color, val on: Color, val icon: Color)

fun EnsydoColors.routineInk(color: String?): RoutineInk {
    if (!hasTint(color)) return RoutineInk(routineNeutral, routineNeutral, routineNeutralOn, mutedForeground)
    val t = tintTone(color)
    return RoutineInk(t.fill, t.ink, t.on, t.fill)
}

/** The day states that fill with the routine's colour. */
private val FULL = setOf("done", "kept")

/**
 * A day's fill by how it went (`routineFill`, and the light page's greys): done and kept full,
 * part done faint, missed and open grey, skipped and before the start fainter, not due outlined,
 * Avoid's slips orange (faint within the limit, full over it).
 */
fun EnsydoColors.dayFill(state: String, ink: RoutineInk, small: Boolean = false, ahead: Boolean = false): Color {
    val slip = tintTone("orange").fill
    return when {
        // (The light page draws days ahead as an outline.)
        ahead && !dark -> Color.Transparent
        // The year's small squares: a flat part fill; a round day: its pie on the grey ([DayMark]).
        state == "partial" && small -> ink.mark.copy(alpha = if (dark) 0.35f else 0.31f)
        state == "partial" -> if (dark) input else foreground.copy(alpha = 0.12f)
        else -> plainFill(state, ink, slip)
    }
}

private fun EnsydoColors.plainFill(state: String, ink: RoutineInk, slip: Color): Color {
    return when (state) {
        in FULL -> ink.mark
        "slip" -> slip.copy(alpha = 0.45f)
        "over" -> slip
        // (Dark: the kit's outline and input greys, a step lighter than the web's muted 10 % and
        // 20 %, which barely show on a card's wash.)
        "skipped", "none" -> if (dark) outline else foreground.copy(alpha = 0.06f)
        "off" -> Color.Transparent
        else -> if (dark) input else foreground.copy(alpha = 0.12f)
    }
}

/**
 * A day as a mark: [shape] filled by its state, not-due days outlined, today ringed (light: in the
 * routine's colour, a done day with a gap; dark: in the text's colour), and a tick on a done day
 * of a routine to do, or [content] in its place (the month's day numbers).
 */
@Composable
fun DayMark(
    day: RoutineDay,
    today: Boolean,
    kind: String,
    ink: RoutineInk,
    c: EnsydoColors,
    size: Dp,
    shape: Shape,
    modifier: Modifier = Modifier,
    content: (@Composable () -> Unit)? = null,
) {
    val full = day.state in FULL || day.state == "over"
    var m = modifier.size(size)
    if (today && !c.dark && full) {
        // A ring around the fill, 1.5 dp clear of it (box-shadow 0 0 0 1.5px bg, 0 0 0 3px currentColor).
        m = m.border(1.5.dp, ink.mark, shape)
    }
    Box(m, contentAlignment = Alignment.Center) {
        val inner = if (today && !c.dark && full) Modifier.size(size - 6.dp) else Modifier.size(size)
        val small = size < 16.dp
        var fill = inner.background(c.dayFill(day.state, ink, small, day.ahead), shape)
        if (day.state == "off") fill = fill.border(1.dp, c.border, shape)
        if (day.ahead && !c.dark) fill = fill.border(1.dp, c.foreground.copy(alpha = 0.12f), shape)
        val pie = day.pie
        if (day.state == "partial" && !small && pie != null) {
            // `dayPie`: the done share as a pie from the top, clockwise, in the routine's colour.
            fill = fill.clip(shape).drawBehind { drawArc(ink.mark, -90f, pie.toFloat(), useCenter = true) }
        }
        if (today) {
            fill = when {
                c.dark -> fill.border(1.dp, c.foreground.copy(alpha = 0.6f), shape)
                !full -> fill.border(2.dp, ink.mark, shape)
                else -> fill
            }
        }
        Box(fill, contentAlignment = Alignment.Center) {
            if (content != null) {
                content()
            } else if (day.state == "done" && kind != "avoid" && size >= 20.dp) {
                Ico(LucidePaths.Check, ink.on, 14.dp, stroke = 3f)
            } else if (day.state == "skipped" && size >= 20.dp) {
                // A skipped day says so (the web's `SkipMark`; the month's corner mark), not only by its faint fill (6zRmgfRH).
                Ico(LucidePaths.SkipForward, c.subtleForeground, 16.dp, stroke = 2.25f, modifier = Modifier.testTag("day-skipped"))
            }
        }
    }
}

/** A routine's own icon: an emoji it was given, else its target. */
@Composable
fun RoutineIcon(icon: String?, color: Color, size: Dp) {
    when {
        icon != null && icon.startsWith("emoji:") -> {
            // An icon as the others: larger letters leave its size, or it's cut in the box it's in.
            val density = LocalDensity.current
            val size = if (density.fontScale > 1f) with(density) { TextSizes.textBase.value.dp.toSp() } else TextSizes.textBase
            Txt(icon.removePrefix("emoji:"), TextStyle(fontSize = size), color)
        }
        icon != null && icon.startsWith("lucide:") -> {
            // Lucide's icons are read once, off the main thread; until then, the room it takes. A
            // name this Lucide doesn't have (a newer app's icon) draws the target.
            val paths = lucideSet()?.let { it.paths(icon.removePrefix("lucide:")) ?: LucidePaths.Target }
            if (paths != null) Ico(paths, color, size) else Box(Modifier.size(size))
        }
        else -> Ico(LucidePaths.Target, color, size)
    }
}

/** A kind's icon and colour (`ROUTINE_KIND_LOOK`). */
fun kindIcon(kind: String): List<String> = when (kind) {
    "avoid" -> LucidePaths.Ban
    "chore" -> LucidePaths.BrushCleaning
    else -> LucidePaths.Sprout
}

fun EnsydoColors.kindColor(kind: String): Color = tintTone(
    when (kind) {
        "avoid" -> "orange"
        "chore" -> "blue"
        else -> "green"
    },
).ink

@Composable
fun kindLabel(kind: String): String = stringResource(
    when (kind) {
        "avoid" -> R.string.routine_kind_avoid
        "chore" -> R.string.routine_kind_chore
        else -> R.string.routine_kind_build
    },
)

/** How often, in words: the message the core picked (`routine-view.ts` `oftenLabel`). */
@Composable
fun oftenLabel(often: OftenSays): String = when (often) {
    OftenSays.Daily -> stringResource(R.string.goal_label_daily)
    OftenSays.Weekdays -> stringResource(R.string.often_weekdays)
    OftenSays.TwiceADay -> stringResource(R.string.often_twice_day)
    OftenSays.FewDays -> stringResource(R.string.often_few_days)
    OftenSays.Never -> stringResource(R.string.often_never)
    OftenSays.EveryWeek -> stringResource(R.string.often_every_week)
    OftenSays.EveryMonth -> stringResource(R.string.often_every_month)
    is OftenSays.TimesWeek -> pluralStringResource(R.plurals.goal_label_weekly, often.count, often.count)
    is OftenSays.TimesMonth -> pluralStringResource(R.plurals.often_times_month, often.count, often.count)
    is OftenSays.TimesDay -> pluralStringResource(R.plurals.often_times_day, often.count, often.count)
    is OftenSays.OnDays -> {
        val locale = LocalConfiguration.current.locales[0]
        // (0 = Sunday; java.time counts Monday 1 … Sunday 7.)
        val names = often.days.joinToString(", ") { DayOfWeek.of(if (it == 0) 7 else it).getDisplayName(JTextStyle.SHORT, locale) }
        if (often.count == 1) names else pluralStringResource(R.plurals.often_times_day, often.count, often.count) + " · " + names
    }
    is OftenSays.AtMost -> when (often.per) {
        "week" -> pluralStringResource(R.plurals.often_at_most_week, often.count, often.count)
        "month" -> pluralStringResource(R.plurals.often_at_most_month, often.count, often.count)
        else -> pluralStringResource(R.plurals.often_at_most_day, often.count, often.count)
    }
    is OftenSays.AtMostAmount -> stringResource(
        R.string.routine_card_at_most,
        amountText(often.amount, often.unit),
        stringResource(
            when (often.per) {
                "week" -> R.string.routine_card_per_week
                "month" -> R.string.routine_card_per_month
                else -> R.string.routine_card_per_day
            },
        ),
    )
    is OftenSays.Every -> {
        val n = often.n
        val every = when (often.unit) {
            "week" -> pluralStringResource(R.plurals.often_every_weeks, n, n)
            "month" -> pluralStringResource(R.plurals.often_every_months, n, n)
            else -> pluralStringResource(R.plurals.often_every_days, n, n)
        }
        when {
            often.afterDone -> stringResource(R.string.often_after_done_label, every)
            often.onSchedule -> every + " · " + stringResource(R.string.repeat_on_schedule)
            else -> every
        }
    }
}

/** The streak's unit in words ("days in a row"). */
@Composable
fun streakLabel(unit: String?, n: Int): String = when (unit) {
    "week" -> pluralStringResource(R.plurals.streak_weeks, n, n)
    "month" -> pluralStringResource(R.plurals.routine_card_streak_months, n, n)
    "time", "interval" -> pluralStringResource(R.plurals.routine_card_streak_times, n, n)
    else -> pluralStringResource(R.plurals.streak_days, n, n)
}

/** A chore's due day in words, or null. */
@Composable
fun dueLabel(dueIn: Long?): String? = when {
    dueIn == null -> null
    dueIn == 0L -> stringResource(R.string.routine_card_due_today)
    dueIn > 0 -> pluralStringResource(R.plurals.routine_card_due_in, dueIn.toInt(), dueIn.toInt())
    else -> pluralStringResource(R.plurals.routine_card_overdue, (-dueIn).toInt(), (-dueIn).toInt())
}

/** A number as the web prints it: whole numbers without a fraction. */
fun num(n: Double): String = if (n == Math.floor(n) && !n.isInfinite()) n.toLong().toString() else n.toString()

/** An amount as a total: plain for times, else in its unit ([amountText]). */
@Composable
fun amount(n: Double, unit: String?): String = if (unit == null || unit == "times") num(n) else amountText(n, unit)

/** An amount in its unit (`routine-editor.ts` `amountValue`): "20 pages", "45 min", "1 h 30"; a unit of the user's own as typed. */
@Composable
fun amountText(n: Double, unit: String): String {
    if (unit == "min" && n >= 60) {
        val all = n.roundToInt()
        val h = num((all / 60).toDouble())
        val m = all % 60
        return if (m == 0) stringResource(R.string.amount_hours, h) else stringResource(R.string.amount_hours_minutes, h, m.toString())
    }
    return stringResource(R.string.amount_value, num(n), unitWord(unit, n))
}

/** A day's amount of its goal (`ofText`): "12 / 20 pages", "45 min / 1 h 30". */
@Composable
fun ofText(n: Double, need: Double, unit: String): String =
    (if (unit == "min" && need >= 60) amountText(n, unit) else num(n)) + " / " + amountText(need, unit)

/** The unit's word for [n] (`unitWord`): "pages", "min", a unit of the user's own as typed. */
@Composable
fun unitWord(unit: String, n: Double): String {
    val count = n.roundToInt()
    return when (unit) {
        "times" -> pluralStringResource(R.plurals.amount_unit_times, count)
        "pages" -> pluralStringResource(R.plurals.amount_unit_pages, count)
        "glasses" -> pluralStringResource(R.plurals.amount_unit_glasses, count)
        "min" -> stringResource(R.string.amount_unit_min)
        "km" -> stringResource(R.string.amount_unit_km)
        "ml" -> stringResource(R.string.amount_unit_ml)
        else -> unit
    }
}

fun percent(rate: Double): String = NumberFormat.getPercentInstance().format(rate)

/** The page's text styles the shared [com.ensydo.nativeapp.ui.Type] has no name for (all from the generated sizes). */
object RoutineType {
    val micro = TextStyle(fontSize = TextSizes.textMicro, lineHeight = 13.sp)
    val microSemibold = micro.copy(fontWeight = FontWeights.fontSemibold)
    val heading = TextStyle(fontSize = TextSizes.textBase, lineHeight = LineHeights.textBase, fontWeight = FontWeights.fontSemibold)
    val streak = TextStyle(fontSize = TextSizes.text2xl, lineHeight = TextSizes.text2xl, fontWeight = FontWeights.fontSemibold)
    val lead = TextStyle(fontSize = TextSizes.textLg, lineHeight = 22.sp, fontWeight = FontWeights.fontSemibold)
    val value = TextStyle(fontSize = TextSizes.textSm, lineHeight = LineHeights.textSm, fontWeight = FontWeights.fontSemibold)
    val xsMedium = TextStyle(fontSize = TextSizes.textXs, lineHeight = LineHeights.textXs, fontWeight = FontWeights.fontMedium)
}

/** Shapes of the marks: round days, the year's small squares. */
val DayShape: Shape = CircleShape
val YearShape: Shape = RoundedCornerShape(2.dp)
