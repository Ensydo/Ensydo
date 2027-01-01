package com.ensydo.nativeapp.ui

import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/**
 * What a tap without a ripple shows: nothing to a finger or a mouse, and a focus ring while
 * a hardware keyboard has it in focus (clickables take no focus from touch). Inside its bounds, so
 * nothing clips it.
 */
object FocusRing : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = RingNode(interactionSource)

    override fun hashCode() = -1

    override fun equals(other: Any?) = other === this
}

/** [FocusRing] for a tap clipped to [shape]: along that shape's edge, where the other would lose its corners or sides. */
internal data class ShapeRing(private val shape: Shape) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = RingNode(interactionSource, shape)
}

/** [FocusRing] for a tap much wider than what it shows: [width] wide, in its middle. */
internal data class MiddleRing(private val width: Dp) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = RingNode(interactionSource, width = width)
}

private class RingNode(private val source: InteractionSource, private val shape: Shape? = null, private val width: Dp? = null) : Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    private var focused = false

    override fun onAttach() {
        coroutineScope.launch {
            var held = 0
            source.interactions.collect {
                when (it) {
                    is FocusInteraction.Focus -> held++
                    is FocusInteraction.Unfocus -> held--
                }
                if (focused != held > 0) {
                    focused = held > 0
                    invalidateDraw()
                }
            }
        }
    }

    override fun ContentDrawScope.draw() {
        drawContent()
        if (!focused) return
        val w = 2.dp.toPx()
        if (shape != null) {
            // (Its outer half is clipped away with what's outside the shape.)
            return drawOutline(shape.createOutline(size, layoutDirection, this), currentValueOf(LocalColors).foreground, style = Stroke(w * 2))
        }
        val r = minOf(8.dp.toPx(), size.minDimension / 2)
        val wide = width?.toPx()?.coerceAtMost(size.width) ?: size.width
        drawRoundRect(currentValueOf(LocalColors).foreground, Offset((size.width - wide + w) / 2, w / 2), Size(wide - w, size.height - w), CornerRadius(r), style = Stroke(w))
    }
}
