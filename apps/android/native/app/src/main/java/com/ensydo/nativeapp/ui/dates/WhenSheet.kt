package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.heightIn
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.PlanHours
import com.ensydo.nativeapp.ui.TextInput
import com.ensydo.nativeapp.ui.largestLetters
import com.ensydo.nativeapp.ui.lucide.CalendarArrowRight
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CornerDownLeft
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.Sun
import com.ensydo.nativeapp.ui.lucide.Sunrise
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.tokens.TextSizes
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Stable
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.PICK_GAP
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.ui.SheetNav
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.joinedShape
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.say
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

/**
 * The task card's When picker as a sheet of its own (`DueEditor.svelte`, its bottom sheet), from a
 * chip on the card or a swiped row: the pages of [whenPages], without a menu above them. Every tap
 * is one [WhenEdit], saved at once; the sheet shows what the core's card says back ([model]). It opens
 * small, with the quick days; [full]: with everything (from a new task's [WhenPanel]).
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
    /** Reads a date typed in words (the core's `when_text`); null: no field. */
    read: (suspend (String) -> WhenReading?)? = null,
    /** Works out the "Add custom…" reminder's wheel (the core's `reminder_other`); null: not offered. */
    other: OtherSource? = null,
    full: Boolean = false,
    /** What its field starts with: words the panel had that it couldn't set. */
    words: String = "",
) {
    val open = visible && model != null
    val held = rememberHeld(open, model)
    EnsydoSheet(visible = open, onDismiss = onDismiss) {
        if (held != null) WhenContent(held, first, onEdit, onDismiss, Modifier, read, other, full, words)
    }
}

/** What the sheet holds: its pages. */
@Composable
internal fun WhenContent(
    m: WhenModel,
    first: WhenPage,
    onEdit: (WhenEdit) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    read: (suspend (String) -> WhenReading?)? = null,
    other: OtherSource? = null,
    full: Boolean = false,
    words: String = "",
) {
    Column(modifier.testTag("due-editor")) { whenPages(m, first, onEdit, read, other, full, words)(SheetNav(null, onDismiss, onDismiss)) }
}

/** The typed date's field: its [text], and what that was [read] as (with the text it's of). */
@Stable
internal class TypedDate(text: String) {
    private var now by mutableStateOf(text)
    var text: String
        get() = now
        set(to) {
            now = to
            asked = false
        }
    var read by mutableStateOf<Pair<String, WhenReading?>?>(null)

    /** The sheet's Done was tapped with a [text] in the field: it's set once it's read, or it stays and says it has no date. */
    var asked by mutableStateOf(false)
    val field = FocusRequester()

    /** Its reading, only while it's of what's in the field; null: not read yet. */
    val current get() = read?.takeIf { it.first == text }

    /** Sets what it reads as and empties it, without closing anything; nothing while it isn't a date. */
    fun take(onEdit: (WhenEdit) -> Unit) {
        if (text.isBlank() || current?.second == null) return
        onEdit(WhenEdit.Typed(text))
        text = ""
    }

    /** The same as the picker closes for good: what isn't read yet goes to the core as it is, which reads it again and sets nothing where it's no date. */
    fun leave(onEdit: (WhenEdit) -> Unit) {
        if (text.isNotBlank() && current == null) {
            onEdit(WhenEdit.Typed(text))
            text = ""
        } else {
            take(onEdit)
        }
    }
}

/** (Not kept when Android ends the app: what's around isn't either, and the next picker may be another task's.) */
@Composable
internal fun rememberTypedDate(words: String = ""): TypedDate = remember { TypedDate(words) }

/**
 * The start in one tap: a date typed in words ([reader]), whose reading takes the quick days' place
 * and is set by Done or a tap on it, or a quick day. That's all of it: [onSet] closes the picker, and
 * TalkBack says what was set, which has left the screen.
 */
