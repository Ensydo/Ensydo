package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.regionWeekStart
import com.ensydo.nativeapp.ui.rowTap
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LARGE_FONT
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.timeLabel
import com.ensydo.nativeapp.ui.tokens.Radii
import org.json.JSONArray
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

/**
 * One weekday's planning hours (the web's `plan-hours.ts` `PlanDay`): from and to, `HH:MM`
 * ("24:00" is the day's end). A day without planning is `null` in the list.
 */
// @feature:calendar.plan-hours
@Immutable
data class PlanDay(val from: String, val to: String)

/** Plan mode's planning hours, Sunday first (the settings record's `planHours`). */
object PlanHours {
    /** A day switched on: 8:00 to 21:00 (`DEFAULT_PLAN_DAY`). */
    val DEFAULT_DAY = PlanDay("08:00", "21:00")

    /** Every day 8:00 to 21:00, as the core's fallback. */
    val DEFAULT: List<PlanDay?> = List(7) { DEFAULT_DAY }

    /** The times offered, every half hour from 0:00 to 24:00 (`PLAN_TIMES`). */
    val TIMES: List<String> = List(49) { i -> String.format(Locale.ROOT, "%02d:%s", i / 2, if (i % 2 == 1) "30" else "00") }

    /** Minutes after midnight of `HH:MM`. */
    fun minutesOf(hhmm: String): Int = hhmm.substringBefore(':').toInt() * 60 + hhmm.substringAfter(':').toInt()

    /** The record's `planHours` (seven days or nulls); [DEFAULT] when it isn't that. */
    fun parse(a: JSONArray?): List<PlanDay?> {
        if (a == null || a.length() != 7) return DEFAULT
        return List(7) { i ->
            a.optJSONObject(i)?.let { o -> PlanDay(o.optString("from", DEFAULT_DAY.from), o.optString("to", DEFAULT_DAY.to)) }
        }
    }

    /** As the record keeps it. */
    fun toJson(hours: List<PlanDay?>): JSONArray = JSONArray().apply {
        for (d in hours) put(d?.let { JSONObject().put("from", it.from).put("to", it.to) } ?: JSONObject.NULL)
    }

    /** The first day of the week (0 = Sunday): Settings › General's, else the region's. */
    fun firstDay(weekStart: String, locale: Locale): Int = when (weekStart) {
        "sun" -> 0
        "mon" -> 1
        else -> regionWeekStart(locale)
    }
}

/**
 * Settings › Calendars › Planning hours (the web's PlanHoursSettings): per weekday, in the week's
 * order, the hours Plan mode looks for free time in, from and to in stock M3 menus (every half
 * hour), or none (a day off) by its switch. Synced: [onSet] writes the whole `planHours`.
 */
// @feature:calendar.plan-hours
@Composable
fun PlanHoursGroup(hours: List<PlanDay?>, weekStart: String, onSet: (List<PlanDay?>) -> Unit) {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val first = PlanHours.firstDay(weekStart, locale)
    val set = { day: Int, value: PlanDay? -> onSet(hours.mapIndexed { i, h -> if (i == day) value else h }) }
    Group(stringResource(R.string.plan_hours), modifier = Modifier.padding(top = 16.dp).testTag("plan-hours"), note = stringResource(R.string.plan_hours_desc)) {
        for (k in 0 until 7) {
            val day = (first + k) % 7
            PlanDayRow(day, dayName(day, locale), hours.getOrNull(day)) { set(day, it) }
        }
    }
}

/** Sunday-first [day]'s name in the app's language ("Wednesday"). */
private fun dayName(day: Int, locale: Locale): String =
    DayOfWeek.of(if (day == 0) 7 else day).getDisplayName(TextStyle.FULL, locale).replaceFirstChar { it.titlecase(locale) }

/** A day: its name, from and until, and its switch. At a large text size the times go under the name, which would be cut beside them. */
@Composable
private fun PlanDayRow(day: Int, name: String, plan: PlanDay?, onSet: (PlanDay?) -> Unit) {
    val c = LocalColors.current
    val under = LocalDensity.current.fontScale >= LARGE_FONT
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 20.dp, end = 12.dp, top = 2.dp, bottom = 2.dp).testTag("plan-day-$day"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (under) {
            Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
                Txt(name, Type.row, c.foreground, maxLines = 1)
                // (6 dp out: a time's own room at its side.)
                // The end time goes to a line of its own where both don't fit.
                FlowRow(Modifier.offset(x = if (plan == null) 0.dp else (-6).dp), Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    PlanTimes(day, name, plan, onSet)
                }
            }
        } else {
            Txt(name, Type.row, c.foreground, Modifier.weight(1f), maxLines = 1)
            PlanTimes(day, name, plan, onSet)
        }
        Switch(
            checked = plan != null,
            onCheckedChange = { on -> onSet(if (on) PlanHours.DEFAULT_DAY else null) },
            modifier = Modifier.padding(start = 6.dp).semantics { contentDescription = name }.testTag("plan-day-switch-$day"),
        )
    }
}

/** A day's from and until, or that it's off. */
@Composable
private fun PlanTimes(day: Int, name: String, plan: PlanDay?, onSet: (PlanDay?) -> Unit) {
    val c = LocalColors.current
    if (plan == null) {
        Txt(stringResource(R.string.plan_hours_off), Type.meta, c.mutedForeground, maxLines = 1)
        return
    }
    // From: up to half an hour before its end; until: from half an hour after its start.
    val from = PlanHours.minutesOf(plan.from)
    val to = PlanHours.minutesOf(plan.to)
    TimeMenu(
        plan.from,
        PlanHours.TIMES.filter { it != "24:00" && PlanHours.minutesOf(it) < to },
        "$name: ${stringResource(R.string.plan_hours_from)}",
        "plan-hours-from-$day",
    ) { onSet(plan.copy(from = it)) }
    Txt("–", Type.row, c.mutedForeground)
    TimeMenu(
        plan.to,
        PlanHours.TIMES.filter { PlanHours.minutesOf(it) > from },
        "$name: ${stringResource(R.string.plan_hours_to)}",
        "plan-hours-to-$day",
    ) { onSet(plan.copy(to = it)) }
}

/** A time and a chevron; a tap opens the [times] in a stock M3 menu, the picked one checked. */
@Composable
private fun TimeMenu(time: String, times: List<String>, label: String, tag: String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    // "24:00" is midnight at the day's end: said as 0:00 is.
    val said = timeLabel(if (time == "24:00") "00:00" else time)
    Box {
        Row(
            Modifier
                .clip(RoundedCornerShape(Radii.radiusControl))
                .heightIn(min = 48.dp)
                .rowTap(role = Role.DropdownList) { open = true }
                .semantics {
                    contentDescription = label
                    stateDescription = said
                }
                .testTag(tag)
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Txt(said, Type.row, c.foreground, maxLines = 1)
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.heightIn(max = 320.dp).testTag("$tag-menu"),
        ) {
            for (t in times) {
                DropdownMenuItem(
                    text = { Text(timeLabel(if (t == "24:00") "00:00" else t), maxLines = 1) },
                    trailingIcon = { if (t == time) Ico(LucidePaths.Check, c.foreground, 16.dp) },
                    onClick = {
                        open = false
                        if (t != time) onPick(t)
                    },
                    colors = menuItemColors(),
                    modifier = Modifier.semantics { selected = t == time }.testTag("$tag-$t"),
                )
            }
        }
    }
}
