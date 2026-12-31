package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.reminders.NotificationsOffNote
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PICK_GAP
import com.ensydo.nativeapp.ui.PickGroup
import com.ensydo.nativeapp.ui.PickPage
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.PickRowView
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.SheetNav
import com.ensydo.nativeapp.ui.SheetPageBody
import com.ensydo.nativeapp.ui.SheetPages
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.is24Hour
import com.ensydo.nativeapp.ui.joinedShape

import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarX
import com.ensydo.nativeapp.ui.lucide.Clock
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Timer

/**
 * The picker's pages (`DueEditor.svelte` `Panel`), each under the one it opens from: When, the
 * start's time and any other one on a wheel, how long it takes, the deadline with a time and
 * reminders of its own, the repeat and a rule of one's own, the reminders and any other one, and how often
 * they ask until it's done.
 */
enum class WhenPage {
    Main, Time, OtherTime, Duration, Repeat, CustomRepeat, Reminders, OtherReminder,
    Deadline, DeadlineTime, DeadlineOtherTime, DeadlineReminders, DeadlineOtherReminder,
    AskEvery,
}

/** The times one tap sets (TimePanel's `SUGGESTED`). */
private val SUGGESTED = listOf("09:00", "12:00", "15:00", "18:00", "20:00")

/** The plain repeats one tap sets: their unit, whether on weekdays only, and their name. */
private val REPEATS = listOf(
    Triple("day", false, R.string.repeat_daily),
    Triple("day", true, R.string.repeat_weekdays),
    Triple("week", false, R.string.repeat_weekly),
    Triple("month", false, R.string.repeat_monthly),
    Triple("year", false, R.string.repeat_yearly),
)

/**
 * The dates of a task ([m]), as pages of its ⋯ menu's sheet or of one of their own, from [first]
 * on (the deadline's from the card's hourglass). Every tap is one [WhenEdit], saved at once, and
 * the page shows what the core's card says back. A time, a length, a deadline or a repeat leaves
 * nothing more to pick, so it goes one page back; days, reminders and the wheels stay.
 */
// @feature:tasks.due-date
fun whenPages(
    m: WhenModel,
    first: WhenPage,
    onEdit: (WhenEdit) -> Unit,
    /** Reads a date typed in words (the core's `when_text`); null: no field (several tasks). */
    read: (suspend (String) -> WhenReading?)? = null,
    /** Works out the "Add custom…" reminder's wheel (the core's `reminder_other`); null: not offered. */
    other: OtherSource? = null,
): SheetPageBody = { nav ->
    var stack by rememberSaveable { mutableStateOf(listOf(first)) }
    val open = { p: WhenPage -> if (p !in stack) stack = stack + p }
    // One page back from [p]: nothing more when it's on its way out already (a second tap).
    val up = { p: WhenPage -> if (stack.size > 1 && stack.last() == p) stack = stack.dropLast(1) }
    SheetPages(stack, onBack = { if (stack.size > 1) stack = stack.dropLast(1) }) { p ->
        // (Its first, whatever [first] says by now: the sheet may be on its way out.)
        val own = if (p == stack.first()) nav else SheetNav({ up(p) }, { up(p) }, nav.close)
        when (p) {
            WhenPage.Main -> MainPage(m, own, onEdit, read, open)
            WhenPage.Time -> TimePage(m.pickerStart?.time, own, deadline = false, onEdit) { open(WhenPage.OtherTime) }
            WhenPage.OtherTime -> OtherTimePage(m.pickerStart?.time, own, deadline = false, onEdit)
            WhenPage.Duration -> LengthPage(m.length, own, leaving = stack.last() != p, onEdit)
            WhenPage.Repeat -> RepeatsPage(m, own, onEdit) { open(WhenPage.CustomRepeat) }
            WhenPage.CustomRepeat -> PickPage(stringResource(R.string.duration_custom), "custom-repeat-page", own) { RepeatPage(m, onEdit) }
            WhenPage.Reminders -> RemindersPage(m.reminders, m.ask, own, deadline = false, onEdit, { open(WhenPage.AskEvery) }, other?.let { { open(WhenPage.OtherReminder) } })
            WhenPage.OtherReminder -> other?.let { OtherReminderPage(m.reminders, own, deadline = false, it, onEdit) }
            WhenPage.Deadline -> DeadlinePage(m, own, onEdit, open)
            WhenPage.DeadlineTime -> TimePage(m.deadlineDue?.time, own, deadline = true, onEdit) { open(WhenPage.DeadlineOtherTime) }
            WhenPage.DeadlineOtherTime -> OtherTimePage(m.deadlineDue?.time, own, deadline = true, onEdit)
            WhenPage.DeadlineReminders -> RemindersPage(m.deadlineReminders, m.ask, own, deadline = true, onEdit, { open(WhenPage.AskEvery) }, other?.let { { open(WhenPage.DeadlineOtherReminder) } })
            WhenPage.DeadlineOtherReminder -> other?.let { OtherReminderPage(m.deadlineReminders, own, deadline = true, it, onEdit) }
            WhenPage.AskEvery -> AskEveryPage(m.ask, own, onEdit)
        }
    }
}

