package com.ensydo.nativeapp.ui

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import org.json.JSONObject
import kotlin.math.abs
import kotlinx.coroutines.flow.collectLatest

/**
 * A group of a view a new task is written in, as the core's `AddGroup`: what puts it there (the
 * group's day, list, priority, tag) is the core's to say.
 */
@Immutable
data class PlusGroup(val kind: String, val date: String? = null, val listId: String? = null, val priority: Int = 0, val tag: String? = null) {
    /** A group of dates: a note has none, so it wouldn't be in it. */
    val dated get() = kind == "day" || kind == "later" || kind == "overdue" || kind == "evening"

    fun json(): JSONObject = JSONObject().put("kind", kind).apply {
        date?.let { put("date", it) }
        listId?.let { put("id", it) }
        if (kind == "priority") put("priority", priority)
        tag?.let { put("tag", it) }
    }
}

/** The group a view's rows under [head] are in; null: one that takes no new task (Completed, notes changed long ago). */
internal fun plusGroupOf(head: PartHead?): PlusGroup? = when (head) {
    // (An area's list: into that list, beside the row.)
    null, is PartHead.Section, is PartHead.Sublist -> PlusGroup("all")
    PartHead.Pinned -> PlusGroup("pinned")
    PartHead.Completed -> null
    is PartHead.Group -> if (head.kind == "earlier") null else PlusGroup(head.kind, head.date, head.listId, head.priority, head.tag)
}

/** Where + let go in a list adds its task (the core's add `Place`). */
@Immutable
sealed interface PlusSpot {
    /** Right above or below a row (`Place.beside`). */
    data class Next(val beside: Beside) : PlusSpot

    /** At the end of section [id] (its heading, folded or empty too; "": no section), of [list] on an area's board, which has several (null: the list on screen). */
    data class Section(val id: String, val list: String? = null) : PlusSpot

    /** At the end of the list's Pinned, added pinned (`Place.pinned`). */
    data object Pinned : PlusSpot

    /** An empty list: at its end. */
    data object End : PlusSpot

    /** A new routine, not a task, [at] a place among the routines (null: there are none here). [across]: they lie side by side, and part sideways ([PlusCell]). */
    data class Routine(val at: RoutineSpot?, val across: Boolean = false) : PlusSpot
}

/** + dragged into a list (the web's phone `add.drag`): it would add at [spot], a note while the finger is over New note's share of the outline, where it takes one ([notes]); only a note where it takes no task ([tasks]: the Notes view). */
@Immutable
data class PlusDrop(val spot: PlusSpot, val note: Boolean = false, val notes: Boolean = true, val tasks: Boolean = true)

/** A target beside the list while + is dragged. */
enum class PlusOver { Inbox, Cancel }

/** New task's share of the outline, the rest is New note's (the web's `TASK_SHARE`). */
internal const val TASK_SHARE = 0.68f

/** The room the rows make for the outline, which is as tall as a row. */
internal const val PLUS_ROOM_DP = 52f

/** How near +'s place the finger cancels, and how far it goes before that ends (dp; the web's). */
private const val HOME_IN = 12f
private const val HOME_OUT = 28f

/** The pressed +: that much larger, and higher (dp). */
internal const val PLUS_PRESSED = 1.06f
internal const val PLUS_UP = 3f

/** How near an edge the list scrolls, and how near +'s place it doesn't (dp). */
private const val EDGE = 72f

private const val HOME_STILL = 48f

/** How far beside a board's column the finger still counts as over it (dp): the gap between two, and the board's side. */
private const val BESIDE_COLUMN = 16f

/** + while it's dragged: the finger, and what letting go would do. */
@Stable
class PlusDrag {
    /** The finger (the root's px); null: + isn't dragged. */
    var at by mutableStateOf<Offset?>(null)

    /** How far + has followed the finger from its place (px). */
    var follow by mutableStateOf(Offset.Zero)

    /** Where in the list it would add (null: nowhere there). */
    var drop by mutableStateOf<PlusDrop?>(null)

