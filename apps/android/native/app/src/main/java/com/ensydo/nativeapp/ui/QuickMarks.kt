package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation

/** The marks behind the title's text, tinted as the web's (the accent; a deadline red). Only colour: the text stays where it is. */
internal class MarkTransformation(private val marks: List<QuickMark>, private val accent: Color, private val deadline: Color) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val styled = AnnotatedString.Builder(text).apply {
            for (m in marks) {
                if (m.start < 0 || m.end > text.length || m.start >= m.end) continue
                addStyle(SpanStyle(background = (if (m.deadline) deadline.copy(alpha = 0.15f) else accent.copy(alpha = 0.12f))), m.start, m.end)
            }
        }.toAnnotatedString()
        return TransformedText(styled, OffsetMapping.Identity)
    }

    override fun equals(other: Any?) = other is MarkTransformation && other.marks == marks && other.accent == accent && other.deadline == deadline

    override fun hashCode() = marks.hashCode()
}

/** Marks in a title that has links too: tinted first, then its links as their chips ([chips] keeps the tint of the text around them). */
internal class MarkedChips(private val marked: VisualTransformation, private val chips: VisualTransformation) : VisualTransformation {
    override fun filter(text: AnnotatedString) = chips.filter(marked.filter(text).text)
}

/** The mark under [point] in [layout] (the field's), or null; [original]: the title's offset of a character shown. */
internal fun markAt(layout: TextLayoutResult?, point: Offset, marks: List<QuickMark>, original: (Int) -> Int = { it }): QuickMark? {
    if (layout == null || marks.isEmpty()) return null
    val length = layout.layoutInput.text.length
    val near = layout.getOffsetForPosition(point)
    for (at in intArrayOf(near, near - 1)) {
        if (at < 0 || at >= length || !layout.getBoundingBox(at).contains(point)) continue
        val char = original(at)
        return marks.firstOrNull { char >= it.start && char < it.end }
    }
    return null
}

/** A new task's quick add on its card: how its title is read ([read]) and the words kept as text ([kept]). */
@Stable
class QuickKeep(val read: suspend (text: String, kept: List<String>) -> List<QuickMark>) {
    val kept = mutableStateListOf<String>()

    /** What else [read] goes by: another one reads the title again. */
    var by: Any? by mutableStateOf(null)

    /** Keeps a mark's [words] as text, lower-cased as the core reads them (once: a second tap is nothing). */
    fun keepAsText(words: String) {
        val w = words.lowercase()
        if (w !in kept) kept.add(w)
    }
}

/** The marks [marks] read off [text] with [kept] kept as text. */
@Immutable
internal data class QuickRead(val text: String, val kept: List<String>, val marks: List<QuickMark>)
