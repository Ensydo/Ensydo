package com.ensydo.nativeapp.ask

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.ButtonRow
import com.ensydo.nativeapp.ui.Checkbox
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SecondaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.momentText
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** An answer's changes (the web's AskChanges.svelte in its AskSheet.svelte), written once confirmed. */
// @feature:ask.changes
@Composable
internal fun ProposedChanges(talk: AskTalk, ex: AskExchange, changes: AskChanges, more: Int) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().testTag("ask-proposed"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ChangeList(changes)
        if (more > 0) Txt(pluralStringResource(R.plurals.ask_changes_more, more, more), Type.meta, c.mutedForeground, Modifier.testTag("ask-changes-more"), maxLines = Int.MAX_VALUE)
        ChangeWords(changes)
        val written = changes.written
        when {
            written != null -> if (!changes.failed) {
                Txt(pluralStringResource(R.plurals.ask_changes_applied, written, written), Type.meta, c.mutedForeground, Modifier.announced().testTag("ask-changes-applied"), maxLines = Int.MAX_VALUE)
            }
            changes.any -> {
                val n = changes.ticked
                PrimaryButton(
                    if (n > 0) pluralStringResource(R.plurals.ask_changes_apply, n, n) else stringResource(R.string.ask_changes_apply_none),
                    "ask-changes-apply",
                    enabled = n > 0 && changes.open,
                    modifier = Modifier,
                ) { talk.change(ex) }
            }
        }
    }
}

/** "Undo last Ask change" for a day, then what it would put back, to be confirmed. */
// @feature:ask.changes
@Composable
internal fun UndoLast(talk: AskTalk) {
    val c = LocalColors.current
    val undo = talk.last
    talk.undone?.let { Txt(pluralStringResource(R.plurals.ask_undone, it, it), Type.meta, c.mutedForeground, Modifier.announced().testTag("ask-undone"), maxLines = Int.MAX_VALUE) }
    if (undo == null) return
    if (!talk.undoing) {
        SecondaryButton(stringResource(R.string.ask_undo_last), "ask-undo-last", modifier = Modifier, lines = 2) { talk.startUndo() }
        return
    }
    Column(
        Modifier.fillMaxWidth().background(c.fillQuiet, RoundedCornerShape(Radii.radiusSurface)).padding(16.dp).testTag("ask-undo"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val changes = undo.changes
        Txt(stringResource(R.string.ask_undo_title, momentText(undo.at)), Type.rowSemibold, c.foreground, Modifier.semantics { heading() }.announced(), maxLines = Int.MAX_VALUE)
        if (changes.any) ChangeList(changes) else Txt(stringResource(R.string.ask_undo_nothing), Type.body, c.mutedForeground, Modifier.testTag("ask-undo-nothing"), maxLines = Int.MAX_VALUE)
        ChangeWords(changes)
        ButtonRow {
            SecondaryButton(stringResource(R.string.ask_undo_cancel), "ask-undo-cancel", enabled = changes.open, modifier = Modifier, lines = 2, onTint = true) { talk.cancelUndo() }
            if (changes.any) {
                val n = changes.ticked
                PrimaryButton(pluralStringResource(R.plurals.ask_undo_apply, n, n), "ask-undo-apply", enabled = n > 0 && changes.open, modifier = Modifier) { talk.undo() }
            }
        }
    }
}

/** What came of writing them, when it isn't simply done. */
@Composable
private fun ChangeWords(changes: AskChanges) {
    val c = LocalColors.current
    if (changes.stale) Txt(stringResource(R.string.ask_changes_stale), Type.meta, c.foreground, Modifier.announced().testTag("ask-changes-stale"), maxLines = Int.MAX_VALUE)
    if (changes.failed) Txt(stringResource(R.string.ask_changes_partly), Type.meta, c.destructive, Modifier.announced().testTag("ask-changes-failed"), maxLines = Int.MAX_VALUE)
}

/** Each task with who else sees it, a checkbox per field, before → after, and what isn't offered with why. */
@Composable
private fun ChangeList(changes: AskChanges) {
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    changes.tasks.forEachIndexed { at, t ->
        Column(Modifier.fillMaxWidth().testTag("ask-change")) {
            Txt(t.title.ifBlank { untitled }, Type.rowSemibold, c.foreground, Modifier.testTag("ask-change-task"), maxLines = Int.MAX_VALUE)
            val seen = when {
                t.people.isNotEmpty() -> stringResource(R.string.ask_shared_with, t.people.joinToString())
                t.list?.shared == true -> stringResource(R.string.ask_list_shared)
                else -> null
            }
            if (seen != null) Txt(seen, Type.meta, c.mutedForeground, Modifier.testTag("ask-change-shared"), maxLines = Int.MAX_VALUE)
            t.fields.forEachIndexed { i, f ->
                Row(
                    Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control)
                        .toggleable(f.on, enabled = changes.open, role = Role.Checkbox) { changes.pick(at, i) }
                        .padding(vertical = 8.dp).testTag("ask-change-field"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Checkbox(f.on, null, enabled = changes.open)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        BeforeAfter(f)
                        why(f.why, f.along)?.let { Txt(it, Type.meta, c.mutedForeground, Modifier.testTag("ask-change-why"), maxLines = Int.MAX_VALUE) }
                    }
                }
            }
            t.left.forEach { l ->
                val words = why(l.why, 0).orEmpty()
                Txt(if (l.why == "gone") words else "${fieldName(l.field)}: $words", Type.meta, c.mutedForeground, Modifier.padding(vertical = 4.dp).testTag("ask-change-left"), maxLines = Int.MAX_VALUE)
            }
        }
    }
}

