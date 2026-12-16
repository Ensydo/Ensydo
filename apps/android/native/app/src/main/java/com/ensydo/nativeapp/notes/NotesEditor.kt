package com.ensydo.nativeapp.notes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.selection.toggleable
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.Spacing
import com.ensydo.nativeapp.ui.tokens.TextSizes

/**
 * A note's Markdown as an editor: the core's rows (`crates/ensydo-core/src/markdown/rows.rs`) in a
 * column, each a text field, with the core doing every edit. The card around it scrolls, not the
 * editor. [onChange] hears the Markdown after an edit, never on opening.
 */
// @feature:tasks.description @feature:tasks.task-links
@Composable
fun NotesEditor(
    markdown: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    core: NotesCore = UniffiNotesCore(""),
    links: NoteLinkContext = NoteLinkContext.None,
) {
    val change by rememberUpdatedState(onChange)
    val state = remember(core) { NotesEditorState(core, markdown, { change(it) }) }
    DisposableEffect(state) { onDispose { state.close() } }
    LaunchedEffect(markdown) { state.reload(markdown) }
    val model by state.model.collectAsState()
    model?.let { NotesEditorContent(it, { it.seq == state.latest }, state::send, modifier, links) }
}

/**
 * The editor for a [model]: [isCurrent] says whether it still counts every edit sent (a field keeps
 * its own text until it does), [onEdit] sends an edit in the row at a path, typed in a field that
 * showed the model of the number it is given. [links] says how the links in it look and what a tap
 * on one does.
 */
@Composable
fun NotesEditorContent(
    model: NotesModel,
    isCurrent: () -> Boolean,
    onEdit: (List<Int>, EditOp, Int) -> Unit,
    modifier: Modifier = Modifier,
    links: NoteLinkContext = NoteLinkContext.None,
) {
    val requesters = remember { HashMap<Int, FocusRequester>() }
    var focused by remember { mutableIntStateOf(-1) }
    // The caret moves into another row (Enter, Backspace, a paste, Tab): its field takes the focus.
    // Code and tables are only shown, so a caret in one goes to the next row with a field, or nowhere.
    val caretRow = model.caret?.let { c -> model.indexOf(c.path).let { i -> if (i < 0) -1 else (i until model.rows.size).firstOrNull { !model.rows[it].readOnly } ?: -1 } } ?: -1
    LaunchedEffect(model.seq, caretRow) {
        if (caretRow >= 0 && caretRow != focused && isCurrent()) requesters[caretRow]?.requestFocus()
    }
    Column(modifier.fillMaxWidth().testTag("notes-editor")) {
        model.rows.forEachIndexed { i, row ->
            key(i) {
                val gap = NotesLook.gapAbove(model.rows.getOrNull(i - 1), row)
                NoteLine(
                    row = row,
                    prev = model.rows.getOrNull(i - 1),
                    gap = gap,
                    index = i,
                    caret = model.caret?.takeIf { caretRow == i },
                    focused = focused == i,
                    seq = model.seq,
                    isCurrent = isCurrent,
                    focusRequester = requesters.getOrPut(i) { FocusRequester() },
                    links = links,
                    onFocus = { has -> if (has) focused = i else if (focused == i) focused = -1 },
                    onEdit = { op, basis -> onEdit(row.path, op, basis) },
                )
            }
        }
    }
}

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
}

/** One row: quote bars, its indent, its marker and its text. */
@Composable
private fun NoteLine(
    row: NoteRow,
    prev: NoteRow?,
    gap: Dp,
    index: Int,
    caret: NoteCaret?,
    focused: Boolean,
    seq: Int,
    isCurrent: () -> Boolean,
    focusRequester: FocusRequester,
    links: NoteLinkContext,
    onFocus: (Boolean) -> Unit,
    onEdit: (EditOp, Int) -> Unit,
) {
    val c = LocalColors.current
    val done = (row.marker as? NoteMarker.Check)?.checked == true
    val quoted = row.quote > 0
    val ink = if (done || quoted) c.mutedForeground else c.foreground
    val lead = (if (row.marker != NoteMarker.None) row.depth - 1 else row.depth).coerceAtLeast(0)
    val barsAbove = prev?.quote ?: 0
    val barStep = NotesLook.quoteBar + NotesLook.quotePad
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = gap)
            .height(IntrinsicSize.Min)
            .drawBehind {
                for (q in 0 until row.quote) {
                    val x = barStep.toPx() * q
                    val top = if (q < barsAbove) -gap.toPx() else 0f
                    drawRoundRect(
                        c.border,
                        Offset(x, top),
                        Size(NotesLook.quoteBar.toPx(), size.height - top),
                        CornerRadius(NotesLook.quoteBar.toPx() / 2),
                    )
                }
            }
            .padding(start = barStep * row.quote),
    ) {
        if (lead > 0) Box(Modifier.width(NotesLook.indent * lead))
        if (row.marker != NoteMarker.None) {
            Marker(row, index, ink, onToggle = { onEdit(EditOp.ToggleCheck, seq) })
        }
        Box(Modifier.weight(1f)) {
            when {
                row.kind == RowKind.Code -> CodeText(row, index)
                row.readOnly -> {
                    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
                    val finder = rememberUpdatedState<(Offset) -> NoteLink?> { p -> linkAt(layout, p, row.links) { it } }
                    BasicText(
                        styled(row.text, row.spans, c, ink, row.links, links),
                        Modifier.fillMaxWidth().linkTaps(finder) { links.open(it) }.testTag("notes-row-$index"),
                        style = NotesLook.style(row).copy(color = ink),
                        onTextLayout = { layout = it },
                    )
                }
                else -> NoteField(row, index, caret, focused, seq, isCurrent, focusRequester, links, onFocus, onEdit, ink, done)
            }
        }
    }
}

