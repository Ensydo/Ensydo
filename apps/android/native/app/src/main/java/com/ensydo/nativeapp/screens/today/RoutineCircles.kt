package com.ensydo.nativeapp.screens.today

import com.ensydo.nativeapp.screens.list.headingIcon
import com.ensydo.nativeapp.screens.list.HEAD_HEIGHT
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.plusCell
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.screens.routines.RoutineFaces
import kotlinx.coroutines.delay
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.routines.RoutineIcon
import com.ensydo.nativeapp.screens.routines.RoutineSpot
import com.ensydo.nativeapp.screens.routines.routineBelow
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.progressText
import com.ensydo.nativeapp.screens.routines.routineInk
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.toEdges
import com.ensydo.nativeapp.ui.LocalListMargin
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.tap

/** A circle, the least room one takes in the row with the gap after it, the row's inset, and the ring's line. */
private val CIRCLE = 48.dp
private val PITCH = 64.dp

/** The most room a circle gets when they all fit: long names show more. */
private val WIDE_PITCH = 84.dp
private val GAP = 2.dp
private val INSET = 8.dp
private val RING = 4.dp
private val FACE = 16.dp
private val MARK = 20.dp

/** How long a circle says how far it is ("2/4") in its name's place after a tap. */
private const val SAID_MS = 2_000L

/** From this text size on, the circles stand further apart. */
private const val LARGE_TEXT = 1.3f

/**
 * The routines due today as circles above Today's tasks
 * (j8hF0ROI): "Routines ›" opens them all ([onAll]), a circle's tap does
 * what a row's check does, its name with the chevron or holding it opens its details (B5TGSvA3), and the last one makes a new
 * routine. With none due, [none] says why, and [onClose] is the hint's ×.
 */
// @feature:habits.today-strip
@Composable
internal fun RoutineCircles(
    routines: List<ListRoutine>,
    taps: RoutineTaps,
    onAll: () -> Unit,
    modifier: Modifier = Modifier,
    faces: RoutineFaces = emptyMap(),
    none: NoneDue = NoneDue.Hidden,
    onClose: () -> Unit = {},
    /** What follows starts with empty room (a heading does), so it may come up over the names' own. */
    tuck: Boolean = true,
    /** The page + is dragged over: let go among the circles, a new routine there. */
    plus: Chrome? = null,
) {
    val c = LocalColors.current
    val large = LocalDensity.current.fontScale >= LARGE_TEXT
    Column(modifier.fillMaxWidth().testTag("routine-circles")) {
        Row(
            Modifier
                .padding(horizontal = 8.dp)
                .clip(RoundedCornerShape(EnsydoTokens.radius.row))
                .tap(onClick = onAll)
                // (As high as the page's other headings, so the room above it is theirs.)
                .heightIn(min = HEAD_HEIGHT)
                .padding(horizontal = 8.dp)
                .semantics { heading() }
                .testTag("routines-all"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Repeat, c.mutedForeground, headingIcon())
            Spacer(Modifier.width(6.dp))
            Txt(stringResource(R.string.list_habits), Type.listSection, c.foreground)
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
        }
        if (routines.isEmpty()) {
            NoneDueRow(taps.add, none, onClose, plus)
            return@Column
        }
        val order = steadyOrder(routines, plus)
        // (The row scrolls under the screen's edges, starting where the page's rows do.)
        val margin = LocalListMargin.current
        val inset = INSET + margin
        BoxWithConstraints(Modifier.toEdges(margin).fillMaxWidth()) {
            val grow = if (large) 1.2f else 1f
            val untitled = stringResource(R.string.untitled)
            val said = order.map { it.name.ifEmpty { untitled } }
            // (Further apart when a long word needs it: "Zähneputzen" stays whole.)
            val least = (rememberWidestWord(said, WIDE_PITCH * grow - GAP) + GAP).coerceAtLeast(PITCH * grow)
            val width = circlePitch(maxWidth, order.size + if (taps.add != null) 1 else 0, least, WIDE_PITCH * grow, inset) - GAP
            val names = rememberNameRoom(said, width)
            LazyRow(
                contentPadding = PaddingValues(horizontal = inset),
                horizontalArrangement = Arrangement.spacedBy(GAP),
                modifier = (if (tuck) Modifier.tucked(names.spare) else Modifier).testTag("routine-row"),
            ) {
                items(order, key = { it.id }, contentType = { "routine" }) { r ->
                    val (before, after) = todaySpots(order, r, across = true)
                    Box(Modifier.plusCell(plus, r.id, before, after, width + GAP, CIRCLE)) { RoutineCircle(r, taps, faces[r.listId].orEmpty(), width, names.height, routineBelow(plus, todayBelow(r))) }
                }
                taps.add?.let { add ->
                    item(key = "new", contentType = "new") { Box(Modifier.plusCell(plus, null, null, null, width + GAP)) { NewCircle(add, width, names.height) } }
                }
            }
        }
    }
}

