package com.ensydo.nativeapp.ui

import androidx.compose.runtime.derivedStateOf
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import kotlin.math.roundToInt
import androidx.compose.animation.core.snap
import androidx.compose.runtime.LaunchedEffect

/*
 * The chosen header (ListHeader.kt, SunkHeader.kt, HeaderMorph.kt) over a page that isn't one list:
 * the calendar, whose top row stays and whose hours scroll on their own. The header goes first when
 * a finger scrolls up, and comes back once what's below is at its very top, by the finger's way as
 * a list's does.
 */

/** How far such a page's header has scrolled away. */
@Stable
class HeadScroll(at: Float = 0f) {
    /** The way from the whole header to none (px), which the layout writes; 0: it stays. */
    var travel by mutableIntStateOf(0)

    /** 0: the whole header, 1: the island, or nothing. Read it in layout or drawing only. */
    var at by mutableFloatStateOf(at)
        private set

    /** A finger's move by [dy] (down: > 0): what the header took of it. */
    fun by(dy: Float): Float {
        if (travel <= 0) return 0f
        val before = at
        val next = before - dy / travel
        at = next.coerceIn(0f, 1f)
        return if (next in 0f..1f) dy else (before - at) * travel
    }

    val drag = ScrollableState { by(it) }

    val connection = object : NestedScrollConnection {
        override fun onPreScroll(available: Offset, source: NestedScrollSource) = if (available.y < 0f) Offset(0f, by(available.y)) else Offset.Zero

        override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource) = if (available.y > 0f) Offset(0f, by(available.y)) else Offset.Zero
    }

    /** The whole header again. */
    suspend fun whole(spec: AnimationSpec<Float>) {
        if (at > 0f) animate(at, 0f, animationSpec = spec) { v, _ -> at = v }
    }
}

@Composable
internal fun rememberHeadScroll(): HeadScroll = rememberSaveable(saver = Saver({ it.at }, { HeadScroll(it) })) { HeadScroll() }

/**
 * [body] under the header in [look]. Its own top row stays: under the island, the header that stays,
 * or the status bar. [fits]: it fills what the whole header leaves and has nothing to scroll, so the
 * header stays whole. [name]: on the title's words.
 */
@Composable
internal fun HeadPage(
    look: String,
    head: PageHead,
    buttons: List<HeadButton>,
    scroll: HeadScroll,
    modifier: Modifier = Modifier,
    fits: Boolean = false,
    filters: (@Composable () -> Unit)? = null,
    name: Modifier = Modifier,
    body: @Composable () -> Unit,
) {
    val c = LocalColors.current
    val bars = WindowInsets.statusBars
    val tones = if (sunk(look)) rememberSunkTones(head) else null
    val morph = if (look == SUNK_PILL) remember(scroll) { HeaderMorph { scroll.at } } else null
    // (Left scrolled away, then opened again at one with nothing to scroll.)
    LaunchedEffect(Unit) { if (fits) scroll.whole(snap()) }
    val staying = if (look == SUNK_STAYS) stayingHeight() else 0.dp
    // A finger on the header scrolls it as one below does, and no tap goes through it.
    val drags = Modifier.scrollable(scroll.drag, Orientation.Vertical, enabled = !fits)
    val over = Modifier.semantics { isTraversalGroup = true; traversalIndex = -1f }.pointerInput(Unit) { detectTapGestures { } }.then(drags)
    val still by remember(scroll) { derivedStateOf { scroll.at == 0f } }
    Layout(
        {
            Box(Modifier.nestedScroll(scroll.connection)) { body() }
            Box(if (morph != null) Modifier else over) {
                when {
                    tones == null -> FlatHeader(look, head, buttons, filters, name)
                    morph != null -> MorphHeader(morph, drags, head, tones, buttons, filters, name = name)
                    look == SUNK_AWAY -> SunkHeader(look, head, tones, buttons, filters, name)
                    // (Under the title that stays, below.)
                    filters != null -> SunkUnder(tones, staying - (SUNK_CORNER - TUCK), BELOW_FILTERS) { HeaderFilters(tones, filters) }
                }
            }
            // (What's under its line belongs to the filters there, which take the touches on it until they scroll under it.)
            Box(if (filters != null) Modifier.grows { if (still) UNDER_LINE else 0.dp }.then(over).grows { if (still) -UNDER_LINE else 0.dp } else over) {
                if (tones != null && look == SUNK_STAYS) SunkHeader(look, head, tones, buttons, name = name)
            }
        },
        // Compose drops a move that leaves the finger where it was in every node it's sent to: the
        // body goes along with it, so each such one would be lost. Here is one that stays.
        modifier.pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } },
    ) { (page, moving, stays), k ->
        val m = moving.measure(Constraints(maxWidth = k.maxWidth))
        val s = stays.measure(Constraints(maxWidth = k.maxWidth))
        val whole = maxOf(morph?.content ?: m.height, s.height)
        // Where the body's top row stays: as far under the island as it was under the header.
        val least = when {
            morph != null -> whole - (morph.edge - bars.getTop(this) - (ISLAND_TOP + PILL_HEIGHT).roundToPx())
            s.height > 0 -> s.height
            else -> bars.getTop(this)
        }.coerceAtMost(whole)
        val way = whole - least
        // (The island takes its least way too: a header hardly taller would jump into it.)
        scroll.travel = maxOf(way, morph?.travel ?: 0)
        // (As high as it is once the header's away; until then its end is under the screen's.)
        val p = page.measure(Constraints.fixed(k.maxWidth, (k.maxHeight - if (fits) whole else least).coerceAtLeast(0)))
        // All of it goes, with the round corners under it.
        val away = m.height + if (tones != null) TUCK.roundToPx() else 0
        layout(k.maxWidth, k.maxHeight) {
            p.placeWithLayer(0, lerp(whole.toFloat(), least.toFloat(), scroll.at).roundToInt())
            m.placeWithLayer(0, if (morph != null) 0 else -(scroll.at * if (s.height > 0) way else away).roundToInt())
            s.place(0, 0)
        }
    }
}

/** How far a header that stays goes on under its line of title and buttons. */
private val UNDER_LINE = BELOW + SUNK_CORNER - TUCK

/** Said to be [by] higher than it is; what's drawn stays. */
private fun Modifier.grows(by: () -> Dp) = layout { m, k ->
    val p = m.measure(k)
    layout(p.width, if (p.height == 0) 0 else (p.height + by().roundToPx()).coerceAtLeast(0)) { p.place(0, 0) }
}