/** The start: typed, a quick day or one of the calendar, and what goes with it. */
@Composable
private fun ColumnScope.MainPage(m: WhenModel, nav: SheetNav, onEdit: (WhenEdit) -> Unit, read: (suspend (String) -> WhenReading?)?, open: (WhenPage) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    SheetHead(stringResource(R.string.`when`), onBack = nav.back, tag = "when-page")
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
        TypedAndQuick(m, onEdit, read)
        // (Without a start none is marked: today's is only what a time would go with.)
        val start = m.pickerStart?.date?.takeIf { m.start != null }
        Calendar(selected = start, deadline = false, tag = "when-calendar", today = m.today, start = start, due = m.deadlineDue?.date) { onEdit(WhenEdit.Start(it)) }
        Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val none = stringResource(R.string.value_none)
            val can = m.pickerStart != null
            PickGroup(
                listOf(
                    row("tile-time", R.string.start_time, LucidePaths.Clock, m.start?.time?.let(words::time) ?: none, can) { open(WhenPage.Time) },
                    // @feature:tasks.duration
                    row("tile-duration", R.string.duration, LucidePaths.Timer, m.length.picked?.let { lengthLabel(it) } ?: none, m.length.from != null) { open(WhenPage.Duration) },
                    // @feature:tasks.deadline
                    row("tile-deadline", R.string.deadline, LucidePaths.Hourglass, m.deadline?.let { words.deadline(it, m.countdown) } ?: none) { open(WhenPage.Deadline) },
                    // @feature:tasks.repeat
                    row("tile-repeat", R.string.repeat_label, LucidePaths.RefreshCw, m.repeat?.let { repeatLabel(it) } ?: none, can) { open(WhenPage.Repeat) },
                    // @feature:reminders.set
                    row("tile-reminder", R.string.reminders, LucidePaths.Bell, remindersValue(m.reminders), can) { open(WhenPage.Reminders) },
                ),
            )
            PickGroup(
                listOf(
                    PickRow("no-date", stringResource(R.string.no_date), checked = m.start == null && !m.someday, icon = { Ico(LucidePaths.CalendarX, c.mutedForeground, 20.dp) }) {
                        onEdit(WhenEdit.NoStart)
                    },
                ),
            )
        }
    }
}

/** A row that opens a page, with what's set there. */
@Composable
private fun row(tag: String, label: Int, icon: List<String>, value: String, enabled: Boolean = true, onClick: () -> Unit): PickRow {
    val c = LocalColors.current
    return PickRow(tag, stringResource(label), value = value, opens = true, enabled = enabled, icon = { Ico(icon, c.mutedForeground, 20.dp) }, onClick = onClick)
}

/** The deadline: a quick day or one of its own calendar, then its time and reminders. */
// @feature:tasks.deadline
@Composable
private fun ColumnScope.DeadlinePage(m: WhenModel, nav: SheetNav, onEdit: (WhenEdit) -> Unit, open: (WhenPage) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    fun pick(date: String?) {
        onEdit(WhenEdit.Deadline(date))
        nav.done()
    }
    SheetHead(stringResource(R.string.deadline), onBack = nav.back, tag = "deadline-page")
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
        DeadlineQuick(m, ::pick)
        Calendar(selected = m.deadlineDue?.date, deadline = true, tag = "deadline-calendar", today = m.today, start = m.start?.let { m.pickerStart?.date }, due = m.deadlineDue?.date, onPick = ::pick)
        Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val none = stringResource(R.string.value_none)
            val can = m.deadline != null
            PickGroup(
                listOf(
                    row("tile-deadline-time", R.string.time, LucidePaths.Clock, m.deadline?.time?.let(words::time) ?: none, can) { open(WhenPage.DeadlineTime) },
                    // @feature:reminders.set
                    row("tile-deadline-reminder", R.string.reminders, LucidePaths.Bell, remindersValue(m.deadlineReminders), can) { open(WhenPage.DeadlineReminders) },
                ),
            )
            PickGroup(
                listOf(
                    PickRow("remove-deadline", stringResource(R.string.page_no_deadline), checked = !can, icon = { Ico(LucidePaths.CalendarX, c.mutedForeground, 20.dp) }) { pick(null) },
                ),
            )
        }
    }
}

