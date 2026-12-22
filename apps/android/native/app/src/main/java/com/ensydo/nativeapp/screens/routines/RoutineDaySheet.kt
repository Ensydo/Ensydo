package com.ensydo.nativeapp.screens.routines

import android.text.format.DateFormat
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Minus
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.outlinedButtonColors
import com.ensydo.nativeapp.ui.tap
import java.text.DecimalFormatSymbols
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle as JTextStyle

/**
 * What a routine's tap asks before it writes, and its Add sheet (`RoutineAsk.svelte` at phone
 * width), over the core's `routineDay` model:
 * - Log a slip (Avoid): what it does to the run, then Cancel or Log a slip.
 * - "Sam's turn. Who did it?": Sam (ticked off for them; says whose turn is next) or Me.
 * - "Who did it?" (a toast's Change): the list's people, the one credited ticked.
 * - Add: any amount for the day (`RoutineAmount.svelte`).
 * Each button sends its tap ([onTap]); the core works out what it writes.
 */
// @feature:habits.check-in
@Composable
fun RoutineDaySheet(sheet: DaySheet, state: ScreenState<RoutineDayModel>, onTap: (Tap) -> Unit, onClose: () -> Unit) {
    val d = (state as? ScreenState.Ready)?.model
    val c = LocalColors.current
    Column(
        Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp)
            .navigationBarsPadding()
            .testTag("routine-ask")
            .semantics { contentDescription = sheet.name.lowercase() },
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (d == null) {
            Spacer(Modifier.heightIn(min = 160.dp))
            return@Column
        }
        Txt(title(sheet, d), Type.sheetTitle, c.foreground, Modifier.testTag("routine-ask-title"))
        when (sheet) {
            DaySheet.Slip -> Slip(d, c, { onTap(Taps.slip()); onClose() }, onClose)
            DaySheet.Who -> Who(d, c) { member -> onTap(Taps.who(member)); onClose() }
            DaySheet.Change -> Change(d, c) { member -> onTap(Taps.credit(member)); onClose() }
            DaySheet.Add -> Amount(d, onTap)
        }
    }
}

@Composable
private fun title(sheet: DaySheet, d: RoutineDayModel): String = when (sheet) {
    DaySheet.Slip -> stringResource(R.string.routine_card_slip_log)
    DaySheet.Who -> stringResource(R.string.routine_card_who_title, d.turn?.let { nameOf(it) } ?: "")
    DaySheet.Change -> stringResource(R.string.routine_card_who_did)
    DaySheet.Add -> d.name.ifEmpty { stringResource(R.string.untitled) } + " · " + dayLabel(d.date, d.days, d.thisYear)
}

/** The user is "You", the others by name. */
@Composable
private fun nameOf(p: DayPerson): String = if (p.you) stringResource(R.string.habit_you) else p.name.ifEmpty { stringResource(R.string.untitled) }

/**
 * `dayLabel`: Today, Yesterday, a weekday this coming week, else "14 Dec" (with the year when it
 * isn't this one): [date], [days] from today (the core's).
 */
@Composable
internal fun dayLabel(date: String, days: Long, thisYear: Boolean): String {
    val locale = LocalConfiguration.current.locales[0]
    return when {
        days == 0L -> stringResource(R.string.day_today)
        days == 1L -> stringResource(R.string.day_tomorrow)
        days == -1L -> stringResource(R.string.day_yesterday)
        else -> {
            val day = LocalDate.parse(date)
            if (days in 2..6) {
                day.dayOfWeek.getDisplayName(JTextStyle.FULL, locale)
            } else {
                val skeleton = if (thisYear) "dMMM" else "dMMMy"
                day.format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale))
            }
        }
    }
}

/** Log a slip: what it does to the run, then Cancel and Log a slip (the phone stacks them, Log a slip on top). */
// @feature:habits.slips
@Composable
private fun Slip(d: RoutineDayModel, c: EnsydoColors, onLog: () -> Unit, onCancel: () -> Unit) {
    val ends = d.slipEnds
    val note = if (ends != null) {
        pluralStringResource(R.plurals.routine_card_slip_ends, ends.toInt(), num(ends))
    } else {
        stringResource(R.string.routine_card_slip_undo)
    }
    Txt(note, Type.body, c.mutedForeground, Modifier.testTag("routine-slip-note"))
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onLog, Modifier.fillMaxWidth().testTag("routine-slip-log")) { Text(stringResource(R.string.routine_card_slip_log)) }
        OutlinedButton(onCancel, Modifier.fillMaxWidth(), colors = outlinedButtonColors()) { Text(stringResource(R.string.action_cancel)) }
    }
}

