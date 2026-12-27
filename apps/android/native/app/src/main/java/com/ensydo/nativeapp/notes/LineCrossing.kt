package com.ensydo.nativeapp.notes

import android.os.Build
import android.text.TextUtils
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedText
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.SurroundingText
import androidx.annotation.RequiresApi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.core.view.inputmethod.EditorInfoCompat

// A note's lines are a field each, but the caret goes through them as through one text: past a
// line's end into the next one, before its start into the one above. It only moves; nothing here
// changes a character.

/** Where the caret comes into a line. */
internal sealed interface Landing {
    data object Start : Landing
    data object End : Landing

    /** On its first ([fromAbove]) or last line, under or over [x] in the window. */
    data class At(val x: Float, val fromAbove: Boolean) : Landing
}

/** An arrow that leaves its line: into the [forward] one or the one before, by Up or Down ([vertical]) or sideways. */
internal data class Crossing(val forward: Boolean, val vertical: Boolean)

/**
 * The line an arrow [e] goes to from a line of [length] with [selection] (in its own offsets) in it;
 * null: the arrow is the field's own. [rtl]: its text runs from right to left; [lines]: whether the
 * caret is on the first and on the last line drawn. Selected text stays the field's (a selection
 * doesn't reach over two lines), and so does an arrow with Shift.
 */
internal fun crossingKey(e: KeyEvent, selection: TextRange, length: Int, rtl: Boolean, lines: () -> Pair<Boolean, Boolean>?): Crossing? {
    if (!selection.collapsed || e.isShiftPressed || e.isAltPressed || e.isMetaPressed) return null
    val at = selection.start
    fun sideways(forward: Boolean) = Crossing(forward, vertical = false).takeIf { at == if (forward) length else 0 }
    return when (e.key) {
        Key.DirectionLeft -> sideways(rtl)
        Key.DirectionRight -> sideways(!rtl)
        Key.DirectionUp -> Crossing(false, vertical = true).takeIf { !e.isCtrlPressed && lines()?.first == true }
        Key.DirectionDown -> Crossing(true, vertical = true).takeIf { !e.isCtrlPressed && lines()?.second == true }
        else -> null
    }
}

/** A line's field, as the caret coming from or going to another line needs it. */
internal interface LineEnds {
    val value: TextFieldValue

    /** Whether the text goes on after it. */
    val more: Boolean

    /** Takes the focus with the caret at [to]. */
    fun land(to: Landing)

    /** The keyboard app asked for a place past its end ([forward]) or before its start: whether the caret went. */
    fun slide(forward: Boolean): Boolean
}

/**
 * The lines in [content] as one text to the keyboard app: sliding on its space bar moves the caret
 * by asking for a place in the text ([InputConnection.setSelection]), and asks for none past the text
 * it's shown. So it's shown the line's break while a line follows, and a place past an end the caret
 * already stands at goes on into the line beside it. [line]: the one with the focus.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun LinesAsText(line: () -> LineEnds?, content: @Composable () -> Unit) {
    InterceptPlatformTextInput(
        interceptor = remember {
            { request, next ->
                next.startInputMethod(
                    PlatformTextInputMethodRequest { info ->
                        val field = request.createInputConnection(info)
                        val on = line()
                        if (on == null) {
                            field
                        } else {
                            tellBreak(info, on.value, on.more)
                            LineConnection(field, on)
                        }
                    },
                )
            }
        },
        content = content,
    )
}

/** What the keyboard app is told of the text at the start, before it asks. */
private fun tellBreak(info: EditorInfo, value: TextFieldValue, more: Boolean) {
    if (more) EditorInfoCompat.setInitialSurroundingText(info, value.text + "\n")
}

/** [LinesAsText]'s connection. The field's text starts with the [SENTINEL]: the line starts at 1. */
internal class LineConnection(
    field: InputConnection,
    private val line: LineEnds,
) : InputConnectionWrapper(field, true) {
    override fun setSelection(start: Int, end: Int): Boolean {
        val at = line.value.selection
        val length = line.value.text.length
        if (start == end && at.collapsed) {
            // From further away it stops at the end first (a keyboard's Home and End ask for these too).
            val forward = if (start > length && at.end == length) true else if (start < 1 && at.end <= 1) false else null
            if (forward != null) {
                // The word being typed is done, as it is for any other place the caret goes to.
                super.finishComposingText()
                if (line.slide(forward)) return true
            }
        }
        return super.setSelection(start.coerceIn(0, length), end.coerceIn(0, length))
    }

    override fun getTextAfterCursor(n: Int, flags: Int): CharSequence? {
        val after = super.getTextAfterCursor(n, flags) ?: return null
        return if (after.length < n && line.more) TextUtils.concat(after, "\n") else after
    }

    override fun getExtractedText(request: ExtractedTextRequest?, flags: Int): ExtractedText? {
        val all = super.getExtractedText(request, flags) ?: return null
        if (all.text != null && line.more) all.text = TextUtils.concat(all.text, "\n")
        return all
    }

    @RequiresApi(Build.VERSION_CODES.S)
    override fun getSurroundingText(before: Int, after: Int, flags: Int): SurroundingText? {
        val around = super.getSurroundingText(before, after, flags) ?: return null
        val behind = around.text.length - maxOf(around.selectionStart, around.selectionEnd)
        if (behind >= after || !line.more) return around
        return SurroundingText(TextUtils.concat(around.text, "\n"), around.selectionStart, around.selectionEnd, around.offset)
    }
}
