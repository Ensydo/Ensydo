package com.ensydo.nativeapp.screens.reminders

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.RoutineIcon
import com.ensydo.nativeapp.screens.updates.UpdatesTab
import com.ensydo.nativeapp.screens.updates.UpdatesTabs
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListIcons
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.is24Hour
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.TaskBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.filterChipBorder
import com.ensydo.nativeapp.ui.filterChipColors
import com.ensydo.nativeapp.ui.lucide.AlarmClock
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CheckCheck
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tap
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.Locale

/** What the page's rows do: taps out. */
class ReminderActions(
    /** A task's row: its card ([id], [title]). */
    val onOpenTask: (id: String, title: String) -> Unit = { _, _ -> },
    /** A routine's row. */
    val onOpenRoutine: (id: String) -> Unit = {},
    /** A kind's chip. */
    val onKind: (ReminderKind) -> Unit = {},
    /** Missed ones marked seen: one (its ⋯) or every unseen one (All seen). */
    val onSeen: (List<MissedReminder>) -> Unit = {},
    /** The box: done, or a routine checked in. */
    val onDone: (ReminderRow) -> Unit = {},
    /** A task's reminder snoozed (its ⋯). */
    val onSnooze: (ReminderRow) -> Unit = {},
    /** The Updates tool's other tab; null: the page stands alone (no tabs, its own title). */
    val onTab: ((UpdatesTab) -> Unit)? = null,
)

/** The Reminders tool, from its view model: the screen's state in, taps out. */
@Composable
fun RemindersScreen(
    vm: RemindersViewModel,
    ui: Chrome,
    onOpenTask: (id: String, title: String) -> Unit,
    onOpenRoutine: (id: String) -> Unit,
    onTab: ((UpdatesTab) -> Unit)? = null,
) {
    val state by vm.state.collectAsState()
    // The now line's clock: once a minute, on the minute (only the line's text changes).
    val now by produceState(LocalTime.now().withSecond(0).withNano(0)) {
        while (true) {
            val t = LocalTime.now()
            delay(((60 - t.second) * 1_000L - t.nano / 1_000_000L).coerceAtLeast(1L))
            value = LocalTime.now().withSecond(0).withNano(0)
        }
    }
    val actions = remember(vm, onOpenTask, onOpenRoutine, onTab) {
        ReminderActions(onOpenTask, onOpenRoutine, vm::toggle, vm::seen, vm::done, vm::snooze, onTab)
    }
    RemindersContent(state, "%02d:%02d".format(Locale.ROOT, now.hour, now.minute), ui, rememberLazyListState(), actions)
}

/**
 * The Reminders tool for a state (RemindersPage.svelte): stateless, so previews and the
 * screenshot test draw it from a fixed model. An agenda: the kinds to filter by, then Missed with
 * its count in the date column, then each day of the coming week by its weekday and date, today's
 * with the now line ([now], `HH:MM`). A row opens its task or routine; its box deals with it.
 */
@Composable
fun RemindersContent(
    state: ScreenState<RemindersModel>,
    now: String,
    ui: Chrome,
    listState: LazyListState,
    actions: ReminderActions,
) {
    val c = LocalColors.current
    val onTab = actions.onTab
    val head = PageHead(stringResource(if (onTab != null) R.string.tool_updates else R.string.tool_reminders), LucidePaths.Bell, c.mutedForeground)
    Page(head, ui, listState, Modifier.testTag(Route.Reminders.tag), more = false) {
        if (onTab != null) item(key = "tabs", contentType = "tabs") { UpdatesTabs(UpdatesTab.Reminders, onTab) }
        val model = (state as? ScreenState.Ready)?.model ?: return@Page
        if (model.kinds.isNotEmpty()) {
            item(key = "filter", contentType = "filter") { KindFilter(model.kinds, actions.onKind) }
        }
        if (model.missed.isNotEmpty()) {
            item(key = "missed", contentType = "missed") { MissedSection(model.missed, actions) }
        }
        for (day in model.days) {
            item(key = "day:" + day.date, contentType = "day") { DaySection(day, now, actions) }
        }
        if (model.missed.isEmpty() && model.days.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    stringResource(if (model.filtered) R.string.reminders_empty_filtered else R.string.reminders_empty),
                )
            }
        }
    }
}

