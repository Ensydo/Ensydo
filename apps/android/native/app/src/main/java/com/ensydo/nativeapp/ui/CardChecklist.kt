package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.CheckLine
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.tipAnchor
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.GripVertical
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/** A line's height: a finger's room for its box and its grip (NpTdkIHp). */
private val LINE = 48.dp

/** What a line's box takes before its text. */
private val BOX = 29.dp

/** How far a box's tap area goes on before the line: to the card's edge, which cuts off what's past it. */
private val BOX_REACH = 14.dp

/** The height beside a line's first row of text: [LINE], more with larger text, never less. */
@Composable
private fun lineRoom(): Dp = LINE + lineGrowth(Type.row).coerceAtLeast(0.dp)

/** What's over and under a line's text, so its first row is at [lineRoom]'s middle at any text size. */
@Composable
private fun linePad(): Dp = (lineRoom() - lineOf(Type.row)) / 2

/** What a tap on the checklist asks of the core's `checklist` feature. */
sealed interface ChecklistTap {
    /**
     * The band's toggle: the notes become a checklist ([on]) or the checklist goes back into them.
     * [body]: the notes as the card has them, written over [was].
     */
    data class Mode(val on: Boolean, val body: String? = null, val was: String? = null) : ChecklistTap

    /** Add an item. */
    data class Add(val text: String) : ChecklistTap

    /** A line's box. */
    data class Tick(val line: String, val done: Boolean) : ChecklistTap

    /** A line's text, as typed. */
    data class Edit(val line: String, val text: String) : ChecklistTap

    /** An open line dragged to place [to] among the open lines (counted without it). */
    data class Move(val line: String, val to: Int) : ChecklistTap

    /** A line swiped away; its toast's Undo brings it back. */
    data class Delete(val line: String) : ChecklistTap
}

/**
 * The band's checklist toggle (TaskDetailFooter's `checklistToggle`): the list-checks icon, in the
 * text's colour while the checklist is on.
 */
// @feature:tasks.checklist-mode
@Composable
fun ChecklistToggle(on: Boolean, onToggle: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val label = stringResource(R.string.checklist)
    val hint = stringResource(if (on) R.string.checklist_off else R.string.checklist_on)
    PressBox(
        onClick = { onToggle(!on) },
        modifier = modifier
            .size(width = 40.dp, height = 44.dp)
            .testTag("checklist-toggle")
            .semantics {
                contentDescription = label
                role = Role.Switch
                toggleableState = ToggleableState(on)
                onClick(hint, null)
            },
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
    ) { Ico(LucidePaths.ListChecks, if (on) c.foreground else c.mutedForeground, 22.dp) }
}

/**
 * The checklist under the notes (TaskDetailContent's heading and ChecklistEditor): "Checklist 1/2",
 * the open lines, "Add an item", then the done lines under a "Done (n)" fold, open at first.
 * A line's box ticks it; Enter in the field adds what's typed and keeps the field for the next.
 * A tap on a line's text edits it (kept as the focus leaves it; emptied, it's deleted); an open
 * line's grip drags it to another place; a swipe deletes a line, and the toast's Undo brings it
 * back (gohxtBNy). The core works out every order: a drop sends the line's new place.
 */
