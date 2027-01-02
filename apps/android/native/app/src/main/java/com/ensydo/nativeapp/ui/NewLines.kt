package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.CheckLine
import java.util.UUID

/**
 * The lines Enter in another one put below it (5o1XdPt2), shown from here until the core's card has them. An
 * empty one is only here: it's written once it says something, as one change in its place, and is gone if it's
 * left empty.
 */
@Stable
internal class NewLines {
    /** [after]: the open line it's below (none: it's the first). [sent]: the core was told of it. */
    private data class NewLine(val id: String, val after: String?, val text: String = "", val sent: Boolean = false)

    private val lines = mutableStateListOf<NewLine>()

    /** The one the cursor goes to once it's drawn, with what was typed since Enter. */
    var next by mutableStateOf<String?>(null)
        private set
    private var typed = ""

    /** Enter in line [id]: a new one below it. */
    fun below(id: String) {
        val line = NewLine(UUID.randomUUID().toString(), id)
        lines += line
        typed = ""
        next = line.id
    }

    /** What was typed since Enter and before the cursor was in the new line; a line break in it is the next Enter. */
    fun typedSince(text: String) {
        typed = text
    }

    /** The cursor is in the new line: what it starts with. */
    fun take(): String {
        next = null
        return typed.also { typed = "" }
    }

    /** The card's [open] lines with these between them. */
    fun among(open: List<CheckLine>): List<CheckLine> {
        if (lines.isEmpty()) return open
        val all = open.toMutableList()
        for (l in lines) {
            if (all.any { it.id == l.id }) continue
            val above = all.indexOfFirst { it.id == l.after }
            // (The one above went on another device: at the end, where the core puts it too.)
            all.add(if (l.after == null) 0 else if (above < 0) all.size else above + 1, CheckLine(l.id, l.text, done = false))
        }
        return all
    }

    /** The core's card has [ids] now. */
    fun drop(ids: Set<String>) {
        lines.removeAll { it.sent && it.id in ids }
    }

    /** A [tap] on the lines as they're [shown]: what of it is the core's goes [on]. */
    fun tap(tap: ChecklistTap, shown: List<String>, on: (ChecklistTap) -> Unit) {
        val here = lines.filter { !it.sent }.map { it.id }
        when (tap) {
            is ChecklistTap.Edit -> {
                val i = lines.indexOfFirst { it.id == tap.line }
                val line = lines.getOrNull(i) ?: return on(tap)
                lines[i] = line.copy(text = tap.text, sent = true)
                on(if (line.sent) tap else ChecklistTap.AddBelow(line.after, line.id, tap.text))
            }
            is ChecklistTap.Tick -> if (tap.line !in here) {
                if (tap.done) goes(tap.line, shown)
                on(tap)
            }
            is ChecklistTap.Delete -> {
                goes(tap.line, shown)
                lines.removeAll { it.id == tap.line }
                if (tap.line !in here) on(tap)
            }
            is ChecklistTap.Move -> {
                val order = shown.toMutableList()
                order.remove(tap.line)
                order.add(tap.to.coerceIn(0, order.size), tap.line)
                lines.replaceAll { l -> order.indexOf(l.id).let { if (it < 0) l else l.copy(after = order.getOrNull(it - 1)) } }
                // (The core counts only the lines it knows.)
                if (tap.line !in here) on(tap.copy(to = (order - here.toSet()).indexOf(tap.line)))
            }
            else -> on(tap)
        }
    }

    /** Line [id] leaves the open ones: what was below it stays where it is. */
    private fun goes(id: String, shown: List<String>) {
        val above = shown.getOrNull(shown.indexOf(id) - 1)
        lines.replaceAll { if (it.after == id) it.copy(after = above) else it }
    }
}

/**
 * The text a field that held [before] and now says it holds [now] has, if what happened is the keyboard's Enter,
 * which many send as a line break typed; null: it's something else, a pasted text with line breaks say. A word
 * the keyboard corrects as it sends Enter is corrected; words selected stay.
 */
internal fun enterIn(before: String, now: String): String? {
    val start = before.commonPrefixWith(now).length
    val end = before.drop(start).commonSuffixWith(now.drop(start)).length
    val came = now.substring(start, now.length - end)
    if (came == "\n") return before
    val word = came.removeSuffix("\n")
    if (word.length != came.length - 1 || '\n' in word) return null
    val instead = before.substring(start, before.length - end)
    // (More than one word is a paste, or one that's corrected to them: "alot".)
    if (word.any { it.isWhitespace() } && !word.filterNot { it.isWhitespace() }.equals(instead, ignoreCase = true)) return null
    // (Only a word that was being typed is corrected: what comes where none was is pasted.)
    val corrects = before.getOrNull(start - 1)?.isWhitespace() == false || instead.isNotBlank()
    return if (corrects) now.removeRange(start + word.length, start + came.length) else null
}