/** The kinds' chips (`reminders-filter`): a chosen one carries an ×, the others their count. */
// @feature:reminders.page
@Composable
private fun KindFilter(kinds: List<KindChip>, onKind: (ReminderKind) -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.reminders_filter)
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).semantics { contentDescription = label }.testTag("reminders-filter"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for (k in kinds) {
            val ink = if (k.on) c.foreground else c.mutedForeground
            FilterChip(
                selected = k.on,
                onClick = { onKind(k.kind) },
                label = {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Txt(kindLabel(k.kind), Type.body, ink)
                        if (!k.on) Txt(k.count.toString(), Type.bar, c.mutedForeground)
                    }
                },
                leadingIcon = { Ico(kindIcon(k.kind), ink, 16.dp) },
                trailingIcon = if (k.on) ({ Ico(LucidePaths.X, c.mutedForeground, 14.dp) }) else null,
                shape = CircleShape,
                colors = filterChipColors(),
                border = filterChipBorder(k.on),
                modifier = Modifier.heightIn(min = 32.dp).testTag("reminders-kind-" + k.kind.wire),
            )
        }
    }
}

@Composable
private fun kindLabel(k: ReminderKind): String = stringResource(
    when (k) {
        ReminderKind.Task -> R.string.reminders_kind_tasks
        ReminderKind.Repeat -> R.string.reminders_kind_repeating
        ReminderKind.Habit -> R.string.view_habits
    },
)

private fun kindIcon(k: ReminderKind): List<String> = when (k) {
    ReminderKind.Task -> LucidePaths.CircleCheck
    ReminderKind.Repeat -> LucidePaths.RefreshCw
    ReminderKind.Habit -> LucidePaths.Repeat
}

/** A day of the agenda: its date in a column on the left ([date]), its rows beside it. */
@Composable
private fun AgendaDay(tag: String, date: @Composable () -> Unit, rows: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, top = 12.dp).testTag(tag)) {
        Column(Modifier.width(44.dp).padding(top = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) { date() }
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) { rows() }
    }
}

/** Missed (`reminders-missed-day`): "Missed" and how many, All seen while some aren't, the rows. */
// @feature:reminders.missed
@Composable
private fun MissedSection(missed: List<MissedReminder>, actions: ReminderActions) {
    val c = LocalColors.current
    val unseen = missed.filter { !it.seen }
    AgendaDay(
        "reminders-missed-day",
        date = {
            // Wider than a date (German's "Verpasst"): it takes the room beside its column, then smaller letters.
            BasicText(
                stringResource(R.string.reminders_missed),
                Modifier.requiredWidth(60.dp),
                style = Type.label.copy(color = c.primaryText, textAlign = TextAlign.Center),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = Type.label.fontSize, stepSize = 0.5.sp),
            )
            Txt(missed.size.toString(), Type.section, c.primaryText)
        },
    ) {
        Column(Modifier.testTag("reminders-missed")) {
            if (unseen.isNotEmpty()) {
                val long = stringResource(R.string.reminders_all_seen_long)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    PressBox(
                        onClick = { actions.onSeen(unseen) },
                        shape = RoundedCornerShape(Radii.radiusMd),
                        modifier = Modifier.semantics { contentDescription = long }.testTag("reminders-all-seen"),
                    ) {
                        Row(
                            Modifier.heightIn(min = 32.dp).padding(horizontal = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Ico(LucidePaths.CheckCheck, c.primaryText, 16.dp)
                            Txt(stringResource(R.string.reminders_all_seen), Type.bodyMedium, c.primaryText)
                        }
                    }
                }
            }
            // Keyed: a row that leaves doesn't hand its swipe to the next.
            for (m in missed) key(m.last.id) { MissedRow(m, actions) }
        }
    }
}

