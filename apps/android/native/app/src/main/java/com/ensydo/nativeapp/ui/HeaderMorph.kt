package com.ensydo.nativeapp.ui

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Link2
import kotlin.math.roundToInt

/*
 * The owner's header, option D (o3HRW6TE): the whole header is one surface that turns into the
 * island as far as the list has been scrolled. It has no animation of its own: [HeaderMorph.at] is
 * the scroll, so it follows the finger both ways, stops where it stops, and a list that opens
 * scrolled has the island. The page isn't recomposed for it; what moves is read while drawing.
 *
 * At its top the surface covers the status bar and the page's round corners cut into it. Scrolled,
 * its lower edge goes up with the rows; the cut corners flatten first, then its sides and top come
 * in and all four corners turn round. Icon, title and buttons are the same ones all the way.
 */

/** From how far on the subtitle and the filters are gone (they fade until then), and can't be tapped. */
private const val GONE = 0.5f

/** Until where the page's corners in the surface flatten; from there on it's coming off the edges. */
private const val FLAT = 0.3f

/** The least scroll it takes, for a header hardly taller than the island. */
private val LEAST_TRAVEL = 72.dp

private val SIDE = 12.dp
internal val ISLAND_TOP = 6.dp
private val START = 16.dp

/** The mark's place in the island: as deep in the round end as the old pill's icon. */
private val ISLAND_START = 18.dp
private val ISLAND_END = 4.dp

/** Room under the grown island for its shadow. */
private val UNDER_ISLAND = 40.dp

/** How far a header has turned into the island, which the scroll says ([scrolled], 0 to 1, of [travel] px), and its measures (px), which its layout writes. */
@Stable
internal class HeaderMorph(private val scrolled: (travel: Int) -> Float) {
    /** [list]'s header, by how far it's scrolled. */
    constructor(list: LazyListState) : this({ travel -> if (list.firstVisibleItemIndex > 0) 1f else list.firstVisibleItemScrollOffset / travel.toFloat() })

    /** From the screen's top to where the page's content starts: what the list's first item leaves free. */
    var content by mutableIntStateOf(0)

    /** The surface's straight lower edge at the top of the list, the status bar's height, and the scroll from the header to the island. */
    var edge by mutableIntStateOf(0)
    var status by mutableIntStateOf(0)
    var travel by mutableIntStateOf(1)

    /** 0: the header, 1: the island. Read it in layout or drawing only. */
    val at: Float by derivedStateOf { scrolled(travel).coerceIn(0f, 1f) }

    /** It's the island (changes only when that does, so composition may read it). */
    val island: Boolean by derivedStateOf { at >= 1f }

    /** The subtitle and the filters are there. */
    val whole: Boolean by derivedStateOf { at < GONE }
}

/** The header over [rows], measured before them, so their first item knows its height in the same frame. */
@Composable
internal fun UnderMorph(rows: @Composable BoxScope.() -> Unit, header: @Composable () -> Unit) {
    Layout({
        Box(Modifier.fillMaxSize()) { rows() }
        header()
    }) { (under, over), k ->
        val h = over.measure(Constraints(maxWidth = k.maxWidth))
        val p = under.measure(k)
        layout(p.width, p.height) {
            p.place(0, 0)
            h.place(0, 0)
        }
    }
}

/** What the header leaves free above the page's content. */
internal fun Modifier.morphRoom(morph: HeaderMorph): Modifier = layout { m, k ->
    val h = morph.content
    val p = m.measure(k.copy(minHeight = h, maxHeight = h))
    layout(p.width, h) { p.place(0, 0) }
}

/** [morph] as the surface's shape goes by it; with reduced motion only fades are left, and the shape changes at once halfway. */
private fun HeaderMorph.shape(reduced: Boolean) = if (reduced) (if (at < GONE) 0f else 1f) else at

/** The part of the way after [FLAT]: 0 while the surface still goes from edge to edge. */
private fun off(g: Float) = ((g - FLAT) / (1f - FLAT)).coerceAtLeast(0f)

/** The surface in the page at [g], [grown] taller than the island's title row (its section row). */
private fun Density.surface(m: HeaderMorph, width: Float, g: Float, grown: Float): Rect {
    val q = off(g)
    val side = SIDE.toPx() * q
    val top = (m.status + ISLAND_TOP.toPx()) * q
    return Rect(side, top, width - side, lerp(m.edge.toFloat(), m.status + (ISLAND_TOP + PILL_HEIGHT).toPx(), g) + grown)
}

/** A finger on a header scrolls [list], as one on its rows does. */
internal fun Modifier.scrolls(list: LazyListState): Modifier =
    scrollable(list, Orientation.Vertical, reverseDirection = true, interactionSource = list.interactionSource as? MutableInteractionSource)

