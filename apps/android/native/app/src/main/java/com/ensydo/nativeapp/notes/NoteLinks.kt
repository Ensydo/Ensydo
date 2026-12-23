package com.ensydo.nativeapp.notes

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.tokens.FontWeights

/**
 * A task the notes link to, as the core's task card lists it (`linked`): what its chip shows. A
 * link to a task the core doesn't list shows its code.
 */
@Immutable
data class LinkedTask(val code: String, val id: String, val title: String, val done: Boolean, val listId: String? = null)

/**
 * What the editor needs to draw and open links: the chips' tasks, and what opening one does
 * ([openTask] with the task's id, [openApp] with the address of a list or a task not among
 * [tasks], [openUrl] with any other address the core gave). [untitled] is the web's word for a
 * task with no title.
 */
@Immutable
class NoteLinkContext(
    val tasks: Map<String, LinkedTask> = emptyMap(),
    val untitled: String = "Untitled",
    val openTask: (String) -> Unit = {},
    val openUrl: (String) -> Unit = {},
    val openApp: (String) -> Unit = {},
    /**
     * A link to a task was opened (the task's id, the code of the comment it's to, if it is): its
     * card shows that comment; a plain one lets go of a comment an earlier link asked for.
     */
    val aimAt: (task: String, code: String?) -> Unit = { _, _ -> },
) {
    /**
     * A tap on [link]: a link to a task this device has opens that task; the server's other links
     * to a task or a list are the app's to open too, which says when it isn't shared (the web's
     * `openInApp`); any other link opens its address, when the core says the app opens it.
     */
    fun open(link: NoteLink) {
        val url = link.url
        val task = link.task?.let { tasks[it] }
        when {
            task != null -> {
                // @feature:comments.links
                aimAt(task.id, link.comment)
                openTask(task.id)
            }
            url != null && link.app -> openApp(url)
            url != null && link.task == null -> openUrl(url)
        }
    }

    /** The same with another [openTask] and [openApp] (the card closes before it opens one). */
    fun withOpen(task: (String) -> Unit, app: (String) -> Unit) = NoteLinkContext(tasks, untitled, task, openUrl, app, aimAt)

    /** The same for other [tasks], a tap on one of them opening it with [open] (a list's description). */
    fun of(tasks: Map<String, LinkedTask>, open: (LinkedTask) -> Unit) =
        NoteLinkContext(tasks, untitled, { id -> tasks.values.firstOrNull { it.id == id }?.let(open) }, openUrl, openApp, aimAt)

    companion object {
        val None = NoteLinkContext()
    }
}

/** How links open outside the card (a list's description): the app's own, in it; the others in the browser. */
val LocalNoteLinks = staticCompositionLocalOf { NoteLinkContext.None }

/** How a chip looks (the web's `.task-link`, layout.css): open, done, or not on this device. */
internal fun chipStyle(task: LinkedTask?, c: EnsydoColors): SpanStyle = when {
    task == null -> SpanStyle(color = c.mutedForeground, background = c.chipQuiet, fontWeight = FontWeights.fontNormal)
    task.done -> SpanStyle(
        color = c.mutedForeground,
        background = c.chipQuiet,
        fontWeight = FontWeights.fontMedium,
        textDecoration = TextDecoration.LineThrough,
    )
    else -> SpanStyle(color = c.primaryText, background = c.chip, fontWeight = FontWeights.fontMedium)
}

/** The square before a chip's title: the web draws a rounded one, ticked when the task is done. */
internal fun chipMark(task: LinkedTask?) = if (task?.done == true) "☑" else "▢"

/** What a chip says: its mark and the task's title, or the code of a task this device doesn't have. */
internal fun chipLabel(link: NoteLink, ctx: NoteLinkContext): String {
    val task = link.task?.let { ctx.tasks[it] }
    val name = if (task != null) task.title.ifBlank { ctx.untitled } else link.task.orEmpty()
    return " ${chipMark(task)} $name "
}

