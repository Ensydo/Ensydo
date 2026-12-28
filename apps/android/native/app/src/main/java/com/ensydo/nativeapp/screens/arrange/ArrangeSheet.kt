package com.ensydo.nativeapp.screens.arrange

import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.ui.AreaMark
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.arrangeMove
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.HeldSheet
import com.ensydo.nativeapp.ui.joinedShape
import com.ensydo.nativeapp.ui.lucide.GripVertical
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.Users
import com.ensydo.nativeapp.ui.PICK_GAP
import com.ensydo.nativeapp.ui.SheetHead
import kotlinx.coroutines.delay

/** Once the drop is written, how long its order waits for the core's model to show it. */
private const val SETTLE_MS = 1500L

/**
 * Phones' Arrange (Browse, beside New; the web's ArrangeSheet): the areas with their lists, each
 * dragged by its grip: a list among its area's lists, into another area or onto an area's heading
 * (where its reach lets it go); an area among the user's own. "Personal" before it's made, "Shared
 * with you" and others' areas stay where they are. A drop sends [onMove]; Done closes it.
 */
// @feature:views.phone-arrange @feature:lists.reorder
@Composable
internal fun ArrangeBody(browse: BrowseModel, onMove: (ArrangeMove) -> Unit, onDone: () -> Unit) {
    val c = LocalColors.current
    val drag = remember { ArrangeDrag() }
    val groups = browse.areas
    // Each row's span as laid out (not as dragged), by row key.
    val spans = remember { mutableStateMapOf<String, Span>() }
    var finger by remember { mutableFloatStateOf(0f) }
    var grab by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(groups) { drag.settle(groups) }
    // A drop the core didn't take (or took otherwise) shows the lists as they are, a moment after it's written.
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(drag.lists, drag.areas, drag.dragging) {
        if (drag.dragging != null || (drag.lists == null && drag.areas == null)) return@LaunchedEffect
        written()
        delay(SETTLE_MS)
        drag.settle(groups, force = true)
    }
    val scroll = rememberScrollState()
    var view by remember { mutableStateOf<Span?>(null) }
    // Held near the scroller's top or bottom edge, a drag scrolls it (as dnd-kit does on the web).
    val edge = with(LocalDensity.current) { 48.dp.toPx() }
    LaunchedEffect(drag.dragging) {
        if (drag.dragging == null) return@LaunchedEffect
        while (true) {
            withFrameNanos { }
            val v = view ?: continue
            val by = when {
                finger < v.top + edge -> -(v.top + edge - finger) / 4f
                finger > v.bottom - edge -> (finger - (v.bottom - edge)) / 4f
                else -> 0f
            }
            if (by != 0f && scroll.dispatchRawDelta(by) != 0f) drag.move(finger, groups, spans)
        }
    }

    Column(Modifier.fillMaxWidth().navigationBarsPadding().testTag("arrange-sheet")) {
        SheetHead(stringResource(R.string.arrange_title), end = {
            TextButton(onClick = onDone, modifier = Modifier.testTag("arrange-done")) {
                Txt(stringResource(R.string.action_done), Type.rowMedium, c.primaryText)
            }
        })
        Column(
            Modifier
                .fillMaxWidth()
                .onGloballyPositioned { val y = it.positionInRoot().y; view = Span(y, y + it.size.height) }
                .verticalScroll(scroll)
                .padding(start = 12.dp, end = 12.dp, bottom = 16.dp)) {
            // One flat run of rows, so a list dragged into another area keeps its gesture.
            for ((at, shown) in drag.shown(groups).withIndex()) {
                val (g, lists) = shown
                // An area with its lists is one group: its heading first, where there are headings.
                val head = if (browse.headings) 1 else 0
                val rows = lists.size + head
                val lifted = drag.dragging == "h:${g.key}"
                // The key outside the `if`, so a heading keeps its gesture when areas reorder.
                key("h:${g.key}") {
                    if (browse.headings) {
                        Row(
                            Modifier
                                .rowSpan("h:${g.key}", spans)
                                .lift(lifted) { finger - grab - (spans["h:${g.key}"]?.top ?: 0f) }
                                .surface(at, 0, rows, lifted)
                                .testTag("arrange-area-${g.key}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Spacer(Modifier.width(14.dp))
                            // An area's own mark, as in Browse (3KkysFsI); "Shared with you" and "Personal" have none.
                            val icon = g.icon
                            when {
                                icon == null -> Ico(if (g.shared) LucidePaths.Users else LucidePaths.Layers, c.mutedForeground, 20.dp)
                                g.legacy -> ListMark(false, g.color, icon)
                                else -> AreaMark(g.color, icon)
                            }
                            Spacer(Modifier.width(10.dp))
                            val name = g.name?.ifEmpty { stringResource(R.string.untitled) }
                                ?: stringResource(if (g.shared) R.string.area_shared_with_you else R.string.area_default)
                            Txt(name, Type.rowSemibold, c.foreground, Modifier.weight(1f).semantics { heading() })
                            if (g.movable != null && g.id != null) {
                                Grip(
                                    name,
                                    "arrange-area-grip-${g.key}",
                                    onStart = { y, top ->
                                        finger = y
                                        grab = y - top
                                        drag.startArea(g.key, groups)
                                    },
                                    onMove = { y ->
                                        finger = y
                                        drag.move(y, groups, spans)
                                    },
                                    onEnd = { drag.end(groups)?.let(onMove) },
                                    onCancel = drag::cancel,
                                    top = { spans["h:${g.key}"]?.top ?: 0f },
                                    step = { up -> arrangeStep("h:${g.key}", up, groups) },
                                    onStep = onMove,
                                )
                            }
                        }
                    }
                }
                for ((i, list) in lists.withIndex()) {
                    key("l:${list.id}") {
                        val me = drag.dragging == "l:${list.id}"
                        ListRow(
                            list,
                            browse.headings,
                            Modifier
                                .rowSpan("l:${list.id}", spans)
                                .lift(me || lifted) {
                                    if (me) finger - grab - (spans["l:${list.id}"]?.top ?: 0f) else finger - grab - (spans["h:${g.key}"]?.top ?: 0f)
                                }
                                .surface(at, i + head, rows, me || lifted),
                            onStart = { y, top ->
                                finger = y
                                grab = y - top
                                drag.startList(list.id, groups)
                            },
                            onMove = { y ->
                                finger = y
                                drag.move(y, groups, spans)
                            },
                            onEnd = { drag.end(groups)?.let(onMove) },
                            onCancel = drag::cancel,
                            top = { spans["l:${list.id}"]?.top ?: 0f },
                            step = { up -> arrangeStep("l:${list.id}", up, groups) },
                            onStep = onMove,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ListRow(
    list: BrowsePlace,
    indent: Boolean,
    modifier: Modifier,
    onStart: (y: Float, top: Float) -> Unit,
    onMove: (Float) -> Unit,
    onEnd: () -> Unit,
    onCancel: () -> Unit,
    top: () -> Float,
    step: (up: Boolean) -> ArrangeMove?,
    onStep: (ArrangeMove) -> Unit,
) {
    val c = LocalColors.current
    val name = list.name.ifEmpty { stringResource(R.string.untitled) }
    Row(
        modifier.testTag("arrange-list-${list.id}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(if (indent) 26.dp else 14.dp))
        ListMark(false, list.color, list.icon)
        Spacer(Modifier.width(10.dp))
        Txt(name, Type.row, c.foreground, Modifier.weight(1f))
        Grip(name, "arrange-grip-${list.id}", onStart, onMove, onEnd, onCancel, top, step, onStep)
    }
}

/**
 * A row's grip: only it drags (the rest scrolls the sheet); the finger's y in the root goes to
 * [onStart] (with the row's top, [top]) and [onMove].
 */
@Composable
private fun Grip(
    name: String,
    tag: String,
    onStart: (y: Float, top: Float) -> Unit,
    onMove: (Float) -> Unit,
    onEnd: () -> Unit,
    onCancel: () -> Unit,
    top: () -> Float,
    step: (up: Boolean) -> ArrangeMove?,
    onStep: (ArrangeMove) -> Unit,
) {
    val c = LocalColors.current
    val label = stringResource(R.string.arrange_move, name)
    val upLabel = stringResource(R.string.section_move_up)
    val downLabel = stringResource(R.string.section_move_down)
    val at = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val source = remember { MutableInteractionSource() }
    // The gesture outlives recompositions: it calls the latest callbacks.
    val start by rememberUpdatedState(onStart)
    val moved by rememberUpdatedState(onMove)
    val end by rememberUpdatedState(onEnd)
    val cancel by rememberUpdatedState(onCancel)
    val topNow by rememberUpdatedState(top)
    Box(
        Modifier
            .size(44.dp)
            .onGloballyPositioned { at[0] = it }
            // A keyboard moves it a step with the arrows.
            .onKeyEvent { e ->
                val up = when (e.key) {
                    Key.DirectionUp -> true
                    Key.DirectionDown -> false
                    else -> return@onKeyEvent false
                }
                val move = step(up) ?: return@onKeyEvent false
                if (e.type == KeyEventType.KeyDown) onStep(move)
                true
            }
            .indication(source, FocusRing)
            .focusable(interactionSource = source)
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragStart = { p -> at[0]?.let { start(it.positionInRoot().y + p.y, topNow()) } },
                    onDrag = { change, _ ->
                        change.consume()
                        at[0]?.let { moved(it.positionInRoot().y + change.position.y) }
                    },
                    onDragEnd = { end() },
                    onDragCancel = { cancel() },
                )
            }
            .semantics {
                contentDescription = label
                // TalkBack can't drag: a step each way from its actions menu.
                customActions = listOf(true to upLabel, false to downLabel).mapNotNull { (up, words) ->
                    step(up)?.let { move ->
                        CustomAccessibilityAction(words) {
                            onStep(move)
                            true
                        }
                    }
                }
            }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Ico(LucidePaths.GripVertical, c.mutedForeground, 20.dp)
    }
}

/** Records the row's span as laid out (before any lift moves it). */
private fun Modifier.rowSpan(key: String, spans: MutableMap<String, Span>): Modifier = onGloballyPositioned {
    val y = it.positionInRoot().y
    val span = Span(y, y + it.size.height)
    if (spans[key] != span) spans[key] = span
}

/** A dragged row: drawn under the finger ([dy], read while drawing), over the others. */
private fun Modifier.lift(on: Boolean, dy: () -> Float): Modifier = if (on) zIndex(1f).graphicsLayer { translationY = dy() } else this

/** Row [row] of a group's [rows], the [group]th: its place under the one before and its surface, another tone while it's [lifted]. */
@Composable
private fun Modifier.surface(group: Int, row: Int, rows: Int, lifted: Boolean): Modifier {
    val c = LocalColors.current
    val gap = if (row > 0) PICK_GAP else if (group > 0) 10.dp else 0.dp
    return fillMaxWidth().padding(top = gap).background(if (lifted) c.accent.compositeOver(c.item) else c.item, joinedShape(row, rows)).height(52.dp)
}

/** Arrange in the app's sheet, while [visible] and Browse's model is there; a drop goes to the core. */
@Composable
internal fun ArrangeSheet(visible: Boolean, browse: BrowseModel?, vm: AppViewModel, onDismiss: () -> Unit) {
    HeldSheet(browse.takeIf { visible }, onDismiss) { shown ->
        ArrangeBody(shown, { m ->
            when (m) {
                is ArrangeMove.List -> arrangeMove(shown, m.id, m.area, m.to)?.let { vm.moveToArea(it) }
                is ArrangeMove.Area -> vm.moveArea(m.id, m.to)
            }
        }, onDismiss)
    }
}
