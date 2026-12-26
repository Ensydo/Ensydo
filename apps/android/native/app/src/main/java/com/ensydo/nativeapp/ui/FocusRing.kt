package com.ensydo.nativeapp.ui

import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.node.invalidateDraw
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

private class RingNode(private val source: InteractionSource) : Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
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
        val r = minOf(8.dp.toPx(), size.minDimension / 2)
        drawRoundRect(currentValueOf(LocalColors).foreground, Offset(w / 2, w / 2), Size(size.width - w, size.height - w), CornerRadius(r), style = Stroke(w))
    }
}
