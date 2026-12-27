package com.ensydo.nativeapp.notes

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.text.contextmenu.data.TextContextMenuKeys
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.foundation.text.contextmenu.modifier.filterTextContextMenuComponents
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.walks
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.ui.caretInSight
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lineOf
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.Spacing
import com.ensydo.nativeapp.ui.tokens.TextSizes
import java.text.BreakIterator

/**
 * A note's Markdown as an editor: the core's rows (`crates/ensydo-core/src/markdown/rows.rs`) in a
 * column, each a text field, with the core doing every edit. The card around it scrolls, not the
 * editor. [onChange] hears the Markdown after an edit, never on opening. [placeholder] shows in
 * muted ink while the notes are one empty paragraph (the web's `data-placeholder`).
 */
// @feature:tasks.description @feature:tasks.task-links
@Composable
fun NotesEditor(
    markdown: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    core: NotesCore = UniffiNotesCore(""),
    links: NoteLinkContext = NoteLinkContext.None,
    placeholder: String? = null,
    /** Its first line takes the focus once it's drawn (opened to be written in). */
    autofocus: Boolean = false,
    /** Given the wait for the edits typed so far to reach [onChange] ([NotesEditorState.settled]). */
    onSettle: ((suspend () -> Unit) -> Unit)? = null,
    /** Hears true once it has the focus, and false once it lost it and [onChange] has heard all that was typed. */
    onWriting: (Boolean) -> Unit = {},
    /** Counts the changes from elsewhere ([NotesDraft.revision]): only a new one replaces what the editor holds. Null: any new [markdown] it hasn't reported does. */
    revision: Int? = null,
    /** Counts up for its last line to take the focus, the caret at its end (Tab in the title: the web's `focus('end')`). */
    focusEnd: Int = 0,
    /** Once its rows are there (the core opens the note on its own thread), before they're laid out. */
    onDrawn: () -> Unit = {},
) {
    val change by rememberUpdatedState(onChange)
    val state = remember(core) { NotesEditorState(core, markdown, { change(it) }) }
    if (onSettle != null) LaunchedEffect(state) { onSettle(state::settled) }
    DisposableEffect(state) { onDispose { state.close() } }
    LaunchedEffect(revision ?: markdown) { state.reload(markdown, exactly = revision != null) }
    val writing by rememberUpdatedState(onWriting)
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(state, focused) {
        if (focused) return@LaunchedEffect
        state.settled()
        if (!focused) writing(false)
    }
    val model by state.model.collectAsState()
    // (Empty notes look the same before the core has opened them: what's around them stays put.)
    if (model == null && markdown.isBlank() && placeholder != null) {
        BasicText(placeholder, modifier.semantics { hideFromAccessibility() }, style = NotesLook.style(EMPTY_LINE, LocalColors.current.mutedForeground, done = false))
    }
    model?.let {
        SideEffect(onDrawn)
        val clipboard = LocalClipboard.current
        val scope = rememberCoroutineScope()
        NotesEditorContent(
            it, { it.seq == state.latest },
            { path, op, basis ->
                state.send(path, op, basis)
                // An edit without the focus (a box ticked) is being written too until the core has answered.
                if (!focused) {
                    writing(true)
                    scope.launch {
                        state.settled()
                        if (!focused) writing(false)
                    }
                }
            },
            modifier.onFocusChanged { f ->
                focused = f.hasFocus
                if (f.hasFocus) writing(true)
            },
            links,
            onHistory = { redo -> if (redo) state.redo() else state.undo() },
            autofocus = autofocus,
            focusEnd = focusEnd,
            placeholder = placeholder,
            onCopyCells = { cut ->
                state.copyCells(cut) { text, html ->
                    // Cells go as an HTML table beside their text, so a paste here, on the web or in a
                    // spreadsheet keeps them a grid.
                    val clip = if (html != null) ClipData.newHtmlText("Ensydo", text, html) else ClipData.newPlainText("Ensydo", text)
                    scope.launch { clipboard.setClipEntry(ClipEntry(clip)) }
                }
            },
            onPasteCells = { then ->
                scope.launch {
                    val item = clipboard.getClipEntry()?.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0) ?: return@launch
                    item.text?.toString()?.let { then(it, pastableHtml(item.htmlText)) }
                }
            },
            onLeaveCells = state::dropCells,
        )
    }
}

/** What empty notes are to the core: one paragraph with nothing in it. */
private val EMPTY_LINE = NoteRow(listOf(0), RowKind.Paragraph, 0, 0, NoteMarker.None, 0, text = "", spans = emptyList())

/**
 * The editor for a [model]: [isCurrent] says whether it still counts every edit sent (a field keeps
 * its own text until it does), [onEdit] sends an edit in the row at a path, typed in a field that
 * showed the model of the number it is given. [links] says how the links in it look and what a tap
 * on one does. [onHistory] hears the web editor's undo and redo keys (`UndoRedo`'s Mod-z, and
 * Shift-Mod-z or Mod-y to redo: true), before a field's own undo sees them. On a range of table
 * cells the core selected, [onCopyCells] copies them (true: cuts them), [onPasteCells] reads the
 * clipboard's text (and its HTML, when it has some) for a paste over them, and [onLeaveCells] hears the user put the caret elsewhere
 * (the range goes).
 */
