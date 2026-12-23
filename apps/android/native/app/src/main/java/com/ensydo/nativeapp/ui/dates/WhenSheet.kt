package com.ensydo.nativeapp.ui.dates

import android.content.res.Configuration
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.DatePickerState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.PlanHours
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarArrowRight
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.Clock
import com.ensydo.nativeapp.ui.lucide.CornerDownLeft
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.Sun
import com.ensydo.nativeapp.ui.lucide.Sunrise
import com.ensydo.nativeapp.ui.lucide.X
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.tokens.TextSizes
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.BasicText
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.SheetPages
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.joinedShape
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.sheetLook
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.is24Hour
import com.ensydo.nativeapp.ui.segmentColors
import com.ensydo.nativeapp.ui.segmentTrack
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.time.temporal.WeekFields
import java.util.Locale
import kotlinx.coroutines.flow.distinctUntilChanged

/** The picker's pages (`DueEditor.svelte` `Panel`): Wann, the start's time, the deadline and its time, the repeat and the reminders. */
enum class WhenPage { Main, Time, Deadline, DeadlineTime, Repeat, Reminders, DeadlineReminders }

/** The times one tap sets (TimePanel's `SUGGESTED`). */
private val SUGGESTED = listOf("09:00", "12:00", "15:00", "18:00", "20:00")

/**
 * The task card's When picker on a phone (`DueEditor.svelte`, its bottom sheet): the quick starts,
 * a calendar that picks the start, the start's time and the deadline as tiles opening pages of
 * their own, and Clear and Done at the thumb. Every tap is one [WhenEdit], saved at once; the
 * sheet shows what the core's card says back ([model]).
 */
// @feature:tasks.due-date
@Composable
fun WhenSheet(
    model: WhenModel?,
    visible: Boolean,
    /** The page it opens on: the deadline's from the card's hourglass. */
    first: WhenPage,
    onEdit: (WhenEdit) -> Unit,
    onDismiss: () -> Unit,
    /** Reads a date typed in words (the core's `when_text`); null: no field (the bulk bar's Date). */
    read: (suspend (String) -> WhenReading?)? = null,
    /** Works out the "Other…" reminder's wheel (the core's `reminder_other`); null: no "Other…". */
    other: OtherSource? = null,
) {
    val open = visible && model != null
    val held = rememberHeld(open, model)
    EnsydoSheet(visible = open, onDismiss = onDismiss, look = sheetLook()) {
        if (held != null) WhenContent(held, first, onEdit, onDismiss, Modifier.windowInsetsPadding(WindowInsets.navigationBars), read, other)
    }
}

/** What the sheet holds: its pages and the bar under them. */
@Composable
internal fun WhenContent(
    m: WhenModel,
    first: WhenPage,
    onEdit: (WhenEdit) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    read: (suspend (String) -> WhenReading?)? = null,
    other: OtherSource? = null,
) {
    val motion = LocalMotion.current
    var page by rememberSaveable { mutableStateOf(first) }
    val look = sheetLook()
    val pages: @Composable (WhenPage) -> Unit = { p ->
        Column(Modifier.verticalScroll(rememberScrollState())) {
            when (p) {
                WhenPage.Main -> MainPage(m, onEdit, read, onDismiss) { page = it }
                WhenPage.Time -> {
                    TimePage(m.pickerStart?.time, deadline = false, onEdit) { page = WhenPage.Main }
                    LengthPart(m.length, leaving = page != WhenPage.Time, onEdit)
                }
                WhenPage.Deadline -> DeadlinePage(m, onEdit) { page = it }
                WhenPage.DeadlineTime -> TimePage(m.deadlineDue?.time, deadline = true, onEdit) { page = WhenPage.Deadline }
                WhenPage.Repeat -> RepeatPage(m, onEdit) { page = WhenPage.Main }
                WhenPage.Reminders -> ReminderPage(m, deadline = false, onEdit, other) { page = WhenPage.Main }
                WhenPage.DeadlineReminders -> ReminderPage(m, deadline = true, onEdit, other) { page = WhenPage.Deadline }
            }
        }
    }
    if (look == null) BackHandler(enabled = page != WhenPage.Main) { page = parentOf(page) }
    Column(modifier.testTag("due-editor")) {
        // The room the bar needs is its own: a long page scrolls above it.
        if (look != null) SheetPages(stackOf(page), onBack = { page = parentOf(page) }, Modifier.weight(1f, fill = false)) { pages(it) }
        else AnimatedContent(
            targetState = page,
            transitionSpec = {
                fadeIn(motion.tween(EnsydoTokens.duration.fade, easing = Ease.Out)) togetherWith
                    fadeOut(motion.tween(EnsydoTokens.duration.quick, easing = Ease.Out)) using
                    SizeTransform(clip = false) { _, _ -> motion.tween(EnsydoTokens.duration.open, easing = Ease.Sheet) }
            },
            label = "when-page",
        ) { p -> pages(p) }
        DoneBar(
            page = page,
            model = m,
            onClear = { onEdit(WhenEdit.Clear) },
            onRemoveDeadline = {
                onEdit(WhenEdit.Deadline(null))
                page = WhenPage.Main
            },
            onDone = { if (page == WhenPage.Main) onDismiss() else page = parentOf(page) },
            onDismiss = onDismiss,
        )
    }
}

