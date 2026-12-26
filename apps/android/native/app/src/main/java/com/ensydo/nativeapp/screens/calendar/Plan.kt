package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordsRow
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.CalendarClock
import com.ensydo.nativeapp.ui.lucide.ListTodo
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.Radii
import java.time.LocalDate
import kotlinx.coroutines.flow.StateFlow
import java.time.temporal.ChronoUnit

// @feature:calendar.plan-mode
// Plan mode on phones (the web's CalendarPhone Plan button and bars, CalendarPage's plan sheet,
// CalendarTimeGrid's booked line and free stretches, CalendarAgenda's gap rows). What's to
// schedule, the hours booked and the free stretches are the core's (`calendar_plan.rs`); placing a
// task is the core's `calendar` `move` event.

/** A free stretch tapped in Schedule: the next task picked goes there. */
@Immutable
data class PlanSlot(val day: String, val start: Int)

/** Plan mode's state on this screen: on, the task waiting for an hour or a day, the slot, the sheet. */
@Stable
class PlanState(on: Boolean = false) {
    var on by mutableStateOf(on)
    var placing by mutableStateOf<PlanTask?>(null)
    var slot by mutableStateOf<PlanSlot?>(null)
    var sheet by mutableStateOf(false)

    companion object {
        /** Kept across a rotation: whether it's on. */
        val Saver: Saver<PlanState, Boolean> = Saver(save = { it.on }, restore = { PlanState(it) })
    }
}

@Composable
internal fun rememberPlanState(): PlanState = rememberSaveable(saver = PlanState.Saver) { PlanState() }

/**
 * Plan mode for the calendar's parts: its [state], and placing (the web's `pickToPlace`, `placeAt`).
 * [onPlace]: a task's id, its day and its minute (none: all day). [toDay]: Day shown for this
 * visit (a task picked in Schedule or Month waits for an hour there).
 */
@Stable
class PlanUi(
    val state: PlanState,
    private val onPlace: (String, String, Int?) -> Unit,
    private val toDay: () -> Unit,
) {
    /** A task picked in To schedule: into the slot tapped, else waiting for an hour or a day. */
    fun pick(t: PlanTask) {
        state.sheet = false
        val slot = state.slot
        if (slot != null) {
            state.slot = null
            onPlace(t.id, slot.day, slot.start)
            return
        }
        state.placing = t
        toDay()
    }

    /** The task waiting goes to [day] at [minute] (none: all day); false when none waits. */
    fun placeAt(day: String, minute: Int?): Boolean {
        val t = state.placing ?: return false
        state.placing = null
        onPlace(t.id, day, minute)
        return true
    }

    /** A free stretch tapped: To schedule for it. */
    fun openSlot(day: String, start: Int) {
        state.slot = PlanSlot(day, start)
        state.sheet = true
    }

    /** Shows booked hours and free stretches. */
    val showing: Boolean get() = state.on || state.placing != null
}

/** Plan mode as the calendar's parts read it; none outside the calendar screen (previews, tests). */
internal val LocalPlan = compositionLocalOf<PlanUi?> { null }

/** A tap at [minute] of a time grid as the web snaps it for placing: the half hour above. */
internal fun halfHourOf(minute: Int): Int = (minute.coerceIn(0, 24 * 60 - 1) / 30) * 30

/** The header's Plan: a pill in the brand's colour while it's on (the web's phone header). */
@Composable
internal fun PlanButton(plan: PlanUi) {
    val c = LocalColors.current
    val on = plan.state.on
    val ink = if (on) c.primaryText else c.foreground
    PressBox(
        onClick = { plan.state.on = !on },
        modifier = Modifier.heightIn(min = 36.dp).semantics { selected = on }.testTag("calendar-plan"),
        shape = RoundedCornerShape(Radii.radiusLg),
        fill = if (on) c.primary.copy(alpha = 0.15f) else Color.Transparent,
    ) {
        Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(LucidePaths.ListTodo, ink, 16.dp)
            Spacer(Modifier.width(6.dp))
            Txt(stringResource(R.string.calendar_plan), if (on) Type.bodyMedium else Type.body, ink)
        }
    }
}

