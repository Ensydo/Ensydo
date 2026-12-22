package com.ensydo.nativeapp.ui.dates

import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Minus
import com.ensydo.nativeapp.ui.lucide.Plus
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.segmentColors
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** The units in the order the page offers them (`RepeatPanel.svelte` `UNITS`). */
private val UNITS = listOf(
    "none" to R.string.repeat_never,
    "day" to R.string.repeat_unit_day,
    "week" to R.string.repeat_unit_week,
    "month" to R.string.repeat_unit_month,
    "year" to R.string.repeat_unit_year,
)

/**
 * The When picker's repeat page (`RepeatPanel.svelte`, the phone's `large`): the rule in words
 * with its next dates, a unit (Never · Day · Week · Month · Year), that unit's details and every
 * how many; below, how it counts, when it ends and the pause. Every change is one
 * [RepeatChange] to the rule as stored; the core works out the rule and the page shows what it
 * says back.
 */
// @feature:tasks.repeat
@Composable
internal fun RepeatPage(m: WhenModel, onEdit: (WhenEdit) -> Unit, back: () -> Unit) {
    val c = LocalColors.current
    val r = m.repeat
    val start = m.pickerStart?.date
    fun send(change: RepeatChange) = onEdit(WhenEdit.Repeat(change))
    // Week stays Week while its days come to Mon–Fri (which on its own reads as Day's Weekdays).
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val unit = if (picked == "week" && r?.freq == "weekly") "week" else r?.unit ?: "none"

    PageHead(stringResource(R.string.repeat_label), deadline = false, onBack = back)
    Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 0.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(EnsydoTokens.radius.control))
                .background(c.fillQuiet)
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .testTag("repeat-summary"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Txt(repeatSummary(r, start), Type.section, c.foreground, maxLines = 2)
            Txt(nextLine(r, m.next), Type.meta, c.mutedForeground, maxLines = 2)
        }
        Segments(
            tag = "repeat-unit",
            options = UNITS.map { (u, label) -> u to stringResource(label) },
            current = unit,
        ) { u ->
            picked = u
            if (u != unit) send(RepeatChange.Unit(u))
        }
        if (r != null) {
            when (unit) {
                "day" -> Segments(
                    tag = "repeat-daily",
                    options = listOf(
                        "all" to pluralStringResource(R.plurals.repeat_every_days, 1, 1),
                        "work" to stringResource(R.string.repeat_workdays),
                    ),
                    current = if (r.workdays) "work" else "all",
                ) { send(RepeatChange.Daily(workdays = it == "work")) }
                "week" -> WeekDays(m.week, r.days) { day ->
                    picked = "week"
                    send(RepeatChange.Day(day))
                }
                "month" -> Segments(
                    tag = "repeat-monthly",
                    options = listOf(
                        "date" to stringResource(R.string.repeat_on_day_n, r.monthDay.toString()),
                        "last" to stringResource(R.string.repeat_monthly_last),
                    ),
                    current = if (r.last) "last" else "date",
                ) { send(RepeatChange.Last(on = it == "last")) }
            }
            if (!(unit == "day" && r.workdays)) Interval(r) { send(RepeatChange.Step(it)) }
            Options(r, start, ::send)
        }
    }
}

/** A row of choices, the stock M3 segmented buttons without their tick (the web's segments). */
@Composable
private fun Segments(tag: String, options: List<Pair<String, String>>, current: String, onPick: (String) -> Unit) {
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag(tag)) {
        options.forEachIndexed { i, (value, label) ->
            SegmentedButton(
                selected = value == current,
                onClick = { if (value != current) onPick(value) },
                shape = SegmentedButtonDefaults.itemShape(i, options.size),
                icon = {},
                modifier = Modifier.testTag("$tag-$value"),
                colors = segmentColors(),
            ) { Text(label, maxLines = 1) }
        }
    }
}

/** The week's days as round toggles, in the order the user's week runs. */
@Composable
private fun WeekDays(week: List<Int>, on: List<Int>, onToggle: (Int) -> Unit) {
    val c = LocalColors.current
    val locale = locale()
    val label = stringResource(R.string.repeat_on_these_days)
    Row(Modifier.fillMaxWidth().semantics { contentDescription = label }.testTag("repeat-days"), horizontalArrangement = Arrangement.SpaceBetween) {
        week.forEach { d ->
            val picked = d in on
            val name = dayName(d, TextStyle.FULL, locale)
            PressBox(
                onClick = { onToggle(d) },
                modifier = Modifier
                    .weight(1f)
                    .padding(horizontal = 2.dp)
                    .widthIn(max = 44.dp)
                    .aspectRatio(1f)
                    .semantics {
                        contentDescription = name
                        selected = picked
                    }
                    .testTag("repeat-day-$d"),
                shape = CircleShape,
                fill = if (picked) c.state else c.fillQuiet,
                pressed = if (picked) c.state else c.accent,
            ) { Txt(twoLetters(d, locale), Type.bodyMedium, if (picked) c.stateForeground else c.foreground) }
        }
    }
}

