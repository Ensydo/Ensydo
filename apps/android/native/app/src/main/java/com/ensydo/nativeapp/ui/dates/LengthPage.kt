package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PICK_GAP
import com.ensydo.nativeapp.ui.PickGroup
import com.ensydo.nativeapp.ui.PickPage
import com.ensydo.nativeapp.ui.PickRow
import com.ensydo.nativeapp.ui.PickRowView
import com.ensydo.nativeapp.ui.SheetNav
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.joinedShape

/** A length as it's said ("45 min", "1 h", "1 h 15 min", "2 days"; `durationLabel`). */
@Composable
internal fun lengthLabel(w: LengthWord): String = when {
    w.days > 0 -> pluralStringResource(R.plurals.duration_days, w.days, w.days)
    w.hours == 0 -> stringResource(R.string.duration_min, w.minutes)
    w.minutes == 0 -> stringResource(R.string.duration_h, w.hours)
    else -> stringResource(R.string.duration_h_min, w.hours, w.minutes)
}

/**
 * How long it takes (`DueEditor.svelte` `phoneDuration`): the lengths the core offers (minutes and
 * hours at a time, days without one), another one that's set, and Custom, which takes one typed;
 * last, none. The one set says what it comes to with the start. A pick is done. [leaving] the page,
 * what's typed so far is sent at once.
 */
// @feature:tasks.duration
@Composable
internal fun ColumnScope.LengthPage(l: Length, nav: SheetNav, leaving: Boolean, onEdit: (WhenEdit) -> Unit) {
    // Kept only while it's on screen, the text too: a saved one could open over another task.
    var typing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    fun pick(edit: WhenEdit) {
        // (A length tapped takes the place of one half typed.)
        text = ""
        typing = false
        onEdit(edit)
        nav.done()
    }
    val span = l.from?.let { span(l, it) }
    PickPage(stringResource(R.string.duration), "duration-page", nav) {
        val rows = l.choices.filter { it.minutes != null && it.word != null }.map { t ->
            PickRow("duration-${t.minutes}", t.word?.let { lengthLabel(it) }.orEmpty(), note = span.takeIf { t.on }, checked = t.on) { pick(WhenEdit.Length(t.minutes)) }
        }
        Column(Modifier.fillMaxWidth().testTag("durations"), verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
            rows.forEachIndexed { i, r -> PickRowView(r, joinedShape(i, rows.size + 1)) }
            val last = joinedShape(rows.size, rows.size + 1)
            if (typing) {
                TypedLength(text, { text = it }, leaving, last) {
                    val typed = text
                    text = ""
                    typing = false
                    if (typed.isNotBlank()) {
                        onEdit(WhenEdit.LengthTyped(typed))
                        nav.done()
                    }
                }
            } else {
                // One set that isn't among them is Custom's.
                val own = l.picked?.takeIf { l.other }?.let { lengthLabel(it) }
                PickRowView(PickRow("duration-custom", stringResource(R.string.duration_custom), note = span.takeIf { l.other }, value = own, checked = l.other) { typing = true }, last)
            }
        }
        PickGroup(listOf(PickRow("duration-none", stringResource(R.string.page_no_duration), checked = l.picked == null) { if (l.picked == null) nav.done() else pick(WhenEdit.Length(null)) }))
    }
}

/** From when to when it goes with its length; null without one. */
@Composable
private fun span(l: Length, from: DateFact): String? {
    val words = currentRowWords()
    val locale = locale()
    if (from.time != null) return l.ends?.let { words.time(from.time) + " – " + words.time(it) }
    return l.lastDay?.let { longDate(from, locale) + " – " + longDate(it, locale) }
}

/**
 * The Custom row while a length is typed into it ("75", "1:15", "1h 15m"). Done, or leaving the
 * field or the page ([leaving], or taken off the screen), is [onSend] once; the core reads the text.
 */
@Composable
private fun TypedLength(text: String, onText: (String) -> Unit, leaving: Boolean, shape: Shape, onSend: () -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.duration_custom)
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    var focused by remember { mutableStateOf(false) }
    val sent = remember { booleanArrayOf(false) }
    // The first one: it's for the task the field opened on, also while its sheet is going away.
    val first = remember { onSend }
    fun send() {
        if (sent[0]) return
        sent[0] = true
        first()
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(leaving) { if (leaving) send() }
    DisposableEffect(Unit) { onDispose { send() } }
    BasicTextField(
        value = text,
        onValueChange = onText,
        singleLine = true,
        textStyle = Type.rowTitle.copy(color = c.foreground),
        cursorBrush = SolidColor(c.primary),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus() }),
        modifier = Modifier
            .fillMaxWidth()
            .focusRequester(focus)
            .onFocusChanged {
                if (focused && !it.isFocused) send()
                focused = it.isFocused
            }
            .semantics { if (text.isEmpty()) contentDescription = label }
            .testTag("duration-typed"),
        decorationBox = { inner ->
            Box(
                Modifier.fillMaxWidth().heightIn(min = 52.dp).background(c.item, shape).padding(horizontal = 16.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (text.isEmpty()) Txt(label, Type.rowTitle, c.mutedForeground, maxLines = 1)
                inner()
            }
        },
    )
}
