package com.ensydo.nativeapp.ui

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import com.ensydo.nativeapp.screens.TitleLink
import com.ensydo.nativeapp.notes.chipMark
import com.ensydo.nativeapp.notes.chipStyle
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.LightColors

/**
 * A title as the web's `TitleText.svelte` shows it: a Markdown link as its text, any link in the
 * link colour, underlined; a link to one of the server's tasks as a chip (`.task-link`) with the
 * task's title when its text is just its address ([TitleLink.bare]), else with its text. The
 * links don't open from here: on a phone a tap anywhere on the row opens the task (9nnzFzh1).
 */
fun titleText(title: String, links: List<TitleLink>, c: EnsydoColors, untitled: String): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (l in links) {
        if (l.from < at || l.to > title.length || l.to <= l.from) continue
        append(title, at, l.from)
        if (l.task != null) {
            val t = l.linked
            val name = when {
                !l.bare -> l.text
                t != null -> t.title.ifBlank { untitled }
                else -> l.task
            }
            withStyle(chipStyle(t, c)) { append(" ${chipMark(t)} $name ") }
        } else {
            withStyle(SpanStyle(color = if (c.dark) DarkColors.link else LightColors.link, textDecoration = TextDecoration.Underline)) {
                append(l.text)
            }
        }
        at = l.to
    }
    append(title, at, title.length)
}

private inline fun AnnotatedString.Builder.withStyle(style: SpanStyle, block: AnnotatedString.Builder.() -> Unit) {
    val i = pushStyle(style)
    block()
    pop(i)
}