/** Every [n] [units], with − and + (1 to 999). */
@Composable
private fun Interval(r: RepeatFacts, onStep: (Int) -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.interval)
    Row(Modifier.semantics { contentDescription = label }, verticalAlignment = Alignment.CenterVertically) {
        Txt(stringResource(R.string.repeat_every), Type.row, c.foreground)
        Spacer(Modifier.width(10.dp))
        Row(
            Modifier.clip(RoundedCornerShape(EnsydoTokens.radius.control)).background(c.fillQuiet),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            StepButton(LucidePaths.Minus, stringResource(R.string.repeat_step_less), r.interval > 1, "repeat-less") { onStep(-1) }
            Txt(r.interval.toString(), Type.rowSemibold, c.foreground, Modifier.widthIn(min = 24.dp).testTag("repeat-interval"), align = TextAlign.Center)
            StepButton(LucidePaths.Plus, stringResource(R.string.repeat_step_more), r.interval < 999, "repeat-more") { onStep(1) }
        }
        Spacer(Modifier.width(10.dp))
        val step = when (r.freq) {
            "daily" -> R.plurals.repeat_step_days
            "weekly" -> R.plurals.repeat_step_weeks
            "monthly" -> R.plurals.repeat_step_months
            else -> R.plurals.repeat_step_years
        }
        Txt(pluralStringResource(step, r.interval), Type.row, c.foreground)
    }
}

@Composable
private fun StepButton(icon: List<String>, label: String, enabled: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = { if (enabled) onClick() },
        modifier = Modifier.size(44.dp).semantics { contentDescription = label }.testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
    ) { Ico(icon, if (enabled) c.foreground else c.foreground.copy(alpha = 0.4f), 16.dp) }
}

/** Count from completion, Ends and Pause: rows apart by a gap of the sheet's own colour. */
@Composable
private fun Options(r: RepeatFacts, start: String?, send: (RepeatChange) -> Unit) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    var endOpen by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.clip(RoundedCornerShape(EnsydoTokens.radius.control)), verticalArrangement = Arrangement.spacedBy(1.dp)) {
        // @feature:tasks.repeat-after-completion
        Column(Modifier.background(c.fillQuiet)) {
            SwitchRow(
                label = stringResource(R.string.repeat_count_from_done),
                hint = stringResource(R.string.repeat_count_from_done_hint),
                checked = r.fromDone,
                tag = "repeat-mode",
            ) { send(RepeatChange.FromDone(it)) }
        }
        // @feature:tasks.repeat-end-pause
        Column(Modifier.background(c.fillQuiet)) {
            val turn by animateFloatAsState(if (endOpen) 90f else 0f, motion.tween(EnsydoTokens.duration.quick, easing = Ease.Out), label = "ends")
            PressBox(
                onClick = { endOpen = !endOpen },
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics {
                    if (endOpen) collapse { endOpen = false; true } else expand { endOpen = true; true }
                }.testTag("repeat-ends"),
                shape = RoundedCornerShape(EnsydoTokens.radius.control),
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Txt(stringResource(R.string.repeat_ends), Type.row, c.foreground, Modifier.weight(1f))
                    Txt(endLabel(r), Type.row, c.mutedForeground, Modifier.testTag("repeat-end-label"))
                    Spacer(Modifier.width(4.dp))
                    Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp, modifier = Modifier.rotate(turn))
                }
            }
            if (endOpen) {
                Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp).testTag("repeat-end"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Segments(
                        tag = "repeat-end-kind",
                        options = listOf(
                            "never" to stringResource(R.string.repeat_end_never),
                            "date" to stringResource(R.string.repeat_end_date),
                            "count" to stringResource(R.string.repeat_end_after_count),
                        ),
                        current = r.end,
                    ) { send(RepeatChange.End(it)) }
                    when (r.end) {
                        "count" -> Count(r.left) { send(RepeatChange.Left(it)) }
                        "date" -> {
                            val label = stringResource(R.string.repeat_end_date_label)
                            Box(Modifier.semantics { contentDescription = label }) {
                                Calendar(selected = r.until, deadline = false, tag = "repeat-until") { send(RepeatChange.Until(it)) }
                            }
                        }
                    }
                }
            }
        }
        Column(Modifier.background(c.fillQuiet)) {
            SwitchRow(stringResource(R.string.repeat_pause), null, r.paused, "repeat-paused") { send(RepeatChange.Paused(it)) }
            if (r.paused) {
                Txt(
                    stringResource(R.string.repeat_paused_hint), Type.meta, c.mutedForeground,
                    Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp), maxLines = 4,
                )
            }
        }
    }
}