/** The pages from the first one to [p]. */
private fun stackOf(p: WhenPage): List<WhenPage> = if (p == WhenPage.Main) listOf(p) else stackOf(parentOf(p)) + p

private fun parentOf(p: WhenPage) = if (p == WhenPage.DeadlineTime || p == WhenPage.DeadlineReminders) WhenPage.Deadline else WhenPage.Main

@Composable
private fun MainPage(
    m: WhenModel,
    onEdit: (WhenEdit) -> Unit,
    reader: (suspend (String) -> WhenReading?)?,
    onDismiss: () -> Unit,
    show: (WhenPage) -> Unit,
) {
    val c = LocalColors.current
    val words = currentRowWords()
    // A date typed in words: what it reads is shown in the quick starts' place, and Done or a tap
    // on it sets it and closes.
    var typed by rememberSaveable { mutableStateOf("") }
    // The reading with the text it was read from: shown, and set, only while it's the field's.
    var read by remember { mutableStateOf<Pair<String, WhenReading?>?>(null) }
    if (reader != null) {
        val readNow by rememberUpdatedState(reader)
        LaunchedEffect(typed) { read = if (typed.isBlank()) null else typed to readNow(typed) }
        val current = read?.takeIf { it.first == typed }
        val apply = {
            val text = typed
            if (text.isNotBlank() && read?.first == text && read?.second != null) {
                onEdit(WhenEdit.Typed(text))
                typed = ""
                onDismiss()
            }
        }
        // @feature:tasks.date-picker-type
        TypedField(typed, { typed = it }, invalid = current != null && current.second == null, onDone = apply)
        if (typed.isNotBlank()) TypedReading(current, apply)
    }
    // The quick starts: Today, This Evening, Tomorrow, next Monday.
    val joined = sheetLook()?.joined == true
    val gap = if (joined) 2.dp else 8.dp
    if (reader == null || typed.isBlank()) Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(gap)) {
        m.quick.forEach { q ->
            val (label, icon) = when (q.kind) {
                "today" -> stringResource(R.string.day_today) to LucidePaths.Sun
                "evening" -> stringResource(R.string.quick_evening) to LucidePaths.Moon
                "tomorrow" -> stringResource(R.string.day_tomorrow) to LucidePaths.Sunrise
                else -> stringResource(R.string.week_monday) to LucidePaths.CalendarArrowRight
            }
            QuickTile(
                label = label,
                shape = tileShape(joined, 0, 1, m.quick.indexOf(q), m.quick.size),
                on = q.on && q.kind == "evening",
                tag = "pick-" + when (q.kind) { "nextWeek" -> "next-week"; else -> q.kind },
                onClick = { onEdit(WhenEdit.Quick(q.date, q.kind == "evening")) },
            ) {
                val ink = when (q.kind) {
                    "today" -> c.amber500
                    "evening" -> c.violet500
                    "tomorrow" -> c.warning
                    else -> c.info
                }
                Ico(icon, if (sheetLook()?.colourful == true) ink else c.mutedForeground, if (joined) 20.dp else 18.dp)
            }
        }
    }
    Calendar(selected = m.pickerStart?.date, deadline = false, tag = "when-calendar") { onEdit(WhenEdit.Start(it)) }
    val length = m.length.picked?.let { lengthLabel(it) }
    // The start's time and the deadline, then the repeat and the reminders, two by two.
    Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = gap).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(gap)) {
        PageTile(
            name = "time",
            ink = c.info,
            shape = tileShape(joined, 0, 2, 0, 2),
            icon = LucidePaths.Clock,
            // (All day, over several days: its length is what's set here.)
            label = stringResource(if (m.start?.time == null && length != null) R.string.duration else R.string.start_time),
            value = listOfNotNull(m.start?.time?.let(words::time), length).joinToString(" · ").ifEmpty { null },
            enabled = m.pickerStart != null,
            onClear = { onEdit(WhenEdit.ClearTime) },
            onClick = { show(WhenPage.Time) },
        )
        // @feature:tasks.deadline
        PageTile(
            name = "deadline",
            ink = c.destructive,
            shape = tileShape(joined, 0, 2, 1, 2),
            icon = LucidePaths.Hourglass,
            label = stringResource(R.string.deadline),
            value = m.deadline?.let { words.deadline(it, m.countdown) },
            red = m.tone != "late",
            onClear = { onEdit(WhenEdit.Deadline(null)) },
            onClick = { show(WhenPage.Deadline) },
        )
    }
    Row(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(gap)) {
        // @feature:tasks.repeat
        PageTile(
            name = "repeat",
            ink = c.success,
            shape = tileShape(joined, 1, 2, 0, 2),
            icon = LucidePaths.RefreshCw,
            label = stringResource(R.string.repeat_label),
            value = m.repeat?.let { repeatLabel(it) },
            enabled = m.pickerStart != null,
            onClear = { onEdit(WhenEdit.Repeat(RepeatChange.Unit("none"))) },
            onClick = { show(WhenPage.Repeat) },
        )
        // @feature:reminders.set
        PageTile(
            name = "reminder",
            ink = c.warning,
            shape = tileShape(joined, 1, 2, 1, 2),
            icon = LucidePaths.Bell,
            label = stringResource(R.string.reminder),
            value = reminderMoments(m.reminders, words),
            enabled = m.pickerStart != null,
            onClear = { onEdit(WhenEdit.ClearReminders(deadline = false)) },
            onClick = { show(WhenPage.Reminders) },
        )
    }
}

