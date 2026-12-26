package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Flame
import com.ensydo.nativeapp.ui.lucide.Users
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** "Shared with Sam, Kim": the header's Share, when it's shared. */
@Composable
internal fun sharedLabel(people: List<DayPerson>): String = stringResource(R.string.habit_shared_with, people.joinToString(", ") { it.name })

/** The header's faces (`SharedFaces.svelte`): the people it's shared with, overlapping a little. */
@Composable
internal fun SharedFaces(people: List<DayPerson>, c: EnsydoColors) {
    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        for (p in people.take(3)) Face(p.avatar, c, 20.dp)
    }
}

/** "Sam's routine. You see it…" for a routine the user only watches (`HabitDetail.svelte`). */
@Composable
internal fun WatchNote(owner: String?, c: EnsydoColors) {
    val text = if (owner != null) stringResource(R.string.routine_watch_note, owner) else stringResource(R.string.routine_watch_note_someone)
    Txt(text, Type.body, c.mutedForeground, Modifier.testTag("routine-watch-note"), maxLines = atLarge(Int.MAX_VALUE))
}

/** "You're not in." with Join, for a routine the user doesn't take part in. */
@Composable
internal fun NotJoined(c: EnsydoColors, onJoin: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Txt(stringResource(R.string.habit_not_joined), Type.body, c.mutedForeground, Modifier.weight(1f), maxLines = Int.MAX_VALUE)
        JoinPill("routine-join-top") { onJoin(true) }
    }
}

/** The per-person block (`HabitPeople.svelte`). */
// @feature:habits.details
@Composable
internal fun RoutinePeopleBlock(p: RoutinePeople, ink: RoutineInk, onJoin: (Boolean) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().testTag("routine-people"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (p.list != null) Txt(p.list, RoutineType.xsMedium, c.foreground)
            if (p.mode != null) {
                if (p.list != null) Txt("·", Type.xs, c.mutedForeground)
                Ico(LucidePaths.Users, c.mutedForeground, 14.dp)
                Txt(stringResource(if (p.mode == "together") R.string.habit_mode_together else R.string.habit_mode_each), Type.xs, c.mutedForeground)
            }
        }
        if (p.together) Together(p, ink, c) else EachOfUs(p, ink, c, onJoin)
        Txt(stringResource(R.string.habit_reminders_yours), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
    }
}

@Composable
private fun Heading(text: String, c: EnsydoColors) {
    Txt(text, Type.bodyMedium, c.foreground, Modifier.padding(bottom = 8.dp).semantics { heading() }, maxLines = atLarge())
}

/** A person's name: "You" for the user. */
@Composable
private fun nameOf(p: DayPerson): String = if (p.you) stringResource(R.string.habit_you) else p.name

/** The day's name: "Today", else its short weekday and day ("Tue 3"). */
@Composable
private fun dayName(d: PeopleDay): String = if (d.days == 0) {
    stringResource(R.string.day_today)
} else {
    val date = LocalDate.parse(d.date)
    date.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.getDefault()) + " " + date.dayOfMonth
}

@Composable
private fun Together(p: RoutinePeople, ink: RoutineInk, c: EnsydoColors) {
    Column {
        Heading(stringResource(R.string.habit_last_days), c)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (d in p.days) {
                Row(Modifier.fillMaxWidth().testTag("routine-people-day"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Txt(dayName(d), Type.xs, c.mutedForeground, Modifier.width(64.dp * LocalDensity.current.fontScale.coerceIn(1f, 1.5f)))
                    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        for (i in 0 until d.marks) {
                            Box(Modifier.size(12.dp).background(if (i < d.count) ink.mark else c.dayFill("missed", ink, small = true), RoundedCornerShape(2.dp)))
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    for (pc in d.people) {
                        val who = nameOf(pc.person) + if (pc.count > 1) " ×" + num(pc.count) else ""
                        Row(
                            Modifier.testTag("routine-day-person").clearAndSetSemantics { contentDescription = who },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Face(pc.person.avatar, c, 16.dp)
                            if (pc.count > 1) Txt("×" + num(pc.count), Type.xs, c.mutedForeground)
                        }
                    }
                }
            }
        }
    }
    Column {
        Heading(stringResource(R.string.habit_by_person), c)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (pc in p.byPerson) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Face(pc.person.avatar, c)
                    Txt(nameOf(pc.person), Type.body, c.foreground, Modifier.weight(1f), maxLines = atLarge())
                    Txt(pluralStringResource(R.plurals.habit_checkins, pc.count.toInt(), num(pc.count)), Type.xs, c.mutedForeground)
                }
            }
        }
    }
}

@Composable
private fun EachOfUs(p: RoutinePeople, ink: RoutineInk, c: EnsydoColors, onJoin: (Boolean) -> Unit) {
    Column {
        Heading(stringResource(R.string.stat_this_week), c)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (w in p.joined) {
                Column(Modifier.testTag("routine-person")) {
                    Row(Modifier.padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Face(w.person.avatar, c)
                        Txt(nameOf(w.person), Type.body, c.foreground, Modifier.weight(1f), maxLines = atLarge())
                        if (w.streak > 0) {
                            Ico(LucidePaths.Flame, c.mutedForeground, 12.dp, description = stringResource(R.string.routine_streak))
                            Txt(num(w.streak), Type.xs, c.mutedForeground)
                        }
                    }
                    val r = LocalContext.current.resources
                    // The bars are only colours: each day and how it went.
                    val days = remember(w.week, r) {
                        w.week.filter { !it.ahead }.joinToString {
                            LocalDate.parse(it.date).dayOfWeek.getDisplayName(TextStyle.FULL, r.configuration.locales[0]) + ": " + r.getString(stateWord(it.state))
                        }
                    }
                    Row(Modifier.fillMaxWidth().semantics { contentDescription = days }, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        // A bar a day (`routineFill`), as wide as a seventh.
                        for (d in w.week) {
                            var bar = Modifier.weight(1f).height(10.dp).background(c.dayFill(d.state, ink, true, d.ahead), YearShape)
                            if (d.state == "off" || d.ahead) bar = bar.border(1.dp, c.border, YearShape)
                            Box(bar)
                        }
                    }
                }
            }
            for (person in p.notIn) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.alpha(0.5f)) { Face(person.avatar, c) }
                    Txt(stringResource(R.string.habit_not_in, nameOf(person)), Type.body, c.mutedForeground, Modifier.weight(1f), maxLines = atLarge())
                    if (person.you) {
                        JoinPill("routine-join") { onJoin(true) }
                    }
                }
            }
        }
        if (p.canLeave) {
            TextButton({ onJoin(false) }, Modifier.testTag("routine-leave"), contentPadding = PaddingValues(0.dp)) { Txt(stringResource(R.string.habit_leave), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE) }
        }
    }
}
