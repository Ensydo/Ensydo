package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.PartHead
import kotlinx.coroutines.flow.collectLatest

/** Where + let go in a list adds its task (the core's add `Place`). */
@Immutable
sealed interface PlusSpot {
    /** Right above or below a row (`Place.beside`). */
    data class Next(val beside: Beside) : PlusSpot

    /** At the end of section [id] (its heading, folded or empty too). */
    data class Section(val id: String) : PlusSpot

    /** At the end of the list's Pinned, added pinned (`Place.pinned`). */
    data object Pinned : PlusSpot

    /** An empty list: at its end. */
    data object End : PlusSpot
}

/**
 * + dragged into a list (the web's phone `add.drag`): the task it would add goes to [spot]. Beside
 * a row, its line is at [lineY], from [left] to [right] (px in the root); onto a heading or an
 * empty list, [box] is lit.
 */
@Immutable
data class PlusDrop(val spot: PlusSpot, val lineY: Float, val left: Float, val right: Float, val box: Rect? = null) {
    val beside: Beside? get() = (spot as? PlusSpot.Next)?.beside
}

/**
 * Where + let go at [at] (the root's px) adds a task, among the rows on screen ([rows], each
 * task's bounds in the root) and the headings and empty lists ([heads]): onto a heading, in its
 * group; by a row, above it when the finger is in its top half, else below it; between them, the
 * nearest. Null: nothing on screen takes it.
 */
fun plusDropAt(rows: Map<String, Rect>, at: Offset, heads: Map<PlusSpot, Rect> = emptyMap()): PlusDrop? {
    fun far(r: Rect) = when {
        at.y < r.top -> r.top - at.y
        at.y > r.bottom -> at.y - r.bottom
        else -> 0f
    }
    val head = heads.entries.minByOrNull { far(it.value) }
    val row = rows.entries.minByOrNull { far(it.value) }
    if (head != null && (row == null || far(head.value) <= far(row.value))) {
        val r = head.value
        return PlusDrop(head.key, r.bottom, r.left, r.right, r)
    }
    val (id, r) = row?.toPair() ?: return null
    val before = at.y < r.center.y
    return PlusDrop(PlusSpot.Next(Beside(id, before)), if (before) r.top else r.bottom, r.left, r.right)
}

/** The new task's card + let go on [spot] opens. */
internal fun cardAt(spot: PlusSpot): CardRequest = when (spot) {
    is PlusSpot.Next -> CardRequest(null, CardOrigin.None, beside = spot.beside)
    is PlusSpot.Section -> CardRequest(null, CardOrigin.None, section = spot.id)
    PlusSpot.Pinned -> CardRequest(null, CardOrigin.None, pinned = true)
    PlusSpot.End -> CardRequest(null, CardOrigin.None)
}

/** + can be dragged into the rows of [route] (a list's); let go there, a new task's card opens at the spot. */
internal fun Chrome.plusDropsOn(route: Route) {
    plusDrops = route == Route.Inbox || route is Route.List
    onPlusDrop = { spot ->
        barCard = null
        cardTaskId = null
        card = cardAt(spot)
    }
}

/**
 * + dragged by [ch] (in +'s [plus] coordinates, pressed at [down]): + follows the finger; while
 * the finger is above +'s place, the spot nearest it ([Chrome.plusBounds], [Chrome.plusHeads]);
 * below, none.
 */
internal fun Chrome.plusMoved(ch: PointerInputChange, plus: LayoutCoordinates?, down: Offset) {
    ch.consume()
    plusFollow = ch.position - down
    val root = plus?.localToRoot(ch.position) ?: ch.position
    val top = plus?.boundsInRoot()?.top ?: 0f
    plusDrop = if (root.y < top) plusDropAt(plusBounds, root, plusHeads) else null
}

/** + let go: after a drag ([moved]) over a spot, its card opens there; true when it did. */
internal fun Chrome.plusLetGo(moved: Boolean): Boolean {
    val drop = plusDrop
    plusEnd()
    if (!moved || drop == null) return false
    onPlusDrop(drop.spot)
    return true
}

/** + let go or the gesture ended: no spot, and + goes back to its place. */
internal fun Chrome.plusEnd() {
    plusDrop = null
    plusFollow = Offset.Zero
}

/** + under the finger while it's dragged ([Chrome.plusFollow]); let go, it glides back. */
// @feature:tasks.add-drag-plus
@Composable
internal fun Modifier.plusFollows(ui: Chrome): Modifier {
    // Followed and read outside composition: a drag frame moves + without recomposing it.
    val at = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    val back = LocalMotion.current.tween<Offset>(EnsydoTokens.duration.move, easing = Ease.Out)
    LaunchedEffect(ui, back) {
        snapshotFlow { ui.plusFollow }.collectLatest { to -> if (to != Offset.Zero) at.snapTo(to) else at.animateTo(Offset.Zero, back) }
    }
    return graphicsLayer {
        val o = at.value
        translationX = o.x
        translationY = o.y
    }
}

/** This heading or empty list takes + dragged onto it ([spot]; null: not one that does). */
// @feature:tasks.add-drag-plus
@Composable
internal fun Modifier.plusTarget(ui: Chrome, spot: PlusSpot?): Modifier {
    spot ?: return this
    DisposableEffect(ui, spot) { onDispose { ui.plusHeads.remove(spot) } }
    return onGloballyPositioned { ui.plusHeads[spot] = it.boundsInRoot() }
}

/** Where + dragged into the list would add its task, while it's dragged there: a line, or the heading lit. */
// @feature:tasks.add-drag-plus
@Composable
fun PlusDropLine(drop: PlusDrop?) {
    drop ?: return
    val c = LocalColors.current
    Canvas(Modifier.fillMaxSize().testTag("plus-drop")) {
        val w = 2.dp.toPx()
        val box = drop.box
        if (box != null) {
            val r = 10.dp.toPx()
            drawRoundRect(c.primary, box.topLeft, box.size, CornerRadius(r), style = Stroke(w))
            return@Canvas
        }
        val r = 4.dp.toPx()
        val x0 = drop.left + 12.dp.toPx()
        drawCircle(c.primary, r, Offset(x0, drop.lineY))
        drawLine(c.primary, Offset(x0, drop.lineY), Offset(drop.right - 12.dp.toPx(), drop.lineY), w)
    }
}

/**
 * The spot a list's heading is, for + dragged onto it: Pinned's; a section's end where the core
 * says its heading takes + (it shows no rows) or it's [folded] (a section with rows shown takes +
 * beside them: added at its end, the task could land far below the heading); no other group's.
 */
internal fun plusSpotOf(head: PartHead?, folded: Boolean = false): PlusSpot? = when (head) {
    is PartHead.Section -> PlusSpot.Section(head.id).takeIf { head.plus || folded }
    PartHead.Pinned -> PlusSpot.Pinned
    else -> null
}