/** The field a date is typed into (`DueEditor.svelte`'s `typedField`, large): Done sets what it reads. */
@Composable
private fun TypedField(text: String, onChange: (String) -> Unit, invalid: Boolean, onDone: () -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.when_type)
    BasicTextField(
        value = text,
        onValueChange = onChange,
        singleLine = true,
        textStyle = Type.input.copy(color = c.foreground),
        cursorBrush = SolidColor(c.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        modifier = Modifier
            .padding(start = 16.dp, end = 16.dp, top = 8.dp)
            .fillMaxWidth()
            .semantics {
                // (With a text, a description would be read in its place.)
                if (text.isEmpty()) contentDescription = label
                if (invalid) error(label)
            }
            .testTag("when-type"),
        decorationBox = { inner ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .background(c.item, RoundedCornerShape(EnsydoTokens.radius.control))
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (text.isEmpty()) Txt(stringResource(R.string.when_type_placeholder), Type.input, c.mutedForeground, maxLines = 1)
                inner()
            }
        },
    )
}

/**
 * What the typed date reads as ([read]: the text and its reading), in the quick starts' place
 * and at their height (`typedReading`):
 * the start (or This Evening), the repeat and the deadline in a line, which a tap sets; or "No
 * date in that".
 */
@Composable
private fun TypedReading(read: Pair<String, WhenReading?>?, onApply: () -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    Box(Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp).fillMaxWidth().heightIn(min = 56.dp)) {
        // Still being read (a moment): the place stays, empty.
        if (read == null) return@Box
        val reading = read.second
        if (reading == null) {
            Txt(
                stringResource(R.string.when_type_none),
                Type.body,
                c.mutedForeground,
                Modifier.align(Alignment.CenterStart).padding(horizontal = 14.dp).testTag("when-typed-none"),
            )
            return@Box
        }
        val line = if (reading.someday) {
            stringResource(R.string.view_someday)
        } else {
            listOfNotNull(
                reading.start?.let { if (reading.evening) stringResource(R.string.this_evening) else words.due(it) },
                reading.repeat?.let { repeatLabel(it) },
                reading.deadline?.let { "⚑ ${words.deadline(it, reading.left)}" },
            ).joinToString(" · ")
        }
        PressBox(
            onClick = onApply,
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("when-typed"),
            shape = RoundedCornerShape(EnsydoTokens.radius.control),
            fill = c.accent,
            pressed = c.accent,
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Ico(if (reading.someday) LucidePaths.Sofa else LucidePaths.CalendarDays, c.primaryText, 18.dp)
                Txt(line, Type.bodyMedium, c.primaryText, Modifier.weight(1f), maxLines = 1)
                Ico(LucidePaths.CornerDownLeft, c.mutedForeground, 18.dp)
            }
        }
    }
}

