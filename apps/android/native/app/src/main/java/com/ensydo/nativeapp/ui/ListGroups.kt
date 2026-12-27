package com.ensydo.nativeapp.ui

import kotlin.math.abs
import kotlinx.coroutines.delay
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp

/*
 * Lists as groups (P8CiNqqg, DevSwitches.ListGroups): each section a rounded container of its
 * rows, large corners at its ends and small ones where two rows meet, as Material 3's segmented
 * lists. This file is the shape: where a row stands in its group ([GroupPlace], pure), what it
 * stands on ([RowGround], read when drawn only) and the looks to choose from ([GroupLook]).
 */

/** One edge of a row in its group: the group's end, against another row, or beside the gap a lifted row left or would fill. */
enum class Edge(internal val outer: Float) { Outer(1f), Inner(0f), Open(0.45f) }

/** Where a row stands in its group: its two edges, and whether a hairline parts it from the row above ([GroupLook.line]). */
@Immutable
data class GroupPlace(val top: Edge, val bottom: Edge, val line: Boolean = false) {
    companion object {
        val Single = GroupPlace(Edge.Outer, Edge.Outer)
    }
}

/** The place of row [index] of [size]; [headed]: the group's heading stands on it too, above its rows. */
fun groupPlace(index: Int, size: Int, headed: Boolean = false) = GroupPlace(
    top = if (index == 0 && !headed) Edge.Outer else Edge.Inner,
    bottom = if (index == size - 1) Edge.Outer else Edge.Inner,
    line = index > 0,
)

/** The place of a heading that stands on its group: alone when folded or without rows. */
fun headPlace(alone: Boolean) = if (alone) GroupPlace.Single else GroupPlace(Edge.Outer, Edge.Inner)

/**
 * The places of a group's rows while a row is lifted: the lifted one is row [removed] of its [size]
 * (null: from another group) and would drop before row [slot] ([size]: at the end; null: in another
 * group). Each stands where it would after the drop, its edge beside the lifted row's gap open.
 * Only the rows whose place can change, by index (-1: the heading, when [headed]), so a long group costs no more.
 */
fun dragPlaces(size: Int, removed: Int?, slot: Int?, headed: Boolean = false): Map<Int, GroupPlace> {
    val count = size - (if (removed != null) 1 else 0) + (if (slot != null) 1 else 0)
    // Where the lifted row would be.
    val gap = slot?.let { s -> if (removed != null && removed < s) s - 1 else s }
    fun after(i: Int) = i - (if (removed != null && removed < i) 1 else 0) + (if (slot != null && slot <= i) 1 else 0)
    val near = listOf(0, 1, size - 2, size - 1) + (removed?.let { listOf(it - 1, it + 1) }.orEmpty()) + (slot?.let { (it - 2..it + 1).toList() }.orEmpty())
    return buildMap {
        for (i in near) {
            if (i !in 0 until size || i == removed) continue
            val at = after(i)
            put(
                i,
                GroupPlace(
                    top = if (gap == at - 1) Edge.Open else if (at == 0 && !headed) Edge.Outer else Edge.Inner,
                    bottom = if (gap == at + 1) Edge.Open else if (at == count - 1) Edge.Outer else Edge.Inner,
                    line = at > 0 && gap != at - 1,
                ),
            )
        }
        if (headed) put(-1, GroupPlace(Edge.Outer, if (gap == 0) Edge.Open else if (count == 0) Edge.Outer else Edge.Inner))
    }
}

/**
 * A look for the groups (the switch's options). [headed]: the heading stands on the group, as its
 * top; else above it. [line]: rows part by a hairline from the title on, not by a [gap].
 * [fill], [cap] and [strong] (a selected or lifted row) are how much of the group's colour is
 * mixed over the page, light and dark.
 */
