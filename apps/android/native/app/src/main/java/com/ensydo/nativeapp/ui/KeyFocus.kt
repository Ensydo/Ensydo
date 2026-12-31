package com.ensydo.nativeapp.ui

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusEventModifierNode
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.FocusRequesterModifierNode
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.requestFocus
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.KeyInputModifierNode
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.layout
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// Where a hardware keyboard's focus goes as something opens over the page. A finger sees none of it:
// nothing takes the focus while the screen is being touched.

/** The page under what opens over it: the focus goes back to where it was there ([keyFocus]). */
@Stable
class PageFocus(private val scope: CoroutineScope) {
    /** What has the focus on the page now, and what gets it back. */
    private var now: HomeNode? = null
    private var back: HomeNode? = null
    private var over = 0

    internal fun focused(node: HomeNode, has: Boolean) {
        if (has) now = node else if (now === node) now = null
    }

    internal fun gone(node: HomeNode) {
        if (now === node) now = null
        if (back === node) back = null
    }

    internal fun covered(keyboard: Boolean) {
        // (One after the other, as a card opens its subtask's: the first goes before the second
        // comes, and the page's focus is still the first one's.)
        if (over++ == 0 && back == null && keyboard) back = now
    }

    internal fun left(keyboard: () -> Boolean) {
        over--
        scope.launch {
            // (Once what stood over it is gone, and unless another came.)
            withFrameNanos {}
            if (over > 0) return@launch
            val node = back ?: return@launch
            back = null
            if (keyboard()) node.requestFocus()
        }
    }
}

/**
 * Tells [LocalPageFocus] when the tap right of it has the focus, and gives it back there. Not the
 * page's own `saveFocusedChild`: a list between the page and its row takes no focus, and loses it.
 */
internal object FocusHome : ModifierNodeElement<HomeNode>() {
    override fun create() = HomeNode()

    override fun update(node: HomeNode) = Unit

    override fun InspectorInfo.inspectableProperties() {
        name = "focusHome"
    }

    override fun hashCode() = -1

    override fun equals(other: Any?) = other === this
}

internal class HomeNode : Modifier.Node(), FocusEventModifierNode, FocusRequesterModifierNode, CompositionLocalConsumerModifierNode {
    private var page: PageFocus? = null

    override fun onFocusEvent(focusState: FocusState) {
        if (focusState.isFocused) page = currentValueOf(LocalPageFocus)
        page?.focused(this, focusState.isFocused)
    }

    // A list gives a row's node to another row.
    override fun onReset() = leave()

    override fun onDetach() = leave()

    private fun leave() {
        page?.gone(this)
        page = null
    }
}

val LocalPageFocus = staticCompositionLocalOf<PageFocus?> { null }

@Composable
fun rememberPageFocus(): PageFocus {
    val scope = rememberCoroutineScope()
    return remember { PageFocus(scope) }
}

/**
 * What stands over the page without a window of its own: opened from a keyboard it takes the focus
 * ([take] false: a field in it does already), Tab and the arrows stay in it, and as it goes the
 * page has the focus again where it had it.
 */
@Composable
internal fun Modifier.keyFocus(take: Boolean = true, own: FocusRequester = remember { FocusRequester() }): Modifier {
    val page = LocalPageFocus.current
    val input = LocalInputModeManager.current
    DisposableEffect(page) {
        page?.covered(input.inputMode == InputMode.Keyboard)
        onDispose { page?.left { input.inputMode == InputMode.Keyboard } }
    }
    LaunchedEffect(Unit) {
        if (!take || input.inputMode != InputMode.Keyboard) return@LaunchedEffect
        withFrameNanos {}
        own.requestFocus()
    }
    return focusRequester(own)
        .focusProperties {
            // (Only the keys that walk: a field's focus can still be cleared, and Search can take it.)
            onExit = { if (requestedFocusDirection in walks) cancelFocusChange() }
        }
        .focusGroup()
}

/** The directions of Tab and the arrows. */
internal val walks = setOf(FocusDirection.Next, FocusDirection.Previous, FocusDirection.Up, FocusDirection.Down, FocusDirection.Left, FocusDirection.Right)

/**
 * Tab goes on to the next control and Shift+Tab back: a field that wraps would type a tab and keep
 * the keyboard in it. (A node, not a composable: it's on fields that compose at every letter.)
 */
internal fun Modifier.tabLeaves(): Modifier = this then TabLeaves

private object TabLeaves : ModifierNodeElement<TabLeavesNode>() {
    override fun create() = TabLeavesNode()

    override fun update(node: TabLeavesNode) = Unit

    override fun InspectorInfo.inspectableProperties() {
        name = "tabLeaves"
    }

    override fun hashCode() = -2

    override fun equals(other: Any?) = other === this
}

private class TabLeavesNode : Modifier.Node(), KeyInputModifierNode, CompositionLocalConsumerModifierNode {
    override fun onKeyEvent(event: KeyEvent) = false

    override fun onPreKeyEvent(event: KeyEvent): Boolean {
        if (event.key != Key.Tab || event.isCtrlPressed || event.isAltPressed) return false
        if (event.type == KeyEventType.KeyDown) currentValueOf(LocalFocusManager).moveFocus(if (event.isShiftPressed) FocusDirection.Previous else FocusDirection.Next)
        return true
    }
}

/**
 * A page of a pager that keeps its neighbours ready: they stand beside it only while it turns. Else
 * Tab and TalkBack would go to days that aren't on screen.
 */
internal fun Modifier.onlyInSight(pager: PagerState, page: Int): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height) {
        if (page == pager.currentPage || pager.isScrollInProgress || pager.currentPageOffsetFraction != 0f) placeable.place(0, 0)
    }
}

/** Which page of a pager a keyboard's focus is on, for [focusTurns]. */
@Stable
internal class PagerFocus {
    var on: Int? = null
}

/**
 * A page of a pager: once the pages have turned, the focus that was on another one comes along
 * to this one. Else it stays on a page no longer in sight, and Enter opens what nobody sees.
 */
@Composable
internal fun Modifier.focusTurns(pager: PagerState, page: Int, focus: PagerFocus): Modifier {
    val own = remember { FocusRequester() }
    val focuses = LocalFocusManager.current
    LaunchedEffect(pager, page, focus) {
        snapshotFlow { pager.settledPage == page && !pager.isScrollInProgress }.collect { here ->
            if (!here || (focus.on ?: page) == page) return@collect
            // (Once it's placed: what isn't takes no focus.)
            withFrameNanos {}
            // An empty day has nothing to take it: then nothing has it, rather than what's out of sight.
            if (!own.requestFocus(FocusDirection.Enter)) focuses.clearFocus()
        }
    }
    return focusRequester(own)
        .onFocusChanged { if (it.hasFocus) focus.on = page else if (focus.on == page) focus.on = null }
        .focusGroup()
}