/** The deadline's page: four quick days, its own calendar, and what it comes to in words. */
// @feature:tasks.deadline
@Composable
private fun DeadlinePage(m: WhenModel, onEdit: (WhenEdit) -> Unit, show: (WhenPage) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    val locale = locale()
    val joined = sheetLook()?.joined == true
    val gap = if (joined) 2.dp else 8.dp
    PageHead(stringResource(R.string.deadline), deadline = true) { show(WhenPage.Main) }
    Row(
        Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp).height(IntrinsicSize.Min),
        horizontalArrangement = Arrangement.spacedBy(gap),
    ) {
        m.deadlineQuick.forEach { q ->
            val date = runCatching { LocalDate.parse(q.date) }.getOrNull()
            val label = when (q.kind) {
                "today" -> stringResource(R.string.day_today)
                "tomorrow" -> stringResource(R.string.day_tomorrow)
                "friday" -> date?.dayOfWeek?.getDisplayName(TextStyle.FULL, locale) ?: q.date
                else -> stringResource(R.string.week_monday)
            }
            val note = date?.let { if (q.note == "weekday") it.dayOfWeek.getDisplayName(TextStyle.SHORT, locale) else it.format(pattern(locale, "dMMM")) }
            QuickTile(label = label, shape = tileShape(joined, 0, 1, m.deadlineQuick.indexOf(q), m.deadlineQuick.size), on = q.on, red = true, tag = "deadline-${q.kind}", onClick = { onEdit(WhenEdit.Deadline(q.date)) }) {
                if (note != null) Txt(note, Type.xs, if (q.on) c.onDestructive.copy(alpha = 0.8f) else c.mutedForeground)
            }
        }
    }
    Calendar(selected = m.deadlineDue?.date, deadline = true, tag = "deadline-calendar") { onEdit(WhenEdit.Deadline(it)) }
    m.deadline?.let { d ->
        val long = longDate(d, locale)
        val text = buildString {
            append(long)
            if (d.time != null) append(", ").append(words.time(d.time))
            if (m.countdown != null) append(" · ").append(words.deadline(DateFact(d.date, null, d.days, d.word), m.countdown))
        }
        Txt(text, Type.body, if (m.tone == "late") c.foreground else c.destructive, Modifier.padding(horizontal = 20.dp).padding(bottom = 6.dp).testTag("deadline-words"))
    }
    Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 8.dp).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(gap)) {
        PageTile(
            name = "deadline-time",
            ink = c.destructive,
            shape = tileShape(joined, 0, 1, 0, 2),
            icon = LucidePaths.Clock,
            label = stringResource(R.string.time),
            value = m.deadline?.time?.let(words::time),
            enabled = m.deadline != null,
            red = m.tone != "late",
            onClear = { onEdit(WhenEdit.Time(deadline = true, time = null)) },
            onClick = { show(WhenPage.DeadlineTime) },
        )
        // @feature:reminders.set
        PageTile(
            name = "deadline-reminder",
            ink = c.destructive,
            shape = tileShape(joined, 0, 1, 1, 2),
            icon = LucidePaths.Bell,
            label = stringResource(R.string.reminder),
            value = m.deadline?.let { reminderMoments(m.deadlineReminders, words) },
            enabled = m.deadline != null,
            red = m.tone != "late",
            onClear = { onEdit(WhenEdit.ClearReminders(deadline = true)) },
            onClick = { show(WhenPage.DeadlineReminders) },
        )
    }
}