@Composable
fun NotesEditorContent(
    model: NotesModel,
    isCurrent: () -> Boolean,
    onEdit: (List<Int>, EditOp, Int) -> Unit,
    modifier: Modifier = Modifier,
    links: NoteLinkContext = NoteLinkContext.None,
    onHistory: (Boolean) -> Unit = {},
    placeholder: String? = null,
    onCopyCells: (Boolean) -> Unit = {},
    onPasteCells: ((String, String?) -> Unit) -> Unit = {},
    onLeaveCells: () -> Unit = {},
    autofocus: Boolean = false,
    /** Only shown ([NotesView]): text in place of fields, boxes that don't tick, diagrams without Edit. */
    readOnly: Boolean = false,
    /** Counts up for the last line to take the focus, the caret at its end ([NotesEditor]'s). */
    focusEnd: Int = 0,
) {
    // Fields and their focus requesters are known by their row's path, which stays the same when rows
    // are added above or beside them (an index would hand a new row's request to another cell's field).
    val requesters = remember { HashMap<List<Int>, FocusRequester>() }
    var focused by remember { mutableStateOf<List<Int>?>(null) }
    val caretRow = model.caret?.let { model.indexOf(it.path) } ?: -1
    // Backspace after a table selected it whole: shown while the caret is still in the row after it.
    val selectedTable = model.caret?.takeIf { focused == it.path }?.selectedTable
    // A range of cells the core selected: drawn until an edit or the user puts the caret elsewhere.
    val cells = model.cells
    // Opened to be written in: the first line takes the focus once its field is there.
    val firstPath = model.rows.firstOrNull()?.path
    LaunchedEffect(autofocus) {
        if (!autofocus || firstPath == null) return@LaunchedEffect
        repeat(5) {
            if (focused != null) return@LaunchedEffect
            requesters[firstPath]?.requestFocus()
            withFrameNanos { }
        }
    }
    // Asked to take the focus at its end: the last line's field puts its caret there and takes it.
    var endPath by remember { mutableStateOf<List<Int>?>(null) }
    // Tab brought the focus into the notes and nothing was done in them yet: it goes on through them,
    // where in a list or a table it would change them.
    var walking by remember { mutableStateOf(false) }
    LaunchedEffect(focusEnd) {
        if (focusEnd > 0) walking = true
        if (focusEnd > 0) endPath = model.rows.lastOrNull()?.path
    }
    // A key typed in one line composes that line and no other: what the lines are given stays the
    // same object from one answer to the next, and reads the newest one when it runs.
    val now = rememberUpdatedState(model)
    val current by rememberUpdatedState(isCurrent)
    val edit by rememberUpdatedState(onEdit)
    val leaveCells by rememberUpdatedState(onLeaveCells)
    val copyCells by rememberUpdatedState(onCopyCells)
    val pasteCells by rememberUpdatedState(onPasteCells)
    val host = remember {
        LineHost(seq = { now.value.seq }, isCurrent = { current() }, onCopyCells = { copyCells(it) }, onPasteCells = { pasteCells(it) }, onLeaveCells = { leaveCells() }, walking = { walking }, onWalk = { walking = true }, rows = { now.value.rows })
    }
    // The caret moves into another row (Enter, Backspace, a paste, Tab): its field takes the focus.
    LaunchedEffect(model.seq, caretRow) {
        if (!isCurrent()) return@LaunchedEffect
        val owed = host.owed
        host.owed = false
        host.remaking = false
        if (caretRow < 0) return@LaunchedEffect
        val path = model.rows[caretRow].path
        // During a slide the caret is in a line without the focus, which follows by itself; unless what
        // was typed there took the caret on (Enter, Backspace at its start).
        val held = host.held
        if (held != null && (!host.wrote || held === host.ends[path])) return@LaunchedEffect
        // An answer to what was typed before the caret went on into another line: it stays there.
        if (owed) return@LaunchedEffect
        host.held = null
        // A table's cells are laid out (and so composed) a frame after the rows around it: ask again
        // until the field is there and has the focus.
        repeat(5) {
            if (focused == path) return@LaunchedEffect
            requesters[path]?.requestFocus()
            withFrameNanos { }
        }
    }
    // Every field hears of every answer, the ones in lines that stayed the same too ([NoteField]).
    LaunchedEffect(model.seq) {
        model.rows.forEachIndexed { i, row -> host.fields[row.path]?.invoke(row, model.caret?.takeIf { caretRow == i }) }
    }
    val view = LocalView.current
    @Composable
    fun line(i: Int, prev: NoteRow?, gap: Dp) {
        val row = model.rows[i]
        val path = row.path
        val edges = cellEdges(model.rows, i)
        val caret = model.caret?.takeIf { caretRow == i }
        NoteLine(
            row = row,
            barsAbove = prev?.quote ?: 0,
            afterList = prev != null && prev.depth > 0 && prev.quote == row.quote,
            firstItem = isFirstItem(row, prev),
            gap = gap,
            index = i,
            caret = caret,
            focused = focused == path,
            // (Only a diagram the caret is in asks for it, [DiagramBlock].)
            diagramSeq = if (row.diagram && caret != null) model.seq else 0,
            host = host,
            focusRequester = requesters.getOrPut(path) { FocusRequester() },
            links = links,
            onFocus = remember(path) {
                { has ->
                    if (has) {
                        focused = path
                        if (now.value.cells != null && now.value.caret?.path != path) leaveCells()
                    } else if (focused == path) {
                        focused = null
                    }
                }
            },
            onEdit = remember(path) {
                { op, basis ->
                    // (A box ticked on the way isn't writing.)
                    if (focused != null) walking = false
                    host.wrote = true
                    host.owed = false
                    if (op is EditOp.Enter || op is EditOp.Paste || op == EditOp.Backspace) host.remaking = true
                    edit(path, op, basis)
                }
            },
            inCells = cells != null && caretRow == i,
            cellEdges = remember(edges) { edges },
            readOnly = readOnly,
            toEnd = endPath == path,
            onEnded = remember { { endPath = null } },
            // Only notes that are one plain paragraph say it; the field shows it while it's empty.
            placeholder = placeholder.takeIf {
                model.rows.size == 1 && row.kind == RowKind.Paragraph && row.marker == NoteMarker.None && row.quote == 0
            },
        )
    }
    LinesAsText(host) {
        Column(
            modifier
                .fillMaxWidth()
                .testTag(if (readOnly) "notes-view" else "notes-editor")
                .onFocusChanged { if (!it.hasFocus) walking = false }
                .focusProperties { onEnter = { if (requestedFocusDirection in walks) walking = true } }
                .focusGroup()
                .pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                        walking = false
                    }
                }
                .onPreviewKeyEvent { e ->
                    // A key while the caret is held in another line than the focus: for that line (Back and the volume aren't).
                    host.held?.takeUnless { e.nativeKeyEvent.isSystem || e.key == Key.Escape }?.let { line ->
                        line.focus()
                        view.post { view.dispatchKeyEvent(e.nativeKeyEvent) }
                        return@onPreviewKeyEvent true
                    }
                    if (focused != null && e.type == KeyEventType.KeyDown && e.key != Key.Tab && e.key != Key.ShiftLeft && e.key != Key.ShiftRight) walking = false
                    if (e.type != KeyEventType.KeyDown || !e.isCtrlPressed) return@onPreviewKeyEvent false
                    when {
                        e.key == Key.Z -> { host.owed = false; onHistory(e.isShiftPressed); true }
                        e.key == Key.Y && !e.isShiftPressed -> { host.owed = false; onHistory(true); true }
                        else -> false
                    }
                },
        ) {
            model.blocks.forEach { block ->
                when (block) {
                    is NoteBlock.Line -> key(model.rows[block.index].path) {
                        val i = block.index
                        line(i, model.rows.getOrNull(i - 1), NotesLook.gapAbove(model.rows.getOrNull(i - 1), model.rows[i]))
                    }
                    is NoteBlock.Table -> {
                        val table = block.table
                        val first = table.cells.firstOrNull()?.lines?.firstOrNull() ?: return@forEach
                        key(table.path) {
                            val above = model.rows.getOrNull(first - 1)
                            val gap = if (above == null) 0.dp else NotesLook.blockGap
                            val lead = (table.depth).coerceAtLeast(0)
                            // The quote bars and the list's indent are drawn once, around the whole grid.
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(top = gap)
                                    .quoteBars(table.quote, above?.quote ?: 0, gap)
                                    .padding(start = NotesLook.quoteStep * table.quote + NotesLook.indent * lead),
                            ) {
                                NoteTableGrid(
                                    table,
                                    selected = selectedTable == table.path,
                                    cells = cells?.takeIf { it.table == table.path },
                                    onDrag = if (readOnly) null else { anchor, head ->
                                        val from = table.cells.firstOrNull { it.row == anchor[0] && it.col == anchor[1] }?.lines?.firstOrNull()
                                        if (from != null) onEdit(model.rows[from].path, EditOp.DragCells(table.path, anchor, head), model.seq)
                                    },
                                    onShiftClick = click@{ head ->
                                        // From the cell the caret is in (a range's anchor is the core's); else, as
                                        // `handleMouseDown` leaves it, a plain click with Shift for the field.
                                        val from = focused ?: model.caret?.path
                                        val c = from?.let { model.indexOf(it) }?.let { model.rows.getOrNull(it)?.cell }
                                        val takes = from != null && (cells != null || c != null && (c.table != table.path || listOf(c.row, c.col) != head))
                                        if (takes && from != null) onEdit(from, EditOp.ExtendCells(table.path, head), model.seq)
                                        takes
                                    },
                                ) { cell ->
                                    Column {
                                        cell.lines.forEachIndexed { n, i ->
                                            key(model.rows[i].path) {
                                                val prev = if (n == 0) null else model.rows[cell.lines[n - 1]]
                                                line(i, prev, if (prev == null) 0.dp else NotesLook.gapAbove(prev, model.rows[i]))
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** [quote] bars on the left (`.markdown-editor blockquote`), joined to the [barsAbove] of the block above across the [gap]. */
@Composable
internal fun Modifier.quoteBars(quote: Int, barsAbove: Int, gap: Dp): Modifier {
    val c = LocalColors.current
    return drawBehind {
        for (q in 0 until quote) {
            val x = NotesLook.quoteStep.toPx() * q
            val top = if (q < barsAbove) -gap.toPx() else 0f
            drawRoundRect(
                c.border,
                Offset(x, top),
                Size(NotesLook.quoteBar.toPx(), size.height - top),
                CornerRadius(NotesLook.quoteBar.toPx() / 2),
            )
        }
    }
}

/** A code block's box, around its text. */
internal fun Modifier.codeBox(c: com.ensydo.nativeapp.ui.EnsydoColors): Modifier = this
    .background(c.muted, RoundedCornerShape(Radii.radiusSm))
    .padding(horizontal = Spacing.spacing * 3, vertical = Spacing.spacing * 2)

/** The note's look: sizes from the tokens, as the web's `.markdown-editor .tiptap` (layout.css) lays them out. */
internal object NotesLook {
    /** The text's size; the gaps are parts of it as the web's are (`--md-text`). */
    val text = TextSizes.textRow
    private val base: Dp get() = text.value.dp
    val blockGap: Dp get() = base * 2 / 3
    val headingGap: Dp get() = base * 4 / 3
    val itemGap: Dp get() = base * 4 / 15

    /** A list level's indent, with room for its marker. */
    val indent: Dp = Spacing.spacing * 6
    val check: Dp = Spacing.spacing * 4
    val quoteBar: Dp = Spacing.spacing * 3 / 4
    val quotePad: Dp = Spacing.spacing * 3

    /** One quote level's width: the bar and its padding. */
    val quoteStep: Dp = quoteBar + quotePad

    /** A table cell's padding and least width (`th, td` in layout.css: .25em .625em, min-width 2.5em). */
    val cellPadX: Dp get() = base * 0.625f
    val cellPadY: Dp get() = base * 0.25f
    val cellMin: Dp get() = base * 2.5f

    /**
     * The row's text in muted ink: a ticked item, and anything in a quote (the web's `blockquote` colour,
     * which a quoted table's cells inherit: their rows carry the table's quote in [NoteRow.cell], not their own).
     */
    fun muted(row: NoteRow): Boolean =
        (row.marker as? NoteMarker.Check)?.checked == true || row.quote > 0 || (row.cell?.quote ?: 0) > 0

    fun gapAbove(prev: NoteRow?, row: NoteRow): Dp = when {
        prev == null -> 0.dp
        row.kind == RowKind.Heading -> headingGap
        prev.depth > 0 && row.depth > 0 && row.marker != NoteMarker.None -> itemGap
        else -> blockGap
    }

    fun style(row: NoteRow): TextStyle {
        val size = when {
            row.kind != RowKind.Heading -> text
            row.level == 1 -> TextSizes.textXl
            row.level == 2 -> TextSizes.textLg
            else -> text
        }
        val line = Type.row.lineHeight.value / Type.row.fontSize.value
        return Type.row.copy(
            fontSize = size,
            lineHeight = (size.value * line).sp,
            fontWeight = if (row.kind == RowKind.Heading || row.kind == RowKind.TableHeader) FontWeights.fontSemibold else FontWeights.fontNormal,
        )
    }

    /** The row's text in its [ink], struck through when it's [done]. */
    fun style(row: NoteRow, ink: Color, done: Boolean): TextStyle {
        val look = style(row)
        val code = row.kind == RowKind.Code
        return look.copy(
            color = ink,
            textDecoration = if (done) TextDecoration.LineThrough else null,
            textAlign = when (row.cell?.align) {
                "center" -> TextAlign.Center
                "right" -> TextAlign.End
                else -> TextAlign.Start
            },
            // The web's `pre code`: monospace, .85em.
            fontFamily = if (code) FontFamily.Monospace else look.fontFamily,
            fontSize = if (code) (look.fontSize.value * 0.85f).sp else look.fontSize,
        )
    }
}

/** A list's first item has none before it to go under: Tab does nothing to it (one in a list of another kind still takes its parent along). */
private fun isFirstItem(row: NoteRow, prev: NoteRow?) = row.depth > 0 && row.path.getOrNull(row.path.size - 2) == 0 &&
    (row.marker == NoteMarker.None && row.quote == 0 || row.marker != NoteMarker.None && (row.depth <= 1 || (prev?.marker is NoteMarker.Check) == (row.marker is NoteMarker.Check)))

/** What every line of a note shares, the same object as long as the note is on screen; [seq]: the number of the answer drawn. */
@Stable
internal class LineHost(
    val seq: () -> Int,
    val isCurrent: () -> Boolean,
    val onCopyCells: (Boolean) -> Unit,
    val onPasteCells: ((String, String?) -> Unit) -> Unit,
    val onLeaveCells: () -> Unit,
    /** Whether Tab only passes through the notes. */
    val walking: () -> Boolean,
    /** Tab went on from a line it changes nothing in: from here it only passes through. */
    val onWalk: () -> Unit,
    /** The note's lines, as last answered. */
    val rows: () -> List<NoteRow>,
) {
    /** The fields on screen by their row's path: each hears its row, and the caret when it is there, in every new answer. */
    val fields = HashMap<List<Int>, (NoteRow, NoteCaret?) -> Unit>()

    /** The same fields' ends, for the caret that goes from one into another. */
    val ends = HashMap<List<Int>, LineEnds>()

    /** The one with the focus. */
    var on: LineEnds? = null

    /** The one the caret is in while a slide on the keyboard's space bar has taken it out of [on] ([LineConnection]). */
    var held by mutableStateOf<LineEnds?>(null)

    /** Whether something was written since the caret last went from line to line. */
    var wrote = false

    /** The caret went on while what was typed before is still unanswered: that answer's caret is an old one. */
    var owed = false

    /** What was typed last and is still unanswered may make or take lines: which one is beside another isn't known until then. */
    var remaking = false

    /** The line [held] has another text than what was typed there: the keyboard app has to read it anew. */
    var onRewritten: () -> Unit = {}

    /** Whether the caret has to stay until the core has answered. */
    fun waits() = remaking && !isCurrent()

    /** The caret has gone from one line into another. */
    fun crossed() {
        wrote = false
        owed = !isCurrent()
    }

    /** The next line after [path]'s (or the one before it) with a field: a diagram shown as its picture has none and is passed over. */
    fun beside(path: List<Int>, forward: Boolean): LineEnds? {
        val rows = rows()
        val from = rows.indexOfFirst { it.path == path }
        if (from < 0) return null
        val on = if (forward) from + 1..rows.lastIndex else from - 1 downTo 0
        return on.firstNotNullOfOrNull { ends[rows[it].path] }
    }

    fun hasNext(path: List<Int>): Boolean = beside(path, true) != null

    /** The caret goes from [path]'s line into the one beside it; false: there is none, and it stays. */
    fun cross(path: List<Int>, forward: Boolean, to: Landing = if (forward) Landing.Start else Landing.End): Boolean {
        if (waits()) return true
        beside(path, forward)?.run { place(to); crossed(); focus() } ?: return false
        return true
    }
}

/** One row: quote bars ([barsAbove]: the row above's), its indent, its marker and its text. */
@Composable
internal fun NoteLine(
    row: NoteRow,
    barsAbove: Int,
    /** Right after a list, where Tab takes the row into it. */
    afterList: Boolean,
    firstItem: Boolean,
    gap: Dp,
    index: Int,
    caret: NoteCaret?,
    focused: Boolean,
    diagramSeq: Int,
    host: LineHost,
    focusRequester: FocusRequester,
    links: NoteLinkContext,
    onFocus: (Boolean) -> Unit,
    onEdit: (EditOp, Int) -> Unit,
    placeholder: String? = null,
    inCells: Boolean = false,
    cellEdges: Map<CellDir, Boolean> = emptyMap(),
    readOnly: Boolean = false,
    /** Its caret goes to its end and it takes the focus; [onEnded] once it has. */
    toEnd: Boolean = false,
    onEnded: () -> Unit = {},
) {
    val c = LocalColors.current
    val done = (row.marker as? NoteMarker.Check)?.checked == true
    val ink = if (NotesLook.muted(row)) c.mutedForeground else c.foreground
    val lead = (if (row.marker != NoteMarker.None) row.depth - 1 else row.depth).coerceAtLeast(0)
    val barStep = NotesLook.quoteBar + NotesLook.quotePad
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = gap)
            .height(IntrinsicSize.Min)
            .quoteBars(row.quote, barsAbove, gap)
            .padding(start = barStep * row.quote),
    ) {
        if (lead > 0) Box(Modifier.width(NotesLook.indent * lead))
        if (row.marker != NoteMarker.None) {
            Marker(row, index, ink, onToggle = { onEdit(EditOp.ToggleCheck, host.seq()) }, enabled = !readOnly)
        }
        Box(Modifier.weight(1f)) {
            if (readOnly) {
                if (row.kind == RowKind.Code && row.diagram) {
                    DiagramBlock(row.text, index, row.path, editable = false) { NoteText(row, index, links, ink, done) }
                } else {
                    NoteText(row, index, links, ink, done)
                }
            } else if (row.kind == RowKind.Code && row.diagram) {
                DiagramBlock(row.text, index, row.path, opened = caret != null, seq = diagramSeq) {
                    NoteField(row, index, caret, focused, host, focusRequester, links, onFocus, onEdit, ink, done, placeholder, inCells, cellEdges, toEnd, onEnded, afterList, firstItem)
                }
            } else {
                NoteField(row, index, caret, focused, host, focusRequester, links, onFocus, onEdit, ink, done, placeholder, inCells, cellEdges, toEnd, onEnded, afterList, firstItem)
            }
        }
    }
}

/** What stands left of a row's text: a bullet, a number or the checkbox. */
@Composable
private fun Marker(row: NoteRow, index: Int, ink: Color, onToggle: () -> Unit, enabled: Boolean = true) {
    val c = LocalColors.current
    val line = lineOf(Type.row)
    Box(Modifier.width(NotesLook.indent).height(line), contentAlignment = androidx.compose.ui.Alignment.Center) {
        when (val m = row.marker) {
            is NoteMarker.Check -> {
                Box(
                    Modifier
                        .fillMaxHeight()
                        .width(NotesLook.indent)
                        .testTag("notes-check-$index")
                        .toggleable(
                            value = m.checked,
                            enabled = enabled,
                            interactionSource = remember { MutableInteractionSource() },
                            indication = FocusRing,
                            role = Role.Checkbox,
                            onValueChange = { onToggle() },
                        )
                        // TalkBack: which item it ticks (its text is a field of its own beside it).
                        .semantics { if (row.text.isNotBlank()) contentDescription = row.text },
                    contentAlignment = androidx.compose.ui.Alignment.CenterStart,
                ) { CheckBox(m.checked, Modifier.padding(start = Spacing.spacing / 2)) }
            }
            is NoteMarker.Number -> BasicText(
                "${m.n}.",
                Modifier.fillMaxWidth().padding(end = Spacing.spacing),
                style = Type.row.copy(color = ink, textAlign = androidx.compose.ui.text.style.TextAlign.End),
                softWrap = false,
            )
            NoteMarker.Bullet -> Canvas(Modifier.size(Spacing.spacing * 1.25f)) {
                drawCircle(ink)
            }
            NoteMarker.None -> Unit
        }
    }
}

/** The checkbox as the web's editor draws it: a rounded square, muted when ticked, with a tick in the page colour. */
@Composable
private fun CheckBox(checked: Boolean, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Canvas(modifier.size(NotesLook.check)) {
        val r = CornerRadius(Radii.radiusCheck.toPx())
        if (checked) {
            drawRoundRect(c.mutedForeground.copy(alpha = 0.45f), cornerRadius = r)
            val s = size.minDimension
            val tick = androidx.compose.ui.graphics.Path().apply {
                moveTo(s * 0.27f, s * 0.52f)
                lineTo(s * 0.43f, s * 0.68f)
                lineTo(s * 0.73f, s * 0.34f)
            }
            drawPath(
                tick,
                c.background,
                style = Stroke(
                    width = 2.dp.toPx(),
                    cap = androidx.compose.ui.graphics.StrokeCap.Round,
                    join = androidx.compose.ui.graphics.StrokeJoin.Round,
                ),
            )
        } else {
            val w = 1.dp.toPx()
            drawRoundRect(
                c.mutedForeground.copy(alpha = 0.6f),
                Offset(w / 2, w / 2),
                Size(size.width - w, size.height - w),
                CornerRadius(r.x - w / 2),
                style = Stroke(w),
            )
        }
    }
}

/**
 * A row's text field. Its text starts with [SENTINEL]; what the user types shows at once and goes to
 * the core as an edit; the core's answer ([row], [caret]) replaces it when it counts every edit.
 */
@Composable
private fun NoteField(
    row: NoteRow,
    index: Int,
    caret: NoteCaret?,
    focused: Boolean,
    host: LineHost,
    focusRequester: FocusRequester,
    links: NoteLinkContext,
    onFocus: (Boolean) -> Unit,
    onEdit: (EditOp, Int) -> Unit,
    ink: Color,
    done: Boolean,
    placeholder: String?,
    inCells: Boolean,
    cellEdges: Map<CellDir, Boolean>,
    toEnd: Boolean = false,
    onEnded: () -> Unit = {},
    /** Right after a list, where Tab takes the row into it. */
    afterList: Boolean = false,
    firstItem: Boolean = false,
) {
    val c = LocalColors.current
    var spans by remember { mutableStateOf(row.spans) }
    // The row's links, in the row's own offsets; they move with the text as it's typed, like the spans.
    var noteLinks by remember { mutableStateOf(row.links) }
    // The model this field last took its text from: the number an edit made here says it is based on.
    var basis by remember { mutableIntStateOf(Snapshot.withoutReadObservation { host.seq() }) }
    // An arrow this field sent for a picture: the core's answer puts the caret (or the node selection) here.
    var arrowed by remember { mutableStateOf(false) }
    var value by remember {
        mutableStateOf(
            TextFieldValue(
                styled(SENTINEL + row.text, shift(row.spans), c, ink, inField(row.links), links),
                caret?.let { selectionOf(it, SENTINEL + row.text) } ?: TextRange(1),
            ),
        )
    }
    // The core's answer: its text and marks, and the caret when it is here. Not while edits are on
    // their way (the field shows what was typed), and not over the user's own selection when the text is the same.
    // (An answer that leaves the line as it was comes by [LineHost.fields], [answered]: a refused edit
    // answers with the same row, and the field drops what was typed. It costs a line nobody typed in no composing.)
    val look = Triple(c, ink, links)
    val drawnIn = remember { arrayOf(look) }
    val take by rememberUpdatedState { answered: Boolean ->
        if (!host.isCurrent()) return@rememberUpdatedState
        basis = host.seq()
        val text = SENTINEL + row.text
        val same = value.text == text
        val moves = caret != null && (!(same && (focused || host.held === host.ends[row.path])) || arrowed)
        if (answered && same && !moves && spans == row.spans && noteLinks == row.links && drawnIn[0] == look) {
            arrowed = false
            return@rememberUpdatedState
        }
        drawnIn[0] = look
        spans = row.spans
        noteLinks = row.links
        val selection = when {
            // (After an arrow this field sent: the core's caret, or the picture it selected, unless the
            // user has put the caret somewhere since, which clears [arrowed].)
            caret != null && moves -> selectionOf(caret, text)
            same -> value.selection
            else -> TextRange(value.selection.start.coerceIn(1, text.length), value.selection.end.coerceIn(1, text.length))
        }
        value = TextFieldValue(
            styled(text, shift(row.spans), c, ink, inField(row.links), links),
            selection,
            if (same) value.composition else null,
        )
        arrowed = false
        if (!same && host.held.let { it != null && it === host.ends[row.path] }) host.onRewritten()
    }
    LaunchedEffect(row, caret) { take(false) }
    val shown by rememberUpdatedState(row to caret)
    DisposableEffect(host, row.path) {
        // (Not yet composed with the answer's row and caret, as a table's cells may be: its own effect above takes it.)
        val hear = { now: NoteRow, at: NoteCaret? -> if (now to at == shown) take(true) }
        host.fields[row.path] = hear
        onDispose { host.fields.remove(row.path, hear) }
    }
    LaunchedEffect(toEnd) {
        if (!toEnd) return@LaunchedEffect
        value = value.copy(selection = TextRange(value.text.length))
        focusRequester.requestFocus()
        onEnded()
    }
    val code = row.kind == RowKind.Code
    val style = NotesLook.style(row, ink, done)
    // A pasted link to a task is its chip while the caret is away from it. (The row's links shifted for the sentinel.)
    val fieldLinks = inField(noteLinks)
    // The picture the core selected as a node, while the field still selects just it (the field's offsets).
    val node = caret?.nodeAnchor?.let { it + 1 }?.takeIf { value.selection == TextRange(it, it + 1) }
    val chips = remember(fieldLinks, links, c, focused, value.selection, node) {
        ChipTransformation(fieldLinks, links, c, value.selection.takeIf { focused }, node)
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    // Where the field stands on the screen, for the caret's place over or under it.
    val spot = remember { arrayOfNulls<LayoutCoordinates>(1) }
    fun place(to: Landing) {
        val end = value.text.length
        val at = when (to) {
            Landing.Start -> 1
            Landing.End -> end
            is Landing.Place -> to.at
            is Landing.At -> {
                val left = spot[0]?.takeIf { it.isAttached }?.positionInWindow()?.x
                val l = layout
                if (left == null || l == null) {
                    if (to.fromAbove) 1 else end
                } else {
                    val line = if (to.fromAbove) 0 else l.lineCount - 1
                    val drawn = l.getOffsetForPosition(Offset(to.x - left, (l.getLineTop(line) + l.getLineBottom(line)) / 2))
                    chips.filter(value.annotatedString).offsetMapping.transformedToOriginal(drawn)
                }
            }
        }
        value = value.copy(selection = clampSelection(TextRange(at), value.text), composition = null)
        // (As for any other place the user puts the caret: what the core kept for the old one goes.)
        host.onLeaveCells()
    }
    // In a table the core knows where an arrow past the cell's end goes.
    fun arrow(forward: Boolean): Boolean {
        val dir = if (forward) CellDir.Right else CellDir.Left
        if (dir !in cellEdges) return false
        onEdit(EditOp.Arrow(dir, if (forward) value.text.length - 1 else 0), basis)
        return true
    }
    val context = LocalContext.current
    fun typed(new: TextFieldValue) {
        val old = value
        arrowed = false
        if (new.text == old.text) {
            // The user moved the caret: a range of cells (or a picture) the core selected goes
            // (also one it hasn't drawn yet: the core's thread knows whether there is one).
            if (new.selection != old.selection) host.onLeaveCells()
            value = new.copy(selection = clampSelection(new.selection, new.text))
            return
        }
        val ops = TextDiff.edits(old.text, new.text, composing = new.composition != null, oldStart = old.selection.min, newCaret = new.selection.max)
        // Enter or a paste over a picture selected as a node: the core's key on it (the field's
        // own deletion of the selection first would drop the node selection).
        if (node != null && ops.size == 2 && ops[0] == EditOp.Replace(node - 1, node, "")) {
            onEdit(ops[1], basis)
            return
        }
        val only = ops.singleOrNull()
        // A paste from the keyboard app's clipboard (or the field's own) is text committed at once:
        // more than one character, or the field's own paste. Only for such a candidate is the
        // clipboard looked at (not for a key, an emoji or a composed word: a one-character paste
        // stays typing in the head cell), and read once.
        val committed = new.composition == null && old.composition == null
        val candidate = ((only as? EditOp.Replace)?.text?.takeIf { graphemes(it) > 1 }
            ?: ops.filterIsInstance<EditOp.Paste>().singleOrNull()?.text)
            ?.takeIf { committed }
        // (Outside cells only when the clipboard has HTML: reading it is shown to the user.)
        val clip = candidate?.takeIf { inCells || hasClipHtml(context) }
            ?.let { clipItem(context) }
            ?.takeIf { it.text == candidate }
        // On a range of cells, when it is the clipboard's, it fills them as Ctrl+V does.
        if (inCells && only is EditOp.Replace && clip != null) {
            onEdit(EditOp.Paste(only.text, (old.selection.end - 1).coerceIn(0, row.text.length), clip.html), basis)
            return
        }
        // A paste of the clipboard's text that has HTML beside it (a spreadsheet's cells, cells
        // copied here or on the web) is a paste with that HTML: the core makes a table of it,
        // or pastes the text. (A one-line paste of it too, which would be typing otherwise.)
        val html = clip?.html
        if (candidate != null && html != null) {
            val withHtml = if (only is EditOp.Replace) {
                listOfNotNull(
                    EditOp.Replace(only.from, only.to, "").takeIf { only.to > only.from },
                    EditOp.Paste(candidate, only.from, html),
                )
            } else {
                ops.map { if (it is EditOp.Paste) it.copy(html = html) else it }
            }
            withHtml.forEach { onEdit(it, basis) }
            return
        }
        if (only is EditOp.Replace) {
            // Typing shows at once; the sentinel stays in front.
            val text = if (new.text.startsWith(SENTINEL)) new.text else SENTINEL + new.text
            val lift = text.length - new.text.length
            val next = shiftSpans(spans, only)
            spans = next
            val nextLinks = shiftLinks(noteLinks, only)
            noteLinks = nextLinks
            value = TextFieldValue(
                styled(text, shift(next), c, ink, inField(nextLinks), links),
                TextRange((new.selection.start + lift).coerceAtLeast(1), (new.selection.end + lift).coerceAtLeast(1)),
                new.composition?.let { TextRange(it.start + lift, it.end + lift) },
            )
        }
        // Anything else (Enter, Backspace, a paste) waits for the core's rows: the field keeps what it had.
        ops.forEach { onEdit(it, basis) }
    }
    // (Not `::place`: two references to a local function are equal whatever they hold, so a new one would never be taken.)
    val placeNow by rememberUpdatedState { to: Landing -> place(to) }
    val typedNow by rememberUpdatedState { new: TextFieldValue -> typed(new) }
    val path by rememberUpdatedState(row.path)
    val arrowNow by rememberUpdatedState { forward: Boolean -> arrow(forward) }
    val goesOn by rememberUpdatedState { CellDir.Right in cellEdges || host.hasNext(row.path) }
    val ends = remember {
        object : LineEnds {
            override val value get() = value
            override val more get() = goesOn()
            override fun place(to: Landing) = placeNow(to)
            override fun focus() {
                value = value.copy(composition = null)
                focusRequester.requestFocus()
            }
            override fun beside(forward: Boolean) = host.beside(path, forward)
            override fun arrow(forward: Boolean) = arrowNow(forward)
            override fun write(new: TextFieldValue) = typedNow(new)
        }
    }
    val away by remember { derivedStateOf { host.held != null && host.on === ends } }
    DisposableEffect(host, row.path) {
        host.ends[row.path] = ends
        onDispose {
            host.ends.remove(row.path, ends)
            if (host.on === ends) host.on = null
            if (host.held === ends) host.held = null
        }
    }
    val finder = rememberUpdatedState<(Offset) -> NoteLink?> { p -> linkAt(layout, p, fieldLinks, chips::originalChar) }
    // The link tapped: its menu shows under it (NoteLinkMenu).
    var tapped by remember { mutableStateOf<LinkTap?>(null) }
    fun words(link: NoteLink) = row.text.substring((link.from - 1).coerceIn(0, row.text.length), (link.to - 1).coerceIn(0, row.text.length))
    fun tapLink(link: NoteLink, at: Offset) {
        // A picture opens at once, as a tap on one does in the web's editor (it has no link mark to edit).
        if (link.picture != null) return links.open(link)
        val bottom = layout?.let { it.getLineBottom(it.getLineForVerticalPosition(at.y)) } ?: at.y
        tapped = LinkTap(link.copy(from = link.from - 1, to = link.to - 1), words(link), IntOffset(at.x.roundToInt(), bottom.roundToInt()))
    }
    // The same without a finger on it (TalkBack's actions, a keyboard's Ctrl+Enter).
    fun openLink(link: NoteLink) {
        val at = layout?.takeIf { it.layoutInput.text.isNotEmpty() }?.let { l ->
            l.getBoundingBox(chips.filter(value.annotatedString).offsetMapping.originalToTransformed(link.from).coerceIn(0, l.layoutInput.text.length - 1)).center
        }
        tapLink(link, at ?: Offset.Zero)
    }
    fun linkAtCaret() = fieldLinks.firstOrNull { (it.url != null || it.task != null) && value.selection.start in it.from..it.to }
    val linkName = LocalResources.current
    val focus = LocalFocusManager.current
    Box {
        // Empty notes say what goes here, from what the field shows (typing hides it at once), in the
        // field's own type so it sits where the text goes; TalkBack hears it as the field's name, not this.
        val hint = placeholder?.takeIf { value.text == SENTINEL.toString() }
        if (hint != null) {
            BasicText(hint, Modifier.testTag("note-placeholder").semantics { hideFromAccessibility() }, style = style.copy(color = c.mutedForeground))
        }
        // On a range of cells, the text menu's Paste fills them as Ctrl+V does (the field's own
        // paste would arrive as typing in the head cell).
        val cellsNow by rememberUpdatedState(inCells)
        val pasteOverCells by rememberUpdatedState {
            host.onPasteCells { text, html -> onEdit(EditOp.Paste(text, (value.selection.end - 1).coerceIn(0, row.text.length), html), basis) }
        }
        // A picture selected as a node is drawn as the picture selected, not as selected text (ProseMirror hides
        // the text selection under a node selection).
        val textSelection = LocalTextSelectionColors.current
        CompositionLocalProvider(
            // Transparent on purpose: no tint at all over the picture's text, only the picture's own selected look.
            // (And no handle under the caret's old place while a slide has it in another line.)
            LocalTextSelectionColors provides if (node == null && !away) textSelection else TextSelectionColors(
                if (away) Color.Transparent else textSelection.handleColor,
                if (node != null) Color.Transparent else textSelection.backgroundColor,
            ),
        ) {
            BasicTextField(
                value = value,
                visualTransformation = chips,
                onTextLayout = { layout = it },
                onValueChange = {
                    // (Touched here while a slide had taken the caret into another line: it's back.)
                    host.held = null
                    typed(it)
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .filterTextContextMenuComponents { !(cellsNow && it.key == TextContextMenuKeys.PasteKey) }
                    .appendTextContextMenuComponents {
                        if (cellsNow && hasClipText(context)) {
                            item(PasteOverCells, context.getString(android.R.string.paste)) { close(); pasteOverCells() }
                        }
                    }
                    .then(if (code) Modifier.codeBox(c) else Modifier)
                    .linkTaps(finder, ::tapLink)
                    .onPlaced { spot[0] = it }
                    .focusRequester(focusRequester)
                    .onFocusChanged {
                        if (it.isFocused || host.on === ends) host.held = null
                        if (it.isFocused) host.on = ends else if (host.on === ends) host.on = null
                        onFocus(it.isFocused)
                    }
                    .testTag("notes-row-$index")
                    .semantics {
                        if (hint != null) contentDescription = hint
                        if (row.kind == RowKind.Heading) heading()
                        val open = fieldLinks.filter { it.url != null || it.task != null }
                        if (open.isNotEmpty()) {
                            customActions = open.map { link ->
                                val name = link.task?.let { links.tasks[it] }?.title?.ifEmpty { links.untitled } ?: link.picture?.ifEmpty { null } ?: words(link)
                                CustomAccessibilityAction(linkName.getString(R.string.link_named, name)) { openLink(link); true }
                            }
                        }
                    }
                    .onPreviewKeyEvent { e ->
                        if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                        if (e.key == Key.Tab && host.walking()) {
                            focus.moveFocus(if (e.isShiftPressed) FocusDirection.Previous else FocusDirection.Next)
                            return@onPreviewKeyEvent true
                        }
                        val at = (value.selection.start - 1).coerceAtLeast(0)
                        if (row.cell != null) {
                            val head = (value.selection.end - 1).coerceIn(0, row.text.length)
                            when (val k = cellKey(e, inCells, cellEdges, head, row.text.length, value.selection.collapsed) {
                                // The layout is of what the field shows: the chips' text, not the row's.
                                val shown = chips.filter(value.annotatedString).offsetMapping.originalToTransformed(head + 1)
                                layout?.let { l -> l.getLineForOffset(shown).let { (it == 0) to (it == l.lineCount - 1) } }
                            }) {
                                null -> {}
                                CellKey.Copy -> { host.onCopyCells(false); return@onPreviewKeyEvent true }
                                CellKey.Cut -> { host.onCopyCells(true); return@onPreviewKeyEvent true }
                                // The clipboard's text fills every cell of the range, as the web pastes it.
                                CellKey.Paste -> { host.onPasteCells { text, html -> onEdit(EditOp.Paste(text, head, html), basis) }; return@onPreviewKeyEvent true }
                                is CellKey.Edit -> { onEdit(k.op, basis); return@onPreviewKeyEvent true }
                            }
                        }
                        // A picture next to the caret, or selected as a node: the core's (copied as its words).
                        val sel = TextRange((value.selection.start - 1).coerceAtLeast(0), (value.selection.end - 1).coerceAtLeast(0))
                        when (val k = pictureKey(e, node != null, row.text, sel)) {
                            null -> {}
                            CellKey.Copy -> { host.onCopyCells(false); return@onPreviewKeyEvent true }
                            CellKey.Cut -> { host.onCopyCells(true); return@onPreviewKeyEvent true }
                            CellKey.Paste -> {}
                            is CellKey.Edit -> { arrowed = true; onEdit(k.op, basis); return@onPreviewKeyEvent true }
                        }
                        // Past an end of the line: into the one beside it. (The layout is of what the field shows.)
                        // (And a letter typed since isn't in it yet.)
                        val drawn = { chips.filter(value.annotatedString).offsetMapping.originalToTransformed(value.selection.end).coerceIn(0, layout?.layoutInput?.text?.length ?: 0) }
                        val rtl = layout?.getParagraphDirection(drawn()) == ResolvedTextDirection.Rtl
                        crossingKey(e, sel, value.text.length - 1, rtl) {
                            layout?.let { l -> l.getLineForOffset(drawn()).let { (it == 0) to (it == l.lineCount - 1) } }
                        }?.let { go ->
                            val x = if (go.vertical) layout?.getCursorRect(drawn())?.left?.plus(spot[0]?.takeIf { it.isAttached }?.positionInWindow()?.x ?: 0f) else null
                            val went = if (x != null) host.cross(row.path, go.forward, Landing.At(x, fromAbove = go.forward)) else host.cross(row.path, go.forward)
                            if (went) return@onPreviewKeyEvent true
                        }
                        val mark = markKey(e)
                        when {
                            // On the selected text, else for what is typed next.
                            mark != null -> { onEdit(EditOp.ToggleMark(mark, sel.end, sel.start.takeIf { !sel.collapsed }), basis); true }
                            e.key == Key.Enter && e.isShiftPressed -> { onEdit(EditOp.ShiftEnter(at), basis); true }
                            // On a link: what a tap on it does.
                            e.key == Key.Enter && e.isCtrlPressed && linkAtCaret() != null -> { linkAtCaret()?.let(::openLink); true }
                            // Where a Tab changes nothing it goes on to the next control, so a keyboard gets out of the notes.
                            e.key == Key.Tab && row.cell == null && !code && (if (e.isShiftPressed) row.depth == 0 else firstItem || row.depth == 0 && !afterList) -> {
                                host.onWalk()
                                focus.moveFocus(if (e.isShiftPressed) FocusDirection.Previous else FocusDirection.Next)
                                true
                            }
                            e.key == Key.Tab && e.isShiftPressed -> { onEdit(EditOp.ShiftTab(at), basis); true }
                            e.key == Key.Tab -> { onEdit(EditOp.Tab(at), basis); true }
                            else -> false
                        }
                    }
                    // Touched where the slide began, which may change nothing in the field: the caret is back there.
                    .then(
                        if (!away) Modifier else Modifier.pointerInput(ends) {
                            awaitEachGesture {
                                awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                                if (waitForUpOrCancellation(PointerEventPass.Initial) != null) host.held = null
                            }
                        },
                    )
                    .caretInSight(value, chips, held = { host.held === ends }) { layout }
                    .drawWithContent {
                        drawContent()
                        // The field draws a caret only with the focus.
                        if (host.held !== ends) return@drawWithContent
                        val at = layout?.let { l ->
                            l.getCursorRect(chips.filter(value.annotatedString).offsetMapping.originalToTransformed(value.selection.end).coerceIn(0, l.layoutInput.text.length))
                        } ?: return@drawWithContent
                        drawRect(c.foreground, Offset(at.left.coerceIn(0f, size.width - CARET.toPx()), at.top), Size(CARET.toPx(), at.height))
                    },
                textStyle = style,
                cursorBrush = SolidColor(if (away) Color.Transparent else c.foreground),
            )
        }
        tapped?.let { tap ->
            NoteLinkMenu(
                tap,
                onOpen = { links.open(tap.link) },
                onSave = { text, href -> onEdit(EditOp.SetLink(tap.link.from, tap.link.to, text, href), basis) },
                onRemove = { onEdit(EditOp.Unlink(tap.link.from, tap.link.to), basis) },
                onDismiss = { tapped = null },
            )
        }
    }
}

/** As wide as the field's own. */
private val CARET = 2.dp

/** The text menu's Paste on a range of cells (the field's own goes while there is one). */
private object PasteOverCells

/** Whether the clipboard holds text, without reading it (which Android 12+ tells the user about). */
private fun hasClipText(context: Context): Boolean =
    context.getSystemService(ClipboardManager::class.java)?.primaryClipDescription?.hasMimeType("text/*") == true

/** How many characters a person sees in [text] (an emoji with a skin tone or a flag is one). */
private fun graphemes(text: String): Int {
    val it = BreakIterator.getCharacterInstance().apply { setText(text) }
    var n = 0
    while (it.next() != BreakIterator.DONE) n++
    return n
}

/** The most HTML sent beside a paste's text (the core reads no more: over it, the text goes alone). */
internal const val MAX_PASTE_HTML = 256 * 1024

/** A clipboard's [html], when it is short enough for the core to read (a length check only). */
internal fun pastableHtml(html: String?): String? = html?.takeIf { it.length <= MAX_PASTE_HTML }

/** Whether the clipboard holds HTML, without reading it. */
private fun hasClipHtml(context: Context): Boolean =
    context.getSystemService(ClipboardManager::class.java)?.primaryClipDescription?.hasMimeType("text/html") == true

/** The clipboard's first item, read once: its text and its HTML ([pastableHtml]). */
private class ClipItem(val text: String, val html: String?)

/** The clipboard's first item, when it holds text (reading it is shown to the user on Android 12+). */
private fun clipItem(context: Context): ClipItem? {
    val manager = context.getSystemService(ClipboardManager::class.java) ?: return null
    val clip = manager.primaryClip?.takeIf { it.itemCount > 0 && it.description.hasMimeType("text/*") } ?: return null
    val item = clip.getItemAt(0)
    return ClipItem(item.text?.toString() ?: return null, pastableHtml(item.htmlText))
}

/** What a key in a table cell does with cells (or by a picture): an edit of the core's, a copy or a cut of the range. */
internal sealed interface CellKey {
    data class Edit(val op: EditOp) : CellKey
    data object Copy : CellKey
    data object Cut : CellKey
    data object Paste : CellKey
}

/** The arrow keys' directions. */
private val ARROWS = mapOf(
    Key.DirectionLeft to CellDir.Left,
    Key.DirectionRight to CellDir.Right,
    Key.DirectionUp to CellDir.Up,
    Key.DirectionDown to CellDir.Down,
)

/**
 * A key [e] in a table cell's field, as `prosemirror-tables` and the marks' shortcuts take it: an
 * arrow on a range of cells ([inCells]: this field is its head), or at one of the cell's [edges]
 * with the caret's [head] at the field's start or end of [length] or on its first or last line
 * ([lines]; up and down only with no text selected, [collapsed]), with Shift only where another
 * cell is there; on a range, Backspace or Delete, Ctrl and
 * B, I, E or Shift-S, and Ctrl and C, X or V. The core decides what they do; null: the field's own
 * key.
 */
private fun cellKey(e: KeyEvent, inCells: Boolean, edges: Map<CellDir, Boolean>, head: Int, length: Int, collapsed: Boolean, lines: () -> Pair<Boolean, Boolean>?): CellKey? {
    val dir = ARROWS[e.key]
    if (dir != null && !e.isCtrlPressed && !e.isAltPressed) {
        val (first, last) = lines() ?: (true to true)
        val atEdge = dir in edges && when (dir) {
            CellDir.Left -> head == 0
            CellDir.Right -> head == length
            CellDir.Up -> first
            CellDir.Down -> last
        }
        return when {
            e.isShiftPressed && (inCells || atEdge && edges[dir] == true) -> CellKey.Edit(EditOp.SelectCells(dir, head))
            e.isShiftPressed -> null
            // Up and down on selected text are the field's, as `arrow` leaves them to the browser.
            inCells || atEdge && (collapsed || dir == CellDir.Left || dir == CellDir.Right) -> CellKey.Edit(EditOp.Arrow(dir, head))
            else -> null
        }
    }
    if (!inCells) return null
    return when {
        (e.key == Key.Backspace || e.key == Key.Delete) && !e.isCtrlPressed -> CellKey.Edit(EditOp.Backspace)
        !e.isCtrlPressed -> null
        e.key == Key.C && !e.isShiftPressed -> CellKey.Copy
        e.key == Key.X && !e.isShiftPressed -> CellKey.Cut
        e.key == Key.V && !e.isShiftPressed -> CellKey.Paste
        else -> markKey(e)?.let { CellKey.Edit(EditOp.ToggleMark(it)) }
    }
}

/** The mark a key [e] is the shortcut of, as the web's (Ctrl and B, I, E or Shift-S); null: none's. */
internal fun markKey(e: KeyEvent): String? = when {
    !e.isCtrlPressed || e.isAltPressed -> null
    e.key == Key.B && !e.isShiftPressed -> "bold"
    e.key == Key.I && !e.isShiftPressed -> "italic"
    e.key == Key.E && !e.isShiftPressed -> "code"
    e.key == Key.S && e.isShiftPressed -> "strike"
    else -> null
}

/** The character a picture is in a row's text (the core's `pictures`). */
private const val PICTURE = '\uFFFC'

/**
 * A key [e] in a row's field by a picture, as prosemirror-view's `selectHorizontally` takes it:
 * Left or Right (no Ctrl, Alt or Shift) with the caret collapsed right after or right before a
 * picture in [text] (the row's, [selection] in its offsets), or with a picture selected as a node
 * ([node]); on one, Ctrl+C and Ctrl+X copy its words (and cut it). The core decides what they do
 * (`arrow`, `markdown_copy`, `cut`); null: the field's own key (Backspace, Delete and typing replace
 * its selection, which is the picture).
 */
internal fun pictureKey(e: KeyEvent, node: Boolean, text: String, selection: TextRange): CellKey? {
    val dir = ARROWS[e.key]
    if (dir == CellDir.Left || dir == CellDir.Right) {
        if (e.isCtrlPressed || e.isAltPressed || e.isShiftPressed) return null
        if (node) return CellKey.Edit(EditOp.Arrow(dir, selection.end))
        if (!selection.collapsed) return null
        val at = selection.start
        val next = if (dir == CellDir.Right) text.getOrNull(at) else text.getOrNull(at - 1)
        return if (next == PICTURE) CellKey.Edit(EditOp.Arrow(dir, at)) else null
    }
    if (!node || !e.isCtrlPressed || e.isShiftPressed || e.isAltPressed) return null
    return when (e.key) {
        Key.C -> CellKey.Copy
        Key.X -> CellKey.Cut
        else -> null
    }
}

/** The selection a core [caret] says, in the field's text (with the [SENTINEL] in front). */
private fun selectionOf(caret: NoteCaret, text: String): TextRange {
    val end = (caret.offset + 1).coerceIn(1, text.length)
    return caret.anchor?.let { TextRange((it + 1).coerceIn(1, text.length), end) } ?: TextRange(end)
}

private fun shiftSpans(spans: List<NoteSpan>, edit: EditOp.Replace) = TextDiff.shiftSpans(spans, edit)

/** The spans in the field's text, which has the [SENTINEL] in front. */
private fun shift(spans: List<NoteSpan>) = spans.map { it.copy(from = it.from + 1, to = it.to + 1) }

private fun clampSelection(s: TextRange, text: String) =
    TextRange(s.start.coerceIn(1, text.length.coerceAtLeast(1)), s.end.coerceIn(1, text.length.coerceAtLeast(1)))

/** [text] with its [spans]' marks as styles. */
internal fun styled(
    text: String,
    spans: List<NoteSpan>,
    c: com.ensydo.nativeapp.ui.EnsydoColors,
    ink: Color,
    links: List<NoteLink> = emptyList(),
    ctx: NoteLinkContext = NoteLinkContext.None,
): AnnotatedString =
    buildAnnotatedString {
        append(text)
        val chips = links.filter { it.task != null }
        for (s in spans) {
            val from = s.from.coerceIn(0, text.length)
            val to = s.to.coerceIn(from, text.length)
            if (to == from) continue
            for (m in s.marks) {
                // A link to a task is a chip, not an underlined link.
                if (m is NoteMark.Link && chips.any { from >= it.from && to <= it.to }) continue
                addStyle(markStyle(m, c), from, to)
            }
        }
        chipStyles(chips, ctx, c, text.length)
    }

/** A mark's look (the web's `.markdown-editor .tiptap` a, code, strong, em, s). */
private fun markStyle(mark: NoteMark, c: com.ensydo.nativeapp.ui.EnsydoColors): SpanStyle = when (mark) {
    NoteMark.Bold -> SpanStyle(fontWeight = FontWeights.fontBold)
    NoteMark.Italic -> SpanStyle(fontStyle = FontStyle.Italic)
    NoteMark.Strike -> SpanStyle(textDecoration = TextDecoration.LineThrough)
    NoteMark.Code -> SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 0.85.em, background = c.muted)
    is NoteMark.Link -> linkStyle(c)
}

/** A link's look (`.markdown-editor a`). */
internal fun linkStyle(c: com.ensydo.nativeapp.ui.EnsydoColors) = SpanStyle(color = if (c.dark) DarkColors.link else LightColors.link, textDecoration = TextDecoration.Underline)

/**
 * The sides of the row [i] of [rows] where it is its cell's first or last block, as
 * `prosemirror-tables`' `atEndOfCell` takes them (an arrow there goes to the next cell or out of the
 * table), each with whether another cell is there (Shift and the arrow grow a range of cells across
 * it; at the table's edge `shiftArrow` does nothing, and the field keeps the key).
 */
private fun cellEdges(rows: List<NoteRow>, i: Int): Map<CellDir, Boolean> {
    val c = rows[i].cell ?: return emptyMap()
    fun same(j: Int) = rows.getOrNull(j)?.cell?.let { it.table == c.table && it.row == c.row && it.col == c.col } == true
    val first = !same(i - 1)
    val last = !same(i + 1)
    return buildMap {
        if (first) put(CellDir.Left, c.col > 0)
        if (last) put(CellDir.Right, c.col < c.cols - 1)
        if (first) put(CellDir.Up, c.row > 0)
        if (last) put(CellDir.Down, c.row < c.rows - 1)
    }
}
