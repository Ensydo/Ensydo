package com.ensydo.nativeapp.ui

import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.util.lerp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.X
import kotlin.math.abs
import kotlin.math.max
import kotlinx.coroutines.flow.collectLatest

/**
 * The room a page's rows make where + dragged over them would add ([Chrome.plus]). Only drawing:
 * the page's rows are drawn in pieces, those below the gap lower, so no row is measured, placed or
 * recomposed for it, however long the list is, and every page's rows can do it. On a board each
 * column has its own, by its [key]: only what's in the column counts there ([mine]).
 */
@Stable
internal class PlusRoom(val key: String? = null) {
    private class Gap(val spot: PlusSpot, val from: Float, val to: Float)

    /** The gaps opening and closing; together they're one room wide while + goes from one to the next. */
    private var gaps by mutableStateOf(emptyList<Gap>())
    private val t = Animatable(1f)

    /** The list's top and left in the root (px), and its width. */
    internal var top = 0f
        private set
    internal var left = 0f
        private set
    private var width = 0f

    private var inset = 0f
    private var side = 0f

    /** What a section's title that stays under the header ([StuckHead]) covers besides, px. */
    private var cover = 0f

    fun covered(ui: Chrome, by: Float) {
        cover = by
        if (key == null) ui.plus.top = top + inset + cover
    }

    /** The list is at [bounds] (the root's px), its first [inset] px under the header, its rows [side] px further in than usual. */
    fun placed(ui: Chrome, bounds: Rect, inset: Float, side: Float) {
        top = bounds.top
        left = bounds.left
        width = bounds.width
        this.inset = inset
        this.side = side
        if (key == null || ui.plusColumn === this) tell(ui)
    }

    /** + is dragged over this list: where it is ([PlusDrag.top]). */
    internal fun tell(ui: Chrome) {
        ui.plus.top = top + inset + cover
        ui.plus.left = left
        ui.plus.width = width
        ui.plus.side = side
    }

    /** Where its rows start and end across the page (px in the root). */
    internal val rowsFrom get() = left + side
    internal val rowsTo get() = left + width - side

    /** How far [x] (the root's px) is beside the list; null: it isn't laid out yet. */
    internal fun off(x: Float): Float? = if (width <= 0f) null else max(0f, max(left - x, x - left - width))

    /** What's at [r] (the root's px) is in this list: a board's other columns have theirs beside it. */
    internal fun mine(r: Rect): Boolean = key == null || r.width > 0f && r.center.x in left..left + width

    /** Where + can go in this list ([plusSpots]). */
    internal fun spots(ui: Chrome): Map<PlusSpot, Float> =
        if (key == null) plusSpots(ui.plusBounds, ui.plusHeads, ui.subBounds)
        else plusSpots(ui.plusBounds.filterValues(::mine), ui.plusHeads.filterValues(::mine), ui.subBounds.filterValues(::mine))

    /** How far this list is drawn higher for a place in it ([plusLift]); a board's other columns stay. */
    private fun lift(ui: Chrome): Float = if (key == ui.liftKey) ui.plusLift() else 0f

    val open by derivedStateOf { gaps.isNotEmpty() }

    /** What's laid out at [y] (px in the list) is drawn this much lower. */
    internal fun shiftAt(ui: Chrome, y: Float): Float {
        var shift = -lift(ui)
        if (open) for (cut in cuts(ui)) if (cut.at <= y) shift += cut.moves
        return shift
    }

    /** Opens the gaps at [spots] and closes the others. */
    suspend fun to(spots: Set<PlusSpot>, spec: AnimationSpec<Float>) {
        val now = gaps.associate { it.spot to share(it) }
        gaps = (now.keys + spots).map { Gap(it, now[it] ?: 0f, if (it in spots) 1f else 0f) }
        t.snapTo(0f)
        t.animateTo(1f, spec)
        gaps = gaps.filter { it.to > 0f }
    }

    /** How often a gap already closing got its row late: what's left of it takes the full time again ([slower]). */
    var lates by mutableIntStateOf(0)
        private set

    /** A row came into a gap that's closing: the rows below go its height in what's left of the way, so that starts over. */
    fun slower() {
        lates++
    }

