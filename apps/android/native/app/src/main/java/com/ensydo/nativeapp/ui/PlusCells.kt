package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.util.lerp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Repeat
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/*
 * + dragged among routines: a new routine there. Below each other they part as tasks do
 * ([PlusRoom]); side by side (Today's circles, cards in a grid) the ones from the spot on move over
 * by one, each by itself, and the new one's place is the cell that leaves free.
 */

/** A spot among routines side by side: the cell a new one takes there ([rect], the root's px, as laid out). [round]: a circle of that width at its top. */
@Immutable
internal data class PlusCell(val rect: Rect, val round: Dp? = null) {
    /** The new one's face in [rect]. */
    fun face(r: Rect, px: Float): Rect = round?.let { val d = it.value * px; Rect(Offset(r.center.x - d / 2f, r.top), Size(d, d)) } ?: r
}

/** The spot whose cell is nearest [p]: the row of cells nearest across the page, and the cell nearest in it. Null where another spot, [other] px up or down, is nearer. */
internal fun plusCellAt(cells: Map<PlusSpot.Routine, PlusCell>, p: Offset, other: Float, top: Float, bottom: Float): PlusSpot? {
    fun off(r: Rect) = max(0f, max(r.top - p.y, p.y - r.bottom))
    val seen = cells.filterValues { it.rect.bottom > top && it.rect.top < bottom }
    val near = seen.minOfOrNull { off(it.value.rect) } ?: return null
    if (near > 0f && other <= near) return null
    return seen.filterValues { off(it.rect) < near + 1f }.minByOrNull { abs(it.value.rect.center.x - p.x) }?.key
}

/** The routine's row or card [id] is on screen: a new one saved here gets its place by it ([PlusPlace.came]), and shows once it has it. */
@Composable
private fun Modifier.plusLands(ui: Chrome, id: String): Modifier {
    DisposableEffect(ui, id) { onDispose { ui.rowBounds.remove(id) } }
    return onGloballyPositioned {
        val r = Rect(it.positionInRoot(), it.size.toSize())
        val moved = ui.rowBounds.put(id, r) != r
        ui.landings.forEach { p -> p.came(id, r) }
        if (moved) ui.plus.rowMoved()
    }.graphicsLayer { alpha = if (ui.landings.any { it.hides(id) }) 0f else 1f }
}

/** Routine [id] among ones below each other: + dragged there makes a new one above it ([before]) or below it ([after]); null: not there. */
// @feature:tasks.add-drag-plus
@Composable
internal fun Modifier.plusRoutine(ui: Chrome?, id: String, before: PlusSpot?, after: PlusSpot?): Modifier {
    ui ?: return this
    return plusTarget(ui, before, above = true).plusTarget(ui, after).plusLands(ui, id)
}

/** The same side by side, [pitch] apart: a new one takes this cell ([before]), or the next ([after]), and this one moves over for one before it. [id] null: not a routine, a cell that only moves over. */
// @feature:tasks.add-drag-plus
@Composable
internal fun Modifier.plusCell(ui: Chrome?, id: String?, before: PlusSpot.Routine?, after: PlusSpot.Routine?, pitch: Dp, round: Dp? = null): Modifier {
    ui ?: return this
    val at = remember { arrayOf(Rect.Zero) }
    val next = with(LocalDensity.current) { pitch.toPx() }
    if (before != null) DisposableEffect(ui, before) { onDispose { ui.plusCells.remove(before) } }
    if (after != null) DisposableEffect(ui, after) { onDispose { ui.plusCells.remove(after) } }
    return onGloballyPositioned {
        val r = Rect(it.positionInRoot(), it.size.toSize())
        val moved = at[0] != r
        at[0] = r
        if (before != null) ui.plusCells[before] = PlusCell(r, round)
        if (after != null) ui.plusCells[after] = PlusCell(r.translate(next, 0f), round)
        if (moved) ui.plus.rowMoved()
    }
        .then(if (id != null) Modifier.plusLands(ui, id) else Modifier)
        .graphicsLayer {
            val room = ui.plusRoom
            translationX = room?.aside(ui, at[0], next) ?: 0f
            // (The + New the new one takes the place of.)
            if (before != null && before.at == null) alpha = 1f - (room?.shareOf(before) ?: 0f)
        }
}

/** What a new routine shows in its place: a row, or a card's top. */
@Composable
internal fun RoutineFace(modifier: Modifier) {
    val c = LocalColors.current
    Row(modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(30.dp)) { Ico(LucidePaths.Repeat, c.mutedForeground, 18.dp) }
        Txt(stringResource(R.string.habit_new), Type.rowTitle, c.foreground, maxLines = 2)
    }
}