/** Whether a header's filters are on screen: they stay composed while it's the island. */
internal val LocalFiltersThere = staticCompositionLocalOf { { true } }

/** An island without a section row, and one that doesn't step back. */
private val ISLAND_HEIGHT: State<Dp> = object : State<Dp> { override val value = PILL_HEIGHT }
private val CLEAR: State<Float> = object : State<Float> { override val value = 1f }

/**
 * The header turning into the island. [scrolls]: a finger on it scrolls the page as one on the rows
 * does (and pulls the search at the top). [filters] exist only near the top of the list; [section] is
 * the island's section row, which [height] makes room for; [back]: how clearly the island shows
 * while a finger scrolls; [name]: on the title's words; [behind]: what a glass island shows.
 */
@Composable
internal fun MorphHeader(
    morph: HeaderMorph,
    scrolls: Modifier,
    head: PageHead,
    t: HeaderTones,
    buttons: List<HeadButton>,
    filters: (@Composable () -> Unit)?,
    section: (@Composable () -> Unit)? = null,
    height: State<Dp> = ISLAND_HEIGHT,
    back: State<Float> = CLEAR,
    name: Modifier = Modifier,
    behind: GlassSource? = null,
) {
    val c = LocalColors.current
    val density = LocalDensity.current
    val reduced = LocalMotion.current.reduced
    val look = islandLook()
    val pane = rememberPane(behind, look.glass.blur, c.background)
    val bars = WindowInsets.statusBars
    val g = { morph.shape(reduced) }
    val sizes = headSize()
    val band = with(density) { sizes.band(this).roundToPx() }
    // ([scrolls] not on the buttons and the section: a list still gliding would take their taps.)
    // Read before the rows it lies over: the title, its buttons, what's under them.
    fun Modifier.read(nth: Int) = semantics { isTraversalGroup = true; traversalIndex = nth - 10f }
    Layout(
        {
            // As large as the surface, by layout: a layer's scale would stretch the finger's way too.
            Spacer(
                Modifier.layout { m, k ->
                    val r = surface(morph, k.maxWidth.toFloat(), g(), height.value.toPx() - PILL_HEIGHT.toPx())
                    val p = m.measure(Constraints.fixed(r.width.roundToInt(), r.height.roundToInt().coerceAtLeast(0)))
                    layout(k.maxWidth, k.maxHeight) { p.place(r.left.roundToInt(), r.top.roundToInt()) }
                }.then(scrolls),
            )
            Box(Modifier.read(3)) { SunkSubtitle(head, t, Modifier) }
            Box(scrolls.read(4)) {
                if (filters != null) CompositionLocalProvider(LocalFiltersThere provides { morph.whole }) { HeaderFilters(t, filters) }
            }
            Box(
                // No taller than the island, for taps too.
                Modifier.layout { m, k ->
                    val p = m.measure(k)
                    layout(p.width, minOf(p.height, height.value.roundToPx())) { p.place(0, 0) }
                }.clipToBounds().read(5),
            ) { section?.invoke() }
            MorphTitle(head, t, sizes, with(density) { band.toDp() }, g, name, Modifier.read(1))
            Box(Modifier.read(2)) { Buttons(t, buttons, joined = true) { 1f - g() } }
        },
        Modifier
            // (Not graphicsLayer: it's larger than the island, and TalkBack must find the rows beside it.)
            .overLayer { alpha = lerp(1f, back.value, off(off(g()))) }
            .pane(pane)
            .drawWithCache {
                val path = Path()
                val corner = SUNK_CORNER.toPx()
                onDrawBehind {
                    val at = g()
                    val q = off(at)
                    val r = surface(morph, size.width, at, height.value.toPx() - PILL_HEIGHT.toPx())
                    val cut = corner * (1f - at / FLAT)
                    if (look.veil) (morph.status + (ISLAND_TOP + height.value).toPx()).let { drawVeil(c.background, 0f, it - PILL_HEIGHT.toPx() / 2f, it + VEIL.toPx(), q) }
                    if (cut > 0f) {
                        path.pageCut(r.width, r.bottom + cut, cut)
                    } else {
                        // (Round before it's far in: a square card just off the edges looks cut.)
                        val round = corner * (3f * q).coerceAtMost(1f)
                        path.reset()
                        path.addRoundRect(RoundRect(r, CornerRadius(round)))
                        drawIslandShadow(look, path, r, round, alpha = q)
                    }
                    drawGlass(pane, path, r, lerp(t.surface, look.color, q), look.clear * q)
                }
            },
    ) { (ground, subtitle, chips, row, title, buttons), k ->
        val w = k.maxWidth
        val status = bars.getTop(this)
        val top = status + ABOVE.roundToPx()
        val start = START.roundToPx()
        val under = start + (sizes.mark + MARK_GAP).roundToPx()
        val b = buttons.measure(Constraints())
        val bx = w - SIDE.roundToPx() - b.width
        // (Beside the buttons in the island too, where a small title is larger than in the header.)
        val island = (bx - ISLAND_END.roundToPx() - 8.dp.roundToPx() - (SIDE + ISLAND_START).roundToPx()) / sizes.pill
        val n = title.measure(Constraints(maxWidth = minOf(bx - 8.dp.roundToPx() - start, island.toInt()).coerceAtLeast(0)))
        val s = subtitle.measure(Constraints(maxWidth = (w - under - START.roundToPx()).coerceAtLeast(0)))
        val f = chips.measure(Constraints(maxWidth = w))
        val sy = top + n.height + if (s.height > 0) 2.dp.roundToPx() else 0
        val fy = sy + s.height
        morph.status = status
        morph.edge = fy + f.height + (if (f.height > 0) BELOW_FILTERS else BELOW).roundToPx()
        morph.content = morph.edge + (SUNK_CORNER - TUCK).roundToPx()
        morph.travel = maxOf(morph.edge - status - (ISLAND_TOP + PILL_HEIGHT).roundToPx(), LEAST_TRAVEL.roundToPx())
        val edge = morph.edge
        val touch = ground.measure(Constraints.fixed(w, edge))
        val i = row.measure(Constraints(maxWidth = w - 2 * SIDE.roundToPx()))
        val islandY = status + ISLAND_TOP.roundToPx()
        val islandMid = islandY + PILL_HEIGHT.toPx() / 2f
        // What's under the title goes up with the lower edge, but slower, so it's faded before the edge or the title reaches it.
        fun aside(): Float = (surface(morph, w.toFloat(), g(), 0f).bottom - edge) * 0.4f
        layout(w, maxOf(edge + SUNK_CORNER.roundToPx(), status + (ISLAND_TOP + PILL_GROWN + UNDER_ISLAND).roundToPx())) {
            touch.place(0, 0)
            if (morph.whole) {
                s.placeWithLayer(under, sy) {
                    alpha = 1f - morph.at / GONE
                    translationY = aside()
                }
                f.placeWithLayer(0, fy) {
                    alpha = 1f - morph.at / GONE
                    translationY = aside()
                }
            }
            // (Not while the filters are there: it lies over them.)
            if (!morph.whole) i.place(SIDE.roundToPx(), islandY)
            n.placeWithLayer(start, top) {
                val scale = lerp(1f, sizes.pill, g())
                transformOrigin = TransformOrigin(0f, 0f)
                scaleX = scale
                scaleY = scale
                translationX = lerp(0f, (SIDE + ISLAND_START).toPx() - start, g())
                translationY = lerp(0f, islandMid - band * sizes.pill / 2f - top, g())
            }
            b.placeWithLayer(bx, top + (band - b.height) / 2) {
                translationX = -ISLAND_END.toPx() * g()
                translationY = (islandMid - top - band / 2f) * g()
            }
        }
    }
}

