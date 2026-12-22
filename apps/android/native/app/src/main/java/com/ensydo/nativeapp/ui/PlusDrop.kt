package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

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
