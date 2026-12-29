package com.ensydo.nativeapp.ui

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListItemInfo
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/*
 * Under the header that stays ([SUNK_STAYS]) the title of the section you're in stays too
 * (6aetNYqr): at the list's top edge, its tasks scrolling away under it, until the next section
 * pushes it out. It's drawn over the list a second time, so the list's items and their places are the
 * same as under any header, and the title in the list is hidden meanwhile. Which sections are near is
 * all that composes; where a title stands is worked out as it's placed.
 */

/** A page's section titles, as its list lays them out. Sections go by a key of the page's. */
@Stable
class SectionHeads(
    /** The section the list item at an index, with its key, is in; null: in none that has a title. */
    val sectionOf: (index: Int, key: Any) -> String?,
    /** The list item a section's title is in. */
    val indexOf: (section: String) -> Int?,
    /** The room above the title in that item. */
    val above: (section: String) -> Dp = { 0.dp },
    /** How far from its place an item is drawn (rows making room for a dragged one), px. */
    val shift: (key: Any) -> Int = { 0 },
    val folded: (section: String) -> Boolean = { false },
    /** What a title's rows go under in a look whose groups are one surface with it ([PageGroups.cap]); null: the page. */
    val cap: (section: String) -> Color? = { null },
    /** A section's title as it is in the list, without what's above it; its [GroupHead] has the key [STUCK] and the places it's given. */
    val title: @Composable (section: String, places: State<Map<Any, GroupPlace>>) -> Unit,
)

/** The key of the title that stays, among its places. */
const val STUCK = "stuck"

/** The titles that stay on a page, for what has to know how much of the list they cover. */
@Stable
class StuckHead internal constructor(private val ui: Chrome, internal val list: LazyListState) {
    internal var heads by mutableStateOf<SectionHeads?>(null)

    /** Where a title stops (px from the list's top), and where the header above it ends. */
    internal var line by mutableStateOf(0)
    internal var header by mutableStateOf(0)
    internal var px by mutableStateOf(1f)

    /** The titles there are to stay, with their heights. */
    internal val heights = mutableStateMapOf<String, Int>()

    /** Where an item's top is drawn. */
    private fun top(item: LazyListItemInfo): Int =
        item.offset + (heads?.shift?.invoke(item.key) ?: 0) + (ui.plusRoom?.shiftAt(ui, item.offset.toFloat()) ?: 0f).toInt()

    /** The sections whose titles stay, or could with the next frames' scroll: they're there before they're needed. */
    internal val near: List<String> by derivedStateOf {
        val h = heads ?: return@derivedStateOf emptyList()
        val until = line + (AHEAD.value * px).toInt()
        list.layoutInfo.visibleItemsInfo.asSequence().takeWhile { it.offset <= until }.mapNotNull { h.sectionOf(it.index, it.key) }.distinct().filter { h.indexOf(it) != null }.toList()
    }

    /** The section whose title a finger last touched: it stays composed, or its scroll would end with it where it's back in the list. */
    internal var held by mutableStateOf<String?>(null)

    /** The titles composed. */
    internal val there: List<String> by derivedStateOf {
        val h = held?.takeIf { heads?.indexOf(it) != null }
        if (h == null || h in near) near else near + h
    }

    /** Where [section]'s title is in the list, not above it: null once it has scrolled out. */
    private fun own(section: String): Int? {
        val h = heads ?: return null
        val at = h.indexOf(section) ?: return null
        val items = list.layoutInfo.visibleItemsInfo
        val item = items.firstOrNull { it.index == at } ?: return if ((items.firstOrNull()?.index ?: 0) < at) Int.MAX_VALUE else null
        return top(item) + (h.above(section).value * px).toInt()
    }

    /** Where [section]'s rows end; null: beyond the screen. */
    private fun end(section: String): Int? {
        val h = heads ?: return null
        val at = h.indexOf(section) ?: return null
        return list.layoutInfo.visibleItemsInfo.firstOrNull { it.index > at && (parts(it.key) || h.sectionOf(it.index, it.key) != section) }?.let(::top)
    }

    /**
     * Where [section]'s title stays (px from the list's top); null: it's in its place in the list, or gone.
     *
     * Not a `derivedStateOf`: placing and drawing read it in the pass that lays the list out, and of several
     * that read one derived state then, only the last hears of its next change (a title twice, or none).
     */
    internal fun at(section: String): Int? {
        val height = heights[section] ?: return null
        if ((own(section) ?: Int.MIN_VALUE) > line) return null
        val y = minOf(line, (end(section) ?: Int.MAX_VALUE).let { if (it == Int.MAX_VALUE) it else it - height })
        return y.takeIf { it + height > header - (AWAY.value * px).toInt() }
    }

    /** How far the rows have gone under [section]'s title, and how much is left of them, up to [most] px. */
    internal fun under(section: String, most: Float): Float {
        val y = at(section) ?: return 0f
        val gone = own(section)?.let { (line - it).toFloat() } ?: most
        val left = end(section)?.let { (it - y - (heights[section] ?: 0)).toFloat() } ?: most
        return minOf(gone, left, most).coerceAtLeast(0f)
    }

    /** The end of [section] has reached its title. */
    internal fun pushed(section: String): Boolean = (end(section) ?: return false) - (heights[section] ?: 0) <= line

    /** How much of the list below the header the title covers, px. */
    val cover: Int by derivedStateOf { near.maxOfOrNull { s -> at(s)?.let { it + (heights[s] ?: 0) - header } ?: 0 }?.coerceAtLeast(0) ?: 0 }