/** The same as a circle, its name under it as the others'. */
@Composable
private fun RoundFace(modifier: Modifier) {
    val c = LocalColors.current
    Box(modifier, contentAlignment = Alignment.Center) {
        Ico(LucidePaths.Repeat, c.foreground, 20.dp)
        Txt(
            stringResource(R.string.routine_circle_new),
            Type.xs,
            c.mutedForeground,
            Modifier.layout { m, k ->
                val p = m.measure(Constraints())
                layout(k.maxWidth, k.maxHeight) { p.place((k.maxWidth - p.width) / 2, k.maxHeight + 4.dp.roundToPx()) }
            },
        )
    }
}

/** The outlines of a new routine among ones side by side, in the cells they left free for it. */
// @feature:tasks.add-drag-plus
@Composable
internal fun CellGhosts(ui: Chrome, room: PlusRoom) {
    val spots by remember(ui, room) { derivedStateOf { room.cells(ui) } }
    val c = LocalColors.current
    for (spot in spots) key(spot) {
        // (A scroll may take its cell off the screen as its gap closes.)
        val last = remember { arrayOfNulls<PlusCell>(1) }
        val round = ui.plusCells[spot]?.round
        val shape = if (round != null) CircleShape else RoundedCornerShape(EnsydoTokens.radius.row)
        Box(
            Modifier
                .drawnAt(room) {
                    ui.plus.moves
                    (ui.plusCells[spot] ?: last[0])?.also { last[0] = it }?.let { it.face(it.rect, ui.plus.px) }
                }
                .graphicsLayer { alpha = room.shareOf(spot) }
                .background(c.plusLit, shape)
                .testTag("plus-cell"),
        ) { if (round != null) RoundFace(Modifier.fillMaxSize()) else RoutineFace(Modifier.fillMaxSize()) }
    }
}

/** As large as [at] says (the root's px), there on the page's list. */
private fun Modifier.drawnAt(room: PlusRoom, at: () -> Rect?) = layout { measurable, cons ->
    val r = at()?.translate(-room.left, -room.top)
    val p = measurable.measure(Constraints.fixed((r?.width ?: 0f).roundToInt(), (r?.height ?: 0f).roundToInt()))
    layout(cons.maxWidth, 0) { if (r != null) p.place(r.left.roundToInt(), r.top.roundToInt()) }
}

/**
 * The place a new routine's editor stands for ([PlusPlace.routine]): the + turns into its row, card
 * or circle in the gap, and stays there under the sheet; closed without a routine, it turns back
 * into the + on its way to the corner. Saved, the routine's own takes over.
 */
// @feature:tasks.add-drag-plus
@Composable
internal fun RoutinePlace(ui: Chrome, room: PlusRoom, place: PlusPlace) {
    val c = LocalColors.current
    val lit = c.plusLit.compositeOver(c.background)
    val turn = remember { Animatable(0f) }
    val spec = LocalMotion.current.tween<Float>(EnsydoTokens.duration.move, easing = Ease.Out)
    // (Where it was as the sheet closed: its gap closes behind it.)
    val held = remember { arrayOfNulls<Rect>(1) }
    DisposableEffect(place) {
        place.drawn = true
        onDispose {
            place.drawn = false
            if (place.homing) place.gone()
        }
    }
    LaunchedEffect(place, place.homing) {
        if (place.homing) {
            turn.animateTo(0f, spec)
            place.gone()
        } else {
            turn.animateTo(1f, spec)
        }
    }
    Box(
        Modifier
            .drawnAt(room) {
                val px = ui.plus.px
                val to = if (place.homing) held[0] else place.rect()?.let { r -> place.cell?.face(r, px) ?: r }?.also { held[0] = it }
                val plus = if (place.homing) place.home else place.from
                to?.let { lerpRect(plus, it, turn.value) } ?: plus.takeIf { place.homing }
            }
            .graphicsLayer { alpha = (1f - place.given) * if (place.homing || place.row() != null) 1f else if (place.open) 1f else closing(room.shareAt(place)) }
            .drawBehind {
                val t = turn.value
                val r = lerp(size.minDimension / 2f, if (place.cell?.round != null) size.minDimension / 2f else EnsydoTokens.radius.row.toPx(), t)
                drawRoundRect(lerp(c.primary, lit, t), cornerRadius = CornerRadius(r))
            }
            // (Nothing for TalkBack: the sheet over it says it, then the routine's own row.)
            .clearAndSetSemantics { testTag = "plus-place" },
    ) {
        val face = Modifier.fillMaxSize().graphicsLayer { alpha = turn.value }
        if (place.cell?.round != null) RoundFace(face) else RoutineFace(face)
        Ico(LucidePaths.Plus, c.onPrimary, 30.dp, stroke = 2.5f, modifier = Modifier.align(Alignment.Center).graphicsLayer { alpha = 1f - turn.value })
    }
}