/**
 * How far apart the circles stand: [count] that fit in [width] share it, from [least] up to [most];
 * more than fit stand wide enough that the last one on screen is cut in half, which says that there
 * are more. [inset]: the row's, at either end.
 */
internal fun circlePitch(width: Dp, count: Int, least: Dp, most: Dp, inset: Dp = INSET): Dp {
    val room = width - inset
    if (least * count - GAP + inset <= room) return ((room - inset + GAP) / count.coerceAtLeast(1)).coerceIn(least, most)
    val whole = (room / least - 0.5f).toInt().coerceAtLeast(1)
    return room / (whole + 0.5f)
}

/**
 * Where + may make a new routine by [r] among Today's [shown]: above (or left of) it, and after the
 * last one. The core puts the ones done today after the rest, and a new one isn't done: so only
 * among those still open, or before the first when all are done.
 */
// @feature:tasks.add-drag-plus
internal fun todaySpots(shown: List<ListRoutine>, r: ListRoutine, across: Boolean = false): Pair<PlusSpot.Routine?, PlusSpot.Routine?> {
    val last = shown.lastOrNull { !it.done }
    val before = PlusSpot.Routine(RoutineSpot.Beside(r.id, before = true, category = ""), across).takeIf { if (last == null) r === shown.first() else !r.done }
    val after = PlusSpot.Routine(RoutineSpot.Beside(r.id, before = false, category = ""), across).takeIf { r === last }
    return before to after
}

/** The spot right below [r] of Today's; null: it's done, and a new one isn't. */
internal fun todayBelow(r: ListRoutine): RoutineSpot? = RoutineSpot.Beside(r.id, before = false, category = "").takeUnless { r.done }

/** [routines] in the order they were first shown in: the core puts done ones last, but a circle doesn't move under the finger. */
@Composable
private fun steadyOrder(routines: List<ListRoutine>, plus: Chrome?): List<ListRoutine> {
    val kept = remember { arrayOf(emptyList<String>()) }
    return remember(routines) { steady(kept[0], routines, plus?.routineBeside) { plus?.routineBeside = null }.also { now -> kept[0] = now.map { it.id } } }
}

/**
 * [now] with those of [before] in their old order, and each new one after the one the core has it
 * after. The one made where + was let go stands by the routine it was let go by ([beside]): a circle
 * ticked since stands elsewhere than in the core's order, whose place alone doesn't say. [stood]: it
 * does now, so the next new one isn't it.
 */
internal fun steady(before: List<String>, now: List<ListRoutine>, beside: RoutineSpot.Beside? = null, stood: () -> Unit = {}): List<ListRoutine> {
    val byId = now.associateBy { it.id }
    val out = before.mapNotNullTo(ArrayList(now.size)) { byId[it] }
    val old = before.toSet()
    now.forEachIndexed { i, r ->
        if (r.id in old) return@forEachIndexed
        // (The core has the one made there right by it, too.)
        val by = beside?.takeIf { now.getOrNull(if (it.before) i + 1 else i - 1)?.id == it.routine }
        val at = by?.let { b -> out.indexOfFirst { it.id == b.routine } } ?: -1
        when {
            by != null && at >= 0 -> { out.add(if (by.before) at else at + 1, r); stood() }
            i == 0 -> out.add(0, r)
            else -> out.add(out.indexOfFirst { it.id == now[i - 1].id } + 1, r)
        }
    }
    return out
}