// @feature:tasks.checklist
@Composable
fun CardChecklistSection(
    checklist: CardChecklist,
    onTap: (ChecklistTap) -> Unit,
    modifier: Modifier = Modifier,
    /** Only to read (share.look-only): its lines without a field, a grip or a swipe. */
    looks: Boolean = false,
    /** The checklist was just turned on: its add field takes the focus, so the keyboard opens on it. */
    focusAdd: Boolean = false,
    onFocused: () -> Unit = {},
) {
    if (!checklist.on || !checklist.allowed) return
    val c = LocalColors.current
    val open = checklist.open
    val done = checklist.done
    var doneOpen by rememberSaveable { mutableStateOf(true) }
    // The line typed below is added on Enter and when the field loses the focus, as the web's
    // `addTyped` on blur: the card's ✓, Back or the veil clear the focus first, so it's kept.
    fun addTyped(line: AddLine) {
        val t = line.take().trim()
        if (t.isNotEmpty()) onTap(ChecklistTap.Add(t))
    }
    val line = rememberAddLine(CardLines.CHECKLIST, ::addTyped)
    var addFocused by remember { mutableStateOf(false) }
    val owner = LocalLifecycleOwner.current
    SideEffect { line.drawn() }
    val addFocus = remember { FocusRequester() }
    LaunchedEffect(focusAdd) {
        if (focusAdd) {
            runCatching { addFocus.requestFocus() }
            onFocused()
        }
    }
    Column(modifier.fillMaxWidth().testTag("checklist")) {
        BasicText(
            buildAnnotatedString {
                append(stringResource(R.string.checklist))
                checklist.progress?.let { p ->
                    append(" ")
                    withStyle(SpanStyle(color = c.primaryText, fontFeatureSettings = "tnum")) { append("${p.done}/${p.total}") }
                }
            },
            Modifier.padding(bottom = 4.dp).semantics { heading() }.testTag("checklist-count"),
            style = Type.xs.copy(fontWeight = FontWeights.fontMedium, color = c.mutedForeground),
        )
        if (looks) open.forEach { line -> key(line.id) { LookedLine(line) } } else OpenLines(open, onTap)
        // Add an item: a + and a field that wraps like a line.
        if (!looks) Row(Modifier.fillMaxWidth().tipAnchor(Tips.CHECKLIST).heightIn(min = LINE), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(width = BOX, height = lineRoom()), contentAlignment = Alignment.CenterStart) {
                Ico(LucidePaths.Plus, c.primaryText, 19.dp)
            }
            val add = stringResource(R.string.checklist_add)
            BasicTextField(
                value = line.text,
                onValueChange = line::typed,
                textStyle = Type.row.copy(color = c.foreground),
                cursorBrush = SolidColor(c.primary),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                keyboardActions = KeyboardActions(onNext = { addTyped(line) }),
                modifier = Modifier
                    .weight(1f)
                    .padding(vertical = linePad())
                    .focusRequester(addFocus)
                    .onFocusChanged {
                        // (Not as it's first drawn: a line back from an ended app is still being typed.)
                        if (addFocused && !it.isFocused && owner.blurAdds()) addTyped(line)
                        addFocused = it.isFocused
                    }
                    .onEnterKey { addTyped(line) }
                    .tabLeaves()
                    .testTag("checklist-add")
                    // (Once something is typed that is read, not this in its place.)
                    .semantics { if (line.text.isEmpty()) contentDescription = add },
                decorationBox = { inner ->
                    Box {
                        if (line.text.isEmpty()) Txt(add, Type.row, c.mutedForeground)
                        inner()
                    }
                },
            )
        }
        if (done.isNotEmpty()) {
            val folded = stringResource(if (doneOpen) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
            Row(
                Modifier
                    .heightIn(min = LINE)
                    .tap { doneOpen = !doneOpen }
                    .semantics { stateDescription = folded }
                    .testTag("checklist-done"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(width = BOX, height = 19.dp), contentAlignment = Alignment.CenterStart) {
                    Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp, modifier = Modifier.rotate(if (doneOpen) 90f else 0f))
                }
                Txt(stringResource(R.string.checklist_completed, checklist.progress?.done ?: 0), Type.meta.copy(fontWeight = FontWeights.fontMedium), c.subtleForeground)
            }
            if (doneOpen) {
                Column(Modifier.testTag("checklist-done-list")) { done.forEach { line -> if (looks) LookedLine(line) else Line(line, onTap) } }
            }
        }
    }
}

/**
 * The open lines, each with its grip. While one is dragged, and until the core's order has its
 * drop, they're shown in the dragged order (the web's `dragIds`); the drop sends the core the
 * line's new place among the others.
 */