/** "Start: ~~Today~~ → Tomorrow", all of it: what others wrote in a shared list can lead the model. */
@Composable
private fun BeforeAfter(f: AskFieldChange) {
    val c = LocalColors.current
    val name = fieldName(f.after.id)
    val before = words(f.before)
    val after = words(f.after)
    val quiet = SpanStyle(color = c.mutedForeground)
    BasicText(
        buildAnnotatedString {
            withStyle(quiet) {
                append("$name: ")
                withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(before) }
                append(" → ")
            }
            append(after)
        },
        Modifier.testTag("ask-change-words"),
        Type.row.copy(color = c.foreground),
    )
}

@Composable
private fun fieldName(field: String): String = when (field) {
    "title" -> stringResource(R.string.ask_change_title)
    "done" -> stringResource(R.string.ask_change_done)
    "start" -> stringResource(R.string.ask_change_start)
    "deadline" -> stringResource(R.string.ask_change_deadline)
    "priority" -> stringResource(R.string.ask_change_priority)
    "tags" -> stringResource(R.string.ask_change_tags)
    else -> stringResource(R.string.ask_change_list)
}

/** What a field holds. */
@Composable
private fun words(held: AskHeld): String = when (held) {
    is AskHeld.Title -> held.title.ifBlank { stringResource(R.string.untitled) }
    is AskHeld.Done -> stringResource(if (held.done) R.string.ask_change_checked else R.string.ask_change_open)
    is AskHeld.Start -> dueWords(held.due)
    is AskHeld.Deadline -> dueWords(held.due)
    is AskHeld.Priority -> stringResource(
        when (held.priority) {
            1 -> R.string.priority_low
            2 -> R.string.priority_medium
            3 -> R.string.priority_high
            else -> R.string.priority_none
        },
    )
    is AskHeld.Tags -> if (held.tags.isEmpty()) stringResource(R.string.ask_change_none) else held.tags.joinToString(" ") { "#$it" }
    is AskHeld.InList -> {
        val name = held.list.name.ifBlank { stringResource(R.string.untitled) }
        if (held.list.shared) "$name · ${stringResource(R.string.ask_list_shared)}" else name
    }
}

@Composable
private fun dueWords(due: AskDue?): String {
    if (due == null) return stringResource(R.string.ask_change_none)
    val day = askDay(due.date) ?: due.date
    return if (due.time == null) day else "$day, ${currentRowWords().time(due.time)}"
}

/** `YYYY-MM-DD` as the rows say it; null when it's no date. */
@Composable
internal fun askDay(date: String): String? {
    val today = remember { LocalDate.now() }
    val day = runCatching { LocalDate.parse(date) }.getOrNull() ?: return null
    return dayLabel(date, ChronoUnit.DAYS.between(today, day), day.year == today.year)
}

/** What's special about a field, or why it isn't offered (the core's `Why`). */
@Composable
private fun why(why: String?, along: Int): String? = when (why) {
    "series" -> stringResource(R.string.ask_why_series)
    "along" -> pluralStringResource(R.plurals.ask_why_along, along, along)
    "sharing" -> stringResource(R.string.ask_why_sharing)
    "changed" -> stringResource(R.string.ask_why_changed)
    "repeats" -> stringResource(R.string.ask_why_repeats)
    "note" -> stringResource(R.string.ask_why_note)
    "subtask" -> stringResource(R.string.ask_why_subtask)
    "gone" -> stringResource(R.string.ask_why_gone)
    else -> null
}
