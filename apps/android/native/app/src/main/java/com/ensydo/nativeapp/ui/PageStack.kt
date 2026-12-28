package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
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
 *
 * [onBack] comes once the page is gone; [onLeaving] as it begins to go, and [onLeft] when the page
 * is no longer on screen, whether it got to the end of its way or not.
 */
@Composable
fun PageStack(stack: List<Route>, ui: Chrome, onBack: () -> Unit, onLeaving: () -> Unit = {}, onLeft: () -> Unit = {}, page: @Composable (route: Route, ui: Chrome, below: Boolean) -> Unit) {
    val route = stack.last()
    // One per place on the stack: the next one is at rest.
    val peek = key(route, stack.size) { rememberBackPeek(LocalDev.current.backPages(), BackPages::top) }
    val leaving by remember(peek) { derivedStateOf { peek.gone > 0f } }
    val under = if (peek.out) stack.getOrNull(stack.size - 2) else null
    val c = LocalColors.current
    // Two cards going by: something to stand out from.
    if (under != null && peek.style?.pick == "F") Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim))
    WithRouteOwners(stack, listOfNotNull(under, route)) { r ->
        val top = r == route
        // With the one-shots as they are, so none plays again when it comes to the top.
        val pageUi = if (top) ui else remember { Chrome().apply { describe = ui.describe; flash = ui.flash; flashSeen = ui.flash?.second ?: 0L; start = ui.start; below = true } }
        Box(if (top) Modifier.fillMaxSize().peekPage(peek) else Modifier.fillMaxSize().underPage(peek, c.background).clearAndSetSemantics {}) {
            // (What lies on the page below lies on what it goes on as too, so not in here.)
            val grounds = remember { PageGrounds() }
            Box(Modifier.fillMaxSize().wider(peek, grounds, c.background, top).groundsOf(grounds)) {
                CompositionLocalProvider(LocalPageGround provides ui.ground.takeIf { top }, LocalPageGrounds provides grounds) { page(r, pageUi, !top) }
            }
            // On its way out it takes no more taps.
            if (top && leaving) NoTaps()
            if (!top) {
                val style = peek.style
                if (style?.slides == true) Box(Modifier.fillMaxSize().drawBehind { slideShade(style, peek.value, peek.gone, peek.fading) })
                else if (style?.shifts == true) Box(Modifier.fillMaxSize().drawBehind { shiftShade(peek.value) })
                else Box(Modifier.fillMaxSize().graphicsLayer { alpha = peek.style?.let { BackPages.dim(it, peek.value, peek.gone) } ?: (peek.value * (1f - peek.gone)) }.background(c.sheetScrim))
            }
        }
    }
    // (Slide and Signal uncover the page below as they go, and a tap there would open something over the one that's leaving.)
    if (leaving && peek.style?.rightward == true) NoTaps()
    val still = LocalMotion.current.reduced
    PeekBack(peek, enabled = stack.size > 1) { 
        if (still) onBack() else {
            onLeaving()
            peek.leave(EnsydoTokens.duration.move, onBack)
        }
    }
    // Something else opened, or the screen was made anew, before it was gone.
    val left by rememberUpdatedState(onLeft)
    DisposableEffect(peek) { onDispose { left() } }
}

@Composable
private fun NoTaps() = Box(Modifier.fillMaxSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } })

/** The page below under a style being tried: on its way to where it's at rest. */
private fun Modifier.underPage(peek: BackPeek, fill: Color): Modifier =
    if (peek.style == null) this else posed(fill, { peek.out }, { peek.way }) {
        // (Signal's fades in over its own grounds, so it's solid: [wider].)
        peek.style?.let { s -> BackPages.under(s, peek.value, peek.gone).let { if (s.shifts) it.copy(alpha = 1f) else it } }
    }

/** Under a style that goes to the right: the page goes on where the other one doesn't cover the room beside it ([edgeOn]). */
private fun Modifier.wider(peek: BackPeek, grounds: PageGrounds, fill: Color, top: Boolean): Modifier {
    val s = peek.style?.takeIf { peek.out } ?: return this
    return when {
        // (On the left of the one on top the previous page shows.)
        top -> this
        s.shifts -> edgeOn(grounds, fill, bare = { 1f - BackShift.under(peek.value).alpha }) { it * s.under }
        s.slides && s.under > 0f -> edgeOn(grounds, fill) { it * s.under }
        else -> this
    }
}
