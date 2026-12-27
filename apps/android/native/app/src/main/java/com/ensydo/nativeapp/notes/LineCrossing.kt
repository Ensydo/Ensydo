package com.ensydo.nativeapp.notes

import android.os.Build
import android.text.TextUtils
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedText
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.view.inputmethod.SurroundingText
import androidx.annotation.RequiresApi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.BackspaceCommand
import androidx.compose.ui.text.input.CommitTextCommand
import androidx.compose.ui.text.input.DeleteSurroundingTextCommand
import androidx.compose.ui.text.input.DeleteSurroundingTextInCodePointsCommand
import androidx.compose.ui.text.input.EditCommand
import androidx.compose.ui.text.input.EditProcessor
import androidx.compose.ui.text.input.FinishComposingTextCommand
import androidx.compose.ui.text.input.SetComposingRegionCommand
import androidx.compose.ui.text.input.SetComposingTextCommand
import androidx.compose.ui.text.input.SetSelectionCommand
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.getSelectedText
import androidx.compose.ui.text.input.getTextAfterSelection
import androidx.compose.ui.text.input.getTextBeforeSelection
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.inputmethod.EditorInfoCompat
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import android.view.KeyEvent as SentKey

// A note's lines are a field each, but the caret goes through them as through one text: past a
// line's end into the next one, before its start into the one above. It only moves; nothing here
// changes a character.

/** Where the caret comes into a line. */
internal sealed interface Landing {
    data object Start : Landing
    data object End : Landing

    /** At a place of its field's text. */
    data class Place(val at: Int) : Landing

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

    /** Puts the caret at [to], the focus where it is. */
    fun place(to: Landing)

    /** Takes the focus; the word being typed is done. */
    fun focus()

    /** The line after it ([forward]) or before it; null: there is none. */
    fun beside(forward: Boolean): LineEnds?

    /** In a table the core knows what is past a cell's end: whether it was asked. */
    fun arrow(forward: Boolean): Boolean

    /** What its field holds now, as if typed there. */
    fun write(new: TextFieldValue)
}

/**
 * The lines in [content] as one text to the keyboard app: sliding on its space bar moves the caret
 * by asking for a place in the text ([InputConnection.setSelection]), and asks for none past the text
 * it's shown. So it's shown the line's break while a line follows, and a place past an end the caret
 * already stands at goes on into the line beside it.
 *
 * A new focus starts the keyboard app anew, which ends the slide under the finger. So while one goes
 * on, the field it began in keeps the focus, and the caret is only drawn in the line it has come to
 * ([LineHost.held]). What's typed goes there over the connection the keyboard app has; the line takes
 * the focus once nothing has come for [SLIDE_REST], since what comes while the focus moves is dropped.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun LinesAsText(host: LineHost, content: @Composable () -> Unit) {
    val view = LocalView.current
    val keyboard = LocalSoftwareKeyboardController.current
    DisposableEffect(host, view) {
        host.onRewritten = { view.context.getSystemService(InputMethodManager::class.java)?.restartInput(view) }
        onDispose { host.onRewritten = {} }
    }
    LaunchedEffect(host, view) {
        // Back in the line the slide began in, by a slide or a tap: where the keyboard app had it last was elsewhere.
        snapshotFlow { host.held == null }.drop(1).filter { it }.collect { host.on?.let { tellPlace(view, it) } }
    }
    LaunchedEffect(host, view) {
        snapshotFlow { host.held?.let { it to it.value } }.collectLatest { held ->
            if (held == null) return@collectLatest
            delay(SLIDE_REST)
            val closed = ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == false
            held.first.focus()
            // (A new focus opens the keyboard: not one closed since the slide.)
            if (closed) keyboard?.hide()
        }
    }
    InterceptPlatformTextInput(
        interceptor = remember(host, view) {
            { request, next ->
                // (Another window's field, as the link menu's: it's no line, though the line still has the focus here.)
                if (next.view !== view) next.startInputMethod(request)
                next.startInputMethod(
                    PlatformTextInputMethodRequest { info ->
                        val field = request.createInputConnection(info)
                        val on = host.on
                        if (on == null) {
                            field
                        } else {
                            // (Asked anew in the middle of a slide: from where the caret is.)
                            val at = host.held ?: on
                            info.initialSelStart = at.value.selection.min
                            info.initialSelEnd = at.value.selection.max
                            if (at !== on || at.more) tellText(info, at)
                            LineConnection(field, on, host, view)
                        }
                    },
                )
            }
        },
        content = content,
    )
}

/** A slide that stands still this long is over: long enough to look where the caret is, the finger still down. */
internal const val SLIDE_REST = 1_500L