/** A day of coming up (`reminders-day`): its weekday and date (today's filled), the now line on today, its rows. */
// @feature:reminders.page
@Composable
private fun DaySection(day: ReminderDay, now: String, actions: ReminderActions) {
    val c = LocalColors.current
    val date = remember(day.date) { runCatching { LocalDate.parse(day.date) }.getOrNull() }
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    AgendaDay(
        "reminders-day",
        date = {
            Txt(date?.dayOfWeek?.getDisplayName(TextStyle.SHORT, locale).orEmpty(), Type.label, c.mutedForeground)
            Box(
                Modifier.size(32.dp).then(if (day.today) Modifier.background(c.today, CircleShape) else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                Txt(date?.dayOfMonth?.toString().orEmpty(), Type.section, if (day.today) c.background else c.foreground)
            }
        },
    ) {
        if (day.today) NowLine(now)
        for (r in day.reminders) ComingRow(r, actions)
    }
}

/** The now line's strength (`RemindersPage.svelte`: `bg-today/40`). */
private const val NOW_LINE_ALPHA = 0.4f

/** Now and its time, a line on today's day (`reminders-now`). */
@Composable
private fun NowLine(now: String) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().padding(vertical = 6.dp).testTag("reminders-now"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(8.dp).background(c.today, CircleShape))
        Txt(stringResource(R.string.reminders_now) + " · " + currentRowWords().time(now), Type.label, c.today)
        Box(Modifier.weight(1f).height(2.dp).background(c.today.copy(alpha = NOW_LINE_ALPHA), CircleShape))
    }
}

/**
 * The box that deals with a reminder, where the core says there is one (`checkable`): a task's
 * checkbox, a routine's round one (`ReminderRow.svelte`: the same box, `rounded-full`); and the dot
 * of one not seen yet, on the box's corner or where the box would be.
 */
@Composable
private fun DoneBox(r: ReminderRow, fresh: Boolean, actions: ReminderActions) {
    val c = LocalColors.current
    val label = if (r.habit) {
        stringResource(R.string.habit_check, r.title.orEmpty())
    } else {
        stringResource(R.string.mark_done)
    }
    Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) {
        if (r.checkable) {
            Box(
                Modifier.size(28.dp).tap { actions.onDone(r) }.semantics { contentDescription = label }.testTag("reminder-done-" + r.id),
                contentAlignment = Alignment.Center,
            ) {
                TaskBox(filled = false, priority = 0, round = r.habit)
            }
        }
        if (fresh) {
            Box(
                Modifier.align(Alignment.TopEnd).size(10.dp).background(c.background, CircleShape).padding(1.dp)
                    .background(c.primary, CircleShape).testTag("reminder-new-dot"),
            )
        }
    }
}

/** What it's of: a task's list mark, a routine's own icon. */
@Composable
private fun SubjectMark(r: ReminderRow) {
    val c = LocalColors.current
    when {
        r.habit && r.icon == null -> Ico(LucidePaths.Repeat, c.mutedForeground, 14.dp)
        r.habit -> RoutineIcon(r.icon, if (r.color != null) c.tint(r.color) else c.mutedForeground, 14.dp)
        else -> ListMark(r.inbox, r.color, r.mark, size = 14.dp)
    }
}

/** A coming one (`reminder-coming`): its time, the box, its name, what for and its list; it opens its task or routine. */
// @feature:reminders.page
@Composable
private fun ComingRow(r: ReminderRow, actions: ReminderActions) {
    val c = LocalColors.current
    val words = currentRowWords()
    val hours24 = is24Hour()
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("reminder-coming"), verticalAlignment = Alignment.CenterVertically) {
        // The times' column grows with the text, so a large time keeps its distance to the box.
        val column = (if (hours24) 44.dp else 64.dp) * LocalDensity.current.fontScale
        Txt(words.time(r.time), Type.body, c.mutedForeground, Modifier.widthIn(min = column))
        DoneBox(r, fresh = false, actions)
        PressBox(
            onClick = { open(r, actions) },
            shape = RoundedCornerShape(EnsydoTokens.radius.item),
            modifier = Modifier.weight(1f).testTag("reminder-open-" + r.id),
            contentAlignment = Alignment.CenterStart,
        ) {
            Row(Modifier.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Txt(title(r), Type.rowTitle, c.foreground, maxLines = atLarge())
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        SubjectMark(r)
                        Txt(withList(noteText(r.note), r), Type.xs, c.mutedForeground, maxLines = atLarge())
                    }
                }
                Ico(LucidePaths.ChevronRight, c.subtleForeground, 16.dp)
            }
        }
    }
}

