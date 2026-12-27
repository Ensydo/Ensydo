package com.ensydo.nativeapp.screens.routines

import android.icu.text.RelativeDateTimeFormatter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import com.ensydo.nativeapp.ui.Switch
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PickedCheck
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.CircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CalendarRange
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Flame
import com.ensydo.nativeapp.ui.lucide.Grip
import com.ensydo.nativeapp.ui.lucide.LayoutList
import com.ensydo.nativeapp.ui.lucide.Table
import com.ensydo.nativeapp.ui.lucide.TextAlignStart
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.segmentColors
import com.ensydo.nativeapp.ui.segmentTrack
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlin.math.abs

/*
 * The Routines page's cards (`HabitCard.svelte` with `HabitHistory.svelte`: Week, Month, Year),
 * its Compact lines (`ListHabitRow.svelte`) and the view switch (`HABITS_VIEWS.phone`, the
 * header's View menu). What a card shows is the core's ([Routine]); taps go back to it.
 */

/** A view's label (`habitsViewLabel`). */
@Composable
internal fun viewLabel(v: RoutinesView): String = stringResource(
    when (v) {
        RoutinesView.Week -> R.string.habits_view_week
        RoutinesView.Month -> R.string.habits_view_month
        RoutinesView.Year -> R.string.habits_view_year
        RoutinesView.Table -> R.string.habits_view_table
        RoutinesView.Compact -> R.string.habits_view_compact
    },
)

/** A view's icon (`HABITS_VIEW_ICONS`). */
internal fun viewIcon(v: RoutinesView): List<String> = when (v) {
    RoutinesView.Week -> LucidePaths.CalendarRange
    RoutinesView.Month -> LucidePaths.CalendarDays
    RoutinesView.Year -> LucidePaths.Grip
    RoutinesView.Table -> LucidePaths.Table
    RoutinesView.Compact -> LucidePaths.LayoutList
}

/**
 * The view switch: the header View button's menu (stock M3), the phone's five views in the web's
 * order, each with its icon, the one shown ticked; in Table, the table's [days] under them
 * ([RoutinesDaysChoice], `RoutinesViewChoices.svelte`), which [onDays] picks without closing it.
 */
// @feature:habits.page
@Composable
internal fun RoutinesViewMenu(
    expanded: Boolean,
    shown: RoutinesView?,
    onDismiss: () -> Unit,
    days: RoutinesDays? = null,
    onDays: (RoutinesDays) -> Unit = {},
    /** Group by and Description (`RoutinesViewChoices.svelte`); none: not offered (the list's routines). */
    by: RoutinesGroupBy? = null,
    onBy: (RoutinesGroupBy) -> Unit = {},
    descriptions: Boolean = false,
    onDescriptions: (Boolean) -> Unit = {},
    /** What the marks mean, in its sheet; null: not offered. */
    onLegend: (() -> Unit)? = null,
    onPick: (RoutinesView) -> Unit,
) {
    val c = com.ensydo.nativeapp.ui.LocalColors.current
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(Radii.radiusXl),
        modifier = Modifier.testTag("routines-views"),
    ) {
        Txt(stringResource(R.string.habits_view), Type.label, c.mutedForeground, Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
        for (v in RoutinesView.entries) {
            val on = v == shown
            DropdownMenuItem(
                text = { Txt(viewLabel(v), Type.row, c.foreground) },
                onClick = { onPick(v) },
                modifier = Modifier.testTag("routines-view-" + v.core).semantics { selected = on },
                leadingIcon = { Ico(viewIcon(v), c.mutedForeground, 18.dp) },
                trailingIcon = if (on) ({ PickedCheck() }) else null,
                colors = menuItemColors(),
                contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
            )
        }
        if (by != null) RoutinesGroupChoice(by, onBy)
        if (shown == RoutinesView.Table && days != null) RoutinesDaysChoice(days, onDays)
        if (by != null) {
            DropdownMenuItem(
                text = { Txt(stringResource(R.string.view_description), Type.row, c.foreground) },
                onClick = { onDescriptions(!descriptions) },
                modifier = Modifier.semantics { role = Role.Switch; toggleableState = ToggleableState(descriptions) }.testTag("routines-view-description"),
                leadingIcon = { Ico(LucidePaths.TextAlignStart, c.mutedForeground, 18.dp) },
                trailingIcon = { Switch(checked = descriptions, onCheckedChange = null) },
                colors = menuItemColors(),
                contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
            )
        }
        if (onLegend != null) {
            DropdownMenuItem(
                text = { Txt(stringResource(R.string.routines_legend), Type.row, c.foreground) },
                onClick = { onDismiss(); onLegend() },
                modifier = Modifier.testTag("routines-legend-open"),
                leadingIcon = { Ico(LucidePaths.CircleQuestionMark, c.mutedForeground, 18.dp) },
                trailingIcon = { Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp) },
                colors = menuItemColors(),
                contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
            )
        }
    }
}