    /** The time or day of the calendar it would add at ([Chrome.plusSlots]). */
    var slot by mutableStateOf<CalendarSpot?>(null)

    /** The target the finger is over instead. */
    var over by mutableStateOf<PlusOver?>(null)

    /** Counts up when a row says it's somewhere else while + is dragged ([rowMoved]): the outline goes with its gap. */
    internal var moves by mutableIntStateOf(0)
        private set

    fun rowMoved() {
        if (at != null || placed()) moves++
    }

    /** A new task's card stands for a place in the list, or its row is on its way there: that goes with its gap too ([PlusPlace]). */
    internal var placed: () -> Boolean = { false }

    /** Px per dp. */
    internal var px = 1f

    /** +'s own place, and the Inbox target's (null: there's none). */
    internal var home = Rect.Zero
    internal var inbox: Rect? = null

    /** Where the rows are clear of the header (px in the root), the page's left edge and width, and how much further in than usual its rows stand ([listMargin]). */
    internal var top = 0f
    internal var left = 0f
    internal var width = 0f
    internal var side = 0f

    /** + as it's drawn under the finger: where it has followed to, pressed (NavPill.kt). */
    internal fun lifted(): Rect = home.translate(follow.x, follow.y - PLUS_UP * px).inflate((PLUS_PRESSED - 1f) / 2f * home.width)

    /** The finger has been away from +'s place: back there, it cancels. */
    internal var away = false

    /** The finger has been over the list, above the bar. */
    internal var inList = false
}

/** A page of the calendar + can be dragged onto: it shows where the new task would go. */
interface PlusSlots {
    /** The time or day under [finger] (the root's px), shown there; null: outside its days, nothing shown. */
    fun aim(finger: Offset): CalendarSpot?

    /** + is let go or elsewhere: nothing shown. */
    fun clear()
}

/** A calendar's page whatever it shows (its schedule, or nothing yet): outside its days a drop adds nothing. */
internal object PlusNowhere : PlusSlots {
    override fun aim(finger: Offset): CalendarSpot? = null

    override fun clear() = Unit
}

/** The page's bar with its +, for the calendar, which doesn't know its host; null: no + to drag. */
internal val LocalPlusHost = staticCompositionLocalOf<Chrome?> { null }

/** [slots] takes + dragged onto it as long as this is on screen; near its edges [scroll] moves while [over]. */
// @feature:tasks.add-drag-plus
@Composable
internal fun PlusOnto(slots: PlusSlots, scroll: ScrollableState? = null, over: () -> Boolean = { true }) {
    val ui = LocalPlusHost.current ?: return
    if (scroll != null) PlusScrolls(ui, scroll, over)
    DisposableEffect(ui, slots) {
        ui.plusSlots += slots
        onDispose {
            ui.plusSlots -= slots
            slots.clear()
            // (Its time isn't the next page's.)
            ui.plus.slot = null
        }
    }
}

/** The spots of the rows ([rows], each task's bounds in the root) and headings ([heads]) on screen, with the height each parts the rows at. [subs]: the subtasks' rows; a new task goes below those right under its task. */
internal fun plusSpots(rows: Map<String, Rect>, heads: Map<PlusSpot, Rect> = emptyMap(), subs: Map<String, Rect> = emptyMap()): Map<PlusSpot, Float> {
    val out = LinkedHashMap<PlusSpot, Float>()
    val under = subs.values.filter { it.height > 2f }
    for ((id, r) in rows) {
        out[PlusSpot.Next(Beside(id, before = true))] = r.top
        var below = r.bottom
        while (true) below = under.firstOrNull { abs(it.top - below) < 1f }?.bottom ?: break
        out[PlusSpot.Next(Beside(id, before = false))] = below
    }
    for ((spot, r) in heads) out[spot] = r.bottom
    return out
}

/**
 * The spot nearest [y] (the root's px, where the rows are without the room they make). Only those
 * from [top] to [bottom] count, unless there's none. Null: nothing on screen takes it.
 */