private operator fun <T> List<T>.component6(): T = get(5)

/** Icon, name and link mark, everything on the name's first line, [band] high; a name on two lines goes over into one, whose words start in the same place. */
@Composable
private fun MorphTitle(head: PageHead, t: HeaderTones, size: HeadSize, band: Dp, g: () -> Float, name: Modifier, modifier: Modifier) {
    Row(modifier) {
        Box(Modifier.height(band), contentAlignment = Alignment.Center) { HeadMark(head, size.mark) }
        Spacer(Modifier.width(MARK_GAP))
        Layout(
            {
                Txt(head.title, head.titleStyle ?: size.style, t.ink, maxLines = 2)
                Txt(head.title, head.titleStyle ?: size.style, t.ink)
            },
            Modifier.weight(1f, fill = false).then(name).testTag("list-title").clearAndSetSemantics { text = AnnotatedString(head.title); heading() },
        ) { (two, one), k ->
            val all = two.measure(k)
            val short = one.measure(k)
            val more = (all.height - short.height).coerceAtLeast(0)
            val line = band.roundToPx()
            val y = (line - short.height) / 2
            layout(maxOf(all.width, short.width), line + more) {
                if (more == 0) {
                    short.place(0, y)
                } else {
                    all.placeWithLayer(0, y) { alpha = (1f - g() / GONE).coerceAtLeast(0f) }
                    short.placeWithLayer(0, y) { alpha = (g() / GONE).coerceAtMost(1f) }
                }
            }
        }
        // @feature:share.view-link
        if (head.linkMark != null) {
            Spacer(Modifier.width(6.dp))
            Box(Modifier.height(band), contentAlignment = Alignment.Center) {
                Ico(LucidePaths.Link2, head.linkMark, 20.dp, modifier = Modifier.testTag("list-link-mark"), description = stringResource(R.string.sharelink_mark))
            }
        }
    }
}