@Composable
private fun CodeText(row: NoteRow, index: Int) {
    val c = LocalColors.current
    BasicText(
        row.text,
        Modifier
            .fillMaxWidth()
            .background(c.muted, RoundedCornerShape(Radii.radiusSm))
            .padding(horizontal = Spacing.spacing * 3, vertical = Spacing.spacing * 2)
            .testTag("notes-row-$index"),
        style = NotesLook.style(row).copy(color = c.foreground, fontFamily = FontFamily.Monospace),
    )
}

/** What stands left of a row's text: a bullet, a number or the checkbox. */
@Composable
private fun Marker(row: NoteRow, index: Int, ink: Color, onToggle: () -> Unit) {
    val c = LocalColors.current
    val line = Type.row.lineHeight.value.dp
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
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Checkbox,
                            onValueChange = { onToggle() },
                        ),
                    contentAlignment = androidx.compose.ui.Alignment.CenterStart,
                ) { CheckBox(m.checked, Modifier.padding(start = Spacing.spacing / 2)) }
            }
            is NoteMarker.Number -> BasicText(
                "${m.n}.",
                Modifier.fillMaxWidth().padding(end = Spacing.spacing),
                style = Type.row.copy(color = ink, textAlign = androidx.compose.ui.text.style.TextAlign.End),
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
    seq: Int,
    isCurrent: () -> Boolean,
    focusRequester: FocusRequester,
    links: NoteLinkContext,
    onFocus: (Boolean) -> Unit,
    onEdit: (EditOp, Int) -> Unit,
    ink: Color,
    done: Boolean,
) {
    val c = LocalColors.current
    var spans by remember { mutableStateOf(row.spans) }
    // The row's links, in the row's own offsets; they move with the text as it's typed, like the spans.
    var noteLinks by remember { mutableStateOf(row.links) }
    // The model this field last took its text from: the number an edit made here says it is based on.
    var basis by remember { mutableIntStateOf(seq) }
    var value by remember {
        mutableStateOf(
            TextFieldValue(
                styled(SENTINEL + row.text, shift(row.spans), c, ink, inField(row.links), links),
                TextRange(caret?.let { it.offset + 1 } ?: 1),
            ),
        )
    }
    // The core's answer: its text and marks, and the caret when it is here. Not while edits are on
    // their way (the field shows what was typed), and not over the user's own selection when the text is the same.
    // (Keyed by the answer's number too: a refused edit answers with the same row, and the field drops what was typed.)
    LaunchedEffect(row, caret, seq) {
        if (!isCurrent()) return@LaunchedEffect
        basis = seq
        val text = SENTINEL + row.text
        spans = row.spans
        noteLinks = row.links
        val same = value.text == text
        val selection = when {
            caret != null && !(same && focused) -> TextRange((caret.offset + 1).coerceIn(1, text.length))
            same -> value.selection
            else -> TextRange(value.selection.start.coerceIn(1, text.length), value.selection.end.coerceIn(1, text.length))
        }
        value = TextFieldValue(
            styled(text, shift(row.spans), c, ink, inField(row.links), links),
            selection,
            if (same) value.composition else null,
        )
    }
    val style = NotesLook.style(row).copy(
        color = ink,
        textDecoration = if (done) TextDecoration.LineThrough else null,
    )
    // A pasted link to a task is its chip while the caret is away from it. (The row's links shifted for the sentinel.)
    val fieldLinks = inField(noteLinks)
    val chips = remember(fieldLinks, links, c, focused, value.selection) {
        ChipTransformation(fieldLinks, links, c, value.selection.takeIf { focused })
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val finder = rememberUpdatedState<(Offset) -> NoteLink?> { p -> linkAt(layout, p, fieldLinks, chips::originalChar) }
    BasicTextField(
        value = value,
        visualTransformation = chips,
        onTextLayout = { layout = it },
        onValueChange = { new ->
            val old = value
            if (new.text == old.text) {
                value = new.copy(selection = clampSelection(new.selection, new.text))
                return@BasicTextField
            }
            val ops = TextDiff.edits(old.text, new.text, composing = new.composition != null, oldStart = old.selection.min, newCaret = new.selection.max)
            val only = ops.singleOrNull()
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
        },
        modifier = Modifier
            .fillMaxWidth()
            .linkTaps(finder) { links.open(it.copy(from = it.from - 1, to = it.to - 1)) }
            .focusRequester(focusRequester)
            .onFocusChanged { onFocus(it.isFocused) }
            .testTag("notes-row-$index")
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                val at = (value.selection.start - 1).coerceAtLeast(0)
                when {
                    e.key == Key.Enter && e.isShiftPressed -> { onEdit(EditOp.ShiftEnter(at), basis); true }
                    e.key == Key.Tab && e.isShiftPressed -> { onEdit(EditOp.ShiftTab(at), basis); true }
                    e.key == Key.Tab -> { onEdit(EditOp.Tab(at), basis); true }
                    else -> false
                }
            },
        textStyle = style,
        cursorBrush = SolidColor(c.foreground),
    )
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
    is NoteMark.Link -> SpanStyle(color = if (c.dark) DarkColors.link else LightColors.link, textDecoration = TextDecoration.Underline)
}
