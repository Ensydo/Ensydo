package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords

/** A length as it's said ("45 min", "1 h", "1 h 15 min", "2 days"; `durationLabel`). */
@Composable
internal fun lengthLabel(w: LengthWord): String = when {
    w.days > 0 -> pluralStringResource(R.plurals.duration_days, w.days, w.days)
    w.hours == 0 -> stringResource(R.string.duration_min, w.minutes)
    w.minutes == 0 -> stringResource(R.string.duration_h, w.hours)
    else -> stringResource(R.string.duration_h_min, w.hours, w.minutes)
}

/**
 * The Time page's Duration (`DueEditor.svelte` `phoneDuration`): None, the lengths the core offers
 * (minutes and hours at a time, days without one) and Custom, which takes one typed; under them
 * what the start and its length come to. [leaving] the page, what's typed so far is sent at once.
 */
// @feature:tasks.duration
@Composable
internal fun LengthPart(l: Length, leaving: Boolean = false, onEdit: (WhenEdit) -> Unit) {
    val c = LocalColors.current
    val words = currentRowWords()
    val from = l.from ?: return
    // Kept only while it's on screen, the text too: a saved one could open over another task.
    var typing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    val columns = if (from.time != null) 4 else 3
    // None, the lengths, Custom (null).
    val tiles: List<LengthChoice?> = listOf(LengthChoice(null, null, l.picked == null)) + l.choices + null
    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(R.string.duration), Type.meta, c.mutedForeground, Modifier.padding(start = 2.dp).semantics { heading() })
        Column(Modifier.selectableGroup().testTag("durations"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            tiles.chunked(columns).forEach { row ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { t ->
                        val place = Modifier.weight(1f).fillMaxHeight()
                        when {
                            t != null -> LengthTile(
                                t.word?.let { lengthLabel(it) } ?: stringResource(R.string.value_none),
                                t.on,
                                "duration-${t.minutes ?: "none"}",
                                place,
                            ) {
                                // (A length tapped takes the place of one half typed.)
                                text = ""
                                typing = false
                                onEdit(WhenEdit.Length(t.minutes))
                            }
                            typing -> TypedLength(text, { text = it }, leaving, place) {
                                val typed = text
                                text = ""
                                typing = false
                                if (typed.isNotBlank()) onEdit(WhenEdit.LengthTyped(typed))
                            }
                            else -> LengthTile(
                                l.picked?.takeIf { l.other }?.let { lengthLabel(it) } ?: stringResource(R.string.duration_custom),
                                l.other,
                                "duration-custom",
                                place,
                            ) { typing = true }
                        }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        val locale = locale()
        val said = when {
            from.time != null -> words.time(from.time) + (l.ends?.let { " – ${words.time(it)}" } ?: "")
            else -> longDate(from, locale) + (l.lastDay?.let { " – ${longDate(it, locale)}" } ?: "")
        }
        Txt(said, Type.rowSemibold, c.foreground, Modifier.padding(start = 2.dp).testTag("time-span"))
    }
}

@Composable
private fun LengthTile(label: String, on: Boolean, tag: String, modifier: Modifier, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = modifier.heightIn(min = 48.dp).semantics {
            role = Role.RadioButton
            selected = on
        }.testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        fill = if (on) c.state else c.item,
    ) { Txt(label, Type.body, if (on) c.stateForeground else c.foreground, Modifier.padding(horizontal = 4.dp), maxLines = 2, align = TextAlign.Center) }
}

/**
 * The Custom tile while a length is typed into it ("75", "1:15", "1h 15m"). Done, or leaving the
 * field or the page ([leaving], or taken off the screen), is [onSend] once; the core reads the text.
 */
@Composable
private fun TypedLength(text: String, onText: (String) -> Unit, leaving: Boolean, modifier: Modifier, onSend: () -> Unit) {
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
        textStyle = Type.body.copy(color = c.foreground, textAlign = TextAlign.Center),
        cursorBrush = SolidColor(c.primary),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus() }),
        modifier = modifier
            .focusRequester(focus)
            .onFocusChanged {
                if (focused && !it.isFocused) send()
                focused = it.isFocused
            }
            .semantics { if (text.isEmpty()) contentDescription = label }
            .testTag("duration-typed"),
        decorationBox = { inner ->
            Box(
                Modifier.heightIn(min = 48.dp).background(c.item, RoundedCornerShape(EnsydoTokens.radius.control)).padding(horizontal = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                if (text.isEmpty()) Txt(label, Type.body, c.mutedForeground, maxLines = 1)
                inner()
            }
        },
    )
}
