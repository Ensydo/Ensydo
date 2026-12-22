package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.calendar.CalendarModel.Companion.objects
import com.ensydo.nativeapp.screens.routines.RoutineIcon
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.Radii
import org.json.JSONObject

/** A routine the calendar's rings count (the core's `calendar_rings::RingRoutine`). */
// @feature:calendar.routine-rings
@Immutable
data class RingRoutine(val id: String, val name: String, val icon: String, val color: String?, val chore: Boolean) {
    companion object {
        fun parse(o: JSONObject) = RingRoutine(
            id = o.getString("id"),
            name = o.optString("name"),
            icon = o.optString("icon"),
            color = o.optString("color").takeIf { !o.isNull("color") && it.isNotEmpty() },
            chore = o.optBoolean("chore"),
        )

        /** The screen's `routines` (none when it has none). */
        fun listOf(json: JSONObject): List<RingRoutine> = json.optJSONArray("routines")?.objects()?.map(::parse).orEmpty()
    }
}

/**
 * A day's ring (the core's `DayRing`): how the day went for each of the screen's routines, in
 * their order, how many are done and how many count (a segment each).
 */
// @feature:calendar.routine-rings
@Immutable
data class DayRing(val states: List<String>, val done: Int, val count: Int) {
    companion object {
        /** A day's `ring`, or null when it has none (after today, no routine shown). */
        fun of(day: JSONObject): DayRing? = day.optJSONObject("ring")?.let { r ->
            val s = r.getJSONArray("states")
            DayRing(List(s.length()) { s.getString(it) }, r.getInt("done"), r.getInt("count"))
        }
    }
}

/** Whether a day's state counts in its ring (not `none`, `off` or `skipped`). */
private fun counts(state: String) = state != "none" && state != "off" && state != "skipped"

/**
 * What a tap on a routine in a ring's list does: its id, the day, and whether it's a chore on
 * today (its ring's tap, which may ask who did it), else the day's tap (it cycles, or the core
 * asks for its Add sheet). The calendar's host sends it ([CalendarScreen]'s `onRoutine`).
 */
val LocalRoutineTap = compositionLocalOf<(id: String, date: String, ring: Boolean) -> Unit> { { _, _, _ -> } }

/**
 * A day's routines as one ring (the web's `habitDots`, JzEIUm07): a segment per routine that
 * counts that day, in its colour once kept (faint once partly), the rest a grey track. A tap lists
 * them in a stock M3 menu, each with its icon, name and how the day went; a tap on one checks it
 * in ([LocalRoutineTap]). `calendar-habits` is the ring, `calendar-habit` each routine.
 */
// @feature:calendar.routine-rings
@Composable
fun RoutineRing(ring: DayRing, routines: List<RingRoutine>, date: String, today: Boolean, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val onTap = LocalRoutineTap.current
    var open by remember { mutableStateOf(false) }
    val label = stringResource(R.string.calendar_habits_day, ring.done, ring.count)
    val shown = ring.states.zip(routines)
    val counted = shown.filter { (s, _) -> counts(s) }
    Box(modifier) {
        Box(
            Modifier
                .size(28.dp)
                .tap(role = Role.Button) { open = true }
                .semantics { contentDescription = label }
                .testTag("calendar-habits"),
            contentAlignment = Alignment.Center,
        ) {
            val track = c.border
            val colors = counted.map { (s, r) ->
                when (s) {
                    "done" -> c.tint(r.color)
                    "partial" -> c.tint(r.color).copy(alpha = 0.45f)
                    else -> track
                }
            }
            Canvas(Modifier.size(16.dp)) {
                val stroke = 3.dp.toPx()
                val r = (size.minDimension - stroke) / 2
                val box = Size(r * 2, r * 2)
                val at = Offset((size.width - box.width) / 2, (size.height - box.height) / 2)
                val n = colors.size
                // A gap between segments, as the web's 7 of 100 (none for one).
                val gap = if (n > 1) 360f * 0.07f else 0f
                val seg = 360f / n.coerceAtLeast(1)
                colors.forEachIndexed { i, color ->
                    drawArc(color, -90f + i * seg, seg - gap, false, at, box, style = Stroke(stroke))
                }
            }
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.widthIn(min = 220.dp).testTag("calendar-habits-menu"),
        ) {
            for ((state, r) in shown) {
                val done = state == "done"
                DropdownMenuItem(
                    leadingIcon = { RoutineIcon(r.icon, c.tint(r.color), 16.dp) },
                    text = { Txt(r.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground, maxLines = 1) },
                    trailingIcon = { StateMark(state, r.color) },
                    onClick = {
                        open = false
                        onTap(r.id, date, r.chore && today)
                    },
                    colors = menuItemColors(),
                    modifier = Modifier
                        .semantics { selected = done }
                        .testTag("calendar-habit"),
                )
            }
        }
    }
}

/** How a routine's day went in the list: filled once done (checked), faint once partly, outlined while open, a hairline when it doesn't count. */
@Composable
private fun StateMark(state: String, color: String?) {
    val c = LocalColors.current
    val tint = c.tint(color)
    val m = Modifier.size(16.dp).let {
        when {
            state == "done" -> it.background(tint, CircleShape)
            state == "partial" -> it.background(tint.copy(alpha = 0.4f), CircleShape)
            !counts(state) -> it.border(1.dp, c.border, CircleShape)
            else -> it.border(1.5.dp, tint, CircleShape)
        }
    }
    Box(m, contentAlignment = Alignment.Center) {
        if (state == "done") Ico(LucidePaths.Check, c.background, 12.dp, stroke = 3.5f)
    }
}

/** A day's ring where a heading has room for it: nothing while [ring] is null. */
@Composable
internal fun RingBeside(ring: DayRing?, routines: List<RingRoutine>, date: String, today: Boolean) {
    if (ring == null || routines.isEmpty()) return
    RoutineRing(ring, routines, date, today)
}