/** The View menu's Group by (`routines_group_by`): Categories or Lists, as the Days choice. */
// @feature:habits.page
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RoutinesGroupChoice(on: RoutinesGroupBy, onPick: (RoutinesGroupBy) -> Unit) {
    val c = com.ensydo.nativeapp.ui.LocalColors.current
    Column(Modifier.widthIn(min = 232.dp).fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
        Txt(stringResource(R.string.routines_group_by), Type.label, c.mutedForeground, Modifier.padding(bottom = 6.dp))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().segmentTrack().testTag("routines-view-group")) {
            for (b in RoutinesGroupBy.entries) {
                SegmentedButton(
                    selected = b == on,
                    onClick = { if (b != on) onPick(b) },
                    shape = CircleShape,
                    modifier = Modifier.testTag("routines-view-group-" + b.core),
                    icon = {},
                    colors = segmentColors(),
                    contentPadding = PaddingValues(horizontal = 4.dp, vertical = 8.dp),
                ) {
                    val label = stringResource(if (b == RoutinesGroupBy.Category) R.string.routines_group_categories else R.string.routines_group_lists)
                    Txt(label, Type.row, if (b == on) c.foreground else c.mutedForeground, maxLines = 1)
                }
            }
        }
    }
}

/**
 * Today's check (`HabitCheck.svelte`): a ring in the routine's colour, filled with a tick once
 * done, else filled as far as today got (Avoid's slips calm orange). A tap is the ring's
 * ([onTap]); a hold opens the day's Add sheet ([onHold]). The fill moves with the Animations
 * setting, still when it's off.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun RoutineCheck(r: Routine, ink: RoutineInk, c: EnsydoColors, size: Dp, modifier: Modifier = Modifier, onTap: () -> Unit, onHold: () -> Unit) {
    val avoid = r.kind == "avoid"
    val done = !avoid && r.done
    val slipped = avoid && r.fraction > 0
    val mark = if (slipped) c.tintTone("orange").fill else ink.mark
    val motion = LocalMotion.current
    val shown by animateFloatAsState(
        r.fraction.toFloat().coerceIn(0f, 1f),
        motion.tween(EnsydoTokens.duration.fade),
        label = "routine-check",
    )
    val name = r.name.ifEmpty { stringResource(R.string.untitled) }
    val said = when {
        avoid -> stringResource(R.string.routine_card_slip_log_for, name)
        r.more -> stringResource(R.string.habit_add_one, name)
        else -> stringResource(R.string.habit_check, name)
    }
    val add = stringResource(R.string.routine_card_add)
    val how = if (done) stringResource(R.string.habit_state_done) else progressWords(r.progress)
    Box(
        modifier
            .size(size + 16.dp)
            .clip(CircleShape)
            .combinedClickable(role = Role.Button, onLongClickLabel = add, onLongClick = onHold, onClick = onTap)
            .semantics {
                contentDescription = said
                how?.let { stateDescription = it }
            }
            .testTag("routine-check"),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(size)
                .then(
                    if (done) {
                        Modifier.background(mark, CircleShape)
                    } else {
                        Modifier
                            .clip(CircleShape)
                            .drawBehind {
                                if (shown > 0f) drawArc(mark.copy(alpha = if (slipped) 0.45f else 0.30f), -90f, 360f * shown, useCenter = true)
                            }
                            .border(2.dp, mark, CircleShape)
                    },
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (done) Ico(LucidePaths.Check, ink.on, size * 0.62f, stroke = 3f)
        }
    }
}

/** How far today ("4/6", "12 / 20 pages"), as the card says it; null for once a day. */
@Composable
private fun progressWords(p: Progress?): String? = p?.let {
    if (it.unit == null) num(it.done) + "/" + num(it.need) else ofText(it.done, it.need, it.unit)
}