@Immutable
class GroupLook(
    val outer: Dp,
    val inner: Dp,
    val gap: Dp,
    /** The room above a group's heading. */
    val between: Dp,
    /** The same after a section that is its heading alone (folded or empty): such headings stand closer. */
    val afterBare: Dp,
    val headed: Boolean,
    val line: Boolean,
    private val fill: Pair<Float, Float>,
    private val cap: Pair<Float, Float>,
    /** No list colour: every group is a plain item, on a [GreyPage]. */
    val neutral: Boolean = false,
) {
    fun tint(tone: Color, c: EnsydoColors, items: ItemTone = ItemTone.Usual): GroupTint {
        if (neutral) return c.greyPage.let { g -> items.on(g, tone).let { item -> GroupTint(item, Ok.mix(g.foreground, item, 0.10f).readOn(g.foreground, g.item), g.background, null, g.border, g) } }
        fun over(by: Pair<Float, Float>) = Ok.mix(tone, c.background, if (c.dark) by.second else by.first)
        return GroupTint(over(fill), over(STRONG), over(cap), if (headed) Ok.mix(tone, c.foreground, HEAD_INK).readOn(over(cap), c.foreground) else null, over(LINE), c)
    }

    companion object {
        /** Segments: soft tints, the heading above in its colour. */
        private val A = GroupLook(EnsydoTokens.radius.card, EnsydoTokens.radius.segment, 2.dp, 32.dp, 20.dp, headed = false, line = false, fill = 0.11f to 0.16f, cap = 0f to 0f)

        /** Capped: the heading is the group's first segment, in a deeper tint. */
        private val B = GroupLook(EnsydoTokens.radius.popover, EnsydoTokens.radius.segment, 2.dp, 16.dp, 16.dp, headed = true, line = false, fill = 0.08f to 0.12f, cap = 0.24f to 0.32f)

        /** Sheets: one unbroken surface, its heading in it, hairlines between the rows. */
        private val C = GroupLook(EnsydoTokens.radius.island, 0.dp, 0.dp, 16.dp, 16.dp, headed = true, line = true, fill = 0.11f to 0.16f, cap = 0.11f to 0.16f)

        /** Neutral: A's shape on plain surfaces, a step lighter than the page. */
        private val D = GroupLook(EnsydoTokens.radius.card, EnsydoTokens.radius.segment, 2.dp, 32.dp, 20.dp, headed = false, line = false, fill = 0f to 0f, cap = 0f to 0f, neutral = true)

        private val STRONG = 0.24f to 0.33f
        private val LINE = 0.20f to 0.27f

        /** How much of its colour a heading keeps on its group: the rest is the text's, for contrast. */
        private const val HEAD_INK = 0.72f

        /** The look picked on this device; null: today's rows. */
        @Composable
        fun picked(): GroupLook? = named(devPick(DevSwitches.ListGroups))

        internal fun named(look: String?): GroupLook? = when (look) {
            "A" -> A
            "B" -> B
            "C" -> C
            "D" -> D
            else -> null
        }
    }
}

/** The items of a neutral look (DevSwitches.ItemDay …): [by] % darker in the light, lighter in the dark, with [tint] % of the list's colour. */
@Immutable
data class ItemTone(val by: Int, val tint: Int) {
    /** On [g], a grey page, for a list in [tone] (the app's accent: it has none); never so far that text wouldn't read. */
    internal fun on(g: EnsydoColors, tone: Color): Color {
        if (this == Usual) return g.item
        val step = Ok.mix(if (g.dark && by > 0) g.foreground else Color.Black, g.item, abs(by) / 100f)
        return (if (tint > 0 && tone != g.primary) Ok.mix(tone, step, tint / 100f) else step).readOn(g.foreground, g.item)
    }

    companion object {
        val Usual = ItemTone(0, 0)

        @Composable
        fun picked(dark: Boolean) = if (dark) ItemTone(devValue(DevSwitches.ItemNight), devValue(DevSwitches.ItemNightTint)) else ItemTone(devValue(DevSwitches.ItemDay), devValue(DevSwitches.ItemDayTint))
    }
}

