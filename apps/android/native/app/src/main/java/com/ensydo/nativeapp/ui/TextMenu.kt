package com.ensydo.nativeapp.ui

import android.view.ActionMode
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.requireLayoutCoordinates
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.relocation.BringIntoViewModifierNode
import androidx.compose.ui.relocation.bringIntoView

/** The menu over a text field ("Select all", Copy …): Compose opens it as the window's, and doesn't say that it's open. */
object TextMenu {
    private var mode: ActionMode? = null

    val open: Boolean get() = mode != null

    /** From the activity. */
    fun started(mode: ActionMode) {
        if (mode.type == ActionMode.TYPE_FLOATING) this.mode = mode
    }

    fun finished(mode: ActionMode) {
        if (this.mode === mode) this.mode = null
    }
}

/** While [still], nothing in it scrolls the page to itself, as a field does that gets the focus. */
internal fun Modifier.staysPut(still: () -> Boolean): Modifier = this then StaysPut(still)

private data class StaysPut(val still: () -> Boolean) : ModifierNodeElement<StaysPutNode>() {
    override fun create() = StaysPutNode(still)
    override fun update(node: StaysPutNode) {
        node.still = still
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "staysPut"
    }
}

private class StaysPutNode(var still: () -> Boolean) : Modifier.Node(), BringIntoViewModifierNode {
    override suspend fun bringIntoView(childCoordinates: LayoutCoordinates, boundsProvider: () -> Rect?) {
        if (still()) return
        bringIntoView {
            if (!isAttached || !childCoordinates.isAttached) null
            else boundsProvider()?.let { it.translate(requireLayoutCoordinates().localBoundingBoxOf(childCoordinates, clipBounds = false).topLeft) }
        }
    }
}