/**
 * A routine's card (`HabitCard.svelte`): its icon on a tile, its name, a line of what it is (its
 * kind, how often or when it's due, how far today, its streak, its label) and today's check; under
 * them its history in the page's [view]. [dense]: Month's cards side by side, one thing under the
 * name and the month without numbers. A tap on the card opens the details; one on a past day of
 * Week or Month checks it in through the core ([onDay]); Year's squares take none.
 */
// @feature:habits.page
@Composable
internal fun RoutineCard(
    r: Routine,
    view: RoutinesView,
    today: String,
    /** Week: the days' heads (the page's [RoutinesModel.days]). */
    days: List<DayHead>,
    month: MonthHead?,
    c: EnsydoColors,
    modifier: Modifier = Modifier,
    dense: Boolean = false,
    onDay: (date: String) -> Unit = {},
    onRing: () -> Unit = {},
    onHold: () -> Unit = {},
    /** @feature:habits.categories: held, the card is dragged onto a category; none in its copy. */
    drag: RoutineDrag? = null,
    /** Its Move to category… for TalkBack (the file sheet). */
    onFile: ((String) -> Unit)? = null,
    onOpen: () -> Unit,
) {
    val ink = c.routineInk(r.color)
    val gap = if (dense) 8.dp else 12.dp
    // (a hold on the check is its Add sheet, not a drag)
    val ring = remember { arrayOfNulls<LayoutCoordinates>(2) }
    val moveLabel = stringResource(R.string.habit_move_to_category)
    Column(
        modifier
            .onPlaced { ring[0] = it }
            .lifts(drag, r, skip = { p -> ringHit(ring, p) }) {
                RoutineCard(r, view, today, days, month, c, Modifier, dense) {}
            }
            .semantics { moveToCategory(moveLabel, r, onFile).takeIf { it.isNotEmpty() }?.let { customActions = it } }
            .clip(RoundedCornerShape(EnsydoTokens.radius.surface))
            .background(ink.ink.copy(alpha = if (c.dark) 0.07f else 0.04f))
            .tap { onOpen() }
            .padding(if (dense) 8.dp else 12.dp)
            .testTag("routine-card"),
        verticalArrangement = Arrangement.spacedBy(gap),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(gap)) {
            Box(
                Modifier.size(32.dp).background(ink.ink.copy(alpha = if (c.dark) 0.12f else 0.08f), RoundedCornerShape(EnsydoTokens.radius.control)),
                contentAlignment = Alignment.Center,
            ) { RoutineIcon(r.icon, ink.icon, 18.dp) }
            Column(Modifier.weight(1f)) {
                Txt(r.name.ifEmpty { stringResource(R.string.untitled) }, Type.bodyMedium, c.foreground, Modifier.testTag("routine-card-name"))
                // Its description, when the View menu shows them (habits.description).
                r.description?.let { Txt(it, Type.micro, c.mutedForeground, Modifier.testTag("routine-card-description"), maxLines = 1) }
                if (dense) {
                    DenseLine(r, c)
                } else {
                    CardLine(r, c)
                    ChoreLine(r, c)
                }
            }
            // The ring on the days' right edge (1 dp inside the card's padding): its touch room, 8 dp, reaches past it.
            if (r.takesPart) RoutineCheck(r, ink, c, 28.dp, Modifier.offset(x = 7.dp).onPlaced { ring[1] = it }, onRing, onHold)
        }
        when {
            !r.takesPart && !r.watching -> Txt(stringResource(R.string.habit_not_joined), Type.xs, c.mutedForeground, maxLines = 3)
            view == RoutinesView.Week -> WeekStrip(r, days, today, ink, c, if (r.watching) null else onDay)
            view == RoutinesView.Month && month != null -> MonthGrid(r, month, today, ink, c, dense, if (r.watching) null else onDay)
            view == RoutinesView.Year -> YearGrid(r.year, today, r.kind, ink, c)
            else -> Unit
        }
    }
}

