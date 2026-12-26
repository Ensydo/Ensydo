package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * The text of a field that adds one thing on Enter and stays, empty, for the next ("Add a subtask", the
 * checklist's line). A field keeps its own copy of the text until it's drawn again, so a key pressed before
 * that still comes with what was just added in front of it; only what's new of it is the next one's.
 */
@Stable
internal class AddLine {
    var text by mutableStateOf("")
        private set

    /** What the field itself holds, and what of that was added already (none, once it's drawn empty). */
    private var held = ""
    private var added = ""

    /** The field says it holds [now] (a line break in it is a space). */
    fun typed(now: String) {
        held = now.replace("\n", " ")
        text = newIn(added, held)
    }

    /** What's typed, to be added: the line is empty from here on. */
    fun take(): String {
        val line = text
        if (line.isNotEmpty()) added = held
        text = ""
        return line
    }

    /** The field is composed with [text], and holds that. */
    fun drawn() {
        held = text
        added = ""
    }
}

/** What was typed into [before] to make it [now]; none when only something went. */
internal fun newIn(before: String, now: String): String {
    val start = before.commonPrefixWith(now)
    return now.drop(start.length).removeSuffix(before.drop(start.length).commonSuffixWith(now.drop(start.length)))
}
