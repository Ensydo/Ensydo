package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.LayoutAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.node.requireDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import kotlin.math.max
import kotlin.math.round

/**
 * What a page is drawn on, without what's on it: its own colour ([Tells]) and its header's, down to where that ends
 * ([tellsGround]). Two pages that are aside under the back gesture have it beside them too, up to the screen's edge,
 * and one that fades in does so over it (7TLYPFDU).
 */
@Stable
internal class PageGrounds {
    internal var place: LayoutCoordinates? = null
    internal val colors = mutableStateListOf<Color>()
    internal val headers = mutableStateListOf<HeaderPart>()

    /** The page is [color] all over. */
    @Composable
    fun Tells(color: Color) = DisposableEffect(this, color) {
        colors += color
        onDispose { colors -= color }
    }

    /** From [from] to [to] (px, of the page): the header's ground, and the page's own ([usual], unless it says another) below it. */
    fun DrawScope.drawGrounds(usual: Color, from: Float, to: Float, alpha: Float = 1f) {
        val page = place?.takeIf { it.isAttached }
        var end = 0f
        var color = Color.Unspecified
        for (h in headers) {
            val bottom = page?.let { h.bottom(it) } ?: continue
            if (bottom > end) { end = round(bottom); color = h.color }
        }
        // (The header's lies on the page's: side by side, as this may be see-through.)
        if (end > 0f) drawRect(color, Offset(from, 0f), Size(to - from, end), alpha)
        if (end < size.height) drawRect(colors.firstOrNull() ?: usual, Offset(from, end), Size(to - from, size.height - end), alpha)
    }
}

internal val LocalPageGrounds = staticCompositionLocalOf<PageGrounds?> { null }

/**
 * The page goes on past one of its sides, by [by] px ([left]: that side), as its [grounds] are. [bare]: how much of
 * what's on it is still hidden under them.
 */
internal fun Modifier.edgeOn(grounds: PageGrounds, fill: Color, left: Boolean, bare: () -> Float = { 0f }, by: Density.(width: Float) -> Float) = drawWithContent {
    val far = max(0f, by(size.width))
    if (far > 0f) with(grounds) { if (left) drawGrounds(fill, -far, 0f) else drawGrounds(fill, size.width, size.width + far) }
    drawContent()
    val hidden = bare().coerceIn(0f, 1f)
    if (hidden > 0f) with(grounds) { drawGrounds(fill, 0f, size.width, hidden) }
}
    // (The page is one layer in there: drawn anew as it fades, that's all that is.)
    .graphicsLayer {}

/** The page of [grounds] is here. */
internal fun Modifier.groundsOf(grounds: PageGrounds) = onPlaced { grounds.place = it }

/** The header's ground, [color], ends [beyond] below this, less [up] px. */
internal fun Modifier.tellsGround(color: Color, beyond: Dp, up: () -> Float): Modifier = this then HeaderPartElement(color, beyond, up)

private class HeaderPartElement(val color: Color, val beyond: Dp, val up: () -> Float) : ModifierNodeElement<HeaderPart>() {
    override fun create() = HeaderPart(color, beyond, up)
    override fun update(node: HeaderPart) {
        node.color = color
        node.beyond = beyond
        node.up = up
    }

    override fun equals(other: Any?) = other is HeaderPartElement && other.color == color && other.beyond == beyond && other.up === up
    override fun hashCode() = 31 * color.hashCode() + beyond.hashCode()
}

internal class HeaderPart(var color: Color, var beyond: Dp, var up: () -> Float) : Modifier.Node(), LayoutAwareModifierNode, CompositionLocalConsumerModifierNode {
    private var grounds: PageGrounds? = null
    private var place: LayoutCoordinates? = null
    private var high by mutableIntStateOf(0)

    override fun onAttach() {
        grounds = currentValueOf(LocalPageGrounds)?.also { it.headers += this }
    }

    override fun onDetach() {
        grounds?.headers?.remove(this)
        grounds = null
        place = null
    }

    override fun onRemeasured(size: IntSize) {
        high = size.height
    }

    override fun onPlaced(coordinates: LayoutCoordinates) {
        place = coordinates
    }

    /** Where it ends on [page]; null: it isn't there (a sheet over the page has its own). */
    fun bottom(page: LayoutCoordinates): Float? {
        val at = place?.takeIf { it.isAttached && it.findRootCoordinates() == page.findRootCoordinates() } ?: return null
        return page.localPositionOf(at, Offset.Zero).y + high + with(requireDensity()) { beyond.toPx() } - up()
    }
}