@Composable
private fun OpenLines(open: List<CheckLine>, onTap: (ChecklistTap) -> Unit) {
    val ids = open.map { it.id }
    var dragIds by remember { mutableStateOf<List<String>?>(null) }
    var dragged by remember { mutableStateOf<String?>(null) }
    var dy by remember { mutableFloatStateOf(0f) }
    // Each line's span in the root as laid out; and as it was when the drag started.
    val spans = remember { mutableStateMapOf<String, ClosedFloatingPointRange<Float>>() }
    var startSpans by remember { mutableStateOf<Map<String, ClosedFloatingPointRange<Float>>>(emptyMap()) }
    // The core's order has the drop (or another change came): the view's again.
    LaunchedEffect(ids) { if (dragged == null && dragIds != null) dragIds = null }
    val shown = dragIds?.let { d -> d.mapNotNull { id -> open.find { it.id == id } } + open.filter { it.id !in d } } ?: open
    Column {
        shown.forEach { line -> key(line.id) {
            val lifted = dragged == line.id
            // A place up or down without a drag (TalkBack, a keyboard's arrows on the grip).
            val place = ids.indexOf(line.id)
            fun step(up: Boolean): (() -> Unit)? {
                val to = if (up) place - 1 else place + 1
                return if (place >= 0 && to in ids.indices) ({ onTap(ChecklistTap.Move(line.id, to)) }) else null
            }
            Line(
                line,
                onTap,
                Modifier
                    .onGloballyPositioned {
                        val y = it.positionInRoot().y
                        spans[line.id] = y..(y + it.size.height)
                    }
                    .then(
                        if (!lifted) Modifier
                        else Modifier.zIndex(1f).graphicsLayer {
                            // Under the finger: where it started, moved by the finger, less where it's laid out now.
                            val from = startSpans[line.id]?.start ?: 0f
                            translationY = from + dy - (spans[line.id]?.start ?: from)
                        },
                    ),
                step = ::step,
                grip = { mod ->
                    Grip(
                        mod,
                        line.text,
                        ::step,
                        onStart = {
                            dragged = line.id
                            dragIds = ids
                            startSpans = spans.toMap()
                            dy = 0f
                        },
                        onMove = { by ->
                            dy += by
                            val from = startSpans[line.id] ?: return@Grip
                            val mid = (from.start + from.endInclusive) / 2 + dy
                            val others = ids.filter { it != line.id }
                            val to = others.count { o -> startSpans[o]?.let { (it.start + it.endInclusive) / 2 < mid } ?: false }
                            dragIds = others.take(to) + line.id + others.drop(to)
                        },
                        onEnd = {
                            val to = dragIds?.indexOf(line.id) ?: -1
                            dragged = null
                            dy = 0f
                            if (to < 0 || to == ids.indexOf(line.id)) dragIds = null
                            else onTap(ChecklistTap.Move(line.id, to))
                        },
                        onCancel = {
                            dragged = null
                            dragIds = null
                            dy = 0f
                        },
                    )
                },
            )
        } }
    }
}

