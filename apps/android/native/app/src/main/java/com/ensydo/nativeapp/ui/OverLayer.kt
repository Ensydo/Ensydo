package com.ensydo.nativeapp.ui

import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.node.LayoutModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidatePlacement
import androidx.compose.ui.unit.Constraints

/**
 * `graphicsLayer` for a layer that lies over other things and is larger than what it draws (the bar's,
 * as large as the screen; the card's stuck title, cut further in). `graphicsLayer` (so `alpha` and
 * `clip` too), `background` and `border` make a node of the accessibility tree out of what they're
 * on, and TalkBack's finger stops at the topmost one under it: it finds nothing of what's below.
 * This one only draws.
 */
fun Modifier.overLayer(block: GraphicsLayerScope.() -> Unit): Modifier = this then OverLayerElement(block)

private data class OverLayerElement(val block: GraphicsLayerScope.() -> Unit) : ModifierNodeElement<OverLayerNode>() {
    override fun create() = OverLayerNode(block)

    override fun update(node: OverLayerNode) {
        node.block = block
        // (Not measured again: only what the layer does has changed.)
        node.invalidatePlacement()
    }
}

private class OverLayerNode(var block: GraphicsLayerScope.() -> Unit) : Modifier.Node(), LayoutModifierNode {
    override val shouldAutoInvalidate get() = false

    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult {
        val placeable = measurable.measure(constraints)
        return layout(placeable.width, placeable.height) { placeable.placeWithLayer(0, 0, layerBlock = block) }
    }
}