/** A time page: all day or at a time; at a time, the suggested times and the wheels, which save as they turn. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimePage(time: String?, deadline: Boolean, onEdit: (WhenEdit) -> Unit, back: () -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current
    val hours24 = is24Hour()
    val words = currentRowWords()
    fun set(t: String?) {
        if (t != null) rememberTime(context, deadline, t)
        onEdit(WhenEdit.Time(deadline, t))
    }
    PageHead(stringResource(if (deadline) R.string.deadline_time else R.string.start_time), deadline = deadline, onBack = back)
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp).segmentTrack().testTag(if (deadline) "deadline-timed" else "start-timed")) {
        val options = listOf(false to R.string.all_day, true to R.string.time)
        options.forEachIndexed { i, (timed, label) ->
            SegmentedButton(
                selected = (time != null) == timed,
                onClick = { if ((time != null) != timed) set(if (timed) lastTime(context, deadline) else null) },
                shape = CircleShape,
                icon = { Ico(if (timed) LucidePaths.Clock else LucidePaths.CalendarDays, c.foreground, 16.dp) },
                modifier = Modifier.testTag(if (timed) "timed" else "all-day"),
                colors = segmentColors(),
            ) { Text(stringResource(label)) }
        }
    }
    if (time != null) {
        Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SUGGESTED.forEach { t ->
                val on = t == time
                PressBox(
                    onClick = { set(t) },
                    modifier = Modifier.weight(1f).heightIn(min = 40.dp).semantics { selected = on }.testTag("time-$t"),
                    shape = RoundedCornerShape(EnsydoTokens.radius.control),
                    fill = if (on) c.state else c.item,
                ) { Txt(words.time(t), Type.body, if (on) c.stateForeground else c.foreground) }
            }
        }
        TimeWheel(time, hours24, onChange = ::set, Modifier.padding(horizontal = 16.dp, vertical = 16.dp))
    } else {
        Spacer(Modifier.height(16.dp))
    }
}

/** Where a page is: its name, which goes back too (the phone has no head row of its own). */
@Composable
internal fun PageHead(title: String, deadline: Boolean, onBack: () -> Unit) {
    val c = LocalColors.current
    if (sheetLook() != null) {
        SheetHead(title, onBack, icon = if (deadline) ({ Ico(LucidePaths.Hourglass, c.destructive, 18.dp) }) else null)
        return
    }
    val back = stringResource(R.string.action_back)
    Row(
        Modifier
            .padding(start = 8.dp, top = 4.dp, bottom = 6.dp)
            .heightIn(min = 36.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PressBox(onClick = onBack, shape = RoundedCornerShape(EnsydoTokens.radius.control), modifier = Modifier.heightIn(min = 36.dp).testTag("page-back").semantics { heading(); contentDescription = "$back: $title" }) {
            // (The button's name has the title.)
            Row(Modifier.padding(start = 8.dp, end = 12.dp).clearAndSetSemantics {}, verticalAlignment = Alignment.CenterVertically) {
                Ico(LucidePaths.ChevronLeft, c.mutedForeground, 16.dp)
                Spacer(Modifier.width(4.dp))
                if (deadline) {
                    Ico(LucidePaths.Hourglass, c.destructive, 14.dp)
                    Spacer(Modifier.width(4.dp))
                }
                Txt(title, Type.bodyMedium, c.mutedForeground)
            }
        }
    }
}

/** A tile's corners: joined to the ones beside and under it, or on its own. */
private fun tileShape(joined: Boolean, row: Int, rows: Int, col: Int, cols: Int): Shape =
    if (joined) joinedShape(row, rows, col, cols) else RoundedCornerShape(EnsydoTokens.radius.control)

/** A quick day: its name and an icon or note; [on] it's what the task has. */
@Composable
private fun RowScope.QuickTile(label: String, shape: Shape, on: Boolean, tag: String, red: Boolean = false, onClick: () -> Unit, extra: @Composable () -> Unit) {
    val c = LocalColors.current
    val fill = when {
        on && red -> c.destructive
        on -> c.accent
        else -> c.item
    }
    PressBox(
        onClick = onClick,
        modifier = Modifier.weight(1f).fillMaxHeight().heightIn(min = 56.dp).semantics { selected = on }.testTag(tag),
        shape = shape,
        fill = fill,
        pressed = if (on && red) fill else c.accent,
    ) {
        Column(Modifier.padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (!red) extra()
            // Smaller letters rather than a cut day ("Tomorr…") at a large text size.
            BasicText(
                label,
                Modifier.padding(horizontal = 4.dp),
                style = Type.meta.copy(color = if (on && red) c.onDestructive else c.foreground),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = TextSizes.textTiny, maxFontSize = Type.meta.fontSize, stepSize = 0.5.sp),
            )
            if (red) extra()
        }
    }
}