/** A line's grip: only it drags (the rest scrolls the card); [onMove] gets how far the finger went down since the last. */
@Composable
private fun Grip(
    modifier: Modifier,
    name: String,
    step: (up: Boolean) -> (() -> Unit)?,
    onStart: () -> Unit,
    onMove: (Float) -> Unit,
    onEnd: () -> Unit,
    onCancel: () -> Unit,
) {
    val c = LocalColors.current
    val label = stringResource(R.string.drag_reorder)
    val steps = stepActions(step)
    val source = remember { MutableInteractionSource() }
    // The gesture outlives recompositions: it calls the latest callbacks.
    val start by rememberUpdatedState(onStart)
    val moved by rememberUpdatedState(onMove)
    val end by rememberUpdatedState(onEnd)
    val cancel by rememberUpdatedState(onCancel)
    Box(
        Modifier
            .size(width = 36.dp, height = lineRoom())
            // As wide as a finger, towards the card's edge: the text keeps its room.
            .wrapContentWidth(Alignment.Start, unbounded = true)
            .size(width = 48.dp, height = lineRoom())
            .then(modifier)
            // A keyboard moves it a place with the arrows.
            .onKeyEvent { e ->
                val up = when (e.key) {
                    Key.DirectionUp -> true
                    Key.DirectionDown -> false
                    else -> return@onKeyEvent false
                }
                val move = step(up) ?: return@onKeyEvent false
                if (e.type == KeyEventType.KeyDown) move()
                true
            }
            .indication(source, FocusRing)
            .focusable(interactionSource = source)
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragStart = { start() },
                    onDrag = { change, by ->
                        change.consume()
                        moved(by.y)
                    },
                    onDragEnd = { end() },
                    onDragCancel = { cancel() },
                )
            }
            .semantics {
                contentDescription = "$label, $name"
                customActions = steps
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Ico(LucidePaths.GripVertical, c.subtleForeground, 18.dp, modifier = Modifier.padding(start = 9.dp))
    }
}

/** Move up and Move down, where a line has a place to go to. */
@Composable
private fun stepActions(step: (up: Boolean) -> (() -> Unit)?): List<CustomAccessibilityAction> {
    val up = stringResource(R.string.section_move_up)
    val down = stringResource(R.string.section_move_down)
    return listOfNotNull(
        step(true)?.let { CustomAccessibilityAction(up) { it(); true } },
        step(false)?.let { CustomAccessibilityAction(down) { it(); true } },
    )
}

