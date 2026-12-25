package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.WithRouteOwners

/**
 * The page on top of [stack], drawn by [page]. Under the back gesture it shrinks with the finger
 * over the page below it, dimmed until the top one is gone; that one then stays as it is, so
 * nothing jumps. While it's below, what it tells the app (its rows' places, its list for ⋮) goes
 * to a [Chrome] of its own instead of [ui].
 */
@Composable
fun PageStack(stack: List<Route>, ui: Chrome, onBack: () -> Unit, page: @Composable (route: Route, ui: Chrome, below: Boolean) -> Unit) {
    val route = stack.last()
    // One per place on the stack: the next one is at rest.
    val peek = key(route, stack.size) { rememberBackPeek() }
    val leaving by remember(peek) { derivedStateOf { peek.gone > 0f } }
    val under = if (peek.out) stack.getOrNull(stack.size - 2) else null
    WithRouteOwners(stack, listOfNotNull(under, route)) { r ->
        val top = r == route
        // With the one-shots as they are, so none plays again when it comes to the top.
        val pageUi = if (top) ui else remember { Chrome().apply { describe = ui.describe; flash = ui.flash } }
        Box(if (top) Modifier.fillMaxSize().peekPage(peek) else Modifier.fillMaxSize().clearAndSetSemantics {}) {
            CompositionLocalProvider(LocalPageGround provides ui.ground.takeIf { top }) { page(r, pageUi, !top) }
            // On its way out it takes no more taps.
            if (top && leaving) Box(Modifier.fillMaxSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } })
            if (!top) {
                val dim = LocalColors.current.sheetScrim
                Box(Modifier.fillMaxSize().graphicsLayer { alpha = peek.value * (1f - peek.gone) }.background(dim))
            }
        }
    }
    PeekBack(peek, enabled = stack.size > 1) { peek.leave(EnsydoTokens.duration.move, onBack) }
}
