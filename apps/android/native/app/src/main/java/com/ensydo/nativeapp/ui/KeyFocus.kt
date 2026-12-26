package com.ensydo.nativeapp.ui

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalInputModeManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// Where a hardware keyboard's focus goes as something opens over the page. A finger sees none of it:
// nothing takes the focus while the screen is being touched.

/** The page under what opens over it: the focus goes back to where it was there ([keyFocus]). */
@Stable
class PageFocus(private val scope: CoroutineScope) {
    internal val at = FocusRequester()
    private var kept = false
    private var over = 0

    internal fun covered(keyboard: Boolean) {
        // (One after the other, as a card opens its subtask's: the page's focus is the first one's.)
        if (over++ == 0) kept = keyboard && at.saveFocusedChild()
    }

    internal fun left(keyboard: () -> Boolean) {
        over--
        scope.launch {
            // (Once what stood over it is gone, and unless another came.)
            withFrameNanos {}
            if (over > 0 || !kept) return@launch
            kept = false
            if (keyboard()) at.restoreFocusedChild()
        }
    }
}

val LocalPageFocus = staticCompositionLocalOf<PageFocus?> { null }

@Composable
fun rememberPageFocus(): PageFocus {
    val scope = rememberCoroutineScope()
    return remember { PageFocus(scope) }
}

/** The page itself, whose focus [LocalPageFocus] keeps. */
@Composable
internal fun Modifier.pageFocus(): Modifier = LocalPageFocus.current?.let { focusRequester(it.at).focusGroup() } ?: this

/**
 * What stands over the page without a window of its own: opened from a keyboard it takes the focus
 * ([take] false: a field in it does already), Tab and the arrows stay in it, and as it goes the
 * page has the focus again where it had it.
 */
@Composable
internal fun Modifier.keyFocus(take: Boolean = true): Modifier {
    val page = LocalPageFocus.current
    val input = LocalInputModeManager.current
    val own = remember { FocusRequester() }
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

private val walks = setOf(FocusDirection.Next, FocusDirection.Previous, FocusDirection.Up, FocusDirection.Down, FocusDirection.Left, FocusDirection.Right)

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