/**
 * A missed one (`reminder-missed`): the box with its dot until seen, its name on up to two lines,
 * its time (or weekday) and what for, and ⋯. For you ([explain]): no list, the line says when it
 * reminded and why it waits ("9:00 · Deadline Today", ReminderRow.svelte's `why`).
 */
// @feature:reminders.missed
@Composable
internal fun MissedRow(m: MissedReminder, actions: ReminderActions, explain: Boolean = false) {
    val c = LocalColors.current
    val r = m.last
    val words = currentRowWords()
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val fresh = !m.seen
    val time = if (m.today) words.time(r.time) else weekdayShort(r.date, locale)
    val note = if (m.occs.size > 1) {
        stringResource(R.string.reminders_missed_days, m.occs.joinToString(", ") { weekdayShort(it, locale) })
    } else {
        noteText(r.note)
    }
    val newLabel = stringResource(R.string.history_new)
    MissedSwipe(m, actions) { swiped, opener -> Row(
        Modifier.fillMaxWidth().then(swiped).heightIn(min = 48.dp).testTag("reminder-missed")
            .semantics { if (fresh) stateDescription = newLabel },
        verticalAlignment = Alignment.Top,
    ) {
        Box(Modifier.padding(top = 6.dp)) { DoneBox(r, fresh, actions) }
        PressBox(
            onClick = { open(r, actions) },
            shape = RoundedCornerShape(EnsydoTokens.radius.item),
            modifier = Modifier.weight(1f).then(opener).testTag("reminder-open-" + r.id),
            contentAlignment = Alignment.CenterStart,
        ) {
            Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                Txt(title(r), Type.rowTitle, c.foreground, maxLines = atLarge(4, usual = 2))
                if (explain) {
                    val first = if (m.occs.size > 1) note else if (m.today) time else "$time ${words.time(r.time)}"
                    val rest = whyText(m.why)
                    When(first, rest?.let { " · $it" }, fresh, Modifier.testTag("reminder-why"))
                } else {
                    When(time, " · " + withList(note, r), fresh)
                }
            }
        }
        MissedMenu(m, actions)
    } }
}

/** A missed one's time ([fresh]: in blue) and what's after it, as one line; with larger letters as one text that wraps. */
@Composable
private fun When(time: String, rest: String?, fresh: Boolean, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val ink = if (fresh) c.primaryText else c.mutedForeground
    if (LocalDensity.current.fontScale > 1f) {
        val text = buildAnnotatedString {
            withStyle(SpanStyle(color = ink)) { append(time) }
            append(rest.orEmpty())
        }
        BasicText(text, modifier, style = Type.xs.copy(color = c.mutedForeground), overflow = TextOverflow.Ellipsis, maxLines = atLarge())
    } else {
        Row(modifier) {
            Txt(time, Type.xs, ink)
            if (rest != null) Txt(rest, Type.xs, c.mutedForeground)
        }
    }
}

/** Why a missed one waits, in For you's words: "Planned Today", "Deadline Fri", "Routine, open today". */
@Composable
private fun whyText(why: MissedWhy?): String? {
    val words = currentRowWords()
    return when (why) {
        is MissedWhy.Starts -> stringResource(R.string.reminders_starts, words.due(why.day))
        is MissedWhy.Deadline -> stringResource(R.string.deadline_label, words.due(why.day))
        MissedWhy.Routine -> stringResource(R.string.reminders_habit_open_short)
        null -> null
    }
}

