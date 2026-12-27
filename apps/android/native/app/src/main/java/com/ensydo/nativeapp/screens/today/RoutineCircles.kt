package com.ensydo.nativeapp.screens.today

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
import androidx.compose.ui.text.style.TextAlign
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
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.screens.routines.RoutineFaces
import kotlinx.coroutines.delay
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.routines.RoutineIcon
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.progressText
import com.ensydo.nativeapp.screens.routines.routineInk
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Plus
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

/** A name's tap area, and how much of it, empty, lies under what comes after the circles: a finger's room, not a gap to see. */
private val NAME = 48.dp
private val TUCKED = 14.dp

/** How long a circle says how far it is ("2/4") in its name's place after a tap. */
private const val SAID_MS = 2_000L

/** From this text size on, names take two lines and the circles stand further apart. */
private const val LARGE_TEXT = 1.3f

/**
 * The routines due today as circles above Today's tasks, in the new navigation
 * ([DevSwitches.BarTrial]; j8hF0ROI): "Routines ›" opens them all ([onAll]), a circle's tap does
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
) {
    val c = LocalColors.current
    val large = LocalDensity.current.fontScale >= LARGE_TEXT
    Column(modifier.fillMaxWidth().then(if (routines.isEmpty()) Modifier.padding(bottom = 4.dp) else if (tuck) Modifier.tucked() else Modifier).testTag("routine-circles")) {
        Row(
            Modifier
                .padding(horizontal = 8.dp)
                .clip(RoundedCornerShape(EnsydoTokens.radius.row))
                .tap(onClick = onAll)
                .heightIn(min = 48.dp)
                .padding(start = 8.dp, end = 8.dp, bottom = 4.dp)
                .semantics { heading() }
                .testTag("routines-all"),
            verticalAlignment = Alignment.Bottom,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(stringResource(R.string.list_habits), Type.listSection, c.foreground)
                Spacer(Modifier.width(4.dp))
                Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
            }
        }
        if (routines.isEmpty()) {
            NoneDueRow(taps.add, none, onClose)
            return@Column
        }
        val order = steadyOrder(routines)
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val grow = if (large) 1.2f else 1f
            val pitch = circlePitch(maxWidth, order.size + if (taps.add != null) 1 else 0, PITCH * grow, WIDE_PITCH * grow)
            LazyRow(contentPadding = PaddingValues(horizontal = INSET), horizontalArrangement = Arrangement.spacedBy(GAP), modifier = Modifier.testTag("routine-row")) {
                items(order, key = { it.id }, contentType = { "routine" }) { r ->
                    RoutineCircle(r, taps, faces[r.listId].orEmpty(), Modifier.width(pitch - GAP), large)
                }
                taps.add?.let { add -> item(key = "new", contentType = "new") { NewCircle(add, Modifier.width(pitch - GAP), large) } }
            }
        }
    }
}

/**
 * How far apart the circles stand: [count] that fit in [width] share it, from [least] up to [most];
 * more than fit stand wide enough that the last one on screen is cut in half, which says that there
 * are more.
 */
internal fun circlePitch(width: Dp, count: Int, least: Dp, most: Dp): Dp {
    val room = width - INSET
    if (least * count - GAP + INSET <= room) return ((room - INSET + GAP) / count.coerceAtLeast(1)).coerceIn(least, most)
    val whole = (room / least - 0.5f).toInt().coerceAtLeast(1)
    return room / (whole + 0.5f)
}

/** [routines] in the order they were first shown in: the core puts done ones last, but a circle doesn't move under the finger. */
@Composable
private fun steadyOrder(routines: List<ListRoutine>): List<ListRoutine> {
    val kept = remember { arrayOf(emptyList<String>()) }
    return remember(routines) { steady(kept[0], routines).also { now -> kept[0] = now.map { it.id } } }
}

/** [now] with those of [before] in their old order; anything else as the core has it, when it differs in more than order. */
internal fun steady(before: List<String>, now: List<ListRoutine>): List<ListRoutine> {
    if (before.size != now.size) return now
    val byId = now.associateBy { it.id }
    return before.map { byId[it] ?: return now }
}

/** One routine: a ring filling in its colour round its icon; done, a filled circle with a tick. Its name under it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RoutineCircle(r: ListRoutine, taps: RoutineTaps, people: Map<String, CardAssignee>, modifier: Modifier, large: Boolean) {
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
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) { Box {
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
        CircleName(if (says) far.orEmpty() else name, large, Modifier.clearAndSetSemantics { testTag = "routine-circle-name" }.tap { taps.open(r.id) }, opens = true)
    }
}

/** The last circle: a new routine of the user's own. */
@Composable
private fun NewCircle(onAdd: () -> Unit, modifier: Modifier, large: Boolean) {
    val c = LocalColors.current
    val label = stringResource(R.string.habit_new)
    Column(
        modifier.tap(onClick = onAdd).clearAndSetSemantics {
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
        CircleName(stringResource(R.string.routine_circle_new), large, quiet = true)
    }
}

/** "+ New" with a sentence beside it: nothing due today, or (the hint) what routines are for, with its ×. */
@Composable
private fun NoneDueRow(add: (() -> Unit)?, none: NoneDue, onClose: () -> Unit) {
    val c = LocalColors.current
    Row(Modifier.fillMaxWidth().padding(start = INSET, end = 4.dp)) {
        if (add != null) NewCircle(add, Modifier.width(PITCH - GAP), large = false)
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

/** What's under a circle: its name, and when that [opens] the details, the chevron that says so. */
@Composable
private fun CircleName(name: String, large: Boolean, modifier: Modifier = Modifier, quiet: Boolean = false, opens: Boolean = false) {
    val c = LocalColors.current
    // (Padded inside its tap, so the finger has all of it.)
    Row(
        modifier.fillMaxWidth().heightIn(min = NAME).padding(top = 4.dp),
        horizontalArrangement = Arrangement.Center,
    ) {
        Txt(name, Type.xs, if (quiet) c.mutedForeground else c.foreground, Modifier.weight(1f, fill = false), maxLines = if (large) 2 else 1, align = TextAlign.Center)
        if (opens) Ico(LucidePaths.ChevronRight, c.mutedForeground, 12.dp, modifier = Modifier.padding(top = 2.dp))
    }
}

/** Reports itself [TUCKED] shorter, so what follows comes up over the names' empty lower part. */
private fun Modifier.tucked() = layout { m, k ->
    val p = m.measure(k)
    layout(p.width, (p.height - TUCKED.roundToPx()).coerceAtLeast(0)) { p.place(0, 0) }
}