/**
 * A line: its box, its text to edit in place, an open line's grip ([grip]); a swipe to the left
 * deletes it (stock Material 3 swipe, the card's own row), past 110 dp or 35 % of its width as on
 * the web (or with Material's flick), and not while it's being typed in (the finger moves the caret then).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Line(
    line: CheckLine,
    onTap: (ChecklistTap) -> Unit,
    modifier: Modifier = Modifier,
    /** Its move a place up or down, where there is one. */
    step: (up: Boolean) -> (() -> Unit)? = { null },
    grip: (@Composable (Modifier) -> Unit)? = null,
) {
    val c = LocalColors.current
    val check = stringResource(if (line.done) R.string.mark_not_done else R.string.mark_done)
    val itemLabel = stringResource(R.string.checklist_item)
    val deleteLabel = stringResource(R.string.checklist_delete)
    val more = stepActions(step) + CustomAccessibilityAction(deleteLabel) { onTap(ChecklistTap.Delete(line.id)); true }
    val focus: FocusManager = LocalFocusManager.current
    var typed by remember(line.id) { mutableStateOf(line.text) }
    // The text the typing started from, or was last kept as: only a change of it is kept.
    var was by remember(line.id) { mutableStateOf(line.text) }
    var focused by remember { mutableStateOf(false) }
    val owner = LocalLifecycleOwner.current
    // Another device's edit shows, unless this line is being typed in.
    LaunchedEffect(line.text) {
        if (!focused) {
            typed = line.text
            was = line.text
        }
    }
    /** Keeps the text as typed; untouched, another device's edit since shows. */
    fun keep() {
        val t = typed.trim()
        if (t == was) {
            typed = line.text
            was = line.text
        } else {
            was = t
            onTap(ChecklistTap.Edit(line.id, t))
        }
    }
    // The app left while it's typed in: Android may end it before the field is left. (Emptied, it's only deleted when that is.)
    val keepTyped by rememberUpdatedState { if (focused && typed.isNotBlank() && typed.trim() != was) keep() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { keepTyped() }
    // And after a pause in typing, as the title is.
    LaunchedEffect(line.id) {
        snapshotFlow { typed }.collectLatest {
            delay(TITLE_SAVE_MS)
            keepTyped()
        }
    }
    val most = with(LocalDensity.current) { 110.dp.toPx() }
    val swipe = rememberSwipeToDismissBoxState(positionalThreshold = { width -> minOf(most, width * 0.35f) })
    val tap by rememberUpdatedState(onTap)
    LaunchedEffect(swipe.currentValue) {
        if (swipe.currentValue != SwipeToDismissBoxValue.Settled) {
            tap(ChecklistTap.Delete(line.id))
            swipe.snapTo(SwipeToDismissBoxValue.Settled)
        }
    }
    SwipeToDismissBox(
        state = swipe,
        modifier = modifier.testTag("checklist-item"),
        enableDismissFromStartToEnd = false,
        gesturesEnabled = !focused,
        backgroundContent = {
            Row(
                Modifier.fillMaxSize().background(c.destructiveSoft, RoundedCornerShape(Radii.radiusItem)).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) { Ico(LucidePaths.Trash2, c.destructive, 18.dp) }
        },
    ) {
        Row(
            Modifier.fillMaxWidth().background(c.taskCard),
            horizontalArrangement = Arrangement.Start,
        ) {
            // The box's tap fills the line's height and reaches the text (the web's gap-2.5), and
            // the other way to the card's edge, the box where it was (NpTdkIHp).
            Box(
                Modifier
                    .size(width = BOX, height = lineRoom())
                    .wrapContentWidth(Alignment.End, unbounded = true)
                    .size(width = BOX + BOX_REACH, height = lineRoom())
                    .toggleable(line.done, interactionSource = null, indication = FocusRing, role = Role.Checkbox) {
                        // A line being typed in keeps its text first (the blur's Edit), then ticks.
                        if (focused) focus.clearFocus()
                        onTap(ChecklistTap.Tick(line.id, !line.done))
                    }
                    .testTag("checklist-check-${line.id}")
                    .semantics {
                        contentDescription = line.text.ifEmpty { itemLabel }
                        onClick(check, null)
                        customActions = more
                    },
                contentAlignment = Alignment.CenterStart,
            ) {
                TaskBox(filled = line.done, priority = 0, size = 19.dp, modifier = Modifier.padding(start = BOX_REACH))
            }
            BasicTextField(
                value = typed,
                onValueChange = { typed = it.replace("\n", " ") },
                // Done reads muted, as a finished task or subtask does (the web's one convention, D3Z5jj6w).
                textStyle = Type.row.copy(color = if (line.done) c.mutedForeground else c.foreground),
                cursorBrush = SolidColor(c.primary),
                maxLines = 12,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                modifier = Modifier
                    .weight(1f)
                    .padding(vertical = linePad())
                    .onFocusChanged {
                        if (focused && !it.isFocused) {
                            if (typed.isNotBlank()) keep() else if (owner.blurAdds()) onTap(ChecklistTap.Delete(line.id))
                        }
                        focused = it.isFocused
                    }
                    .onEnterKey { focus.clearFocus() }
                    .tabLeaves()
                    .testTag("checklist-text-${line.id}")
                    .semantics {
                        if (typed.isEmpty()) contentDescription = itemLabel
                        customActions = more
                    },
            )
            grip?.invoke(Modifier.testTag("checklist-grip-${line.id}"))
        }
    }
}

/** A line that's only looked at: its box, faint, and its text, read as one. */
// @feature:share.look-only
@Composable
private fun LookedLine(line: CheckLine) {
    val c = LocalColors.current
    val state = stringResource(if (line.done) R.string.look_row_done else R.string.look_row_open)
    Row(
        Modifier
            .fillMaxWidth()
            .testTag("checklist-item")
            .semantics(mergeDescendants = true) { stateDescription = state },
    ) {
        Box(Modifier.size(width = BOX, height = lineRoom()), contentAlignment = Alignment.CenterStart) {
            TaskBox(filled = line.done, priority = 0, size = 19.dp, modifier = Modifier.alpha(LOOKED_ALPHA))
        }
        Txt(line.text, Type.row, if (line.done) c.mutedForeground else c.foreground, Modifier.weight(1f).padding(vertical = linePad()).testTag("checklist-text-${line.id}"), maxLines = 12)
    }
}