/** Tells the keyboard app where the caret is in [line]. */
private fun tellPlace(view: View, line: LineEnds) {
    val at = line.value.selection
    val typing = line.value.composition
    view.context.getSystemService(InputMethodManager::class.java)?.updateSelection(view, at.min, at.max, typing?.min ?: -1, typing?.max ?: -1)
}

/** What the keyboard app is told of the text at the start, before it asks. */
private fun tellText(info: EditorInfo, line: LineEnds) =
    EditorInfoCompat.setInitialSurroundingText(info, if (line.more) line.value.text + "\n" else line.value.text)

/**
 * [LinesAsText]'s connection to the field of [home]. The field's text starts with the [SENTINEL]: the
 * line starts at 1. Once a slide has left [home], everything the keyboard app reads and writes is of
 * the line the caret is in ([away]), so nothing typed can go to the line it came from.
 */
internal class LineConnection(
    field: InputConnection,
    private val home: LineEnds,
    private val host: LineHost,
    private val view: View,
) : InputConnectionWrapper(field, true) {
    /** The line the slide has come to. */
    private val away: LineEnds? get() = host.held

    /** How many of the keyboard app's batches are open: the field does what's asked in one only at its end. */
    private var batches = 0

    /** The caret moved in a batch: told at its end. */
    private var untold = false

    override fun beginBatchEdit(): Boolean {
        batches++
        return super.beginBatchEdit()
    }

    override fun endBatchEdit(): Boolean {
        val open = super.endBatchEdit()
        if (batches > 0) batches--
        if (batches == 0 && untold) {
            untold = false
            tell(away ?: home)
        }
        return open
    }

    /** The field does now what it was asked in the open batch: what comes next goes by its text as it is then. */
    private fun catchUp() {
        repeat(batches) { super.endBatchEdit() }
        repeat(batches) { super.beginBatchEdit() }
    }

    /** The caret goes past an end of [from]; false: the text ends there. */
    private fun cross(from: LineEnds, forward: Boolean): Boolean {
        // (Where it goes isn't known yet: it stays.)
        if (host.waits()) return true
        // (The core's answer moves the caret, and the focus with it.)
        if (from.arrow(forward)) return true
        val to = from.beside(forward) ?: return false
        to.place(if (forward) Landing.Start else Landing.End)
        host.crossed()
        host.held = to.takeIf { it !== home }
        // Home again, its field goes on from there too, whatever comes before it's drawn anew.
        if (to === home) to.value.selection.let { super.setSelection(it.start, it.end) }
        tell(to)
        return true
    }

    private fun tell(line: LineEnds) {
        if (batches > 0) untold = true else tellPlace(view, line)
    }

    /** Writes to [line], where the caret is, as its own field would. */
    private fun write(line: LineEnds, vararg edits: EditCommand): Boolean {
        val was = line.value
        val new = EditProcessor().run {
            reset(TextFieldValue(was.annotatedString, was.selection), null)
            apply(listOfNotNull(was.composition?.let { SetComposingRegionCommand(it.min, it.max) }, *edits))
        }
        if (new.text != was.text || new.selection != was.selection || new.composition != was.composition) line.write(new)
        tell(line)
        return true
    }

    override fun setSelection(start: Int, end: Int): Boolean {
        catchUp()
        val line = away ?: home
        val at = line.value.selection
        val length = line.value.text.length
        if (start == end && at.collapsed) {
            // From further away it stops at the end first (a keyboard's Home and End ask for these too).
            val forward = if (start > length && at.end == length) true else if (start < 1 && at.end <= 1) false else null
            if (forward != null) {
                // The word being typed is done, as it is for any other place the caret goes to.
                finishComposingText()
                catchUp()
                if (cross(line, forward)) return true
            }
        }
        val from = start.coerceIn(0, length)
        val to = end.coerceIn(0, length)
        if (away == null) return super.setSelection(from, to)
        if (from != to) return write(line, SetSelectionCommand(from, to))
        line.place(Landing.Place(to))
        tell(line)
        return true
    }

    override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean =
        away?.let { write(it, CommitTextCommand(text.toString(), newCursorPosition)) } ?: super.commitText(text, newCursorPosition)

    override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean =
        away?.let { write(it, SetComposingTextCommand(text.toString(), newCursorPosition)) } ?: super.setComposingText(text, newCursorPosition)

    override fun setComposingRegion(start: Int, end: Int): Boolean =
        away?.let { write(it, SetComposingRegionCommand(start, end)) } ?: super.setComposingRegion(start, end)

    override fun finishComposingText(): Boolean =
        away?.let { write(it, FinishComposingTextCommand()) } ?: super.finishComposingText()

    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean =
        away?.let { write(it, DeleteSurroundingTextCommand(beforeLength, afterLength)) } ?: super.deleteSurroundingText(beforeLength, afterLength)

    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean =
        away?.let { write(it, DeleteSurroundingTextInCodePointsCommand(beforeLength, afterLength)) } ?: super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)

    // Some keyboard apps send Backspace and Enter as keys: as typed. Any other key is for the line once it has the focus.
    override fun sendKeyEvent(event: SentKey?): Boolean {
        val line = away?.takeIf { event != null && !event.isSystem } ?: return super.sendKeyEvent(event)
        val typed = when (event?.keyCode?.takeIf { event.hasNoModifiers() }) {
            SentKey.KEYCODE_DEL -> BackspaceCommand()
            SentKey.KEYCODE_ENTER -> CommitTextCommand("\n", 1)
            else -> null
        }
        if (typed != null) return event?.action != SentKey.ACTION_DOWN || write(line, typed)
        line.focus()
        view.post { view.dispatchKeyEvent(event) }
        return true
    }

    // Its menu's Select all, Copy, Paste …: not for the line the slide came from.
    override fun performContextMenuAction(id: Int): Boolean {
        if (away == null) return super.performContextMenuAction(id)
        away?.focus()
        return false
    }

    override fun getTextBeforeCursor(n: Int, flags: Int): CharSequence? {
        val now = away?.value ?: return super.getTextBeforeCursor(n, flags)
        return now.getTextBeforeSelection(n).text
    }

    override fun getSelectedText(flags: Int): CharSequence? {
        val now = away?.value ?: return super.getSelectedText(flags)
        return now.getSelectedText().text.ifEmpty { null }
    }

    override fun getTextAfterCursor(n: Int, flags: Int): CharSequence? {
        val line = away ?: home
        val after = (if (away == null) super.getTextAfterCursor(n, flags) else line.value.getTextAfterSelection(n).text) ?: return null
        return if (after.length < n && line.more) TextUtils.concat(after, "\n") else after
    }

    override fun getCursorCapsMode(reqModes: Int): Int {
        val now = away?.value ?: return super.getCursorCapsMode(reqModes)
        return TextUtils.getCapsMode(now.text, now.selection.min, reqModes)
    }

    override fun getExtractedText(request: ExtractedTextRequest?, flags: Int): ExtractedText? {
        val line = away ?: home
        val all = if (away == null) {
            super.getExtractedText(request, flags) ?: return null
        } else {
            ExtractedText().apply {
                text = line.value.text
                partialStartOffset = -1
                partialEndOffset = line.value.text.length
                selectionStart = line.value.selection.min
                selectionEnd = line.value.selection.max
            }
        }
        if (all.text != null && line.more) all.text = TextUtils.concat(all.text, "\n")
        return all
    }

    @RequiresApi(Build.VERSION_CODES.S)
    override fun getSurroundingText(before: Int, after: Int, flags: Int): SurroundingText? {
        val line = away ?: home
        val around = if (away == null) {
            super.getSurroundingText(before, after, flags) ?: return null
        } else {
            val at = line.value.selection
            val from = (at.min - before).coerceAtLeast(0)
            val to = (at.max.toLong() + after).coerceAtMost(line.value.text.length.toLong()).toInt()
            SurroundingText(line.value.text.substring(from, to), at.min - from, at.max - from, from)
        }
        val behind = around.text.length - maxOf(around.selectionStart, around.selectionEnd)
        if (behind >= after || !line.more) return around
        return SurroundingText(TextUtils.concat(around.text, "\n"), around.selectionStart, around.selectionEnd, around.offset)
    }
}