internal fun plusSpotAt(spots: Map<PlusSpot, Float>, y: Float, top: Float = Float.NEGATIVE_INFINITY, bottom: Float = Float.POSITIVE_INFINITY): PlusSpot? {
    val seen = spots.filterValues { it in top..bottom }.ifEmpty { spots }
    return seen.minByOrNull { abs(it.value - y) }?.key
}

/** The new task's (or [note]'s) card + let go on [spot] opens; it grows from there when it was dragged there ([origin]). */
internal fun cardAt(spot: PlusSpot, note: Boolean = false, groups: Map<String, PlusGroup> = emptyMap(), origin: CardOrigin = CardOrigin.None): CardRequest = when (spot) {
    is PlusSpot.Next -> CardRequest(null, origin, beside = spot.beside.copy(group = groups[spot.beside.id]), note = note)
    is PlusSpot.Section -> CardRequest(null, origin, section = spot.id, list = spot.list, note = note)
    PlusSpot.Pinned -> CardRequest(null, origin, pinned = true, note = note)
    // (A routine's opens its editor: [plusDropsOn].)
    PlusSpot.End, is PlusSpot.Routine -> CardRequest(null, origin, note = note)
}

/** + can be dragged into the rows of [route] (not where what a new task gets may not show it: a saved filter, Assigned to me); let go there, a new task's or note's card opens at the spot; on the Inbox target, one for the Inbox. */
internal fun Chrome.plusDropsOn(route: Route, looking: Boolean = false) {
    // (Nor on a list or area only looked at: share.look-only.)
    plusDrops = !looking && when (route) {
        Route.Inbox, Route.Today, Route.Upcoming, Route.Calendar, is Route.List, is Route.Area, is Route.Tag, Route.Routines -> true
        is Route.View -> route.kind != Route.ViewKind.Assigned
        else -> false
    }
    // (Notes have no date.)
    plusNotes = route != Route.Today && route != Route.Upcoming
    // The Notes view: New note is the one spot (GiCPzQ4c).
    // @feature:notes.view
    plusTasks = route != Route.View(Route.ViewKind.Notes)
    plusToInbox = route != Route.Inbox
    // The Routines page's + makes routines: a tap on it never teaches adding a task by a drag.
    plusRoutines = route == Route.Routines
    plusTeaches = plusDrops && !plusRoutines
    onPlusDrop = { drop ->
        barCard = null
        cardTaskId = null
        val spot = drop?.spot
        if (spot is PlusSpot.Routine) {
            openRoutineEditor(RoutineEditing.New(spot = spot.at))
        } else {
            val origin = place?.takeIf { it.drop === drop }?.let { CardOrigin.Spot(it) } ?: CardOrigin.None
            card = drop?.let { cardAt(it.spot, it.note, plusGroups, origin) } ?: CardRequest(null, CardOrigin.None, inbox = true)
        }
    }
}

/** + dragged by [ch] (in +'s [plus] coordinates, pressed at [down]): + follows the finger, and the rows part at the spot nearest it. */
internal fun Chrome.plusMoved(ch: PointerInputChange, plus: LayoutCoordinates?, down: Offset, px: Float) {
    ch.consume()
    plusTo(ch.position - down, plus?.boundsInRoot() ?: Rect.Zero, plus?.localToRoot(down) ?: down, px)
}

/** + is [follow] from its place ([home], in the root), taken at [from]. */
internal fun Chrome.plusTo(follow: Offset, home: Rect, from: Offset, px: Float) {
    val drag = this.plus
    if (drag.at == null) {
        drag.home = home
        drag.px = px
        drag.away = false
        drag.inList = false
        // (Left open by a hold before: it would stand over where + goes.)
        holdMenu = false
    }
    drag.follow = follow
    drag.at = from + follow
    plusAim()
}

/** The finger is beside the list, over the open task or Browse's column: there + adds nothing. */
internal fun Chrome.plusBeside(finger: Offset): Boolean = listColumn?.contains(finger.x) == false