/** A row with a label (and a hint under it) and the stock M3 switch at its end. */
@Composable
private fun SwitchRow(label: String, hint: String?, checked: Boolean, tag: String, onChange: (Boolean) -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = { onChange(!checked) },
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        shape = RoundedCornerShape(0.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Txt(label, Type.row, c.foreground, maxLines = 2)
                if (hint != null) Txt(hint, Type.meta, c.mutedForeground, maxLines = 2)
            }
            Spacer(Modifier.width(12.dp))
            Switch(checked = checked, onCheckedChange = onChange, modifier = Modifier.semantics { contentDescription = label }.testTag(tag))
        }
    }
}

/** How many times it repeats, typed (1 to 9999); saved when the field is left or Done is tapped. */
@Composable
private fun Count(left: Int?, onSet: (Int) -> Unit) {
    val c = LocalColors.current
    var text by rememberSaveable { mutableStateOf(left?.toString() ?: "") }
    var focused by remember { mutableStateOf(false) }
    // What the core says back shows unless the field is being typed in.
    LaunchedEffect(left) { if (!focused) text = left?.toString() ?: "" }
    fun commit() {
        val n = text.trim().toIntOrNull()
        if (n != null && n in 1..9999) {
            if (n != left) onSet(n)
        } else {
            text = left?.toString() ?: ""
        }
    }
    val label = stringResource(R.string.repeat_end_times_label)
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = text,
            onValueChange = { v -> text = v.filter(Char::isDigit).take(4) },
            singleLine = true,
            textStyle = Type.input.copy(textAlign = TextAlign.Center),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { commit() }),
            modifier = Modifier
                .width(88.dp)
                .semantics { contentDescription = label }
                .onFocusChanged {
                    if (focused && !it.isFocused) commit()
                    focused = it.isFocused
                }
                .testTag("repeat-left"),
        )
        Spacer(Modifier.width(8.dp))
        Txt(stringResource(R.string.repeat_end_times), Type.row, c.foreground)
    }
}

/** `repeatSummary`: the rule in words, from the core's facts. */
@Composable
internal fun repeatSummary(r: RepeatFacts?, start: String?): String {
    if (r == null) return stringResource(R.string.repeat_none)
    val locale = locale()
    val count = r.interval
    val text = when {
        r.workdays -> stringResource(R.string.repeat_weekdays)
        r.freq == "daily" -> pluralStringResource(R.plurals.repeat_every_days, count, count)
        r.freq == "weekly" -> {
            val every = pluralStringResource(R.plurals.repeat_every_weeks, count, count)
            val one = r.days.singleOrNull()
            when {
                one != null && count == 1 -> stringResource(R.string.repeat_every_day_name, dayName(one, TextStyle.FULL, locale))
                one != null -> stringResource(R.string.repeat_every_on, every, dayName(one, TextStyle.FULL, locale))
                else -> stringResource(R.string.repeat_every_on, every, r.days.joinToString(", ") { dayName(it, TextStyle.SHORT, locale) })
            }
        }
        r.freq == "monthly" -> {
            val every = pluralStringResource(R.plurals.repeat_every_months, count, count)
            if (r.last) stringResource(R.string.repeat_on_last_day, every) else stringResource(R.string.repeat_on_month_day, every, r.monthDay.toString())
        }
        else -> {
            val every = pluralStringResource(R.plurals.repeat_every_years, count, count)
            val day = start?.let { runCatching { LocalDate.parse(it) }.getOrNull() }?.format(pattern(locale, "dMMM")) ?: ""
            stringResource(R.string.repeat_on_days, every, day)
        }
    }
    return if (r.paused) stringResource(R.string.repeat_summary_paused, text) else text
}