    /** The section whose title stays, with the title's top and bottom (px in the list), the next one's pushing it out or not; null: none does. */
    fun now(): Triple<String, Int, Int>? = near.firstNotNullOfOrNull { s -> at(s)?.let { Triple(s, it, it + (heights[s] ?: 0)) } }

    /** The new [heads]: a section folded by its title that stays keeps it where it is, and what's after it comes up to it. */
    internal fun take(heads: SectionHeads) {
        val last = this.heads
        if (last != null) {
            for (s in near) {
                if (last.folded(s) || !heads.folded(s) || at(s) == null || own(s) == line) continue
                heads.indexOf(s)?.let { list.requestScrollToItem(it, (heads.above(s).value * px).toInt() - line) }
            }
        }
        this.heads = heads
    }

    /** Whether an item with [key] stands between two sections or starts one (its room above, its title). */
    private fun parts(key: Any): Boolean = key is String && (key.startsWith("gap:") || key.startsWith("head:") || key.startsWith("after:") || key.endsWith(":head"))

    companion object {
        private val AHEAD = 240.dp

        /** How far above the title's line it's out of sight under every header: the most of one that lets the page through. */
        internal val AWAY = 32.dp
    }
}

/** The page's title that stays, null: under this header none does ([heads]: null for a board). */
@Composable
fun rememberStuckHead(ui: Chrome, list: LazyListState, heads: SectionHeads?): StuckHead? {
    val on = headerLook() == SUNK_STAYS && heads != null
    val density = LocalDensity.current
    val header = stayingHeight()
    val stuck = remember(ui, list) { StuckHead(ui, list) }
    if (!on || heads == null) return null
    SideEffect {
        with(density) {
            stuck.header = header.roundToPx()
            stuck.line = (header - TIGHT).roundToPx()
            stuck.px = this.density
        }
        stuck.take(heads)
    }
    return stuck
}

/** How much closer to the header a title stays than the first item of a list at its top is: the page's own edge is well above that. */
internal val TIGHT = 8.dp

/** The page's [StuckHead], for the titles in its list. */
internal val LocalStuckHead = staticCompositionLocalOf<StuckHead?> { null }

/** On the title of [section] in the list: hidden while the one that stays stands for it (from TalkBack too, as all that's transparent). */
@Composable
fun Modifier.sticks(section: String): Modifier {
    val stuck = LocalStuckHead.current ?: return this
    return graphicsLayer { alpha = if (stuck.at(section) != null) 0f else 1f }
}

/** The titles that stay, over the list and under the header; [margin]: the rows' ([LocalListMargin]); [above]: how far up under it the page's ground goes. */
@Composable
internal fun StuckTitles(stuck: StuckHead, margin: Dp, above: Dp) {
    val heads = stuck.heads ?: return
    val page = LocalColors.current.background
    for (section in stuck.there) key(section) {
        DisposableEffect(section) { onDispose { stuck.heights.remove(section) } }
        // The group's end comes under a title that stands on it: that's its end then.
        val places = remember(stuck) { derivedStateOf { if (stuck.at(section) != null && stuck.pushed(section)) mapOf<Any, GroupPlace>(STUCK to GroupPlace.Single) else emptyMap() } }
        val sheet = heads.cap(section)
        // (Left out by the layout around it while it's in the list: a modifier of its own that doesn't place it would leave it where it was.)
        Layout({
            Box(
                Modifier
                    .fillMaxWidth()
                    .semantics { isTraversalGroup = true; traversalIndex = -0.5f }
                    .drawWithCache {
                        val most = SOFT.toPx()
                        val edge = fade(sheet ?: page, 0f, most)
                        val side = if (sheet == null) 0f else (GROUP_MARGIN + margin).toPx()
                        onDrawBehind {
                            val y = stuck.at(section) ?: return@onDrawBehind
                            val top = (stuck.line - y) - above.toPx()
                            if (size.height > top) drawRect(page, Offset(0f, top), Size(size.width, size.height - top))
                            soften(edge, side, most, stuck.under(section, most))
                        }
                    }
                    // Over the rows: a tap beside its words isn't theirs, a finger on it scrolls the page.
                    .scrolls(stuck.list)
                    .pointerInput(stuck, section) {
                        awaitEachGesture {
                            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                            stuck.held = section
                        }
                    }
                    .pointerInput(Unit) { detectTapGestures { } }
                    .testTag("stuck-head")
                    // (Its ground goes on to the edges, over what scrolls under it.)
                    .padding(horizontal = margin),
            ) { heads.title(section, places) }
        }) { found, k ->
            val p = found.single().measure(k.copy(minHeight = 0))
            stuck.heights[section] = p.height
            layout(p.width, p.height) { stuck.at(section)?.let { p.placeWithLayer(0, it) } }
        }
    }
}

/**
 * What's under the title comes out from it softly, not cut: [soft] px of the [edge], which is [most] long.
 * One gradient that's never made anew while the list scrolls: a new length each frame crashed the
 * emulator's software GPU (SwiftShader) within seconds.
 */
private fun DrawScope.soften(edge: Brush, side: Float, most: Float, soft: Float) {
    if (soft <= 0f) return
    clipRect(side, size.height, size.width - side, size.height + soft) {
        translate(top = size.height) { drawRect(edge, Offset(side, 0f), Size(size.width - 2 * side, most), alpha = soft / most) }
    }
}

private val SOFT = 10.dp