/** What letting go would do with the finger where it is (again while the list scrolls under it). */
internal fun Chrome.plusAim() {
    val d = plus
    val p = d.at ?: return
    val home = d.home.inflate((if (d.away && d.over != PlusOver.Cancel) HOME_IN else HOME_OUT) * d.px).contains(p)
    if (!home) d.away = true
    if (!home && p.y < d.home.top) d.inList = true
    d.over = when {
        home -> PlusOver.Cancel.takeIf { d.away }
        d.inbox?.inflate(8f * d.px)?.contains(p) == true -> PlusOver.Inbox
        else -> null
    }
    // (On its way along the bar to the Inbox, the rows stay put. A calendar's days beside + take it
    // from there too: a month's last week.)
    if (home || d.over != null || !d.inList && plusSlots.isEmpty() || plusBeside(p)) {
        d.drop = null
        plusSlot(null)
        return
    }
    if (plusSlots.isNotEmpty()) {
        plusSlot(p)
        return
    }
    d.slot = null
    // On a board, the column under the finger.
    val room = if (plusColumns.isEmpty()) plusRoom else plusColumns.values.mapNotNull { c -> c.off(p.x)?.let { c to it } }.minByOrNull { it.second }?.takeIf { it.second <= BESIDE_COLUMN * d.px }?.first
    val column = room?.takeIf { it.key != null }
    plusColumn = column
    if (column == null && plusColumns.isNotEmpty()) {
        d.drop = null
        return
    }
    room?.tell(this)
    // (The demo shows adding a task.)
    val spots = (column?.spots(this) ?: plusSpots(plusBounds, plusHeads, subBounds)).let { all -> if (plusDemo.playing) all.filterKeys { it !is PlusSpot.Routine } else all }
    // The rows below the gap show lower than they are: over the gap, the spot stays.
    val tall = PLUS_ROOM_DP * d.px
    val gap = d.drop?.let { spots[it.spot] }
    val y = when {
        gap == null || p.y <= gap -> p.y
        p.y < gap + tall -> gap
        else -> p.y - tall
    }
    // (Beside its tasks, a page's routines take only what's let go by them: on Today with none left,
    // far below them it's a new task. A board's have a column of their own.)
    val near = if (plusRoutines || column != null) Float.POSITIVE_INFINITY else tall
    val row = plusSpotAt(spots, y, d.top, d.home.bottom)?.takeUnless { it is PlusSpot.Routine && abs(spots.getValue(it) - y) > near }
    val spot = plusCellAt(if (plusDemo.playing) emptyMap() else plusCells, Offset(p.x, y), row?.let { abs(spots.getValue(it) - y) } ?: near, d.top, d.home.bottom) ?: row
    // At the same height (below one row, above the next) nothing changes.
    val kept = d.drop?.spot?.takeIf { spot != null && gap != null && spots[spot]?.let { s -> abs(gap - s) < 1f } == true }
    d.drop = (kept ?: spot)?.let {
        if (it is PlusSpot.Routine) return@let PlusDrop(it, notes = false)
        val notes = plusNotes && (it as? PlusSpot.Next)?.let { n -> plusGroups[n.beside.id]?.dated } != true
        // A notebook holds notes alone too (notes.notebook).
        val tasks = plusTasks && listShown?.notebook != true
        PlusDrop(it, note = notes && (!tasks || p.x - d.left - d.side > (d.width - 2 * d.side) * TASK_SHARE), notes = notes, tasks = tasks)
    }
}

/** The calendar's time or day at [finger], shown by the page it's on and by no other (null: none). */
private fun Chrome.plusSlot(finger: Offset?) {
    var slot: CalendarSpot? = null
    for (s in plusSlots) {
        if (slot == null && finger != null) slot = s.aim(finger)
        else s.clear()
    }
    plus.slot = slot
}

/** [finger] is by +'s own place, where nothing scrolls or turns. */
internal fun Chrome.plusHomeNear(finger: Offset): Boolean = plus.home.inflate(HOME_STILL * plus.px).contains(finger)