/** A group's colours: its rows', a selected or lifted row's, its heading's ([ink] on it) and its hairlines'. */
@Immutable
class GroupTint(val fill: Color, val strong: Color, val cap: Color, val ink: Color?, val line: Color, page: EnsydoColors) {
    /** The page's colours as they read on its rows, and on a selected or lifted one. */
    val colors by lazy(LazyThreadSafetyMode.NONE) { page.onTint(fill) }
    val strongColors by lazy(LazyThreadSafetyMode.NONE) { page.onTint(strong) }
    /** A headed look's heading: its hint, and its quiet icons (the folded chevron, the section's ⋯). */
    val hint by lazy(LazyThreadSafetyMode.NONE) { page.subtleForeground.readOn(cap, page.foreground) }

    /** An icon's [color] as it shows on the heading. */
    fun icon(color: Color) = color.readOn(cap, foreground, SHOWS)
    private val foreground = page.foreground
}

/** A page's groups: the look and each group's colours by its key, worked out once per model. */
@Immutable
class PageGroups(val look: GroupLook, private val tints: Map<String, GroupTint>) {
    fun tint(key: String): GroupTint = tints.getValue(key)

    /** The colour of [key]'s heading where it and its rows are one surface; null: they aren't. */
    fun cap(key: String): Color? = if (look.headed && look.gap == 0.dp) tints[key]?.cap else null
}

/** The room above a heading, which sets it apart without a line (the web's mt-8 on touch). */
internal val SECTION_GAP = 32.dp

/**
 * The room above a heading on a page with these groups (null: the plain list). None above the page's
 * [first] (VlLMJCWB): it parts one group from the last, and the page's edge has its own 16 dp.
 * [bare]: after a section that is its heading alone ([GroupLook.afterBare]).
 */
internal fun PageGroups?.above(first: Boolean = false, bare: Boolean = false): Dp = when {
    first -> 0.dp
    this == null -> SECTION_GAP
    else -> if (bare) look.afterBare else look.between
}

/**
 * The groups of a page whose groups' colours are [tones] (by key; null: [base], the page's own),
 * or null with the switch off.
 */
@Composable
fun rememberPageGroups(tones: Map<String, Color?>, base: Color = LocalColors.current.primary): PageGroups? {
    val look = GroupLook.picked() ?: return null
    val c = LocalColors.current
    val items = ItemTone.picked(c.dark)
    return remember(look, tones, base, c, items) {
        // Most groups share a few colours: each is mixed once.
        val mixed = HashMap<Color, GroupTint>()
        PageGroups(look, tones.mapValues { (_, tone) -> mixed.getOrPut(tone ?: base) { look.tint(tone ?: base, c, items) } })
    }
}

/**
 * What a row stands on: its group's surface with the corners of its place. The corners glide when
 * the place changes (a neighbour lifted, ticked off or moved in) and are read only while drawing.
 */
@Stable
class RowGround(
    val look: GroupLook,
    val tint: GroupTint,
    private val top: State<Float>,
    private val bottom: State<Float>,
    private val place: State<GroupPlace>,
    /** How far every corner is rounded beyond its place: a row swiped, selected or lifted. */
    private val round: State<Float>? = null,
) {
    val line: Boolean get() = look.line && place.value.line

    fun rounded(by: State<Float>) = RowGround(look, tint, top, bottom, place, by)

    private fun radius(edge: State<Float>): Dp = lerp(look.inner, look.outer, maxOf(edge.value, round?.value ?: 0f))

    /** Its shape now. Read it while drawing. */
    fun shape(): RoundedCornerShape = radius(top).let { t -> radius(bottom).let { b -> RoundedCornerShape(t, t, b, b) } }
}

/** The ground of the row (or heading) being drawn; null: the plain list. */
val LocalRowGround = staticCompositionLocalOf<RowGround?> { null }