@Composable
internal fun TypedAndQuick(m: WhenModel, onEdit: (WhenEdit) -> Unit, reader: (suspend (String) -> WhenReading?)?, onSet: () -> Unit, typed: TypedDate) {
    val view = LocalView.current
    val res = LocalContext.current.resources
    val words = currentRowWords()
    fun set(edit: WhenEdit, name: String) {
        onEdit(edit)
        view.say(res.getString(R.string.when_set_to, name))
        onSet()
    }
    if (reader != null) {
        val readNow by rememberUpdatedState(reader)
        val text = typed.text
        LaunchedEffect(text) { typed.read = if (text.isBlank()) null else text to readNow(text) }
        val current = typed.current
        val line = current?.second?.let { readingLine(it, words) }
        val apply = {
            if (typed.text.isNotBlank() && line != null) {
                set(WhenEdit.Typed(typed.text), line)
                typed.text = ""
            }
        }
        // @feature:tasks.date-picker-type
        TypedField(text, { typed.text = it }, typed.field, invalid = current != null && current.second == null, onDone = apply)
        if (typed.asked && current != null) {
            LaunchedEffect(Unit) {
                typed.asked = false
                if (line != null) {
                    apply()
                } else {
                    typed.field.requestFocus()
                    view.say(res.getString(R.string.when_type_none))
                }
            }
        }
        if (text.isNotBlank()) TypedReading(current, line, apply)
    }
    // The quick starts: Today, This Evening, Tomorrow, next Monday.
    if (reader == null || typed.text.isBlank()) {
        QuickRow(m.quick.size, Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp)) { i, shape ->
            val q = m.quickDays[i]
            val (label, icon) = when (q.kind) {
                "today" -> stringResource(R.string.day_today) to LucidePaths.Sun
                "evening" -> stringResource(R.string.quick_evening) to LucidePaths.Moon
                "tomorrow" -> stringResource(R.string.day_tomorrow) to LucidePaths.Sunrise
                else -> stringResource(R.string.week_monday) to LucidePaths.CalendarArrowRight
            }
            QuickTile(
                label = label,
                shape = shape,
                on = q.on,
                tag = "pick-" + when (q.kind) { "nextWeek" -> "next-week"; else -> q.kind },
                onClick = { set(WhenEdit.Quick(q.date, q.kind == "evening"), label) },
            ) { Ico(icon, it, 20.dp) }
        }
    }
}