    private fun share(g: Gap) = lerp(g.from, g.to, t.value)

    /** How far the gap of [place] is open (0 to 1). */
    fun shareAt(place: PlusPlace): Float = shareOf(place.spot)

    /** Where the gaps to keep open are: + dragged over the list, a card standing for one, and the last one's until its row is there; a spot not on screen yet waits, but for one below a task still on its way ([keeps]). */
    fun wanted(ui: Chrome): Set<PlusSpot> {
        // (Read, for the rows that come.)
        ui.plus.moves
        // (On a board the columns make the room.)
        if (key == null && ui.plusColumns.isNotEmpty()) return emptySet()
        val spots = spots(ui)
        val drop = ui.plus.drop?.spot?.takeIf { key == null || ui.plusColumn === this }
        return (listOf(drop) + ui.places.map { p -> p.spot.takeIf { p.open && p.key == key } }).filterNotNull()
            .filterTo(LinkedHashSet()) { it in spots || it in ui.plusCells || keeps(ui, it) }
    }

    /** [spot] isn't on screen, but its gap stays; and an add another's opens by the gap of the one before, until that one's row is there. */
    private fun keeps(ui: Chrome, spot: PlusSpot): Boolean {
        val place = ui.places.firstOrNull { it.spot == spot }
        val before = place?.after?.takeIf { place.at.isNaN() } ?: return gaps.any { it.spot == spot }
        return before.open && gaps.any { it.spot == before.spot }
    }

    /** A place in the list where the rows part: at [at] (px in the list), as far as it's open ([share]): what's below is drawn [moves] px lower. */
    private class Cut(val spot: PlusSpot?, val at: Float, val share: Float, val moves: Float)

    /**
     * Where the rows part, from the top. The row of a task just added comes into its own gap: it
     * takes that much of the room, so what's below stays where it's drawn and glides from there.
     */
    private fun cuts(ui: Chrome): List<Cut> {
        val spots = spots(ui)
        val room = PLUS_ROOM_DP * ui.plus.px
        val out = ArrayList<Cut>(gaps.size + 1)
        for (g in gaps) {
            // (Side by side, the cells move by themselves: [aside].)
            if ((g.spot as? PlusSpot.Routine)?.across == true) continue
            val share = share(g)
            val place = ui.places.firstOrNull { it.spot == g.spot }
            val seen = spots[g.spot]?.let { it - top }
            val r = place?.id()?.let { ui.plusBounds[it] ?: ui.rowBounds[it] }?.takeIf(::mine)
            if (place != null && r == null && seen != null) place.at = seen
            when {
                r == null -> (seen ?: place?.base()?.takeUnless { it.isNaN() })?.let { out += Cut(g.spot, it, share, share * room) }
                here(place, r, share) -> out += Cut(g.spot, r.top - top, share, share * (room - r.height) - place.short(share))
                // It came in elsewhere: the gap closes where it was, and the row's own room opens there.
                else -> {
                    (seen ?: place.base().takeUnless { it.isNaN() })?.let { out += Cut(g.spot, it, share, share * room) }
                    if (place.id()?.let(place::stands) != true) out += Cut(null, r.bottom - top, share, -share * r.height)
                }
            }
        }
        return out.sortedBy { it.at }
    }

    /** The row [r] of the task added at [place] came in where its gap was: said once, a scroll later doesn't change it. */
    private fun here(place: PlusPlace, r: Rect, share: Float) = place.inGap ?: place.isNear(r).also {
        place.inGap = it
        // (Its gap still opening, for an add another right after the last; or closing, for a late row.)
        if (it) place.lacked(r.height, share)
    }

    /** The spots among cells side by side whose gaps are open, without those a place stands in. */
    internal fun cells(ui: Chrome): List<PlusSpot.Routine> =
        gaps.mapNotNull { g -> (g.spot as? PlusSpot.Routine)?.takeIf { s -> s.across && ui.places.none { it.spot == s } } }

    internal fun shareOf(spot: PlusSpot): Float = gaps.firstOrNull { it.spot == spot }?.let(::share) ?: 0f