/** The look of the page's groups; null: the plain list. */
val LocalGroupLook = staticCompositionLocalOf<GroupLook?> { null }

/** A page of [groups] (null: the plain list): its rows know the look, and a neutral one's page is grey. */
@Composable
fun GroupedPage(groups: PageGroups?, content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalGroupLook provides groups?.look) { GreyPage(groups?.look?.neutral == true) { content() } }

internal val noPlaces: State<Map<Any, GroupPlace>> = mutableStateOf(emptyMap())

/** Draws [content] (a row, or a heading of a headed look) as an item of [group] of [groups], at [place], or where [moved] has item [key] now. */
@Composable
fun Grounded(groups: PageGroups?, group: String, place: GroupPlace, key: Any = group, moved: State<Map<Any, GroupPlace>> = noPlaces, content: @Composable () -> Unit) {
    if (groups == null) return content()
    val still by rememberUpdatedState(place)
    // Only a change of this item's own place recomposes it.
    val now = remember(key, moved) { derivedStateOf { moved.value[key] ?: still } }
    val spec = LocalMotion.current.tween<Float>(EnsydoTokens.duration.move, easing = Ease.Out)
    val top = animateFloatAsState(now.value.top.outer, spec, label = "groundTop")
    val bottom = animateFloatAsState(now.value.bottom.outer, spec, label = "groundBottom")
    val tint = groups.tint(group)
    val ground = remember(groups.look, tint, now) { RowGround(groups.look, tint, top, bottom, now) }
    CompositionLocalProvider(LocalRowGround provides ground, LocalColors provides tint.colors, content = content)
}

/** A heading of [group]: on the group's ground in a headed look ([alone]: folded or empty), else as it is. */
@Composable
fun GroupHead(groups: PageGroups?, group: String, alone: Boolean, key: Any = group, moved: State<Map<Any, GroupPlace>> = noPlaces, content: @Composable () -> Unit) =
    Grounded(groups?.takeIf { it.look.headed }, group, headPlace(alone), key, moved, content)

/** Every item glides to its new place, so sections move as one when another folds, not their rows alone. [unfolded]: it's in a group just opened ([rememberUnfolded]). */
@Composable
fun LazyItemScope.groupGlide(landing: Boolean = false, unfolded: Boolean = false): Modifier =
    Modifier.animateItem(fadeInSpec = if (unfolded) oncePlaced() else null, placementSpec = rowGlides(landing), fadeOutSpec = null)

/** How a row glides to its new place; not where something else moves it: a drop [landing], or a new task's place it comes into ([PlusRoom]). */
@Composable
fun rowGlides(landing: Boolean = false): FiniteAnimationSpec<IntOffset>? =
    if (landing || LocalPlusHost.current?.landing != null) null else LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out)

/** A row that leaves its group (ticked off, folded away) fades where it was while the others close up; it just goes in the plain list. */
@Composable
fun rowLeaves(groups: PageGroups?, landing: Boolean = false): FiniteAnimationSpec<Float>? =
    if (groups == null || landing) null else LocalMotion.current.tween(EnsydoTokens.duration.fade, easing = Ease.CssEaseOut)

/** The row of the task just added, and those of a group just [unfolded], show once what's below has made room, not on top of it; every other row is there at once. */
@Composable
fun rowArrives(ui: Chrome, id: String, unfolded: Boolean = false): FiniteAnimationSpec<Float>? =
    if (unfolded || (ui.landing == null && ui.adds.newest == id)) oncePlaced() else null

/** Fades in as the items below come to rest. */
@Composable
private fun oncePlaced(): FiniteAnimationSpec<Float> =
    LocalMotion.current.tween(EnsydoTokens.duration.fade, delayMillis = EnsydoTokens.duration.move - EnsydoTokens.duration.fade, easing = Ease.CssEaseOut)