/** The links of a row that point to tasks, drawn as chips over the marks' looks. */
internal fun AnnotatedString.Builder.chipStyles(links: List<NoteLink>, ctx: NoteLinkContext, c: EnsydoColors, length: Int) {
    for (l in links) {
        if (l.task == null || l.to > length || l.to <= l.from) continue
        addStyle(chipStyle(ctx.tasks[l.task], c), l.from, l.to)
    }
}

/** The links shifted as the spans are, while the core's rows are on their way. */
internal fun shiftLinks(links: List<NoteLink>, edit: EditOp.Replace): List<NoteLink> = links.mapNotNull { l ->
    TextDiff.shiftSpans(listOf(NoteSpan(l.from, l.to, emptyList())), edit).firstOrNull()?.let { l.copy(from = it.from, to = it.to) }
}

/** The links of a row in the field's text, which has the sentinel in front. */
internal fun inField(links: List<NoteLink>) = links.map { it.copy(from = it.from + 1, to = it.to + 1) }

/**
 * A title typed from [old] to [new] with its [links] as pieces (`RichTitle.svelte`: Backspace takes
 * a link whole): an edit that takes part of a link takes all of it. The title, and its links moved
 * with the edit (a link it took is gone) until the core's come.
 */
internal fun editTitle(old: String, new: String, links: List<NoteLink>): Pair<String, List<NoteLink>> {
    var p = 0
    val max = minOf(old.length, new.length)
    while (p < max && old[p] == new[p]) p++
    var s = 0
    while (s < max - p && old[old.length - 1 - s] == new[new.length - 1 - s]) s++
    var from = p
    var to = old.length - s
    val typed = new.substring(p, new.length - s)
    if (to > from) {
        for (l in links) {
            if (from < l.to && to > l.from) {
                from = minOf(from, l.from)
                to = maxOf(to, l.to)
            }
        }
    }
    val text = old.substring(0, from) + typed + old.substring(to)
    val delta = typed.length - (to - from)
    val moved = links.mapNotNull { l ->
        when {
            l.to <= from -> l
            l.from >= to -> l.copy(from = l.from + delta, to = l.to + delta)
            else -> null
        }
    }
    return text to moved
}

/** A chip in the field: the text it stands for and what is shown in its place. */
private class Chip(val from: Int, val to: Int, val shown: AnnotatedString) {
    val delta get() = shown.length - (to - from)
}

/**
 * The field's text with a pasted link to a task (its text is its address: [NoteLink.bare]) as its
 * chip, the task's title in its place, until the selection touches it: then its address shows, to
 * edit it, as the web's editor does (`task-link-marks.ts`). A title's link ([NoteLink.text]) is a
 * piece wherever the selection is (`RichTitle.svelte`): a link to a task its chip, any other its
 * words in a link's look. The text and the selection the field reports are always the note's own.
 * The picture at [node] (the field's offset), the core's node selection, is drawn selected: the
 * accent's tint behind it, as a task's chip has it.
 */
