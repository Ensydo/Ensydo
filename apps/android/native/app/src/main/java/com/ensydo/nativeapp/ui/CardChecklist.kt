package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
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
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.CheckLine
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.notes.ChipTransformation
import com.ensydo.nativeapp.notes.LinkTap
import com.ensydo.nativeapp.notes.NoteLink
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.NoteLinkMenu
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesModel
import com.ensydo.nativeapp.notes.linkAt
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.tipAnchor
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * A line's height, as on the web's phone card (`--spacing-check-line`): lines this close read as one
 * list (7LkRk0aN). Its tap areas are as tall, so none reaches into the next line's.
 */
internal val LINE = 36.dp

/** A line's text, its rows as close as the web's (1.2). */
private val LINE_TEXT = Type.row.copy(lineHeight = 18.sp)

/**
 * The keyboard's real Enter key, not Done or Next (5o1XdPt2). A keyboard then sends the key or a line break ([enterIn]),
 * and one that sends an action all the same is heard too.
 */
private val ENTER_KEY = KeyboardOptions(imeAction = ImeAction.Default)

/** The most rows a line takes; a longer one scrolls within itself. */
private const val MAX_ROWS = 12

/** The Done fold's row (the web's `h-control` under a finger). */
private val FOLD = 40.dp

/** What a line's box takes before its text. */
private val BOX = 29.dp

/** How far a box's tap area goes on before the line: to the card's edge, which cuts off what's past it. */
private val BOX_REACH = 14.dp

/** What the ✕ takes after a line's text, there while it's typed in, kept free before: the text doesn't wrap anew under the finger. */
private val REMOVE = 32.dp

/** How far its tap area goes on after the line, to the card's edge. */
private val REMOVE_REACH = 12.dp

/** How far a lifted line's surface goes past it on both sides. */
private val LIFT_REACH = 4.dp

/** The height beside a line's first row of text: [LINE], more with larger text, never less. */
@Composable
private fun lineRoom(): Dp = LINE + lineGrowth(LINE_TEXT).coerceAtLeast(0.dp)

/** What's over and under a line's text, so its first row is at [lineRoom]'s middle at any text size. */
@Composable
private fun linePad(): Dp = (lineRoom() - lineOf(LINE_TEXT)) / 2

/** What a tap on the checklist asks of the core's `checklist` feature. */
sealed interface ChecklistTap {
    /**
     * The band's toggle: the notes become a checklist ([on]) or the checklist goes back into them.
     * [body]: the notes as the card has them, written over [was].
     */
    data class Mode(val on: Boolean, val body: String? = null, val was: String? = null) : ChecklistTap

    /** Add an item. */
    data class Add(val text: String) : ChecklistTap

    /** Enter in an open line: a new one, [line], says [text] right below [after] (null: as the first). */
    data class AddBelow(val after: String?, val line: String, val text: String) : ChecklistTap

    /** A line's box. */
    data class Tick(val line: String, val done: Boolean) : ChecklistTap

    /** A line's text, as typed. [was]: as it was when the typing began (a link in it isn't new). */
    data class Edit(val line: String, val text: String, val was: String? = null) : ChecklistTap

    /** An open line dragged to place [to] among the open lines (counted without it). */
    data class Move(val line: String, val to: Int) : ChecklistTap

    /** A line swiped away, or its ✕ tapped; its toast's Undo brings it back. */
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
 * A line's box ticks it; Enter in the field adds what's typed and keeps the field for the next, and in an open line
 * puts a new one below it, in an empty one the cursor goes to the field (5o1XdPt2, as on the web).
 * A tap on a line's text edits it (kept as the focus leaves it; emptied, it's deleted), with a red ✕
 * beside it meanwhile; an open line held anywhere is dragged to another place (7LkRk0aN); the ✕ or a
 * swipe deletes a line, and the toast's Undo brings it back (gohxtBNy). The core works out every order: a drop sends the line's new place.
 */
