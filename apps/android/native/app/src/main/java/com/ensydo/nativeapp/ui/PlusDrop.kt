package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.nav.Route

/**
 * + dragged into a list (the web's phone `add.drag`): the task it would add goes right above or
 * below a row ([beside], the core's add `Place.beside`); its line is at [lineY], from [left] to
 * [right] (px in the root).
 */
@Immutable
data class PlusDrop(val beside: Beside, val lineY: Float, val left: Float, val right: Float)

/**
 * Where + let go at [at] (the root's px) adds a task among the rows on screen ([rows], each task's
 * bounds in the root): above the row under the finger when it's in its top half, else below it;
 * between rows, beside the nearest. Null: no rows.
 */
fun plusDropAt(rows: Map<String, Rect>, at: Offset): PlusDrop? {
    val (id, r) = rows.entries.minByOrNull { (_, r) ->
        when {
            at.y < r.top -> r.top - at.y
            at.y > r.bottom -> at.y - r.bottom
            else -> 0f
        }
    }?.toPair() ?: return null
    val before = at.y < r.center.y
    return PlusDrop(Beside(id, before), if (before) r.top else r.bottom, r.left, r.right)
}

/** + can be dragged into the rows of [route] (a list's); let go there, a new task's card opens at the spot. */
internal fun Chrome.plusDropsOn(route: Route) {
    plusDrops = route == Route.Inbox || route is Route.List
    onPlusDrop = { beside ->
        barCard = null
        cardTaskId = null
        card = CardRequest(null, CardOrigin.None, beside = beside)
    }
}

/**
 * + dragged by [ch] (in +'s [plus] coordinates): while the finger is above +, the spot nearest
 * it among the rows that take a drop ([Chrome.plusBounds]); below, none.
 */
internal fun Chrome.plusMoved(ch: PointerInputChange, plus: LayoutCoordinates?) {
    ch.consume()
    val root = plus?.localToRoot(ch.position) ?: ch.position
    val top = plus?.boundsInRoot()?.top ?: 0f
    plusDrop = if (root.y < top) plusDropAt(plusBounds, root) else null
}

/** + let go: after a drag ([moved]) over a spot, its card opens there; true when it did. */
internal fun Chrome.plusLetGo(moved: Boolean): Boolean {
    val drop = plusDrop
    plusDrop = null
    if (!moved || drop == null) return false
    onPlusDrop(drop.beside)
    return true
}

/** The line where + dragged into the list would add its task, while it's dragged there. */
// @feature:tasks.add-drag-plus
@Composable
fun PlusDropLine(drop: PlusDrop?) {
    drop ?: return
    val c = LocalColors.current
    Canvas(Modifier.fillMaxSize().testTag("plus-drop")) {
        val w = 2.dp.toPx()
        val r = 4.dp.toPx()
        val x0 = drop.left + 12.dp.toPx()
        drawCircle(c.primary, r, Offset(x0, drop.lineY))
        drawLine(c.primary, Offset(x0, drop.lineY), Offset(drop.right - 12.dp.toPx(), drop.lineY), w)
    }
}