internal class ChipTransformation(
    links: List<NoteLink>,
    private val ctx: NoteLinkContext,
    private val c: EnsydoColors,
    selection: TextRange?,
    private val node: Int? = null,
) : VisualTransformation {
    private val candidates = links.filter { l ->
        l.picture != null || l.text != null ||
            l.bare && l.task != null && (selection == null || !(selection.min <= l.to && selection.max >= l.from))
    }.sortedBy { it.from }

    private var chips: List<Chip> = emptyList()

    override fun filter(text: AnnotatedString): TransformedText {
        var at = 0
        val made = candidates.mapNotNull { l ->
            if (l.from < at || l.to > text.length || l.to <= l.from) return@mapNotNull null
            at = l.to
            val label = when {
                l.picture != null -> l.picture
                l.text != null && l.task == null -> l.text
                l.text != null && !l.bare -> " ${chipMark(ctx.tasks[l.task])} ${l.text} "
                else -> chipLabel(l, ctx)
            }
            val style = when {
                l.picture != null && l.from == node -> linkStyle(c).copy(background = c.chip)
                l.task == null -> linkStyle(c)
                else -> chipStyle(ctx.tasks[l.task], c)
            }
            Chip(l.from, l.to, buildAnnotatedString { append(label); addStyle(style, 0, label.length) })
        }
        chips = made
        val out = buildAnnotatedString {
            var pos = 0
            for (chip in made) {
                append(text.subSequence(pos, chip.from))
                append(chip.shown)
                pos = chip.to
            }
            append(text.subSequence(pos, text.length))
        }
        return TransformedText(out, mapping(made, text.length, out.length))
    }

    /** The note's offset of the character the field shows at [index]: all of a chip is its link's start. */
    fun originalChar(index: Int): Int {
        var d = 0
        for (chip in chips) {
            val start = chip.from + d
            when {
                index >= start + chip.shown.length -> d += chip.delta
                index >= start -> return chip.from
                else -> break
            }
        }
        return index - d
    }

    private fun mapping(chips: List<Chip>, originalLength: Int, shownLength: Int) = object : OffsetMapping {
        override fun originalToTransformed(offset: Int): Int {
            var d = 0
            for (chip in chips) {
                when {
                    offset >= chip.to -> d += chip.delta
                    // Inside a chip no caret is: its start or its end.
                    offset > chip.from -> return chip.from + d + if (offset - chip.from < (chip.to - chip.from + 1) / 2) 0 else chip.shown.length
                    else -> break
                }
            }
            return (offset + d).coerceIn(0, shownLength)
        }

        override fun transformedToOriginal(offset: Int): Int {
            var d = 0
            for (chip in chips) {
                val start = chip.from + d
                val end = start + chip.shown.length
                when {
                    offset >= end -> d += chip.delta
                    offset > start -> return if (offset - start < (chip.shown.length + 1) / 2) chip.from else chip.to
                    else -> break
                }
            }
            return (offset - d).coerceIn(0, originalLength)
        }
    }
}

/**
 * Taps on the links of a field: a tap on a link (or its chip) is the link's, not the text's, so
 * it doesn't put the caret there or raise the keyboard; the rest of the text is left to the field.
 * Watched before the field sees it ([PointerEventPass.Initial]): only the tap's end is taken, and
 * not a drag or a long press (which select). [at] finds the link under a point; [onTap] gets it and where it was tapped.
 */
internal fun <T : Any> Modifier.linkTaps(at: State<(Offset) -> T?>, onTap: (T, Offset) -> Unit): Modifier = this.pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            val change = event.changes.firstOrNull { it.id == down.id } ?: return@awaitEachGesture
            if (event.changes.size > 1 || (change.position - down.position).getDistance() > viewConfiguration.touchSlop) return@awaitEachGesture
            if (!change.changedToUp()) continue
            if (change.isConsumed || change.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis) return@awaitEachGesture
            val link = at.value(change.position) ?: return@awaitEachGesture
            change.consume()
            onTap(link, change.position)
            return@awaitEachGesture
        }
    }
}

/** The link whose text is under [point] in [layout] (the field's, as shown), or null. [original] says which character of the note is shown at an index. */
internal fun linkAt(layout: TextLayoutResult?, point: Offset, links: List<NoteLink>, original: (Int) -> Int): NoteLink? {
    if (layout == null || links.isEmpty()) return null
    val length = layout.layoutInput.text.length
    val near = layout.getOffsetForPosition(point)
    for (shown in intArrayOf(near, near - 1)) {
        if (shown < 0 || shown >= length || !layout.getBoundingBox(shown).contains(point)) continue
        val index = original(shown)
        return links.firstOrNull { index >= it.from && index < it.to && (it.url != null || it.task != null) }
    }
    return null
}