// @feature:tasks.checklist
@Composable
fun CardChecklistSection(
    checklist: CardChecklist,
    onTap: (ChecklistTap) -> Unit,
    modifier: Modifier = Modifier,
    /** How the lines' links look and open. */
    links: NoteLinkContext = NoteLinkContext.None,
    /** Finds the links in a line the core hasn't given yet. */
    notesCore: NotesCore? = null,
    /** The checklist was just turned on: its add field takes the focus, so the keyboard opens on it. */
    focusAdd: Boolean = false,
    onFocused: () -> Unit = {},
) {
    if (!checklist.on || !checklist.allowed) return
    val c = LocalColors.current
    val news = remember { NewLines() }
    val open = news.among(checklist.open)
    val done = checklist.done
    LaunchedEffect(checklist.open, done) { news.drop((checklist.open + done).mapTo(mutableSetOf()) { it.id }) }
    val onLine: (ChecklistTap) -> Unit = { news.tap(it, open.map { l -> l.id }, onTap) }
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
        val toAdd: () -> Unit = { runCatching { addFocus.requestFocus() } }
        OpenLines(open, onLine, links, notesCore, news, toAdd)
        // Add an item: a + and a field that wraps like a line.
        Row(Modifier.fillMaxWidth().tipAnchor(Tips.CHECKLIST).heightIn(min = LINE), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(width = BOX, height = lineRoom()), contentAlignment = Alignment.CenterStart) {
                Ico(LucidePaths.Plus, c.primaryText, 19.dp)
            }
            val add = stringResource(R.string.checklist_add)
            TextInput(
                value = line.text,
                onValueChange = { if (line.entered(it)) addTyped(line) },
                textStyle = LINE_TEXT.copy(color = c.foreground),
                keyboardOptions = ENTER_KEY,
                keyboardActions = KeyboardActions { addTyped(line) },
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
                        if (line.text.isEmpty()) Txt(add, LINE_TEXT, c.mutedForeground)
                        inner()
                    }
                },
            )
        }
        if (done.isNotEmpty()) {
            val folded = stringResource(if (doneOpen) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
            Row(
                Modifier
                    .heightIn(min = FOLD)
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
                Column(Modifier.testTag("checklist-done-list")) { done.forEach { line -> key(line.id) { Line(line, onLine, links, notesCore, onEnter = { toAdd() }) } } }
            }
        }
    }
}

/**
 * The open lines, each dragged by holding it. While one is dragged, and until the core's order has its
 * drop, they're shown in the dragged order (the web's `dragIds`); the drop sends the core the
 * line's new place among the others.
 */
@Composable
private fun OpenLines(open: List<CheckLine>, onTap: (ChecklistTap) -> Unit, links: NoteLinkContext, notesCore: NotesCore?, news: NewLines, toAdd: () -> Unit) {
    val ids = open.map { it.id }
    val fields = remember { mutableMapOf<String, LineField>() }
    val haptics = rememberHaptics()
    var dragIds by remember { mutableStateOf<List<String>?>(null) }
    var dragged by remember { mutableStateOf<String?>(null) }
    var dy by remember { mutableFloatStateOf(0f) }
    // Each line's span in the root as laid out; and as it was when the drag started.
    val spans = remember { mutableStateMapOf<String, ClosedFloatingPointRange<Float>>() }
    var startSpans by remember { mutableStateOf<Map<String, ClosedFloatingPointRange<Float>>>(emptyMap()) }
    // The core's order has the drop (or another change came): the view's again.
    LaunchedEffect(ids) { if (dragged == null && dragIds != null) dragIds = null }
    val shown = dragIds?.let { d -> d.mapNotNull { id -> open.find { it.id == id } } + open.filter { it.id !in d } } ?: open
    // (A lifted line goes over "Add an item" and the done lines below too.)
    Column((if (dragged == null) Modifier else Modifier.zIndex(1f)).staysPut { dragged != null }) {
        shown.forEach { line -> key(line.id) {
            val lifted = dragged == line.id
            // A place up or down without a drag (TalkBack, a keyboard's Alt and an arrow).
            val place = ids.indexOf(line.id)
            fun step(up: Boolean): (() -> Unit)? {
                val to = if (up) place - 1 else place + 1
                return if (place >= 0 && to in ids.indices) ({ onTap(ChecklistTap.Move(line.id, to)) }) else null
            }
            Line(
                line,
                onTap,
                links,
                notesCore,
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
                            scaleX = LIFT_SCALE
                            scaleY = LIFT_SCALE
                        },
                    ),
                step = ::step,
                field = remember { LineField() }.also { f ->
                    DisposableEffect(f) {
                        fields[line.id] = f
                        onDispose { fields.remove(line.id, f) }
                    }
                },
                // To the line above, as the web's Backspace in an empty one; above the first is none.
                onRemoved = { ids.getOrNull(place - 1)?.let(fields::get)?.write() ?: toAdd() },
                onEnter = { empty -> if (empty) toAdd() else news.below(line.id) },
                onTypedOn = news::typedSince,
                start = if (news.next == line.id) news::take else null,
                lifted = lifted,
                drag = HoldDrag(
                    onStart = {
                        dragged = line.id
                        // (Over the line typed in, this one or another, it would go along or cover the lines.)
                        fields.values.toList().forEach { it.closeMenu() }
                        dragIds = ids
                        startSpans = spans.toMap()
                        dy = 0f
                        haptics.press()
                    },
                    onMove = onMove@{ by ->
                        dy += by
                        val from = startSpans[line.id] ?: return@onMove
                        val mid = (from.start + from.endInclusive) / 2 + dy
                        val others = ids.filter { it != line.id }
                        val to = others.count { o -> startSpans[o]?.let { (it.start + it.endInclusive) / 2 < mid } ?: false }
                        val now = others.take(to) + line.id + others.drop(to)
                        if (dragIds != null && dragIds != now) haptics.tick()
                        dragIds = now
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
                ),
            )
        } }
    }
}