/** The start's or the deadline's time: the suggested ones, then any other on the wheels. */
@Composable
private fun ColumnScope.TimePage(time: String?, nav: SheetNav, deadline: Boolean, onEdit: (WhenEdit) -> Unit, onOther: () -> Unit) {
    val context = LocalContext.current
    val words = currentRowWords()
    fun set(t: String?) {
        if (t != null) rememberTime(context, deadline, t)
        onEdit(WhenEdit.Time(deadline, t))
    }
    // One set that isn't suggested is Other's.
    val own = time?.takeIf { it !in SUGGESTED }
    PickPage(stringResource(if (deadline) R.string.deadline_time else R.string.start_time), if (deadline) "deadline-time-page" else "time-page", nav) {
        PickGroup(
            SUGGESTED.map { t ->
                PickRow("time-$t", words.time(t), checked = t == time) {
                    set(t)
                    nav.done()
                }
            } + PickRow("timed", stringResource(R.string.page_other_time), value = own?.let(words::time), checked = own != null, opens = true) {
                // The wheels stand on a time, so there is one from here on.
                if (time == null) set(lastTime(context, deadline))
                onOther()
            },
        )
        PickGroup(
            listOf(
                PickRow("all-day", stringResource(if (deadline) R.string.page_no_time else R.string.page_no_start_time), checked = time == null) {
                    if (time != null) set(null)
                    nav.done()
                },
            ),
        )
    }
}

/** Any time, on the wheels: saved as they come to rest. */
@Composable
private fun ColumnScope.OtherTimePage(time: String?, nav: SheetNav, deadline: Boolean, onEdit: (WhenEdit) -> Unit) {
    val context = LocalContext.current
    PickPage(stringResource(if (deadline) R.string.deadline_time else R.string.start_time), "other-time-page", nav) {
        TimeWheel(
            time ?: lastTime(context, deadline),
            is24Hour(),
            onChange = { t ->
                rememberTime(context, deadline, t)
                onEdit(WhenEdit.Time(deadline, t))
            },
            Modifier.padding(vertical = 8.dp),
        )
    }
}

/** The plain repeats, then a rule of one's own ([onCustom]). */
// @feature:tasks.repeat
@Composable
private fun ColumnScope.RepeatsPage(m: WhenModel, nav: SheetNav, onEdit: (WhenEdit) -> Unit, onCustom: () -> Unit) {
    val r = m.repeat
    fun pick(unit: String, workdays: Boolean) {
        onEdit(WhenEdit.Repeat(RepeatChange.Plain(unit, workdays)))
        nav.done()
    }
    PickPage(stringResource(R.string.repeat_label), "repeat-page", nav) {
        PickGroup(
            REPEATS.map { (unit, workdays, label) ->
                PickRow(if (workdays) "repeat-workdays" else "repeat-$unit", stringResource(label), checked = r?.plain == true && r.unit == unit && r.workdays == workdays) { pick(unit, workdays) }
            } + PickRow(
                "repeat-custom",
                stringResource(R.string.repeat_custom),
                note = r?.takeIf { !it.plain }?.let { repeatLabel(it) },
                checked = r != null && !r.plain,
                opens = true,
                onClick = onCustom,
            ),
        )
        PickGroup(listOfNotNull(makeRoutineRow(m, nav.close)))
        PickGroup(listOf(PickRow("repeat-none", stringResource(R.string.repeat_none), checked = r == null) { if (r == null) nav.done() else pick("none", false) }))
    }
}