/**
 * A tile that opens a page (2026-12-03): unset, its name in full ink; set, the name small above
 * what it's set to, and an × that clears it.
 */
@Composable
private fun RowScope.PageTile(
    name: String,
    /** Its icon's colour in a [SheetLook.colourful] look. */
    ink: Color,
    shape: Shape,
    icon: List<String>,
    label: String,
    value: String?,
    enabled: Boolean = true,
    red: Boolean = false,
    onClear: () -> Unit,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val clear = stringResource(R.string.clear_named, label)
    val joined = sheetLook()?.joined == true
    val height = if (joined) 56.dp else 48.dp
    Box(Modifier.weight(1f).fillMaxHeight().heightIn(min = height), propagateMinConstraints = true) {
        PressBox(
            onClick = { if (enabled) onClick() },
            modifier = Modifier.fillMaxWidth().testTag("tile-$name").semantics {
                if (!enabled) disabled()
            },
            shape = shape,
            fill = c.item,
            contentAlignment = Alignment.CenterStart,
        ) {
            Row(Modifier.padding(vertical = 4.dp).padding(start = 14.dp, end = if (value != null) 36.dp else 12.dp), verticalAlignment = Alignment.CenterVertically) {
                val own = ink
                val ink = if (sheetLook()?.colourful == true && enabled) own else if (!enabled) c.mutedForeground.copy(alpha = 0.5f) else if (value == null) c.mutedForeground else if (red) c.destructive else c.foreground
                Ico(icon, ink, if (joined) 20.dp else 16.dp)
                Spacer(Modifier.width(if (joined) 12.dp else 10.dp))
                if (value != null) {
                    Column {
                        Txt(label, Type.xs, c.mutedForeground, maxLines = 1)
                        Txt(value, Type.bodyMedium.copy(lineBreak = LineBreak.Heading), if (red) c.destructive else c.foreground, Modifier.testTag("$name-value"), maxLines = 2)
                    }
                } else {
                    Txt(label, Type.body, if (enabled) c.foreground else c.mutedForeground, Modifier.testTag("$name-value"), maxLines = 1)
                }
            }
        }
        if (value != null && enabled) Box(contentAlignment = Alignment.CenterEnd) {
            PressBox(
                onClick = onClear,
                modifier = Modifier.padding(end = 6.dp).size(32.dp).testTag("$name-clear").semantics { contentDescription = clear },
                shape = CircleShape,
            ) { Ico(LucidePaths.X, c.mutedForeground, 14.dp) }
        }
    }
}