/** `nextLine`: the next dates, or how the next one follows. */
@Composable
private fun nextLine(r: RepeatFacts?, next: List<String>): String {
    if (r == null) return stringResource(R.string.repeat_none_hint)
    val locale = locale()
    return when (r.nextLine) {
        "none" -> stringResource(R.string.repeat_next_none)
        "workdayAfterDone" -> stringResource(R.string.repeat_next_workday_after_done)
        "daysAfterDone" -> stringResource(
            R.string.repeat_next_days_after_done,
            orList(r.days.map { dayName(it, TextStyle.SHORT, locale) }, locale),
        )
        "afterDone" -> stringResource(R.string.repeat_next_after_done, span(r.freq, r.interval))
        else -> if (next.isEmpty()) {
            stringResource(R.string.repeat_next_none)
        } else {
            val f = pattern(locale, "EEEdMMM")
            stringResource(R.string.repeat_next, next.joinToString(" · ") { d -> runCatching { LocalDate.parse(d).format(f) }.getOrDefault(d) })
        }
    }
}

@Composable
private fun span(freq: String, n: Int): String = when (freq) {
    "daily" -> pluralStringResource(R.plurals.unit_day, n, n)
    "weekly" -> pluralStringResource(R.plurals.unit_week, n, n)
    "monthly" -> pluralStringResource(R.plurals.unit_month, n, n)
    else -> pluralStringResource(R.plurals.unit_year, n, n)
}

/** `endLabel`: Never, After n times, or On its date. */
@Composable
private fun endLabel(r: RepeatFacts): String = when {
    r.left != null -> pluralStringResource(R.plurals.repeat_end_after, r.left, r.left)
    r.until != null -> stringResource(R.string.repeat_end_on, shortDate(r.until, locale()))
    else -> stringResource(R.string.repeat_end_never)
}

/** `repeatLabel`: what the main page's Repeat tile says. */
@Composable
internal fun repeatLabel(r: RepeatFacts): String {
    val locale = locale()
    val count = r.interval
    val every = if (count == 1) {
        stringResource(
            when (r.freq) {
                "daily" -> R.string.repeat_daily
                "weekly" -> R.string.repeat_weekly
                "monthly" -> R.string.repeat_monthly
                else -> R.string.repeat_yearly
            },
        )
    } else {
        when (r.freq) {
            "daily" -> pluralStringResource(R.plurals.repeat_every_days, count, count)
            "weekly" -> pluralStringResource(R.plurals.repeat_every_weeks, count, count)
            "monthly" -> pluralStringResource(R.plurals.repeat_every_months, count, count)
            else -> pluralStringResource(R.plurals.repeat_every_years, count, count)
        }
    }
    val label = when {
        r.workdays -> stringResource(R.string.repeat_weekdays)
        r.ownDays.isNotEmpty() -> stringResource(R.string.repeat_on_days, every, r.ownDays.joinToString(", ") { dayName(it, TextStyle.SHORT, locale) })
        r.freq == "monthly" && r.last -> stringResource(R.string.repeat_on_last_day, every)
        else -> every
    }
    val base = if (r.fromDone) stringResource(R.string.repeat_after_completion, label) else label
    return when {
        r.paused -> stringResource(R.string.repeat_with_paused, base)
        r.left != null -> pluralStringResource(R.plurals.repeat_with_left, r.left, base, r.left)
        r.untilDay != null -> stringResource(R.string.repeat_with_until, base, currentRowWords().day(r.untilDay))
        else -> base
    }
}

/** 0 Sunday … 6 Saturday as the locale names it, without a trailing dot ("Mo."). */
private fun dayName(day: Int, style: TextStyle, locale: Locale): String =
    (if (day == 0) DayOfWeek.SUNDAY else DayOfWeek.of(day)).getDisplayName(style, locale).removeSuffix(".")

private fun twoLetters(day: Int, locale: Locale) = dayName(day, TextStyle.SHORT, locale).take(2)

private fun shortDate(date: String, locale: Locale): String =
    runCatching { LocalDate.parse(date).format(pattern(locale, "dMMM")) }.getOrDefault(date)

/** "Mon or Wed" (`Intl.ListFormat`, disjunction). */
private fun orList(items: List<String>, locale: Locale): String =
    if (android.os.Build.VERSION.SDK_INT >= 33) {
        android.icu.text.ListFormatter.getInstance(locale, android.icu.text.ListFormatter.Type.OR, android.icu.text.ListFormatter.Width.WIDE).format(items)
    } else {
        items.joinToString(", ")
    }