/**
 * The bar over the page while Plan is on: "Planning · N to schedule" with Open and Done; while a
 * task waits for an hour or a day, "Tap an hour or a day for …" with Cancel. [count]: To schedule's.
 */
@Composable
internal fun PlanBars(plan: PlanUi, count: Int?, modifier: Modifier = Modifier) {
    val placing = plan.state.placing
    if (placing == null && !plan.state.on) return
    val c = LocalColors.current
    Row(
        modifier
            .padding(horizontal = 12.dp)
            .fillMaxWidth()
            .background(c.state, RoundedCornerShape(Radii.radiusXl))
            .padding(horizontal = 16.dp, vertical = 12.dp)
            .testTag(if (placing != null) "calendar-placing" else "calendar-planbar"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val ink = c.stateForeground
        if (placing != null) {
            Ico(LucidePaths.CalendarClock, ink, 16.dp)
            Txt(
                stringResource(R.string.calendar_place, placing.title.ifEmpty { stringResource(R.string.untitled) }),
                Type.body,
                ink,
                Modifier.weight(1f).announced(),
                maxLines = atLarge(4, usual = 2),
            )
            BarAction(stringResource(R.string.action_cancel), "calendar-place-cancel") { plan.state.placing = null }
        } else {
            Ico(LucidePaths.ListTodo, ink, 16.dp)
            WordsRow(Modifier.weight(1f)) {
                Txt(stringResource(R.string.calendar_planning), Type.bodyMedium, ink)
                Txt(
                    " · " + pluralStringResource(R.plurals.calendar_to_schedule_count, count ?: 0, count ?: 0),
                    Type.body,
                    ink,
                    maxLines = atLarge(),
                )
            }
            BarAction(stringResource(R.string.calendar_open_plan), "calendar-plan-open") { plan.state.sheet = true }
            BarAction(stringResource(R.string.action_done), "calendar-plan-done") { plan.state.on = false }
        }
    }
}

@Composable
private fun BarAction(label: String, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    Box(Modifier.heightIn(min = 32.dp).tap(role = Role.Button, onClick = onClick).testTag(tag), contentAlignment = Alignment.Center) {
        Txt(label, Type.bodyMedium, c.stateForeground)
    }
}

/**
 * To schedule in a sheet (the web's phone plan sheet): what's left, overdue first; a tap puts the
 * task in the slot tapped, else lets it wait for an hour or a day.
 */
@Composable
internal fun PlanSheet(plan: PlanUi, model: ScreenState<CalendarPlanModel>?) {
    val today = (model as? ScreenState.Ready)?.model?.today
    val c = LocalColors.current
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    EnsydoSheet(
        visible = plan.state.sheet,
        onDismiss = {
            plan.state.sheet = false
            plan.state.slot = null
        },
    ) {
        Column(Modifier.padding(horizontal = 12.dp).testTag("calendar-plan-sheet")) {
            val slot = plan.state.slot
            Txt(
                if (slot != null) "${clock(slot.start)} · ${relativeDay(slot.day, today)}" else stringResource(R.string.calendar_to_schedule),
                Type.sheetTitle,
                c.foreground,
                Modifier.padding(horizontal = 8.dp, vertical = 4.dp).semantics { heading() },
                maxLines = atLarge(),
            )
            Txt(
                stringResource(if (slot != null) R.string.calendar_place_slot else R.string.calendar_place_any),
                Type.body,
                c.mutedForeground,
                Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp),
                maxLines = 2,
            )
            val tasks = (model as? ScreenState.Ready)?.model?.tasks.orEmpty()
            if (model is ScreenState.Ready && tasks.isEmpty()) {
                Txt(
                    stringResource(R.string.calendar_plan_nothing),
                    Type.body,
                    c.mutedForeground,
                    Modifier.fillMaxWidth().padding(vertical = 24.dp),
                    align = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
            LazyColumn(Modifier.heightIn(max = 480.dp)) {
                items(tasks, key = { it.id }) { t ->
                    PressBox(
                        onClick = { plan.pick(t) },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tray-task"),
                        shape = RoundedCornerShape(Radii.radiusLg),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Txt(t.title.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground)
                                t.overdue?.let { Txt(relativeDay(it, today), Type.xs, c.destructive) }
                            }
                            t.duration?.let { Txt(hoursText(it), Type.xs, c.mutedForeground, Modifier.padding(start = 12.dp)) }
                        }
                    }
                }
            }
            Spacer(Modifier.height(nav + 20.dp))
        }
    }
}