/** On someone else's turn: them (ticked off for them; whose turn is next) or the user (it stays theirs). */
// @feature:habits.chores
@Composable
private fun Who(d: RoutineDayModel, c: EnsydoColors, onPick: (String?) -> Unit) {
    val turn = d.turn ?: return
    val name = nameOf(turn)
    val next = d.next
    val them = when {
        next == null -> stringResource(R.string.routine_card_who_them_plain, name)
        next.you -> stringResource(R.string.routine_card_who_them, name)
        else -> stringResource(R.string.routine_card_who_them_next, name, nameOf(next))
    }
    val me = d.people.firstOrNull { it.you }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Choice(turn.avatar, name, them, c, Modifier.testTag("routine-who-them")) { onPick(turn.id) }
        Choice(me?.avatar, stringResource(R.string.routine_card_who_me), stringResource(R.string.routine_card_who_me_desc, name), c, Modifier.testTag("routine-who-me")) {
            onPick(null)
        }
    }
}

/** A choice of "Who did it?": a face, a name and what it does, in a bordered row. */
@Composable
private fun Choice(avatar: PersonAvatar?, label: String, desc: String, c: EnsydoColors, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(EnsydoTokens.radius.surface)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .border(1.dp, c.border, shape)
            .tap(onClick = onClick)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Face(avatar, c)
        Column(Modifier.weight(1f)) {
            Txt(label, Type.rowMedium, c.foreground)
            Txt(desc, Type.xs, c.mutedForeground, maxLines = 3)
        }
    }
}

/** "Who did it?" after "Done by you": the list's people, the one the check-in is credited to ticked. */
// @feature:habits.chores
@Composable
private fun Change(d: RoutineDayModel, c: EnsydoColors, onPick: (String) -> Unit) {
    val shape = RoundedCornerShape(EnsydoTokens.radius.surface)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (p in d.people) {
            val on = d.credited == p.id
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(shape)
                    .then(if (on) Modifier.background(c.selection) else Modifier)
                    .border(1.dp, if (on) c.state else c.border, shape)
                    .tap(role = Role.RadioButton) { onPick(p.id) }
                    .semantics { selected = on }
                    .padding(horizontal = 12.dp)
                    .testTag("routine-credit"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Face(p.avatar, c)
                Txt(nameOf(p), Type.body, c.foreground, Modifier.weight(1f))
            }
        }
    }
}

/** A person's circle (`MemberAvatar`, 28 dp here): their picture, else their letters on their colour, else the person glyph. */
@Composable
internal fun Face(a: PersonAvatar?, c: EnsydoColors, size: Dp = 28.dp) {
    // Decoded when the screen was parsed ([Pictures]).
    val picture = Pictures[a?.picture]
    val m = Modifier.size(size).clip(CircleShape)
    val small = size < 20.dp
    when {
        picture != null -> Image(picture, null, m, contentScale = ContentScale.Crop)
        a != null && a.letters.isNotEmpty() -> {
            val tone = c.tintTone(a.color)
            Box(m.background(tone.solid), contentAlignment = Alignment.Center) { Txt(a.letters, if (small) RoutineType.microSemibold else Type.label, tone.onText) }
        }
        else -> Box(m.background(c.foreground.copy(alpha = 0.1f)), contentAlignment = Alignment.Center) { Ico(LucidePaths.User, c.foreground, size * 15 / 28) }
    }
}