    /** How much of its own [pitch] the cell laid out at [r] (the root's px) is drawn further along, for the gaps before it in its row. */
    internal fun aside(ui: Chrome, r: Rect, pitch: Float): Float {
        if (!open) return 0f
        ui.plus.moves
        var out = 0f
        for (g in gaps) {
            val spot = g.spot as? PlusSpot.Routine ?: continue
            if (!spot.across || spot.at == null) continue
            // (Its routine is there: it has the room itself.)
            if (ui.places.any { it.spot == spot && it.row() != null }) continue
            val at = ui.plusCells[spot]?.rect ?: continue
            if (abs(at.top - r.top) < 1f && r.left > at.left - 1f) out += share(g) * pitch
        }
        return out
    }

    /** Where the row standing for [place] is drawn, in the root (px), the list not raised; null: its spot isn't on screen. */
    fun rect(ui: Chrome, place: PlusPlace): Rect? {
        ui.plus.moves
        if (place.cell != null) return place.row() ?: ui.plusCells[place.spot]?.rect ?: place.cell.rect
        val px = ui.plus.px
        var shift = 0f
        var y: Float? = null
        var share = 0f
        for (cut in cuts(ui)) {
            if (cut.spot == place.spot) {
                y = cut.at + shift
                share = cut.share
                break
            }
            shift += cut.moves
        }
        val own = place.row()?.takeIf(::mine)
        if (y == null) return own
        val gap = Rect(left + side + 8f * px, top + y + 4f * px, left + width - side - 8f * px, top + y + (PLUS_ROOM_DP - 4f) * px)
        return if (own == null) gap else lerpRect(own.translate(0f, shift), gap, share)
    }

    /** How far down the outline is (px in the list), and how clearly it shows. */
    fun outline(ui: Chrome): Pair<Float, Float> {
        // (Read, so it goes with its gap when a scroll moves the rows under a finger held still.)
        ui.plus.moves
        var shift = 0f
        var y = 0f
        var shares = 0f
        for (cut in cuts(ui)) {
            // (A card's place has a row of its own: [PlaceRows].)
            if (cut.spot != null && ui.places.none { it.spot == cut.spot }) {
                y += (cut.at + shift) * cut.share
                shares += cut.share
            }
            shift += cut.moves
        }
        return if (shares == 0f) 0f to 0f else y / shares to shares.coerceAtMost(1f)
    }

    /** Where what's laid out at [y] (the root's px) is drawn. */
    internal fun drawnAt(ui: Chrome, y: Float): Float = y - lift(ui) + cuts(ui).filter { it.at <= y - top }.sumOf { it.moves.toDouble() }.toFloat()

    /** Whether what's drawn at [y] (px in the list) is drawn elsewhere than it is. */
    private fun movedAt(ui: Chrome, y: Float): Boolean {
        var shift = -lift(ui)
        if (!open && shift == 0f) return false
        for (cut in cuts(ui)) {
            if (y < cut.at + shift) break
            shift += cut.moves
        }
        return abs(shift) >= 1f
    }

    /**
     * While a gap is still closing over the page (its card gone), a tap on a row drawn elsewhere
     * than it is does nothing: it would be another row's. Scrolling goes on as ever.
     */
    fun taps(ui: Chrome) = Modifier.pointerInput(ui, this) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (!movedAt(ui, down.position.y)) return@awaitEachGesture
            do {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                event.changes.forEach { if (it.changedToUpIgnoreConsumed()) it.consume() }
            } while (event.changes.any { it.pressed })
        }
    }

    /** The list drawn with its gaps, higher by what the open card would cover of its place ([plusLift]). */
    fun parts(ui: Chrome, listState: LazyListState) = Modifier.drawWithContent {
        val lift = lift(ui)
        if (!open && lift == 0f) {
            drawContent()
            return@drawWithContent
        }
        // (Read, so a scroll under + draws the gap where its row went.)
        listState.layoutInfo
        val list = this
        var from = 0f
        var shift = -lift
        fun piece(to: Float) {
            if (to > from + shift && to > 0f) clipRect(0f, max(0f, from + shift), size.width, to) { translate(0f, shift) { list.drawContent() } }
        }
        for (cut in cuts(ui)) {
            piece(cut.at + shift)
            from = cut.at
            shift += cut.moves
        }
        piece(size.height)
    }
}