/** What holding a line and moving the finger does; [onMove] gets how far it went down since the last. */
private class HoldDrag(val onStart: () -> Unit, val onMove: (Float) -> Unit, val onEnd: () -> Unit, val onCancel: () -> Unit)

/** A line's text field, for a line beside it: [write] puts the cursor at its text's end. */
private class LineField {
    val focus = FocusRequester()
    var toEnd: () -> Unit = {}

    /** Closes the menu over its text ("Select all", Copy …), if it's the one typed in. */
    var closeMenu: () -> Unit = {}

    fun write() {
        toEnd()
        runCatching { focus.requestFocus() }
    }
}

/** What in a line keeps a hold to itself: the words being typed in select, the ✕ is a button. */
private class OwnHold {
    private var pressed = false

    /** Goes on what it is, before [holdDrags] hears of the finger. */
    val here = Modifier.pointerInput(this) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            pressed = true
        }
    }

    fun took(): Boolean = pressed.also { pressed = false }
}

/**
 * Holding it still drags it ([drag]; null: not now), but not by what has its [own] hold. A finger that moves sooner scrolls the card or
 * swipes the line, as ever. Once it's lifted nothing under or around it hears the finger: not the
 * card's scroller, the swipe, nor the box it may have been held by.
 */
@Composable
private fun Modifier.holdDrags(drag: HoldDrag?, own: OwnHold): Modifier {
    // The gesture outlives recompositions: it calls the latest callbacks.
    val now by rememberUpdatedState(drag)
    return pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            if (own.took() || now == null) return@awaitEachGesture
            val long = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
            val started = now ?: return@awaitEachGesture
            var ended = false
            try {
                started.onStart()
                long.consume()
                while (true) {
                    val e = awaitPointerEvent(PointerEventPass.Initial)
                    val ch = e.changes.firstOrNull { it.id == down.id } ?: break
                    val by = ch.positionChange().y
                    // (An up already consumed is a cancelled touch, the screen locked say: nothing dropped.)
                    val cancelled = !ch.pressed && ch.isConsumed
                    e.changes.forEach { it.consume() }
                    if (cancelled) break
                    if (!ch.pressed) {
                        ended = true
                        (now ?: started).onEnd()
                        break
                    }
                    if (by != 0f) (now ?: started).onMove(by)
                }
            } finally {
                if (!ended) (now ?: started).onCancel()
            }
        }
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
 * A line: its box, its text to edit in place, the red ✕ beside it meanwhile. An open one is dragged by
 * holding it anywhere ([drag]), but by its words while it's typed in, which a hold selects. A swipe to the left
 * deletes it (stock Material 3 swipe, the card's own row), past 110 dp or 35 % of its width as on
 * the web (or with Material's flick), and not while it's being typed in (the finger moves the caret then).
 * Until it's typed in, its links show as a title's do (RVjr348K) and a tap on one shows its menu, as on
 * the title's ([NoteLinkMenu], T31YgrjM); typed in, it shows what's stored.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Line(
    line: CheckLine,
    onTap: (ChecklistTap) -> Unit,
    links: NoteLinkContext,
    notesCore: NotesCore?,
    modifier: Modifier = Modifier,
    /** Its move a place up or down, where there is one. */
    step: (up: Boolean) -> (() -> Unit)? = { null },
    field: LineField = remember { LineField() },
    /** Its ✕ was tapped: where the typing goes on, so the keyboard stays. Null: nowhere. */
    onRemoved: (() -> Unit)? = null,
    /** Enter, in a line that's empty or not: takes the cursor elsewhere, so the keyboard stays. */
    onEnter: (empty: Boolean) -> Unit,
    /** What was typed since Enter while the cursor is still here. */
    onTypedOn: (String) -> Unit = {},
    /** It's new: the cursor goes in it, after what this returns. */
    start: (() -> String)? = null,
    /** Held and under the finger. */
    lifted: Boolean = false,
    drag: HoldDrag? = null,
) {
    val c = LocalColors.current
    val check = stringResource(if (line.done) R.string.mark_not_done else R.string.mark_done)
    val itemLabel = stringResource(R.string.checklist_item)
    val deleteLabel = stringResource(R.string.checklist_delete)
    val more = stepActions(step) + CustomAccessibilityAction(deleteLabel) { onTap(ChecklistTap.Delete(line.id)); true }
    val focus: FocusManager = LocalFocusManager.current
    var typed by remember(line.id) { mutableStateOf(TextFieldValue(line.text)) }
    // The text the typing started from, or was last kept as: only a change of it is kept.
    var was by remember(line.id) { mutableStateOf(line.text) }
    // And as it was when the field was entered: what the links in it are new against.
    var before by remember(line.id) { mutableStateOf(line.text) }
    var focused by remember { mutableStateOf(false) }
    // What it said before a link's menu changed it, until the change is back from the core.
    val behind = remember(line.id) { mutableListOf<String>() }
    // Its ✕ was tapped: what's typed in it since isn't kept, nor is it deleted again as it's left.
    var gone by remember(line.id) { mutableStateOf(false) }
    // Its text field's menu closes only as the field is left: the focus goes to [aside] and straight back, which
    // leaves the keyboard open. What's typed isn't left by that: nothing is kept or deleted. Only for a menu that's
    // there: coming back, the field scrolls to itself and opens a keyboard that was closed.
    val aside = remember { FocusRequester() }
    var steppedAside by remember { mutableStateOf(false) }
    val ime = WindowInsets.ime
    val density = LocalDensity.current
    fun closeMenu(lifting: Boolean) {
        if (!focused || !TextMenu.open) return
        // A keyboard closed before stays closed: the field is left then. (Not an emptied one, which that would delete.)
        if (lifting && ime.getBottom(density) == 0 && typed.text.isNotBlank()) return focus.clearFocus()
        steppedAside = true
        runCatching {
            aside.requestFocus()
            field.focus.requestFocus()
        }
        steppedAside = false
    }
    SideEffect {
        field.toEnd = { typed = typed.copy(selection = TextRange(typed.text.length)) }
        field.closeMenu = { closeMenu(lifting = true) }
    }
    val pieces = lineLinks(typed.text, line, notesCore)
    val shown = remember(typed.text, pieces, links, c) {
        if (pieces.isEmpty()) null else ShownLinks(typed.text, pieces, ChipTransformation(pieces, links, c, null))
    }.takeIf { !focused }
    val own = remember { OwnHold() }
    val keyboard = LocalSoftwareKeyboardController.current
    var laidOut by remember { mutableStateOf<TextLayoutResult?>(null) }
    val owner = LocalLifecycleOwner.current
    // Another device's edit shows, unless this line is being typed in.
    LaunchedEffect(line.text) {
        // (Nor a text from before a link's menu changed it: the next change would be made from that.)
        if (!focused && line.text !in behind) {
            behind.clear()
            typed = TextFieldValue(line.text)
            was = line.text
        }
    }
    // What the field held as Enter was pressed, until the cursor has left it: what's typed on meanwhile is the next line's.
    var left by remember { mutableStateOf<String?>(null) }
    fun enter(held: String) {
        if (left != null) return
        left = held
        onEnter(typed.text.isBlank())
    }
    LaunchedEffect(start != null) {
        if (start == null) return@LaunchedEffect
        runCatching { field.focus.requestFocus() }
        val since = start()
        // (Enter once more by then: that's this line's, and what comes after it the next one's.)
        val ends = since.indexOf('\n').takeIf { it > 0 || since.isNotEmpty() && since.isBlank() } ?: since.length
        val text = since.take(ends).replace("\n", " ").trimStart()
        if (text.isNotEmpty()) typed = TextFieldValue(text, TextRange(text.length))
        if (ends == since.length) return@LaunchedEffect
        enter(text)
        onTypedOn(since.drop(ends + 1))
    }
    /** The field says it holds [now]: typed, or Enter as a line break; other line breaks are spaces. */
    fun says(now: TextFieldValue) {
        left?.let {
            // (The field's own text drawn back over the line break isn't typed.)
            if (now.text == typed.text) left = now.text else onTypedOn(newIn(it, now.text))
            return
        }
        val entered = enterIn(typed.text, now.text)
        if (entered == null) {
            typed = if ('\n' in now.text) now.copy(text = now.text.replace("\n", " ")) else now
            return
        }
        if (entered != typed.text) typed = TextFieldValue(entered, TextRange(entered.length))
        enter(now.text)
    }
    // Still here once the store has answered (it couldn't be deleted): as it's stored.
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(gone) {
        if (!gone) return@LaunchedEffect
        written()
        delay(GONE_MS)
        typed = TextFieldValue(line.text)
        was = line.text
        gone = false
    }
    /** Keeps the text as typed; untouched, another device's edit since shows. */
    fun keep() {
        val t = typed.text.trim()
        if (t == was) {
            if (typed.text != line.text) typed = TextFieldValue(line.text)
            was = line.text
        } else {
            was = t
            onTap(ChecklistTap.Edit(line.id, t, before))
        }
    }
    // The app left while it's typed in: Android may end it before the field is left. (Emptied, it's only deleted when that is.)
    val keepTyped by rememberUpdatedState { if (focused && !gone && typed.text.isNotBlank() && typed.text.trim() != was) keep() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { keepTyped() }
    // And after a pause in typing, as the title is.
    LaunchedEffect(line.id) {
        snapshotFlow { typed.text }.collectLatest {
            delay(TITLE_SAVE_MS)
            keepTyped()
        }
    }
    val scope = rememberCoroutineScope()
    var menu by remember(line.id) { mutableStateOf<LineLinkMenu?>(null) }
    val stops = remember { LinkFocus() }
    val box = remember { FocusRequester() }
    fun show(link: NoteLink, at: IntOffset, key: Boolean = false) {
        menu = LineLinkMenu(LinkTap(link, link.text.orEmpty(), at), typed.text.substring(link.from, link.to), if (key) pieces.indexOf(link) else null)
    }
    // @feature:tasks.checklist-links
    /**
     * The menu's Edit and Remove (no [href]: the text stays), of that link alone. It's looked up again in the
     * text as it is by now: changed meanwhile, the rest of it stays; without the link, nothing changes.
     */
    fun rewrite(of: LineLinkMenu, text: String, href: String?) {
        val core = notesCore ?: return
        scope.launch {
            while (true) {
                val now = typed.text
                val (next, links) = withContext(Dispatchers.Default) {
                    core.relink(now, of.raw, of.tap.link.from, text, href).let { it to it?.let(core::titleLinks)?.let(NotesModel::parseTitleLinks).orEmpty().size }
                }
                if (typed.text != now) continue
                if (next == null || next == now || focused) return@launch
                // Back to what it said: from here on, any text that comes may be another device's.
                if (next in behind) behind.clear() else behind += now
                typed = TextFieldValue(next)
                was = next
                onTap(ChecklistTap.Edit(line.id, next, now))
                // By key, the focus goes back to the link, or to the box if that was its end.
                if (of.key != null) if (of.key < links) stops.back = of.key else runCatching { box.requestFocus() }
                return@launch
            }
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
        modifier = Modifier
            .holdDrags(drag, own)
            .then(modifier)
            .then(
                if (!lifted) Modifier
                else Modifier.drawBehind {
                    val side = LIFT_REACH.toPx()
                    val at = Offset(-side, 0f)
                    val all = Size(size.width + 2 * side, size.height)
                    val corner = Radii.radiusLg.toPx()
                    drawShadowLayers(c.shadowIsland, at, all, corner)
                    drawRoundRect(c.popover, at, all, CornerRadius(corner))
                },
            )
            // A keyboard moves it a place with Alt and an arrow, as on the web.
            .onPreviewKeyEvent { e ->
                val up = when (e.key) {
                    Key.DirectionUp -> true
                    Key.DirectionDown -> false
                    else -> return@onPreviewKeyEvent false
                }
                if (drag == null || !e.isAltPressed) return@onPreviewKeyEvent false
                if (e.type == KeyEventType.KeyDown) step(up)?.invoke()
                true
            }
            .testTag("checklist-item"),
        enableDismissFromStartToEnd = false,
        gesturesEnabled = !focused && !lifted,
        backgroundContent = {
            if (!lifted) Row(
                Modifier.fillMaxSize().background(c.destructiveSoft, RoundedCornerShape(Radii.radiusItem)).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) { Ico(LucidePaths.Trash2, c.destructive, 18.dp) }
        },
    ) {
        Row(
            // (Lifted: on the surface drawn behind it, whose corners are round.)
            Modifier.fillMaxWidth().then(if (lifted) Modifier else Modifier.background(c.taskCard)),
            horizontalArrangement = Arrangement.Start,
        ) {
            // The box's tap fills the line's height and reaches the text (the web's gap-2.5), and
            // the other way to the card's edge, the box where it was (NpTdkIHp).
            Box(
                Modifier
                    .size(width = BOX, height = lineRoom())
                    .wrapContentWidth(Alignment.End, unbounded = true)
                    .size(width = BOX + BOX_REACH, height = lineRoom())
                    .focusRequester(box)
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
            val pad = linePad()
            Box(Modifier.weight(1f)) {
                Box(Modifier.focusRequester(aside).focusProperties { canFocus = steppedAside }.focusTarget())
                // (Before the text, so Tab comes to them first: in the text they're gone. Drawn over it.)
                if (!focused && shown != null) laidOut?.let { LinkStops(shown, it, pad, stops) { link, at, key -> show(link, at, key) } }
                TextInput(
                    value = typed,
                    onValueChange = ::says,
                    // Done reads muted, as a finished task or subtask does (the web's one convention, D3Z5jj6w).
                    textStyle = LINE_TEXT.copy(color = if (line.done) c.mutedForeground else c.foreground),
                    // (With links all of it: one past the last row couldn't be reached.)
                    maxLines = if (shown == null) MAX_ROWS else Int.MAX_VALUE,
                    visualTransformation = shown?.chips ?: VisualTransformation.None,
                    onTextLayout = { laidOut = it },
                    keyboardOptions = ENTER_KEY,
                    keyboardActions = KeyboardActions { enter(typed.text) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = pad)
                        .then(if (focused) own.here else Modifier)
                        .focusRequester(field.focus)
                        .onFocusChanged {
                            if (steppedAside) return@onFocusChanged
                            if (focused && !it.isFocused && !gone) {
                                if (typed.text.isNotBlank()) keep() else if (owner.blurAdds()) onTap(ChecklistTap.Delete(line.id))
                            }
                            if (!focused && it.isFocused) {
                                before = typed.text
                                behind.clear()
                                stops.back = null
                            }
                            focused = it.isFocused
                            if (!focused) left = null
                        }
                        .onEnterKey { enter(typed.text) }
                        .tabLeaves()
                        .testTag("checklist-text-${line.id}")
                        .semantics {
                            if (typed.text.isEmpty()) contentDescription = itemLabel
                            customActions = more
                        },
                )
                // (One that scrolls within itself: how far it's scrolled isn't known here.)
                val words = laidOut?.takeIf { it.lineCount <= MAX_ROWS }
                fun edit(at: Int) {
                    // (What was selected isn't any more, so its menu goes, as with a tap on the words.)
                    closeMenu(lifting = false)
                    typed = typed.copy(selection = TextRange(at))
                    runCatching { field.focus.requestFocus() }
                    keyboard?.show()
                }
                val nowShown by rememberUpdatedState(shown)
                val onLink by rememberUpdatedState { link: NoteLink, p: Offset ->
                    val bottom = laidOut?.let { it.getLineBottom(it.getLineForVerticalPosition(p.y)) } ?: p.y
                    show(link, IntOffset(p.x.roundToInt(), (bottom + with(density) { pad.toPx() }).roundToInt()))
                }
                /** A tap puts the cursor where it landed (the web's `tapped`), [from] down in the line; a hold is the line's. */
                fun taps(from: () -> Offset) = Modifier.pointerInput(line.id) {
                    detectTapGestures(
                        onLongPress = {},
                        onTap = { at ->
                            val p = at + from() - Offset(0f, pad.toPx())
                            val linked = nowShown
                            val link = linked?.linkAt(laidOut, p)
                            if (link != null) return@detectTapGestures onLink(link, p)
                            val to = laidOut?.takeIf { linked != null || it.lineCount <= MAX_ROWS }?.getOffsetForPosition(p)
                            edit(to?.let { linked?.stored(it) ?: it } ?: typed.text.length)
                        },
                    )
                }
                if (!focused) {
                    // Until it's typed in, the text takes no touches itself: a hold would select a word, not
                    // drag the line.
                    Box(Modifier.matchParentSize().then(taps { Offset.Zero }))
                } else if (words != null && typed.text.isNotEmpty()) {
                    // Typed in, its words do; what's empty beside them is still the line's. (Empty, a hold offers Paste.)
                    BesideWords(words, pad, ::taps, Modifier.matchParentSize())
                }
                menu?.let { of ->
                    NoteLinkMenu(
                        of.tap,
                        onOpen = { links.open(of.tap.link) },
                        onSave = if (notesCore == null) null else { text, href -> rewrite(of, text, href) },
                        onRemove = if (notesCore == null) null else { { rewrite(of, of.tap.text, null) } },
                        onDismiss = {
                            menu = null
                            stops.back = of.key?.takeIf { it < pieces.size }
                        },
                    )
                }
            }
            Box(Modifier.size(width = REMOVE, height = lineRoom())) {
                // @feature:tasks.checklist
                // While it's typed in: the ✕ deletes it, with Undo. What was typed in it goes with it, unsaved.
                if (focused) {
                    Box(
                        Modifier
                            .wrapContentWidth(Alignment.Start, unbounded = true)
                            .size(width = REMOVE + REMOVE_REACH, height = lineRoom())
                            // (It takes no focus from the text: leaving it would write the line first.)
                            .focusProperties { canFocus = false }
                            .then(own.here)
                            .tap {
                                if (gone) return@tap
                                gone = true
                                // (First, while it still has the focus: it goes straight over, and the keyboard stays.)
                                onRemoved?.invoke() ?: focus.clearFocus()
                                onTap(ChecklistTap.Delete(line.id))
                            }
                            .semantics { contentDescription = deleteLabel }
                            .testTag("checklist-remove-${line.id}"),
                        contentAlignment = Alignment.CenterStart,
                    ) { Ico(LucidePaths.X, c.destructive, 18.dp, modifier = Modifier.padding(start = 10.dp)) }
                } else if (shown != null) {
                    // A line that's all link has nothing else to tap beside it.
                    val edit by rememberUpdatedState {
                        typed = typed.copy(selection = TextRange(typed.text.length))
                        runCatching { field.focus.requestFocus() }
                        keyboard?.show()
                    }
                    Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures(onLongPress = {}) { edit() } })
                }
            }
        }
    }
}

/**
 * The links in a line's [text]: the core's of [line] while it still says so, else (just typed, or a new
 * task's) read off the main thread as the title's are ([TitleField]).
 */
@Composable
private fun lineLinks(text: String, line: CheckLine, core: NotesCore?): List<NoteLink> {
    val known = line.links.takeIf { text == line.text }
    var read by remember { mutableStateOf<Pair<String, List<NoteLink>>?>(null) }
    LaunchedEffect(text, known == null, core) {
        read = if (known != null || core == null || text.none { it == '[' || it == ':' || it == '.' }) {
            null
        } else {
            text to withContext(Dispatchers.Default) { NotesModel.parseTitleLinks(core.titleLinks(text)) }
        }
    }
    return known ?: read?.takeIf { it.first == text }?.second ?: emptyList()
}

/** A line's stored [text] shown with its [links] as [chips]: what's where in it. */
private class ShownLinks(text: String, val links: List<NoteLink>, val chips: ChipTransformation) {
    private val drawn = chips.filter(AnnotatedString(text))

    fun linkAt(layout: TextLayoutResult?, at: Offset): NoteLink? = linkAt(layout, at, links, chips::originalChar)

    /** The stored text's offset of the shown one's [at]. */
    fun stored(at: Int): Int = drawn.offsetMapping.transformedToOriginal(at.coerceIn(0, drawn.text.length))

    /** What [link] says, and where it is in [layout]; null while that is still of another text. */
    fun place(link: NoteLink, layout: TextLayoutResult): Pair<String, Rect>? {
        if (layout.layoutInput.text.text != drawn.text.text) return null
        val from = drawn.offsetMapping.originalToTransformed(link.from)
        val to = drawn.offsetMapping.originalToTransformed(link.to)
        return if (to <= from) null else drawn.text.text.substring(from, to) to layout.getPathForRange(from, to).getBounds()
    }
}

/** The menu of a line's link: the link's own part of the text as written, and which one it is if a key opened it. */
private class LineLinkMenu(val tap: LinkTap, val raw: String, val key: Int?)

/** Which of a line's links a keyboard's focus goes back to. */
private class LinkFocus {
    var back by mutableStateOf<Int?>(null)
}

/** [text] with the link written as [raw], the one nearest to [from], rewritten ([NotesCore.replaceTitleLink]); null: there's none any more, or [href] is no address the core takes for a link. */
private fun NotesCore.relink(text: String, raw: String, from: Int, to: String, href: String?): String? =
    NotesModel.parseTitleLinks(titleLinks(text))
        .filter { text.substring(it.from, it.to) == raw }
        .minByOrNull { abs(it.from - from) }
        ?.let { link ->
            replaceTitleLink(text, link.from, link.to, to, href).takeIf { next ->
                href == null || NotesModel.parseTitleLinks(titleLinks(next)).any { it.from == link.from }
            }
        }

/** A line's links for TalkBack and a keyboard, each on its own, over its words: [open] with the place below it. A finger's tap is the line's ([ShownLinks.linkAt]). */
@Composable
private fun LinkStops(shown: ShownLinks, layout: TextLayoutResult, pad: Dp, focus: LinkFocus, open: (NoteLink, IntOffset, key: Boolean) -> Unit) {
    val density = LocalDensity.current
    val back = remember { FocusRequester() }
    LaunchedEffect(focus.back, shown, layout) {
        val link = shown.links.getOrNull(focus.back ?: return@LaunchedEffect) ?: return@LaunchedEffect
        // (Changed just now, its words aren't laid out yet: it has no place to take the focus.)
        if (shown.place(link, layout) == null) return@LaunchedEffect
        runCatching { back.requestFocus() }
        focus.back = null
    }
    for ((i, link) in shown.links.withIndex()) {
        val (says, at) = remember(shown, layout, link) { shown.place(link, layout) } ?: continue
        val name = link.text?.takeIf { link.task == null || !link.bare } ?: says.trim().trimStart('▢', '☑').trim()
        val source = remember { MutableInteractionSource() }
        with(density) {
            val below = IntOffset(at.left.roundToInt(), (pad.toPx() + at.bottom).roundToInt())
            Box(
                Modifier
                    .zIndex(1f)
                    .absolutePadding(left = at.left.coerceAtLeast(0f).toDp(), top = pad + at.top.coerceAtLeast(0f).toDp())
                    .size(at.width.toDp(), at.height.toDp())
                    .then(if (i == focus.back) Modifier.focusRequester(back) else Modifier)
                    .onEnterKey { open(link, below, true) }
                    .indication(source, FocusRing)
                    .focusable(interactionSource = source)
                    .semantics {
                        role = Role.Button
                        contentDescription = name
                        onClick { open(link, below, false); true }
                    }
                    .testTag("checklist-link"),
            )
        }
    }
}

/** The empty space after each row of a line's [words]: [taps] on it, told where it starts. */
@Composable
private fun BesideWords(words: TextLayoutResult, pad: Dp, taps: (() -> Offset) -> Modifier, modifier: Modifier) {
    val density = LocalDensity.current
    Box(modifier) {
        for (row in 0 until words.lineCount) {
            val (from, top, height) = with(density) {
                val padding = pad.toPx()
                val top = if (row == 0) 0f else padding + words.getLineTop(row)
                val bottom = words.getLineBottom(row) + if (row == words.lineCount - 1) 2 * padding else padding
                Triple((words.getLineRight(row) + WORD_REACH.toPx()).coerceAtMost(words.size.width.toFloat()), top, bottom - top)
            }
            val at by rememberUpdatedState(Offset(from, top))
            with(density) {
                Box(Modifier.absolutePadding(left = from.toDp(), top = top.toDp()).fillMaxWidth().height(height.toDp()).then(taps { at }))
            }
        }
    }
}

/** How far past a row's last letter a finger still means the letter. */
private val WORD_REACH = 8.dp

/** How long after the store's answer a line whose ✕ was tapped may still show: the core's new card comes right behind it. */
private const val GONE_MS = 300L