/** How fast the list scrolls under + (-1 up to 1 down): faster nearer the header or the bar, not by +'s own place. */
internal fun Chrome.plusScroll(): Float {
    val d = plus
    val p = d.at ?: return 0f
    if (d.over != null || !d.inList || plusBeside(p)) return 0f
    val edge = EDGE * d.px
    if (p.y < d.top + edge) return -((d.top + edge - p.y) / edge).coerceAtMost(1f)
    val from = d.home.bottom - edge
    if (p.y <= from || plusHomeNear(p)) return 0f
    return ((p.y - from) / edge).coerceAtMost(1f)
}

/**
 * + let go after a drag: its card opens for the spot or the Inbox, or nothing on Cancel. False
 * when it wasn't dragged, or to nowhere (back before it had left, along the bar): a tap then, so
 * a drag never does nothing.
 */
internal fun Chrome.plusLetGo(): Boolean {
    val at = plus.at
    val dragged = at != null
    val drop = plus.drop
    val slot = plus.slot
    val over = plus.over
    // (Over the calendar's header, or beside the list, it's still a drag: there a drop adds nothing.)
    val outside = plusSlots.isNotEmpty() && plus.inList || at != null && plus.away && plusBeside(at)
    // (Before the drag ends: the gap stays open.)
    if (dragged && drop != null && over == null && slot == null) place = PlusPlace(this, drop, plus.lifted(), plus.home).also { if (it.routine) it.expects() }
    plusEnd()
    if (!dragged || over == null && drop == null && slot == null && !outside) return false
    when {
        slot != null -> newTaskAt(slot)
        over == PlusOver.Inbox || drop != null -> onPlusDrop(drop)
    }
    if (!plusAway) place = null
    return true
}

/** + let go or the gesture ended: no spot, and + goes back to its place. */
internal fun Chrome.plusEnd() {
    plus.at = null
    plus.drop = null
    plusSlot(null)
    plus.over = null
    plus.follow = Offset.Zero
}

/** + under the finger while it's dragged ([PlusDrag.follow]); let go, it glides back. */
// @feature:tasks.add-drag-plus
@Composable
internal fun Modifier.plusFollows(ui: Chrome): Modifier {
    // Followed and read outside composition: a drag frame moves + without recomposing it.
    val at = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    val back = LocalMotion.current.tween<Offset>(EnsydoTokens.duration.move, easing = Ease.Out)
    LaunchedEffect(ui, back) {
        snapshotFlow { ui.plus.follow }.collectLatest { to -> if (to != Offset.Zero) at.snapTo(to) else at.animateTo(Offset.Zero, back) }
    }
    return graphicsLayer {
        val o = at.value
        translationX = o.x
        translationY = o.y
    }
}

/** This heading or empty list takes + dragged onto it ([spot]; null: not one that does): the rows part below it, or [above] it. */
// @feature:tasks.add-drag-plus
@Composable
internal fun Modifier.plusTarget(ui: Chrome, spot: PlusSpot?, above: Boolean = false): Modifier {
    spot ?: return this
    DisposableEffect(ui, spot) { onDispose { ui.plusHeads.remove(spot) } }
    return onGloballyPositioned {
        val r = it.boundsInRoot()
        val at = if (above) r.copy(bottom = r.top) else r
        if (ui.plusHeads.put(spot, at) != at) ui.plus.rowMoved()
    }
}

/**
 * The spot a list's heading is, for + dragged onto it: Pinned's while it's [folded] (else the end
 * of its rows is); a section's end where the core says its heading takes + (it shows no rows) or
 * it's folded (a section with rows shown takes + beside them: added at its end, the task could
 * land far below the heading); no other group's.
 */
internal fun plusSpotOf(head: PartHead?, folded: Boolean = false): PlusSpot? = when (head) {
    is PartHead.Section -> PlusSpot.Section(head.id).takeIf { head.plus || folded }
    PartHead.Pinned -> PlusSpot.Pinned.takeIf { folded }
    else -> null
}