/** The line under the name: the kind's mark, when it's due, Avoid's days without or how often; how far today; the streak; the label. */
@Composable
private fun CardLine(r: Routine, c: EnsydoColors) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Ico(kindIcon(r.kind), c.kindColor(r.kind), 12.dp)
        val due = dueLabel(r.dueIn)
        val streak = r.streak?.toInt() ?: 0
        when {
            due != null -> Txt(due, Type.xs, if ((r.dueIn ?: 0) < 0) c.warning else c.mutedForeground, Modifier.weight(1f, fill = false))
            r.kind == "avoid" -> Txt(pluralStringResource(R.plurals.routine_card_days_without, streak, streak), Type.xs, c.foreground, Modifier.weight(1f, fill = false))
            else -> Txt(oftenLabel(r.often), Type.xs, c.mutedForeground, Modifier.weight(1f, fill = false))
        }
        progressWords(r.progress)?.let { Txt(it, Type.xs, c.foreground) }
        if (r.kind == "build" && streak > 0) Streak(streak, c)
        r.label?.let { Txt(it.ifEmpty { stringResource(R.string.untitled) }, Type.xs, c.mutedForeground, Modifier.weight(1f, fill = false)) }
    }
}

/**
 * A chore's second line: whose turn it is and who did it last (`HabitCard.svelte`'s `habit-turn`,
 * `habit-last`); nothing when neither is known. [wraps]: under each other where they don't fit
 * beside each other (the details), else the last one is cut.
 */
// @feature:habits.chores
@Composable
internal fun ChoreLine(r: Routine, c: EnsydoColors, modifier: Modifier = Modifier, wraps: Boolean = false) {
    val turn = when {
        r.yourTurn -> stringResource(R.string.routine_card_turn_you)
        r.turn != null && r.turnName.isNotEmpty() -> stringResource(R.string.routine_card_turn, r.turnName)
        else -> null
    }
    val last = r.last?.takeIf { it.you || it.name.isNotEmpty() }?.let {
        val ago = daysAgo(it.days)
        if (it.you) stringResource(R.string.routine_card_last_you, ago) else stringResource(R.string.routine_card_last, it.name, ago)
    }
    if (turn == null && last == null) return
    val lines = if (wraps) atLarge() else 1
    val words: @Composable () -> Unit = {
        turn?.let { Txt(it, Type.xs, c.foreground, Modifier.testTag("routine-turn"), maxLines = lines) }
        last?.let { Txt(it, Type.xs, c.mutedForeground, Modifier.testTag("routine-last"), maxLines = lines) }
    }
    if (wraps) {
        FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) { words() }
    } else {
        Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) { words() }
    }
}

/** "25 days ago", "yesterday", "today", in the user's language as the web's `Intl.RelativeTimeFormat` (`daysAgo`). */
@Composable
private fun daysAgo(days: Long): String {
    val f = RelativeDateTimeFormatter.getInstance(LocalConfiguration.current.locales[0])
    val named = when (days) {
        // (Checked in where it's a day later already.)
        -1L -> RelativeDateTimeFormatter.Direction.NEXT
        0L -> RelativeDateTimeFormatter.Direction.THIS
        1L -> RelativeDateTimeFormatter.Direction.LAST
        2L -> RelativeDateTimeFormatter.Direction.LAST_2
        else -> null
    }
    // (Only some languages have a word for two days ago.)
    named?.let { f.format(it, RelativeDateTimeFormatter.AbsoluteUnit.DAY) }?.takeIf { it.isNotEmpty() }?.let { return it }
    return f.format(abs(days).toDouble(), if (days < 0) RelativeDateTimeFormatter.Direction.NEXT else RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.RelativeUnit.DAYS)
}

/** Side by side: one thing under the name, what tells most about now (when it's due, days without, how far today, the streak, else how often). */
@Composable
private fun DenseLine(r: Routine, c: EnsydoColors) {
    val streak = r.streak?.toInt() ?: 0
    val due = dueLabel(r.dueIn)
    val progress = progressWords(r.progress)
    when {
        due != null -> Txt(due, RoutineType.micro, if ((r.dueIn ?: 0) < 0) c.warning else c.mutedForeground)
        r.kind == "avoid" -> Txt(pluralStringResource(R.plurals.routine_card_days_without, streak, streak), RoutineType.micro, c.foreground)
        progress != null -> Txt(progress, RoutineType.micro, c.foreground)
        streak > 0 -> Streak(streak, c)
        else -> Txt(oftenLabel(r.often), RoutineType.micro, c.mutedForeground)
    }
}