/** The field a date is typed into (`DueEditor.svelte`'s `typedField`, large): Done sets what it reads. */
@Composable
private fun TypedField(text: String, onChange: (String) -> Unit, focus: FocusRequester, invalid: Boolean, onDone: () -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.when_type)
    TextInput(
        value = text,
        onValueChange = onChange,
        singleLine = true,
        textStyle = Type.input.copy(color = c.foreground),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        modifier = Modifier
            .padding(start = 16.dp, end = 16.dp, top = 8.dp)
            .fillMaxWidth()
            .focusRequester(focus)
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
 * and at their height (`typedReading`): its [readingLine], which a tap sets; or "No date in that".
 */
@Composable
private fun TypedReading(read: Pair<String, WhenReading?>?, line: String?, onApply: () -> Unit) {
    val c = LocalColors.current
    Box(Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp).fillMaxWidth().heightIn(min = 56.dp)) {
        // Still being read (a moment): the place stays, empty.
        if (read == null) return@Box
        val reading = read.second
        if (reading == null || line == null) {
            Txt(
                stringResource(R.string.when_type_none),
                Type.body,
                c.mutedForeground,
                Modifier.align(Alignment.CenterStart).padding(horizontal = 18.dp).testTag("when-typed-none"),
            )
            return@Box
        }
        PressBox(
            onClick = onApply,
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("when-typed"),
            shape = joinedShape(0, 1),
            fill = c.item,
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

/** What was read, in a line: the start (or This Evening), the repeat and the deadline. */
@Composable
private fun readingLine(reading: WhenReading, words: RowWords): String = if (reading.someday) {
    stringResource(R.string.view_someday)
} else {
    listOfNotNull(
        reading.start?.let { if (reading.evening) stringResource(R.string.this_evening) else words.due(it) },
        reading.repeat?.let { repeatLabel(it) },
        reading.deadline?.let { "⚑ ${words.deadline(it, reading.left)}" },
    ).joinToString(" · ")
}

/** The deadline's four quick days. */
// @feature:tasks.deadline
@Composable
internal fun DeadlineQuick(m: WhenModel, onPick: (String) -> Unit) {
    val locale = locale()
    QuickRow(m.deadlineQuick.size, Modifier.padding(start = 12.dp, end = 12.dp, top = 4.dp)) { i, shape ->
        val q = m.deadlineQuick[i]
        val date = runCatching { LocalDate.parse(q.date) }.getOrNull()
        val label = when (q.kind) {
            "today" -> stringResource(R.string.day_today)
            "tomorrow" -> stringResource(R.string.day_tomorrow)
            "friday" -> date?.dayOfWeek?.getDisplayName(TextStyle.FULL, locale) ?: q.date
            else -> stringResource(R.string.week_monday)
        }
        val note = date?.let { if (q.note == "weekday") it.dayOfWeek.getDisplayName(TextStyle.SHORT, locale) else it.format(pattern(locale, "dMMM")) }
        QuickTile(label = label, shape = shape, on = q.on, red = true, tag = "deadline-${q.kind}", onClick = { onPick(q.date) }) {
            if (note != null) Txt(note, Type.xs, it)
        }
    }
}

/** [count] joined tiles in a row, two rows of them at the largest letters; each gets its number and its corners. */
@Composable
private fun QuickRow(count: Int, modifier: Modifier, tile: @Composable RowScope.(Int, Shape) -> Unit) {
    val across = if (largestLetters()) 2 else count.coerceAtLeast(1)
    val rows = (count + across - 1) / across
    Column(modifier, verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
        for (row in 0 until rows) {
            Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(PICK_GAP)) {
                for (col in 0 until across) {
                    val i = row * across + col
                    if (i < count) tile(i, joinedShape(row, rows, col, across)) else Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

/** A quick day's colours: its ground, that under a finger, its name and its icon or note. */
private class TileLook(val fill: Color, val pressed: Color, val label: Color, val extra: Color)

/** How a quick day looks, and how the one the task has does ([on]; a deadline's [red]): only here. */
@Composable
private fun tileLook(on: Boolean, red: Boolean): TileLook {
    val c = LocalColors.current
    return when {
        on && red -> TileLook(c.destructive, c.destructive, c.onDestructive, c.onDestructive.copy(alpha = 0.8f))
        on -> TileLook(c.state, c.state, c.stateForeground, c.stateForeground)
        else -> TileLook(c.item, c.accent, c.foreground, c.mutedForeground)
    }
}

/** A quick day: its name and an icon or note ([extra], in the colour it gets); [on] it's what the task has. */
@Composable
private fun RowScope.QuickTile(label: String, shape: Shape, on: Boolean, tag: String, red: Boolean = false, onClick: () -> Unit, extra: @Composable (Color) -> Unit) {
    val look = tileLook(on, red)
    PressBox(
        onClick = onClick,
        modifier = Modifier.weight(1f).fillMaxHeight().heightIn(min = 56.dp).semantics { selected = on }.testTag(tag),
        shape = shape,
        fill = look.fill,
        pressed = look.pressed,
    ) {
        Column(Modifier.padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (!red) extra(look.extra)
            // Smaller letters rather than a cut day ("Tomorr…") at a large text size.
            BasicText(
                label,
                Modifier.padding(horizontal = 4.dp),
                style = Type.meta.copy(color = look.label),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = TextSizes.textTiny, maxFontSize = Type.meta.fontSize, stepSize = 0.5.sp),
            )
            if (red) extra(look.extra)
        }
    }
}

/**
 * The date grid ([MonthPicker], the web's DueCalendar on the phone): the picked day in the state
 * colour (the deadline's in red), its weeks from the day Settings › General says. A tap on a day is
 * [onPick] with its `YYYY-MM-DD`. [today] is the core's; [start] and [due], the other date, marked.
 */
@Composable
internal fun Calendar(selected: String?, deadline: Boolean, tag: String, today: String? = null, start: String? = null, due: String? = null, onPick: (String) -> Unit) {
    val firstDay = PlanHours.firstDay(LocalSynced.current.weekStart, locale())
    MonthPicker(selected, deadline, tag, today, start, due, firstDay, onPick)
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
internal fun lastTime(context: Context, deadline: Boolean): String =
    context.getSharedPreferences("ensydo", Context.MODE_PRIVATE).getString(if (deadline) "lastTime:deadline" else "lastTime:start", null) ?: "09:00"

internal fun rememberTime(context: Context, deadline: Boolean, time: String) {
    context.getSharedPreferences("ensydo", Context.MODE_PRIVATE).edit().putString(if (deadline) "lastTime:deadline" else "lastTime:start", time).apply()
}