/** The Add sheet (`RoutineAmount.svelte`): minus, the day's amount, plus; an amount's +n and its field; Skip this day and All. */
// @feature:habits.check-in
@Composable
private fun Amount(d: RoutineDayModel, onTap: (Tap) -> Unit) {
    val c = LocalColors.current
    val stepWords = if (d.field) amountText(d.step, d.unit) else null
    Column(Modifier.testTag("routine-amount"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            val less = stepWords?.let { stringResource(R.string.routine_card_less, it) } ?: stringResource(R.string.habit_remove_one)
            OutlinedIconButton({ onTap(Taps.by(-d.step)) }, Modifier.semantics { contentDescription = less }, enabled = d.less) {
                Ico(LucidePaths.Minus, c.foreground, 18.dp)
            }
            val shown = when {
                d.kind == "avoid" -> amountText(d.amount, d.unit)
                !d.field -> num(d.amount) + "/" + num(d.need)
                else -> ofText(d.amount, d.need, d.unit)
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                Txt(shown, RoutineType.lead, c.foreground, Modifier.testTag("habit-day-count"))
            }
            val more = stepWords?.let { stringResource(R.string.routine_card_more, it) } ?: stringResource(R.string.habit_one_more)
            OutlinedIconButton({ onTap(Taps.by(d.step)) }, Modifier.semantics { contentDescription = more }, enabled = d.more) {
                Ico(LucidePaths.Plus, c.foreground, 18.dp)
            }
        }
        if (d.field) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (n in d.steps) {
                    OutlinedButton(
                        { onTap(Taps.by(n)) },
                        Modifier.weight(1f).testTag("routine-add-step"),
                        enabled = d.more,
                        shape = RoundedCornerShape(EnsydoTokens.radius.control),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = c.foreground),
                    ) { Text("+" + num(n)) }
                }
            }
            AmountField(d, onTap)
        }
        if (d.canAll) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (d.canSkipDay) {
                    TextButton({ onTap(Taps.skipDay()) }, Modifier.weight(1f)) {
                        Text(stringResource(if (d.skipped) R.string.habit_unskip_day else R.string.habit_skip_day), color = c.mutedForeground)
                    }
                }
                TextButton(
                    { onTap(Taps.all()) },
                    Modifier.weight(1f).testTag("routine-add-all"),
                    enabled = d.all,
                    colors = ButtonDefaults.textButtonColors(contentColor = c.foreground),
                ) {
                    Text(stringResource(R.string.habit_day_all, num(d.need)))
                }
            }
        }
    }
}

/** The amount typed, null when it isn't one: "1,5" where the language writes it so ([comma]), never "1,000" as 1. */
internal fun amountOf(typed: String, comma: Boolean): Double? =
    typed.trim().let { if (comma) it.replace(',', '.') else it }.toDoubleOrNull()

/** "Amount [  20 ] pages": what's typed goes in on Done or leaving the field. */
@Composable
private fun AmountField(d: RoutineDayModel, onTap: (Tap) -> Unit) {
    val c = LocalColors.current
    val locale = LocalConfiguration.current.locales[0]
    val comma = remember(locale) { DecimalFormatSymbols.getInstance(locale).decimalSeparator == ',' }
    fun shown(n: Double) = num(n).let { if (comma) it.replace('.', ',') else it }
    // What's typed; back to the day's amount whenever that changes.
    var typed by remember(d.amount) { mutableStateOf(shown(d.amount)) }
    val apply = {
        val n = amountOf(typed, comma)
        if (n != null && n.isFinite() && n != d.amount) onTap(Taps.set(n)) else typed = shown(d.amount)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(R.string.routine_card_amount), Type.xs, c.mutedForeground)
        var focused by remember { mutableStateOf(false) }
        OutlinedTextField(
            value = typed,
            onValueChange = { typed = it },
            modifier = Modifier
                .weight(1f)
                .testTag("routine-amount-field")
                .onFocusChanged {
                    if (focused && !it.isFocused) apply()
                    focused = it.isFocused
                },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { apply() }),
        )
        Txt(unitWord(d.unit, amountOf(typed, comma) ?: 0.0), Type.xs, c.mutedForeground)
    }
}

private fun samplePerson(id: String, name: String, color: String, letters: String, you: Boolean = false) =
    DayPerson(id, name, you, PersonAvatar(null, color, letters))

/** "Read" today, 10 of 20 pages: the Add sheet, for previews and the screenshot test. */
internal val sampleDay = RoutineDayModel(
    id = "r", name = "Read", date = "2026-12-16", days = 0, thisYear = true, kind = "build", unit = "pages",
    amount = 10.0, need = 20.0, step = 5.0, steps = listOf(5.0, 10.0, 20.0), field = true, canSkipDay = true, canAll = true, less = true, more = true, all = true,
    skipped = false, watching = false, slipEnds = null, turn = null, next = null, people = emptyList(), credited = "me",
)

/** "Take out the bins" on Sam's turn, Robin next: "Who did it?", for previews and the screenshot test. */
internal val sampleWho = sampleDay.copy(
    id = "b", name = "Take out the bins", kind = "chore", unit = "times", amount = 0.0, need = 1.0, step = 1.0, steps = emptyList(), field = false, canSkipDay = false, canAll = true,
    turn = samplePerson("sam", "Sam", "violet", "S"),
    next = samplePerson("robin", "Robin", "teal", "R"),
    people = listOf(samplePerson("me", "Alex", "blue", "A", you = true), samplePerson("sam", "Sam", "violet", "S"), samplePerson("robin", "Robin", "teal", "R")),
)