@Composable
private fun Streak(n: Int, c: EnsydoColors) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.testTag("routine-card-streak")) {
        Ico(LucidePaths.Flame, c.warning, 12.dp)
        Spacer(Modifier.width(2.dp))
        Txt(n.toString(), Type.xs, c.foreground)
    }
}

/** Week: the 7 days ending today, each under its weekday's letter ([heads], the page's) (`HabitHistory` week). */
// @feature:habits.past-days
@Composable
private fun WeekStrip(r: Routine, heads: List<DayHead>, today: String, ink: RoutineInk, c: EnsydoColors, onDay: ((String) -> Unit)?) {
    Row(Modifier.fillMaxWidth().padding(1.dp).testTag("routine-week"), horizontalArrangement = Arrangement.SpaceBetween) {
        for ((d, head) in r.week.zip(heads)) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Txt(weekdayLetter(head.weekday), RoutineType.micro, c.mutedForeground)
                val tap = if (onDay == null || d.ahead) Modifier else Modifier.clip(CircleShape).tap { onDay(d.date) }
                DayMark(d, d.date == today, r.kind, ink, c, 28.dp, DayShape, tap.saysDay(d, r.name, today).testTag("routine-day"))
            }
        }
    }
}

/** Month: this month's calendar, its weekdays' letters over the days after the blanks before the 1st (`HabitHistory` month); [dense] without numbers. */
// @feature:habits.past-days
@Composable
private fun MonthGrid(r: Routine, head: MonthHead, today: String, ink: RoutineInk, c: EnsydoColors, dense: Boolean, onDay: ((String) -> Unit)?) {
    val gap = if (dense) 2.dp else 4.dp
    // The grid measures its width once: a day is a seventh of it, less the gaps.
    BoxWithConstraints(Modifier.fillMaxWidth().padding(1.dp).testTag("routine-month")) {
        val cell = (maxWidth - gap * 6) / 7
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (w in head.weekdays) Txt(weekdayLetter(w), RoutineType.micro, c.mutedForeground, Modifier.width(cell), align = TextAlign.Center)
            }
            val weeks = (head.pad + r.month.size + 6) / 7
            for (week in 0 until weeks) {
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    for (i in 0 until 7) {
                        val d = r.month.getOrNull(week * 7 + i - head.pad)
                        if (d == null) {
                            Spacer(Modifier.size(cell))
                        } else {
                            val tap = if (onDay == null || d.ahead) Modifier else Modifier.clip(CircleShape).tap { onDay(d.date) }
                            // No tick or number on a dense day: its fill says it (the web's dense month).
                            DayMark(d, d.date == today, r.kind, ink, c, cell, DayShape, tap.saysDay(d, r.name, today).testTag("routine-day"), content = if (dense) ({}) else null)
                        }
                    }
                }
            }
        }
    }
}

/** A year square's side and the gap between squares (`HabitHistory` year: 10 px squares, 3 px apart). */
private val SQUARE = 10.dp
private val SQUARE_GAP = 3.dp

/**
 * Year: a square a day, a column a week, the last weeks that fit, right-aligned (`HabitHistory`
 * year), drawn in one canvas: squares filled by state ([dayFill]), not-due days outlined, today
 * ringed as [DayMark] rings it; days after today left blank.
 */