/**
 * The stock M3 date grid (docs/components.md), in the theme's colours: the picked day in the
 * state colour (the deadline's in red), its weeks from the day Settings › General says. A tap on a day is [onPick] with its `YYYY-MM-DD`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Calendar(selected: String?, deadline: Boolean, tag: String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val millis = selected?.let { runCatching { LocalDate.parse(it).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli() }.getOrNull() }
    val firstDay = PlanHours.firstDay(LocalSynced.current.weekStart, locale())
    val config = LocalConfiguration.current
    val weeks = remember(config, firstDay) { Configuration(config).apply { setLocale(weekLocale(config.locales[0] ?: Locale.getDefault(), firstDay)) } }
    // The picker takes its first weekday from the locale alone.
    lateinit var state: DatePickerState
    CompositionLocalProvider(LocalConfiguration provides weeks) {
        state = rememberDatePickerState(initialSelectedDateMillis = millis, initialDisplayedMonthMillis = millis)
    }
    val shown by rememberUpdatedState(millis)
    val pick by rememberUpdatedState(onPick)
    // The core's answer (or another tile) moves the picked day; a day tapped here is sent.
    LaunchedEffect(millis) {
        if (state.selectedDateMillis != millis) {
            state.selectedDateMillis = millis
            if (millis != null) state.displayedMonthMillis = millis
        }
    }
    LaunchedEffect(state) {
        snapshotFlow { state.selectedDateMillis }.distinctUntilChanged().collect { at ->
            if (at != null && at != shown) pick(Instant.ofEpochMilli(at).atOffset(ZoneOffset.UTC).toLocalDate().toString())
        }
    }
    val pickedFill = if (deadline) c.destructive else c.state
    val pickedInk = if (deadline) c.onDestructive else c.stateForeground
    DatePicker(
        state = state,
        modifier = Modifier.padding(horizontal = 4.dp).testTag(tag),
        title = null,
        headline = null,
        showModeToggle = false,
        colors = DatePickerDefaults.colors(
            containerColor = Color.Transparent,
            weekdayContentColor = c.mutedForeground,
            navigationContentColor = c.mutedForeground,
            subheadContentColor = c.foreground,
            yearContentColor = c.foreground,
            currentYearContentColor = c.primaryText,
            selectedYearContainerColor = pickedFill,
            selectedYearContentColor = pickedInk,
            dayContentColor = c.foreground,
            selectedDayContainerColor = pickedFill,
            selectedDayContentColor = pickedInk,
            todayContentColor = c.primaryText,
            todayDateBorderColor = c.primary,
        ),
    )
}

/** Clear (or, on the deadline's page, Remove deadline) on the left; Done at the thumb. */
@Composable
private fun DoneBar(page: WhenPage, model: WhenModel, onClear: () -> Unit, onRemoveDeadline: () -> Unit, onDone: () -> Unit, onDismiss: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp).testTag("when-bar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val clear = when {
            page == WhenPage.Main && model.any -> Triple(R.string.action_clear, "when-clear", onClear)
            page == WhenPage.Deadline && model.deadline != null -> Triple(R.string.remove_deadline, "remove-deadline", onRemoveDeadline)
            else -> null
        }
        if (clear != null) {
            val label = stringResource(clear.first)
            PressBox(onClick = clear.third, shape = RoundedCornerShape(EnsydoTokens.radius.control), modifier = Modifier.heightIn(min = 44.dp).testTag(clear.second)) {
                Txt(label, Type.bodyMedium, c.destructive, Modifier.padding(horizontal = 14.dp))
            }
        }
        Box(Modifier.weight(1f)) { if (page == WhenPage.Repeat) MakeRoutine(model, onDismiss) }
        val done = stringResource(R.string.action_done)
        PressBox(
            onClick = onDone,
            modifier = Modifier.width(96.dp).height(44.dp).testTag(if (page == WhenPage.Main) "when-done" else "page-done").semantics { contentDescription = done },
            shape = RoundedCornerShape(EnsydoTokens.radius.control),
            fill = c.primary,
            pressed = c.primary.copy(alpha = 0.88f),
        ) { Ico(LucidePaths.Check, c.onPrimary, 18.dp, stroke = 2.5f) }
    }
}

/** [locale] with its weeks from [firstDay] (0 Sunday, 1 Monday): the language stays, the region gives way where its weeks differ. */
internal fun weekLocale(locale: Locale, firstDay: Int): Locale {
    // (Not by regionWeekStart, which says Monday for a week from Saturday too.)
    if (WeekFields.of(locale).firstDayOfWeek == (if (firstDay == 0) DayOfWeek.SUNDAY else DayOfWeek.MONDAY)) return locale
    // The device's own first day (`-u-fw-`, Android 14's regional preferences) would win over the region.
    val bare = Locale.Builder().setLocale(locale).setUnicodeLocaleKeyword("fw", null)
    return bare.setRegion(if (firstDay == 0) "US" else "GB").build()
}

@Composable
internal fun locale(): Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()

internal fun pattern(locale: Locale, skeleton: String): DateTimeFormatter =
    DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale)

/** `longDate`: "Fri, 19 Dec", with the year when it isn't this year's. */
internal fun longDate(d: DateFact, locale: Locale): String {
    val date = runCatching { LocalDate.parse(d.date) }.getOrNull() ?: return d.date
    return date.format(pattern(locale, if (d.word == "dateWithYear") "EEEdMMMyyyy" else "EEEdMMM"))
}

/** The time last set on this device (`last-time.ts`), where a time page starts; else 09:00. */
private fun lastTime(context: Context, deadline: Boolean): String =
    context.getSharedPreferences("ensydo", Context.MODE_PRIVATE).getString(if (deadline) "lastTime:deadline" else "lastTime:start", null) ?: "09:00"

private fun rememberTime(context: Context, deadline: Boolean, time: String) {
    context.getSharedPreferences("ensydo", Context.MODE_PRIVATE).edit().putString(if (deadline) "lastTime:deadline" else "lastTime:start", time).apply()
}
