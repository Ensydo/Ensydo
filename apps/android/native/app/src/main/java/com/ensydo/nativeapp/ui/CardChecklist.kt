package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CheckLine
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.tokens.FontWeights

/** What a tap on the checklist asks of the core's `checklist` feature. */
sealed interface ChecklistTap {
    /** The band's toggle: the notes become a checklist ([on]) or the checklist goes back into them. */
    data class Mode(val on: Boolean, val body: String? = null) : ChecklistTap

    /** Add an item. */
    data class Add(val text: String) : ChecklistTap

    /** A line's box. */
    data class Tick(val line: String, val done: Boolean) : ChecklistTap
}

/**
 * The band's checklist toggle (TaskDetailFooter's `checklistToggle`): the list-checks icon, in the
 * text's colour while the checklist is on.
 */
// @feature:tasks.checklist-mode
@Composable
fun ChecklistToggle(on: Boolean, onToggle: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val label = stringResource(R.string.checklist)
    val hint = stringResource(if (on) R.string.checklist_off else R.string.checklist_on)
    PressBox(
        onClick = { onToggle(!on) },
        modifier = modifier
            .size(40.dp)
            .testTag("checklist-toggle")
            .semantics {
                contentDescription = label
                stateDescription = hint
            },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
    ) { Ico(LucidePaths.ListChecks, if (on) c.foreground else c.mutedForeground, 20.dp) }
}

/**
 * The checklist under the notes (TaskDetailContent's heading and ChecklistEditor): "Checklist 1/2",
 * the open lines, "Add an item", then the done lines under a "Done (n)" fold, open at first.
 * A line's box ticks it; Enter in the field adds what's typed and keeps the field for the next.
 */
// @feature:tasks.checklist
@Composable
fun CardChecklistSection(
    checklist: CardChecklist,
    onTap: (ChecklistTap) -> Unit,
    modifier: Modifier = Modifier,
    /** The checklist was just turned on: its add field takes the focus, so the keyboard opens on it. */
    focusAdd: Boolean = false,
    onFocused: () -> Unit = {},
) {
    if (!checklist.on || !checklist.allowed) return
    val c = LocalColors.current
    val open = checklist.open
    val done = checklist.done
    var doneOpen by rememberSaveable { mutableStateOf(true) }
    // Not saved across a rotation: the blur as the old screen goes has added it already.
    var typed by remember { mutableStateOf("") }
    val addFocus = remember { FocusRequester() }
    LaunchedEffect(focusAdd) {
        if (focusAdd) {
            runCatching { addFocus.requestFocus() }
            onFocused()
        }
    }
    // The line typed below is added on Enter and when the field loses the focus, as the web's
    // `addTyped` on blur: the card's ✓, Back or the veil clear the focus first, so it's kept.
    fun addTyped() {
        val t = typed.trim()
        typed = ""
        if (t.isNotEmpty()) onTap(ChecklistTap.Add(t))
    }
    Column(modifier.fillMaxWidth().testTag("checklist")) {
        BasicText(
            buildAnnotatedString {
                append(stringResource(R.string.checklist))
                checklist.progress?.let { p ->
                    append(" ")
                    withStyle(SpanStyle(color = c.primary, fontFeatureSettings = "tnum")) { append("${p.done}/${p.total}") }
                }
            },
            Modifier.padding(bottom = 4.dp).testTag("checklist-count"),
            style = Type.xs.copy(fontWeight = FontWeights.fontMedium, color = c.mutedForeground),
        )
        open.forEach { line -> Line(line, onTap) }
        // Add an item: a + and a field that wraps like a line.
        Row(Modifier.fillMaxWidth().heightIn(min = 36.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(width = 29.dp, height = 36.dp), contentAlignment = Alignment.CenterStart) {
                Ico(LucidePaths.Plus, c.primary, 19.dp)
            }
            val add = stringResource(R.string.checklist_add)
            BasicTextField(
                value = typed,
                onValueChange = { typed = it.replace("\n", " ") },
                textStyle = Type.row.copy(color = c.foreground),
                cursorBrush = SolidColor(c.primary),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                keyboardActions = KeyboardActions(onNext = { addTyped() }),
                modifier = Modifier
                    .weight(1f)
                    .padding(vertical = 9.dp)
                    .focusRequester(addFocus)
                    .onFocusChanged { if (!it.isFocused) addTyped() }
                    .testTag("checklist-add")
                    .semantics { contentDescription = add },
                decorationBox = { inner ->
                    Box {
                        if (typed.isEmpty()) Txt(add, Type.row, c.mutedForeground)
                        inner()
                    }
                },
            )
        }
        if (done.isNotEmpty()) {
            Row(
                Modifier
                    .heightIn(min = 36.dp)
                    .tap { doneOpen = !doneOpen }
                    .testTag("checklist-done"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(width = 29.dp, height = 19.dp), contentAlignment = Alignment.CenterStart) {
                    Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp, modifier = Modifier.rotate(if (doneOpen) 90f else 0f))
                }
                Txt(stringResource(R.string.checklist_completed, checklist.progress?.done ?: 0), Type.meta.copy(fontWeight = FontWeights.fontMedium), c.subtleForeground)
            }
            if (doneOpen) {
                Column(Modifier.testTag("checklist-done-list")) { done.forEach { line -> Line(line, onTap) } }
            }
        }
    }
}

@Composable
private fun Line(line: CheckLine, onTap: (ChecklistTap) -> Unit) {
    val c = LocalColors.current
    val check = stringResource(if (line.done) R.string.mark_not_done else R.string.mark_done)
    Row(Modifier.fillMaxWidth().testTag("checklist-item"), horizontalArrangement = Arrangement.Start) {
        // The box's tap fills the line's height and reaches the text (the web's gap-2.5).
        Box(
            Modifier
                .size(width = 29.dp, height = 36.dp)
                .tap(role = Role.Checkbox) { onTap(ChecklistTap.Tick(line.id, !line.done)) }
                .testTag("checklist-check-${line.id}")
                .semantics { contentDescription = check },
            contentAlignment = Alignment.CenterStart,
        ) {
            TaskBox(filled = line.done, priority = 0, size = 19.dp)
        }
        Txt(
            line.text,
            Type.row.copy(textDecoration = if (line.done) TextDecoration.LineThrough else null),
            if (line.done) c.mutedForeground else c.foreground,
            Modifier.weight(1f).padding(vertical = 9.dp),
            maxLines = 12,
        )
    }
}