/** [date] as Today, Tomorrow, a weekday or a date, from [today]. */
@Composable
private fun relativeDay(date: String, today: String?): String {
    val t = today?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()
    val d = runCatching { LocalDate.parse(date) }.getOrNull() ?: return date
    return dayLabel(date, ChronoUnit.DAYS.between(t, d), d.year == t.year)
}

/**
 * A day's booked hours (Plan mode): a bar filling against 8 hours, red past them, and the hours
 * ("Free" when nothing is booked); the web's `bookedLine`.
 */
@Composable
internal fun BookedLine(booked: Int, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val over = booked > 8 * 60
    val ink = if (over) c.destructive else c.mutedForeground
    Row(modifier.testTag("calendar-booked"), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.weight(1f).widthIn(min = 4.dp).height(4.dp).background(c.fillQuiet, RoundedCornerShape(2.dp)),
        ) {
            Box(
                Modifier.fillMaxWidth((booked / (8f * 60)).coerceIn(0f, 1f)).height(4.dp).background(ink, RoundedCornerShape(2.dp)),
            )
        }
        Spacer(Modifier.width(6.dp))
        Txt(if (booked > 0) hoursText(booked) else stringResource(R.string.calendar_free), Type.micro, ink)
    }
}

/** A day's free stretches as quiet fills in its column of a time grid ([hour]: an hour's height). */
internal fun DrawScope.freeStretches(gaps: List<PlanGap>, left: Float, width: Float, hour: Float, ink: Color) {
    val inset = 4.dp.toPx()
    for (g in gaps) {
        val top = g.start / 60f * hour + 1.dp.toPx()
        val h = (g.end - g.start) / 60f * hour - 2.dp.toPx()
        if (h <= 0f) continue
        drawRoundRect(ink, Offset(left + inset, top), Size(width - inset * 2, h), CornerRadius(6.dp.toPx()))
    }
}

/** A free stretch in Schedule: "+ Free until …", a tap opens To schedule for it. */
@Composable
internal fun GapRow(day: String, gap: PlanGap) {
    val c = LocalColors.current
    val plan = LocalPlan.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 36.dp)
            .background(c.foreground.copy(alpha = 0.05f), RoundedCornerShape(Radii.radiusLg))
            .tap(role = Role.Button) { plan?.openSlot(day, gap.start) }
            .padding(horizontal = 12.dp)
            .testTag("calendar-gap"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Ico(LucidePaths.Plus, c.mutedForeground, 16.dp)
        Spacer(Modifier.width(8.dp))
        Txt(stringResource(R.string.calendar_free_until, clock(gap.end)), Type.body, c.mutedForeground)
    }
}

/** To schedule while [held] (Plan on or its sheet open); none otherwise. */
@Composable
internal fun heldPlan(vm: CalendarViewModel, held: Boolean): ScreenState<CalendarPlanModel>? {
    if (!held) return null
    var state by remember { mutableStateOf<StateFlow<ScreenState<CalendarPlanModel>>?>(null) }
    DisposableEffect(Unit) {
        state = vm.holdPlan()
        onDispose { vm.releasePlan() }
    }
    return state?.collectAsState()?.value ?: ScreenState.Loading
}