/** The page's [PlusRoom]: it follows + ([Chrome.plus]) and scrolls the list near its edges. */
@Composable
internal fun rememberPlusRoom(ui: Chrome, listState: LazyListState): PlusRoom {
    val room = remember(ui) { PlusRoom() }
    val spec = LocalMotion.current.tween<Float>(EnsydoTokens.duration.move, easing = Ease.Out)
    Parts(ui, room, spec)
    DisposableEffect(ui, room) {
        ui.plusRoom = room
        onDispose { if (ui.plusRoom === room) ui.plusRoom = null }
    }
    // The list sinks back where a card went at once ([PlusPlace.gone]).
    LaunchedEffect(ui, spec) {
        snapshotFlow { ui.sinking > 0f }.collectLatest { if (it) animate(ui.sinking, 0f, animationSpec = spec) { v, _ -> ui.sinking = v } }
    }
    PlaceGives(ui)
    PlusScrolls(ui, listState, over = { ui.plusColumns.isEmpty() })
    return room
}

/** [room]'s gaps open and close as + goes. */
@Composable
private fun Parts(ui: Chrome, room: PlusRoom, spec: AnimationSpec<Float>) = LaunchedEffect(room, spec) {
    snapshotFlow { room.lates to room.wanted(ui) }.collectLatest { (_, it) -> if (it.isNotEmpty() || room.open) room.to(it, spec) }
}

/**
 * The [PlusRoom] of a board's column [key], whose cards are [list]: + dragged over the column parts
 * its rows and scrolls it, once its [page]'s header has folded, as under a finger.
 */
// @feature:tasks.add-drag-plus
@Composable
internal fun rememberColumnRoom(ui: Chrome, key: String, list: LazyListState, page: ScrollableState? = null): PlusRoom {
    val room = remember(ui, key) { PlusRoom(key) }
    Parts(ui, room, LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out))
    DisposableEffect(ui, room) {
        ui.plusColumns[key] = room
        onDispose {
            if (ui.plusColumns[key] === room) ui.plusColumns.remove(key)
            if (ui.plusColumn === room) ui.plusColumn = null
        }
    }
    PlusScrolls(ui, list, over = { ui.plusColumn === room }) { by ->
        if (by > 0f) page?.dispatchRawDelta(by)?.takeIf { it != 0f } ?: list.scrollBy(by)
        else list.scrollBy(by).takeIf { it != 0f } ?: page?.dispatchRawDelta(by) ?: 0f
    }
    return room
}

/** A board's column's [list], drawn with the room it makes for +: its rows [side] further in than a page's, [gap] apart (cards: they part in the middle of it, the first one above itself too). */
@Composable
internal fun Modifier.plusColumn(ui: Chrome, room: PlusRoom, list: LazyListState, side: Dp = 0.dp, gap: Dp = 0.dp): Modifier {
    val (sidePx, gapPx) = with(LocalDensity.current) { side.toPx() to gap.toPx() }
    return onGloballyPositioned { room.placed(ui, Rect(it.positionInRoot(), it.size.toSize()), -gapPx / 2f, sidePx) }.then(room.taps(ui)).then(room.parts(ui, list))
}

/** Scrolls [state] ([scroll]) while + is near its edges and [over] it. */
@Composable
internal fun PlusScrolls(ui: Chrome, state: ScrollableState, over: () -> Boolean = { true }, scroll: suspend (Float) -> Float = { state.scrollBy(it) }) {
    val px = LocalDensity.current.density
    val isOver by rememberUpdatedState(over)
    val scrolls by rememberUpdatedState(scroll)
    // Frames are asked for only while the finger is near an edge.
    LaunchedEffect(ui, state, px) {
        val edge = derivedStateOf { ui.plusScroll() != 0f && isOver() }
        snapshotFlow { edge.value }.collectLatest { on ->
            var last = 0L
            while (on) {
                val now = withFrameNanos { it }
                // (By the time, not the frame: as fast at 120 Hz.)
                val seconds = if (last == 0L) 0f else ((now - last) / 1e9f).coerceAtMost(0.05f)
                last = now
                if (seconds == 0f) continue
                // (Where the last frame's scroll put the rows.)
                ui.plusAim()
                if (scrolls(ui.plusScroll() * SCROLL_DP * px * seconds) == 0f) break
            }
        }
    }
}