/** One routine: a ring filling in its colour round its icon; done, a filled circle with a tick. Its name under it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RoutineCircle(r: ListRoutine, taps: RoutineTaps, people: Map<String, CardAssignee>, width: Dp, nameHeight: Dp, below: List<CustomAccessibilityAction>) {
    val c = LocalColors.current
    val ink = c.routineInk(r.color)
    val avoid = r.kind == "avoid"
    val done = r.done && !avoid
    val mark = if (avoid && r.fraction > 0) c.tintTone("orange").fill else ink.mark
    val shown by animateFloatAsState(r.fraction.toFloat().coerceIn(0f, 1f), LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), label = "routine-circle")
    val name = r.name.ifEmpty { stringResource(R.string.untitled) }
    val far = r.progress?.let { progressText(it) }
    val label = when {
        avoid -> stringResource(R.string.routine_card_slip_log_for, name)
        r.progress != null -> stringResource(R.string.habit_add_one, name)
        else -> stringResource(R.string.habit_check, name)
    }
    val state = far ?: if (done) stringResource(R.string.routine_circle_done) else null
    // Counted one up: how far it is, for a moment, where the name was.
    var last by remember { mutableStateOf(far) }
    var says by remember { mutableStateOf(false) }
    LaunchedEffect(far) {
        if (far == null || far == last) return@LaunchedEffect
        last = far
        says = true
        delay(SAID_MS)
        says = false
    }
    val track = c.sidebarAccent
    Column(Modifier.width(width), horizontalAlignment = Alignment.CenterHorizontally) { Box {
        Box(
            Modifier
                .size(CIRCLE)
                .clip(CircleShape)
                .combinedClickable(
                    interactionSource = null,
                    indication = FocusRing,
                    role = Role.Button,
                    onLongClickLabel = stringResource(R.string.routine_circle_details),
                    onLongClick = { taps.open(r.id) },
                    onClick = { taps.check(r) },
                )
                .semantics {
                    contentDescription = label
                    if (state != null) stateDescription = state
                    if (below.isNotEmpty()) customActions = below
                }
                .testTag("routine-circle")
                .then(
                    if (done) {
                        Modifier.background(mark)
                    } else {
                        Modifier.drawBehind {
                            val w = RING.toPx()
                            val at = Offset(w / 2, w / 2)
                            val box = Size(size.width - w, size.height - w)
                            drawArc(track, 0f, 360f, useCenter = false, topLeft = at, size = box, style = Stroke(w))
                            if (shown > 0f) drawArc(mark, -90f, 360f * shown, useCenter = false, topLeft = at, size = box, style = Stroke(w, cap = StrokeCap.Round))
                        }
                    },
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (done) Ico(LucidePaths.Check, ink.on, MARK, stroke = 2.5f) else RoutineIcon(r.icon, ink.icon, MARK)
        }
        // Who checked in today (Together), over the circle's lower right edge.
        if (r.checkedBy.isNotEmpty()) {
            Row(Modifier.align(Alignment.BottomEnd).offset(x = 6.dp, y = 2.dp).testTag("routine-circle-faces"), horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                for (id in r.checkedBy.take(2)) {
                    Box(Modifier.background(c.background, CircleShape).padding(2.dp)) { PersonAvatar(people[id] ?: CardAssignee(id, "", false, "", ""), FACE) }
                }
            }
        } }
        // (TalkBack has the circle with "Open details" as its second action.)
        CircleName(if (says) far.orEmpty() else name, width, nameHeight, Modifier.clearAndSetSemantics { testTag = "routine-circle-name" }.tap { taps.open(r.id) }, opens = true)
    }
}

/** The last circle: a new routine of the user's own. */
@Composable
private fun NewCircle(onAdd: () -> Unit, width: Dp, nameHeight: Dp) {
    val c = LocalColors.current
    val label = stringResource(R.string.habit_new)
    Column(
        Modifier.width(width).tap(onClick = onAdd).clearAndSetSemantics {
            contentDescription = label
            role = Role.Button
            onClick { onAdd(); true }
            testTag = "routine-circle-new"
        },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(CIRCLE).background(c.muted, CircleShape), contentAlignment = Alignment.Center) {
            Ico(LucidePaths.Plus, c.mutedForeground, MARK)
        }
        CircleName(stringResource(R.string.routine_circle_new), width, nameHeight, quiet = true)
    }
}

/** "+ New" with a sentence beside it: nothing due today, or (the hint) what routines are for, with its ×. */
@Composable
private fun NoneDueRow(add: (() -> Unit)?, none: NoneDue, onClose: () -> Unit, plus: Chrome?) {
    val c = LocalColors.current
    Row(Modifier.fillMaxWidth().padding(start = INSET, end = 4.dp)) {
        if (add != null) Box(Modifier.plusCell(plus, null, PlusSpot.Routine(null, across = true), null, PITCH, CIRCLE)) { NewCircle(add, PITCH - GAP, NAME) }
        Box(Modifier.weight(1f).heightIn(min = CIRCLE).padding(start = 8.dp, end = 4.dp), contentAlignment = Alignment.CenterStart) {
            Txt(stringResource(if (none == NoneDue.Hint) R.string.routine_hint else R.string.routines_none_due), Type.body, c.mutedForeground, Modifier.testTag("routine-none"), maxLines = 6)
        }
        if (none == NoneDue.Hint) {
            val close = stringResource(R.string.routine_hint_close)
            PressBox(onClose, Modifier.size(48.dp).semantics { contentDescription = close }.testTag("routine-hint-close"), shape = CircleShape) {
                Ico(LucidePaths.X, c.mutedForeground, 16.dp)
            }
        }
    }
}

/** Reports itself [spare] shorter, so what follows comes up over the names' empty lower part: a finger's room, not a gap to see. */
private fun Modifier.tucked(spare: Dp) = layout { m, k ->
    val p = m.measure(k)
    layout(p.width, (p.height - spare.roundToPx()).coerceAtLeast(0)) { p.place(0, 0) }
}