/** Which of the [folded] groups were just opened, while their rows come in. */
@Composable
fun rememberUnfolded(folded: Set<String>): Set<String> {
    val last = remember { arrayOf(folded) }
    var opened by remember { mutableStateOf(emptySet<String>()) }
    if (folded != last[0]) {
        opened = last[0] - folded
        last[0] = folded
    }
    LaunchedEffect(folded) {
        // Not tied to the animations: rows a sync adds later are there at once.
        delay(2L * EnsydoTokens.duration.move)
        opened = emptySet()
    }
    return opened
}

/** [rememberUnfolded] for one block. */
@Composable
fun rememberUnfolded(folded: Boolean): Boolean = rememberUnfolded(if (folded) setOf("") else emptySet()).isNotEmpty()

/** The room for a row not read yet, on its group's ground: a one-line task's [height] in the plain list. */
@Composable
fun RowRoom(height: Dp, modifier: Modifier = Modifier) {
    val ground = LocalRowGround.current
    if (ground == null) {
        Spacer(modifier.fillMaxWidth().height(height))
    } else {
        Spacer(modifier.padding(bottom = ground.look.gap).groundFill(ground, ground.tint.fill).groundLine(ground).fillMaxWidth().height(height + GROUP_AIR * 2))
    }
}

/** Clips to the ground's shape as it is now. */
fun Modifier.clipTo(ground: RowGround): Modifier = graphicsLayer {
    clip = true
    shape = ground.shape()
}

/** Fills the ground's shape with [color], [inset] from each side; [shadow] under it for a lifted row. */
fun Modifier.groundFill(ground: RowGround, color: Color, inset: Dp = GROUP_MARGIN, shadow: List<ShadowLayer>? = null): Modifier = drawWithCache {
    val side = inset.toPx()
    val area = Size(size.width - 2 * side, size.height)
    val outline = ground.shape().createOutline(area, layoutDirection, this)
    onDrawBehind {
        if (shadow != null) drawShadowLayers(shadow, Offset(side, 0f), area, ground.look.outer.toPx().coerceAtMost(area.height / 2))
        drawContext.transform.translate(side, 0f)
        drawOutline(outline, color)
        drawContext.transform.translate(-side, 0f)
    }
}

/** The hairline above a row, from its title to the group's end; [indent]: a sub-row's. */
fun Modifier.groundLine(ground: RowGround, indent: Dp = 0.dp, hidden: () -> Boolean = { false }): Modifier = if (!ground.look.line) this else drawWithCache {
    val from = Offset((GROUP_MARGIN + GROUP_PAD + CONTENT_START + indent).toPx(), 0f)
    val area = Size(size.width - from.x - (GROUP_MARGIN + GROUP_PAD + 8.dp).toPx(), 1.dp.toPx())
    onDrawBehind { if (ground.line && !hidden()) drawRect(ground.tint.line, from, area) }
}

/**
 * The frame of a row that isn't a task's (a routine's, an event's): 8 dp from the sides with the
 * row's corners, or an item of its group ([LocalRowGround]).
 */
@Composable
fun Modifier.rowFrame(): Modifier {
    val ground = LocalRowGround.current
        ?: return padding(horizontal = 8.dp).clip(RoundedCornerShape(EnsydoTokens.radius.row))
    return padding(bottom = ground.look.gap)
        .groundFill(ground, ground.tint.fill)
        .groundLine(ground)
        .padding(horizontal = GROUP_MARGIN)
        .clipTo(ground)
        .fillMaxWidth()
        .padding(horizontal = GROUP_PAD, vertical = GROUP_AIR)
}

/** From the screen's side to a group, from a group's side to its rows' own padding, and the rows' extra room above and below. */
internal val GROUP_MARGIN = 12.dp
internal val GROUP_PAD = 4.dp
internal val GROUP_AIR = 2.dp

/** From a group's row's own box to its title: 8 dp and the 30 dp checkbox. */
private val CONTENT_START = 38.dp