/** What the reminders' row says: when the one set fires, how many are, or none. */
@Composable
private fun remindersValue(r: Reminders): String = when (r.set.size) {
    0 -> stringResource(R.string.value_none)
    1 -> reminderMoments(r, currentRowWords()) ?: reminderLabel(r.set.first().word, currentRowWords())
    else -> stringResource(R.string.page_reminders_set, r.set.size)
}

/** The common reminders and those set, switched on and off; then any other one ([onOther]). It stays open. */
// @feature:reminders.set
@Composable
private fun ColumnScope.RemindersPage(r: Reminders, ask: AskUntilDone, nav: SheetNav, deadline: Boolean, onEdit: (WhenEdit) -> Unit, onAsk: () -> Unit, onOther: (() -> Unit)?) {
    val words = currentRowWords()
    val locale = locale()
    PickPage(stringResource(R.string.reminders), if (deadline) "deadline-reminders-page" else "reminders-page", nav) {
        val common = r.chips.map { it.minutes }.toSet()
        val rows = r.chips.map { Triple(it.minutes, it.word, it.on) } + r.set.filter { it.minutes !in common }.map { Triple(it.minutes, it.word, true) }
        PickGroup(
            rows.map { (minutes, word, on) ->
                PickRow(
                    "reminder-$minutes",
                    reminderLabel(word, words),
                    // When a set one fires.
                    note = if (on) r.set.firstOrNull { it.minutes == minutes }?.fires?.let { f -> longDate(f, locale) + (f.time?.let { ", " + words.time(it) } ?: "") } else null,
                    checked = on,
                    state = if (on) ToggleableState.On else ToggleableState.Off,
                    enabled = on || !r.full,
                ) { onEdit(WhenEdit.Reminder(deadline, minutes, on = !on)) }
            } + listOfNotNull(
                onOther?.takeIf { r.due != null }?.let { PickRow("reminder-custom", stringResource(R.string.reminder_other), opens = true, enabled = !r.full, onClick = it) },
            ),
        )
        // Set, but they can't show here: "Notifications are off on this device. Turn on".
        if (r.set.isNotEmpty()) NotificationsOffNote(Modifier.padding(horizontal = 8.dp))
        // (Nothing asks without a reminder.)
        if (r.set.isNotEmpty() && ask.choices.isNotEmpty()) AskRows(ask, onEdit, onAsk)
        PickGroup(listOf(PickRow("no-reminders", stringResource(R.string.page_no_reminders), checked = r.set.isEmpty()) { if (r.set.isNotEmpty()) onEdit(WhenEdit.ClearReminders(deadline)) }))
    }
}

/** "Ask until it's done", and while it's on how often ([onOften] opens [AskEveryPage]). */
// @feature:reminders.ask-until-done
@Composable
private fun AskRows(ask: AskUntilDone, onEdit: (WhenEdit) -> Unit, onOften: () -> Unit) {
    val on = ask.every != null
    val rows = if (on) 2 else 1
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
        Box(Modifier.fillMaxWidth().clip(joinedShape(0, rows)).background(LocalColors.current.item)) {
            SwitchRow(
                stringResource(R.string.ask_until_done),
                on,
                "ask-until-done",
                // (Its number and unit stay on one line.)
                desc = ask.endsAfter?.let { stringResource(R.string.ask_until_done_hint, minutesLabel(it).replace(' ', '\u00A0')) },
            ) { onEdit(WhenEdit.AskEvery(if (it) ask.usual else null)) }
        }
        ask.every?.let { PickRowView(PickRow("ask-how-often", stringResource(R.string.ask_how_often), value = minutesLabel(it), opens = true, onClick = onOften), joinedShape(1, rows)) }
    }
}

/** How often it asks: one of the core's. */
// @feature:reminders.ask-until-done
@Composable
private fun ColumnScope.AskEveryPage(ask: AskUntilDone, nav: SheetNav, onEdit: (WhenEdit) -> Unit) {
    PickPage(stringResource(R.string.ask_how_often), "ask-every-page", nav) {
        PickGroup(
            ask.choices.map { (every) ->
                PickRow("ask-every-$every", minutesLabel(every), checked = every == ask.every, choice = true) {
                    if (every != ask.every) onEdit(WhenEdit.AskEvery(every))
                    nav.done()
                }
            },
        )
    }
}

/** So many minutes as a length is said ("10 min", "2 h"). */
@Composable
private fun minutesLabel(minutes: Int): String = lengthLabel(LengthWord(0, minutes / 60, minutes % 60))