@Composable
internal fun YearGrid(days: List<RoutineDay>, today: String?, kind: String, ink: RoutineInk, c: EnsydoColors, modifier: Modifier = Modifier) {
    if (days.isEmpty()) return
    val weeks = days.size / 7
    Canvas(modifier.fillMaxWidth().height(SQUARE * 7 + SQUARE_GAP * 6 + 2.dp).testTag("routine-year")) {
        val side = SQUARE.toPx()
        val step = side + SQUARE_GAP.toPx()
        val inset = 1.dp.toPx()
        val corner = CornerRadius(2.dp.toPx())
        val fit = ((size.width - 2 * inset + SQUARE_GAP.toPx()) / step).toInt().coerceIn(1, weeks.coerceAtLeast(1))
        val first = weeks - fit
        val right = size.width - inset
        for (w in 0 until fit) {
            val x = right - (fit - w) * step + SQUARE_GAP.toPx()
            for (k in 0 until 7) {
                val d = days.getOrNull((first + w) * 7 + k) ?: continue
                if (d.ahead) continue
                val at = Offset(x, inset + k * step)
                val isToday = d.date == today
                val full = d.state == "done" || d.state == "kept" || d.state == "over"
                // A full today on the light page: a ring around its fill, clear of it (as [DayMark]).
                val gap = if (isToday && full && !c.dark) 3.dp.toPx() else 0f
                drawRoundRect(c.dayFill(d.state, ink, small = true), at + Offset(gap, gap), Size(side - 2 * gap, side - 2 * gap), corner)
                if (d.state == "off") ring(c.border, at, side, 1.dp.toPx(), corner)
                if (isToday) {
                    when {
                        c.dark -> ring(c.foreground.copy(alpha = 0.6f), at, side, 1.dp.toPx(), corner)
                        full -> ring(ink.mark, at, side, 1.5.dp.toPx(), corner)
                        else -> ring(ink.mark, at, side, 2.dp.toPx(), corner)
                    }
                }
            }
        }
    }
}

/** A square's outline [width] wide, inside its edge. */
private fun DrawScope.ring(color: Color, at: Offset, side: Float, width: Float, corner: CornerRadius) {
    val half = width / 2
    drawRoundRect(color, at + Offset(half, half), Size(side - width, side - width), corner, style = Stroke(width))
}

/**
 * Compact: a line each (`ListHabitRow.svelte`): today's check (or its icon when the user isn't
 * in), the name and how far today; a tap on the line opens the details.
 */
// @feature:habits.page
@Composable
internal fun RoutineLine(
    r: Routine,
    c: EnsydoColors,
    modifier: Modifier = Modifier,
    onRing: () -> Unit = {},
    onHold: () -> Unit = {},
    /** @feature:habits.categories: held, the line is dragged onto a category; none in its copy. */
    drag: RoutineDrag? = null,
    /** Its Move to category… for TalkBack (the file sheet). */
    onFile: ((String) -> Unit)? = null,
    onOpen: () -> Unit,
) {
    val ink = c.routineInk(r.color)
    // (a hold on the check is its Add sheet, not a drag)
    val ring = remember { arrayOfNulls<LayoutCoordinates>(2) }
    val moveLabel = stringResource(R.string.habit_move_to_category)
    Row(
        modifier
            .onPlaced { ring[0] = it }
            .lifts(drag, r, skip = { p -> ringHit(ring, p) }) { RoutineLine(r, c) {} }
            .semantics { moveToCategory(moveLabel, r, onFile).takeIf { it.isNotEmpty() }?.let { customActions = it } }
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(EnsydoTokens.radius.row))
            .tap { onOpen() }
            .padding(end = 8.dp)
            .testTag("routine-line"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (r.takesPart) {
            RoutineCheck(r, ink, c, 21.dp, Modifier.onPlaced { ring[1] = it }, onTap = onRing, onHold = onHold)
        } else {
            Box(Modifier.size(37.dp), contentAlignment = Alignment.Center) { RoutineIcon(r.icon, ink.icon, 16.dp) }
        }
        Txt(r.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground, Modifier.weight(1f).padding(start = 2.dp))
        if (r.takesPart) progressWords(r.progress)?.let { Txt(it, Type.xs, c.mutedForeground, Modifier.padding(start = 8.dp)) }
    }
}

/** Room around a cell so rows of cards line up: [n] cells in a row of [columns], the rest blank. */
@Composable
internal fun CardRow(columns: Int, modifier: Modifier = Modifier, cell: @Composable (Int, Modifier) -> Unit, n: Int) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (i in 0 until columns) {
            if (i < n) cell(i, Modifier.weight(1f)) else Spacer(Modifier.weight(1f).height(1.dp))
        }
    }
}

/** A press at [p] in [ring]'s first (the card or line) lands on its second (the check). */
private fun ringHit(ring: Array<LayoutCoordinates?>, p: Offset): Boolean {
    val (whole, check) = ring
    if (whole == null || check == null || !whole.isAttached || !check.isAttached) return false
    return whole.localBoundingBoxOf(check).contains(p)
}