/** A missed one's ⋯: Seen (while it's new), Snooze (a task's), Open. */
@Composable
private fun MissedMenu(m: MissedReminder, actions: ReminderActions) {
    val c = LocalColors.current
    val r = m.last
    var open by rememberSaveable(r.id) { mutableStateOf(false) }
    val label = stringResource(R.string.reminders_actions)
    Box {
        Box(
            Modifier.size(40.dp).tap { open = true }.semantics { contentDescription = label }.testTag("reminder-more-" + r.id),
            contentAlignment = Alignment.Center,
        ) { Ico(LucidePaths.Ellipsis, c.mutedForeground, 18.dp) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, shape = RoundedCornerShape(Radii.radiusXl)) {
            if (!m.seen) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.reminders_mark_seen), maxLines = 1) },
                    leadingIcon = { Ico(LucidePaths.Eye, c.mutedForeground, 18.dp) },
                    onClick = {
                        open = false
                        actions.onSeen(listOf(m))
                    },
                    colors = menuItemColors(),
                    modifier = Modifier.testTag("reminder-seen-" + r.id),
                )
            }
            if (r.snoozable) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.notif_snooze, SNOOZE_MINUTES), maxLines = 1) },
                    leadingIcon = { Ico(LucidePaths.AlarmClock, c.mutedForeground, 18.dp) },
                    onClick = {
                        open = false
                        actions.onSnooze(r)
                    },
                    colors = menuItemColors(),
                    modifier = Modifier.testTag("reminder-snooze-" + r.id),
                )
            }
            DropdownMenuItem(
                text = { Text(stringResource(R.string.reminders_open), maxLines = 1) },
                leadingIcon = { Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp) },
                onClick = {
                    open = false
                    open(r, actions)
                },
                colors = menuItemColors(),
                modifier = Modifier.testTag("reminder-menu-open-" + r.id),
            )
        }
    }
}

/** The core's short snooze (`reminder.rs` `SHORT_MS`), in minutes. */
private const val SNOOZE_MINUTES = 15

private fun open(r: ReminderRow, actions: ReminderActions) {
    if (r.habit) actions.onOpenRoutine(r.id) else actions.onOpenTask(r.id, r.title.orEmpty())
}

@Composable
private fun title(r: ReminderRow): String = r.title?.ifEmpty { null } ?: stringResource(R.string.untitled)

private fun weekdayShort(date: String, locale: Locale): String =
    runCatching { LocalDate.parse(date).dayOfWeek.getDisplayName(TextStyle.SHORT, locale) }.getOrDefault(date)

/** A line and the list it's in (`withList`): "At 19:30 · Work"; the Inbox's by its name. */
@Composable
private fun withList(line: String, r: ReminderRow): String {
    val list = when {
        r.list == null -> null
        r.inbox || r.list.isEmpty() -> stringResource(R.string.list_inbox)
        else -> r.list
    }
    return when {
        list == null -> line
        line.isEmpty() -> list
        else -> "$line · $list"
    }
}

/** A day inside a sentence: "today", "tomorrow", "yesterday", else as its word says ("Monday", "26 Dec"). */
@Composable
private fun sentenceDay(d: DateFact): String = when (d.word) {
    "today" -> stringResource(R.string.notif_day_today)
    "tomorrow" -> stringResource(R.string.notif_day_tomorrow)
    "yesterday" -> stringResource(R.string.notif_day_yesterday)
    else -> currentRowWords().day(d)
}

@Composable
private fun whenText(w: NoteWhen?): String {
    if (w == null) return ""
    val day = w.day?.let { sentenceDay(it) }
    val time = w.time?.let { currentRowWords().time(it) }
    return listOfNotNull(day, time).joinToString(" ")
}

private fun number(n: Double): String = if (n == Math.floor(n)) n.toLong().toString() else n.toString()

/** What a row says it's for (`reminderNote`), from the core's facts. */
@Composable
internal fun noteText(n: ReminderNote): String {
    val words = currentRowWords()
    return when (n.said) {
        "source" -> stringResource(
            when (n.source) {
                "deadline" -> R.string.reminders_deadline
                "snooze" -> R.string.reminders_snoozed
                "habit" -> R.string.reminders_habit
                "streak" -> R.string.reminders_streak
                else -> R.string.reminders_start
            },
        )
        "overdue" -> stringResource(R.string.notif_overdue, whenText(n.`when`))
        "deadline" -> stringResource(R.string.notif_deadline, whenText(n.`when`))
        "snoozed" -> stringResource(R.string.reminders_snoozed)
        "snoozedAt" -> stringResource(R.string.notif_snoozed_at, words.time(n.time.orEmpty()))
        "snoozedWas" -> stringResource(R.string.notif_snoozed_was, whenText(n.`when`))
        "due" -> stringResource(R.string.notif_due, n.day?.let { sentenceDay(it) }.orEmpty())
        "at" -> stringResource(R.string.notif_at, words.time(n.time.orEmpty()))
        "atDay" -> stringResource(R.string.notif_at_day, n.day?.let { words.day(it) }.orEmpty(), words.time(n.time.orEmpty()))
        "routine" -> stringResource(R.string.reminders_habit)
        "routineStreak" -> stringResource(R.string.reminders_streak)
        "routineGoal" -> stringResource(R.string.reminders_routine_goal, number(n.count), number(n.target))
        "routineOpen" -> stringResource(R.string.reminders_routine_open)
        else -> ""
    }
}