/** The list's fastest scroll under +, dp a second. */
private const val SCROLL_DP = 960f

/** The spot or target letting go would take, clearly stronger than the quiet ones. */
internal val EnsydoColors.plusLit get() = state.copy(alpha = if (dark) 0.28f else 0.16f)

/** The outline of the task or note + would add, in the room the rows made: two spots side by side, New task's and New note's, the one under the finger lit. [margin]: the rows' ([LocalListMargin]). */
// @feature:tasks.add-drag-plus
@Composable
internal fun PlusOutline(ui: Chrome, room: PlusRoom, margin: Dp = 0.dp) {
    PlaceRows(ui, room)
    if (!room.open) return
    CellGhosts(ui, room)
    // (Closing, it stays as it was let go.)
    val last = remember { mutableStateOf<PlusDrop?>(null) }
    val now = ui.plus.drop
    // (A card's place takes its outline over.)
    if (now != null && now.spot !in ui.plusCells) last.value = now else if (ui.places.isNotEmpty()) last.value = null
    val drop = last.value ?: return
    PlusKinds(
        drop,
        Modifier
            .fillMaxWidth()
            .height(PLUS_ROOM_DP.dp)
            .graphicsLayer {
                val (y, shown) = room.outline(ui)
                translationY = y
                alpha = shown
            }
            .testTag("plus-drop")
            .padding(horizontal = 8.dp + margin, vertical = 4.dp),
    )
}

/** While + is dragged, in the bar's place: Cancel where + was ([homeEnd], [homeBottom] from the corner, [size]), and the Inbox. */
// @feature:tasks.add-drag-plus
@Composable
internal fun BoxScope.PlusTargets(ui: Chrome, homeEnd: Dp, homeBottom: Dp, size: Dp, inboxBottom: Dp, inboxHeight: Dp) {
    val on by remember(ui) { derivedStateOf { ui.plus.at != null } }
    val shown by animateFloatAsState(if (on) 1f else 0f, LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "plusTargets")
    if (!on && shown == 0f) return
    val c = LocalColors.current
    val cancel = stringResource(R.string.add_drag_cancel)
    val over by remember(ui) { derivedStateOf { ui.plus.over } }
    val appears = Modifier.graphicsLayer {
        alpha = shown
        scaleX = lerp(0.85f, 1f, shown)
        scaleY = scaleX
    }
    Box(
        Modifier
            .align(Alignment.BottomEnd)
            .padding(end = homeEnd, bottom = homeBottom)
            .size(size)
            .then(appears)
            .clip(CircleShape)
            .background(c.popover)
            .background(if (over == PlusOver.Cancel) c.plusLit else c.fillQuiet)
            .semantics {
                contentDescription = cancel
                selected = over == PlusOver.Cancel
            }
            .testTag("add-drop-cancel"),
        contentAlignment = Alignment.Center,
    ) { Ico(LucidePaths.X, if (over == PlusOver.Cancel) c.foreground else c.mutedForeground, 24.dp) }
    if (ui.plusToInbox) {
        DisposableEffect(ui) { onDispose { ui.plus.inbox = null } }
        val lit = over == PlusOver.Inbox
        Row(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = inboxBottom)
                .height(inboxHeight)
                .onGloballyPositioned { ui.plus.inbox = it.boundsInRoot() }
                .then(appears)
                .drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, this.size, this.size.height / 2f) }
                .clip(CircleShape)
                .background(c.popover)
                .background(if (lit) c.plusLit else c.popover)
                .padding(horizontal = 22.dp)
                .semantics { selected = lit }
                .testTag("add-drop-inbox"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Inbox, c.foreground, 22.dp)
            Spacer(Modifier.width(10.dp))
            Txt(stringResource(R.string.list_inbox), Type.rowTitle, c.foreground)
        }
    }
}