private fun sampleRow(
    id: String,
    time: String,
    title: String,
    note: ReminderNote,
    list: String? = "",
    kind: ReminderKind = ReminderKind.Task,
    color: String? = null,
    mark: ListGlyph? = ListGlyph.Lucide(LucidePaths.Inbox),
    date: String = "2026-12-15",
) = ReminderRow(
    id = id,
    at = 0L,
    source = if (kind == ReminderKind.Habit) "habit" else "start",
    occ = date,
    date = date,
    time = time,
    kind = kind,
    title = title,
    habit = kind == ReminderKind.Habit,
    checkable = kind != ReminderKind.Habit || date == "2026-12-15",
    snoozable = kind != ReminderKind.Habit,
    mark = if (kind == ReminderKind.Habit) null else mark,
    icon = null,
    color = color,
    inbox = list == "",
    list = list,
    note = note,
)

private fun day(date: String, days: Int, word: String = "date") = DateFact(date, null, days, word)

/** A Reminders tool with Missed, today and the next days, for previews and the screenshot test. */
internal val sampleReminders = RemindersModel(
    missed = listOf(
        MissedReminder(
            sampleRow("m1", "09:00", "Call the dentist about the appointment next week", ReminderNote("at", time = "09:00")),
            listOf("2026-12-15"),
            seen = false,
            today = true,
            why = MissedWhy.Starts(day("2026-12-15", 0, "today")),
        ),
        MissedReminder(
            sampleRow("m2", "07:30", "Walk the dog", ReminderNote("at", time = "07:30"), list = "Home", color = "green", mark = ListGlyph.Lucide(ListIcons.byName.getValue("house"))),
            listOf("2026-12-13", "2026-12-14", "2026-12-15"),
            seen = false,
            today = true,
        ),
        MissedReminder(
            sampleRow("m3", "09:00", "Send the invoice", ReminderNote("due", day = day("2026-12-13", 0, "today")), date = "2026-12-13"),
            listOf("2026-12-13"),
            seen = true,
            today = false,
        ),
    ),
    unseen = 2,
    days = listOf(
        ReminderDay(
            "2026-12-15",
            today = true,
            reminders = listOf(
                sampleRow("c1", "16:00", "Pick up the parcel", ReminderNote("at", time = "16:00")),
                sampleRow("h1", "21:00", "Read", ReminderNote("routineOpen"), list = null, kind = ReminderKind.Habit, color = "blue"),
            ),
        ),
        ReminderDay(
            "2026-12-16",
            today = false,
            reminders = listOf(
                sampleRow(
                    "c2",
                    "16:00",
                    "Tax return",
                    ReminderNote("deadline", `when` = NoteWhen(DateFact("2026-12-17", "17:00", 1, "tomorrow"), "17:00")),
                    list = "Work",
                    color = "blue",
                    mark = ListGlyph.Lucide(LucidePaths.Inbox),
                    date = "2026-12-16",
                ),
                sampleRow("c3", "08:00", "Water the plants", ReminderNote("atDay", day = day("2026-12-17", 1, "tomorrow"), time = "08:30"), date = "2026-12-16"),
            ),
        ),
    ),
    kinds = listOf(
        KindChip(ReminderKind.Task, 5, false),
        KindChip(ReminderKind.Repeat, 1, false),
        KindChip(ReminderKind.Habit, 1, false),
    ),
    nextChangeAt = null,
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun RemindersPreview() {
    EnsydoTheme {
        RemindersContent(ScreenState.Ready(sampleReminders), "11:00", remember { Chrome() }, rememberLazyListState(), ReminderActions())
    }
}
