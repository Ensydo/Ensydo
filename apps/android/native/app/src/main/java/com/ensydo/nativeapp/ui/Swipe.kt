package com.ensydo.nativeapp.ui

import kotlinx.coroutines.Job
import kotlinx.coroutines.CoroutineScope
import androidx.compose.runtime.Stable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.AnimationSpec
import androidx.annotation.StringRes
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LocalPinnableContainer
import androidx.compose.ui.layout.PinnableContainer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.zIndex
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChangeIgnoreConsumed
import androidx.compose.ui.input.pointer.positionChangedIgnoreConsumed
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.screens.settings.LocalSynced
import kotlin.math.abs
import kotlin.math.min
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import androidx.compose.runtime.snapshotFlow
import com.ensydo.nativeapp.tips.Tips

/** The side a row is swiped to. */
enum class SwipeSide { Left, Right }

/**
 * What one direction of a swipe does, as a value: the label and colour of the layer under the
 * row, and what letting go past the trigger runs. A direction with none moves the row at 1/6
 * (resistance) and does nothing. Settings will choose these per direction (settings.swipe-actions).
 */
@Immutable
class SwipeAction(val label: String, val color: Color, val run: () -> Unit)

@Immutable
class SwipeActions(val right: SwipeAction? = null, val left: SwipeAction? = null) {
    fun on(side: SwipeSide): SwipeAction? = if (side == SwipeSide.Right) right else left
}

/**
 * The web's swipe rules (lib/swipe.ts) without any UI, so they can be tested alone: the axis
 * lock, the resistance, the trigger and the armed crossings. Distances in px.
 */
internal class SwipeTracker(private val trigger: Float, private val slop: Float, private val enabled: (SwipeSide) -> Boolean) {
    /** One move's outcome: [cancel] hands the touch back (a vertical scroll), [follow] moves the row, [tick] a click at the trigger. */
    data class Move(val cancel: Boolean = false, val follow: Boolean = false, val tick: Boolean = false)

    var horizontal = false
        private set
    var shown = 0f
        private set
    var armed = false
        private set

    fun move(dx: Float, dy: Float): Move {
        if (!horizontal) {
            if (abs(dy) > slop && abs(dy) > abs(dx)) return Move(cancel = true)
            if (abs(dx) < slop || abs(dx) < abs(dy) * 1.5f) return Move()
            horizontal = true
        }
        val side = if (dx > 0) SwipeSide.Right else SwipeSide.Left
        val on = enabled(side)
        // A little resistance where nothing happens.
        shown = if (on) dx else dx / RESISTANCE
        val nowArmed = abs(shown) >= trigger
        val tick = nowArmed != armed && on
        armed = nowArmed
        return Move(follow = true, tick = tick)
    }

    /** The finger let go: the side to act on, only by distance (no velocity), or null. */
    fun release(): SwipeSide? {
        if (!horizontal) return null
        val side = if (shown > 0) SwipeSide.Right else SwipeSide.Left
        return if (abs(shown) >= trigger && enabled(side)) side else null
    }

    companion object {
        const val RESISTANCE = 6f

        /** How far a swipe must go to act: 110 dp, or 35 % of the row when that is less. */
        fun trigger(rowWidth: Float, maxTrigger: Float) = min(maxTrigger, rowWidth * 0.35f)
    }
}

/**
 * The tasks selected for a bulk action as rows see them: the core's selection screen's ids, what
 * picks or unpicks one (a left swipe), and what a long press does (picks it, the web's `hold`)
 * (wACw0oRv). None where nothing selects (previews, tests).
 */
@Immutable
class RowSelection(
    val picked: Set<String> = emptySet(),
    val toggle: ((String) -> Unit)? = null,
    /** Opens the selection's menu (the bar's More): a right-click on a picked row, as on the web. */
    val menu: (() -> Unit)? = null,
    val hold: ((String) -> Unit)? = null,
)

val LocalRowSelection = compositionLocalOf { RowSelection() }

/** The row's swipes, for the row itself to offer them to TalkBack: only what has the focus can. Null outside a [SwipeRow]. */
internal val LocalRowActions = compositionLocalOf<SwipeActions?> { null }

/**
 * A page whose rows can be dragged into place (the web's touch drag, `drag.svelte.ts`): a row held
 * for the long-press timeout lifts ([start]) and follows the finger ([move], the finger's y in
 * root coordinates); let go after moving, it drops where the page shows ([end] with true); let go
 * still, it's selected instead, as every held row is. [can] says which rows lift.
 */
class RowDrag(
    val can: (String) -> Boolean,
    val start: (String) -> Unit,
    /** The finger, in the root. */
    val move: (Offset) -> Unit,
    /** Let go: whether it drops, and where the row's layout is in the root (its top). */
    val end: (Boolean, Float) -> Unit,
    /** Moves a row one place up (true) or down, for TalkBack, which can't drag; null: it has nowhere to go. */
    val step: (String, Boolean) -> (() -> Unit)? = { _, _ -> null },
    /** Takes the row from the finger to its place once it's let go; null: it's there at once. */
    val glide: RowGlide? = null,
    /** After [end]: how far the row then stands from its place in the list (in the gap made for it); null: it has left the page. */
    val rest: () -> Float? = { null },
    /** Whether a drop still waits for its new order: the row is kept until then, scrolled off or not. */
    val waits: () -> Boolean = { false },
    /** A row that can't be dragged ([can] false) was held and moved: says why, where there's a why. */
    val tried: (String) -> Unit = {},
)

/** Unpins; the item may have gone meanwhile (moved to another section, deleted), which unpins it itself. */
private fun PinnableContainer.PinnedHandle.unpin() {
    try {
        release()
    } catch (_: IllegalStateException) {
        // "Release should only be called once."
    }
}

/** A let-go row's way from the finger to where it stands ([RowDrag.glide]), drawn still lifted and sinking. */
@Stable
class RowGlide(private val scope: CoroutineScope, private val spec: () -> AnimationSpec<Float>) {
    /** The task on its way. */
    var id by mutableStateOf<String?>(null)
        private set

    /** How much of the way is left, from 1 to 0. */
    var left by mutableFloatStateOf(0f)
        private set
    private var from by mutableFloatStateOf(0f)
    private var job: Job? = null

    /** How far the row is from where it's going. */
    val y: Float get() = from * left

    fun start(task: String, distance: Float) {
        job?.cancel()
        id = task
        from = distance
        left = 1f
        job = scope.launch {
            animate(1f, 0f, animationSpec = spec()) { v, _ -> left = v }
            id = null
        }
    }

    fun stop() {
        job?.cancel()
        id = null
    }
}

@Composable
fun rememberRowGlide(): RowGlide {
    val scope = rememberCoroutineScope()
    val motion = rememberUpdatedState(LocalMotion.current)
    return remember { RowGlide(scope) { motion.value.tween(EnsydoTokens.duration.move, easing = Ease.Out) } }
}

val LocalRowDrag = compositionLocalOf<RowDrag?> { null }

/** How much larger a lifted row is drawn (the web's drag preview lifts it the same way). */
internal const val LIFT_SCALE = 1.03f

/** A swipe action's words (lib/swipe.ts SWIPE_ACTIONS' labels), by its key; one this version doesn't know is Nothing. */
@StringRes
fun swipeLabel(key: String): Int = when (key) {
    "select" -> R.string.swipe_select
    "complete" -> R.string.mark_done
    "delete" -> R.string.action_delete
    "today" -> R.string.day_today
    "tomorrow" -> R.string.day_tomorrow
    "date" -> R.string.swipe_date
    "menu" -> R.string.swipe_menu
    else -> R.string.swipe_none
}

/**
 * What a row's swipe does besides ticking and picking: delete it, or start it on a day counted
 * from today (the core's batch events; the core works out which day), or open its date picker or
 * its menu (the card's ⋯, which is the row's menu here). None in previews and tests.
 */
@Immutable
class RowWrites(
    val trash: ((String) -> Unit)? = null,
    val startIn: ((String, Int) -> Unit)? = null,
    val pickDate: ((String) -> Unit)? = null,
    val menu: ((Task) -> Unit)? = null,
)

val LocalRowWrites = compositionLocalOf { RowWrites() }

/**
 * The actions of a task row (TaskRow.svelte `swiped`), each direction as the core worked it out for
 * the row's kind from Settings › Gestures (the Settings screen's `swipes`): Mark as done ticks it
 * (the checkbox's own animation and write; done already, it unticks), Select picks it (or lets it
 * go), Delete trashes it, Today and Tomorrow start it then, keeping its time, Pick date opens the
 * When picker for it (the web's row date editor) and Menu its card with ⋯ open (the row menu).
 */
@Composable
fun rowSwipeActions(task: Task, ui: Chrome, onCheck: (Task, Boolean) -> Unit): SwipeActions {
    val c = LocalColors.current
    val swipe = LocalSynced.current.swipes[task.kind]
    val toggle = LocalRowSelection.current.toggle
    val writes = LocalRowWrites.current
    val right = swipe?.right ?: "none"
    val left = swipe?.left ?: "none"
    // On a done task Mark as done unticks, and says so.
    val said = { key: String -> if (key == "complete" && task.done) R.string.mark_not_done else swipeLabel(key) }
    val rightLabel = stringResource(said(right))
    val leftLabel = stringResource(said(left))
    return remember(ui, task, right, left, rightLabel, leftLabel, c, toggle, writes) {
        fun action(key: String, label: String): SwipeAction? = when (key) {
            "complete" -> SwipeAction(label, c.success) {
                // Done again: unticks, as the web's `ontoggle(!completedAt)`; else the row's own check-off.
                if (task.done) onCheck(task, false) else ui.checkOff = task.id
            }
            "select" -> toggle?.let { pick -> SwipeAction(label, c.primary) { pick(task.id) } }
            "delete" -> writes.trash?.let { trash -> SwipeAction(label, c.destructive) { trash(task.id) } }
            "today" -> writes.startIn?.let { start -> SwipeAction(label, c.info) { start(task.id, 0) } }
            "tomorrow" -> writes.startIn?.let { start -> SwipeAction(label, c.warning) { start(task.id, 1) } }
            "date" -> writes.pickDate?.let { pick -> SwipeAction(label, c.info) { pick(task.id) } }
            "menu" -> writes.menu?.let { open -> SwipeAction(label, c.slate500) { open(task) } }
            else -> null
        }
        // A swipe is the fast way of selecting (tips).
        fun learns(a: SwipeAction?) = a?.let { SwipeAction(it.label, it.color) { Tips.learned("swipe"); it.run() } }
        SwipeActions(right = learns(action(right, rightLabel)), left = learns(action(left, leftLabel)))
    }
}

/**
 * Lets a task row follow a horizontal touch swipe (web: swipeable, TaskRow.svelte): the row
 * moves over a full-row layer in the action's colour, 60 % until letting go would act, then 100 %.
 * Vertical moves scroll as usual, and a touch the list has taken stays a scroll, however slow; a
 * touch that starts on the checkbox, or while a card is open, isn't a swipe; a swipe's click is swallowed (its moves are consumed, so the row's tap cancels).
 * A touch held still for the long-press timeout buzzes; let go without moving, the task is
 * selected (`onhold`), moved, it isn't (dZMelzwY: one rule for every row, never selected while the
 * finger is down); its up is swallowed too, so the card doesn't open. On a page that takes drops
 * ([LocalRowDrag]) the held row also lifts and follows the finger, and moved, it's a drag.
 * [inset] is how far the row is indented, which moves the checkbox's zone with it.
 */
@Composable
fun SwipeRow(
    task: Task,
    ui: Chrome,
    onCheck: (Task, Boolean) -> Unit,
    modifier: Modifier = Modifier,
    inset: Dp = 0.dp,
    actions: SwipeActions = rowSwipeActions(task, ui, onCheck),
    content: @Composable () -> Unit,
) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val haptics = rememberHaptics()
    val buzz = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val latest = rememberUpdatedState(actions)
    val hold = rememberUpdatedState(LocalRowSelection.current.hold)
    val selecting = rememberUpdatedState(LocalRowSelection.current.picked.isNotEmpty())
    val drag = rememberUpdatedState(LocalRowDrag.current)
    val listDrop = LocalListDrop.current
    val listDropNow = rememberUpdatedState(listDrop)
    val pinnable = rememberUpdatedState(LocalPinnableContainer.current)
    val menu = LocalRowWrites.current.menu
    val picked = LocalRowSelection.current.picked
    val pickedMenu = LocalRowSelection.current.menu
    // Lifted for a drag: where the row's layout is in the root and where the finger is; the row is
    // drawn under the finger (read in the layer only, so a move recomposes nothing).
    var lifted by remember { mutableStateOf(false) }
    // Or let go and on its way to its place ([RowGlide]): it still looks lifted.
    val up by remember(task.id) { derivedStateOf { lifted || drag.value?.glide?.id == task.id } }
    var top by remember { mutableFloatStateOf(0f) }
    var left by remember { mutableFloatStateOf(0f) }
    var finger by remember { mutableFloatStateOf(0f) }
    var grip by remember { mutableFloatStateOf(0f) }
    var dx by remember { mutableFloatStateOf(0f) }
    var active by remember { mutableStateOf(false) }
    var armed by remember { mutableStateOf(false) }
    val settle = remember { Animatable(0f) }
    // Let go: the actions as they were, until the row is back. Ticking changes what the row says it does next, not what was just done.
    var released by remember { mutableStateOf<SwipeActions?>(null) }
    // The offset is read only where it's drawn (graphicsLayer, the backing's draw): a move or a settle frame recomposes nothing.
    val offset: () -> Float = { if (active) dx else settle.value }
    val moved by remember { derivedStateOf { offset() != 0f } }
    val toRight by remember { derivedStateOf { offset() > 0f } }
    // Selected for a bulk action: the row stands on the highlight's colour.
    val selected = task.id in LocalRowSelection.current.picked
    // In a group (P8CiNqqg): the item it stands on, all its corners rounder while it's swiped,
    // selected or lifted; the layer under it keeps the item's own.
    val item = LocalRowGround.current
    val ground = item?.let {
        val round = animateFloatAsState(
            if (up || selected) 1f else if (moved) Edge.Open.outer else 0f,
            motion.tween(EnsydoTokens.duration.move, easing = Ease.Out),
            label = "groundRound",
        )
        remember(it, round) { it.rounded(round) }
    }

    // Where it's drawn from its place, and how much larger: under the finger, then on its way.
    val shift: () -> Float = { drag.value?.glide.let { glide -> if (lifted) finger - grip - top else if (up && glide != null) glide.y else 0f } }
    val lift: () -> Float = { drag.value?.glide.let { glide -> if (lifted) LIFT_SCALE else if (up && glide != null) 1f + (LIFT_SCALE - 1f) * glide.left else 1f } }

    Box(
        modifier
            .zIndex(if (up) 1f else 0f)
            .fillMaxWidth()
            .then(if (item != null) Modifier.padding(bottom = item.look.gap) else Modifier)
            .onGloballyPositioned { it.positionInRoot().let { p -> top = p.y; left = p.x } }
            // @feature:tasks.context-menu
            // A right-click (a mouse) opens the row's menu, as on the web; its press goes no further.
            // On a picked row, the selection's menu (for all of them), as the web's (x3qFzmv0).
            .then(
                when {
                    pickedMenu != null && task.id in picked -> Modifier.pointerInput(task, pickedMenu) { rightClick { pickedMenu() } }
                    menu != null -> Modifier.pointerInput(task) { rightClick { menu(task) } }
                    else -> Modifier
                },
            )
            .pointerInput(ui, inset, item != null) {
                // Lets the lifted row go: from under the finger to where the page puts it.
                fun letGo(of: RowDrag, dropped: Boolean) {
                    // (Over Browse it stood a little above the finger.)
                    val at = finger - grip - top - (listDropNow.value?.copy?.rise ?: 0f)
                    listDropNow.value?.copy?.landing = true
                    of.end(dropped, top)
                    of.rest()?.let { rest -> of.glide?.start(task.id, at - rest) }
                }
                val maxTrigger = 110.dp.toPx()
                val slop = 10.dp.toPx()
                val checkZone = (inset + CHECK_ZONE + if (item != null) GROUP_MARGIN + GROUP_PAD - 8.dp else 0.dp).toPx()
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    // Touch only; not on the checkbox; not while a card is open (the finger is for the card).
                    if (down.type != PointerType.Touch || ui.card != null || down.position.x < checkZone) return@awaitEachGesture
                    val tracker = SwipeTracker(SwipeTracker.trigger(size.width.toFloat(), maxTrigger), slop) { latest.value.on(it) != null }
                    var followed = false
                    var acted: SwipeSide? = null
                    // A long press: still (within the slop), not swiping, until the timeout.
                    val holdAt = down.uptimeMillis + viewConfiguration.longPressTimeoutMillis
                    // Not on the pick box at the row's end while selecting (its tap picks; the web's
                    // long press on it is no hold on the row).
                    val onPickBox = selecting.value && down.position.x > size.width - PICK_ZONE.toPx()
                    var still = (hold.value != null || drag.value?.can?.invoke(task.id) == true) && !onPickBox
                    var held = false
                    var last = down.uptimeMillis
                    // How far the finger went on screen: its moves summed up, not its place in the row, which
                    // stays the same while a scrolling list carries the row along under it.
                    var d = Offset.Zero
                    // Held on a page that takes drops: lifted, and whether the finger has moved since.
                    var lifting: RowDrag? = null
                    var dragged = false
                    // Where the finger was then, in the root: a list scrolling under it moves the row, not the finger.
                    var liftedFrom = Offset.Zero
                    var pin: PinnableContainer.PinnedHandle? = null
                    try { while (true) {
                        val event = if (still) {
                            withTimeoutOrNull((holdAt - last).coerceAtLeast(0L)) { awaitPointerEvent(PointerEventPass.Initial) }
                        } else {
                            awaitPointerEvent(PointerEventPass.Initial)
                        }
                        if (event == null) {
                            // Held: the rest of this touch is the hold's (no swipe, no tap); a row that can be dragged lifts.
                            still = false
                            held = true
                            val takes = drag.value
                            if (takes != null && takes.can(task.id)) {
                                // Kept composed while the list scrolls under it.
                                pin = pinnable.value?.pin()
                                lifting = takes
                                grip = down.position.y
                                finger = top + grip
                                liftedFrom = Offset(left, top) + down.position
                                takes.glide?.stop()
                                lifted = true
                                takes.start(task.id)
                                takes.move(Offset(left + down.position.x, finger))
                            }
                            // One rule for every row (dZMelzwY), as the web's touch: the hold buzzes;
                            // let go without moving, the task is selected; moved, it's a drag (a row
                            // that can't be dragged: nothing). Never selected while the finger is on it.
                            buzz.performHapticFeedback(HapticFeedbackType.LongPress)
                            continue
                        }
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        last = change.uptimeMillis
                        if (held) {
                            // An up that is already consumed is a cancelled pointer: nothing dropped or selected.
                            val cancelled = change.isConsumed
                            change.consume()
                            val onto = lifting
                            if (onto != null) {
                                if ((Offset(left, top) + change.position - liftedFrom).getDistance() > slop) dragged = true
                                finger = top + change.position.y
                                onto.move(Offset(left + change.position.x, finger))
                                if (!change.pressed) {
                                    lifting = null
                                    letGo(onto, dragged && !cancelled)
                                    // Its place may be scrolled off: it's drawn only while it's pinned, so until it has landed.
                                    val kept = pin
                                    pin = null
                                    if (kept != null) scope.launch(start = CoroutineStart.UNDISPATCHED) {
                                        try {
                                            snapshotFlow { onto.waits() || onto.glide?.id == task.id }.first { !it }
                                        } finally {
                                            kept.unpin()
                                        }
                                    }
                                    // Let go still: the hold's selection.
                                    if (!dragged && !cancelled) hold.value?.invoke(task.id)
                                    break
                                }
                                continue
                            }
                            if (!dragged && (change.position - down.position).getDistance() > slop) {
                                dragged = true
                                // Held and moved where it can't be dragged: why (the web's `triedTouchDrag`).
                                drag.value?.tried?.invoke(task.id)
                            }
                            if (!change.pressed) {
                                if (!dragged && !cancelled) hold.value?.invoke(task.id)
                                break
                            }
                            continue
                        }
                        if (ui.card != null) break
                        val consumedBefore = change.isConsumed
                        d += change.positionChangeIgnoreConsumed()
                        if (still && (d.getDistance() > slop || consumedBefore)) still = false
                        val m = tracker.move(d.x, d.y)
                        if (m.cancel) break
                        if (m.follow) {
                            still = false
                            followed = true
                            change.consume()
                            dx = tracker.shown
                            armed = tracker.armed
                            active = true
                            released = null
                            if (m.tick) haptics.tick()
                        }
                        if (!change.pressed) {
                            // An up that is already consumed is a cancelled pointer: back, no action.
                            acted = if (consumedBefore) null else tracker.release()
                            break
                        }
                        // The list (or anything else around the row) took this move: the touch is its scroll
                        // from now on, however slow, so no hold and no swipe.
                        if (!followed) {
                            val after = awaitPointerEvent(PointerEventPass.Final).changes.firstOrNull { it.id == down.id }
                            if (after == null || (after.isConsumed && after.positionChangedIgnoreConsumed())) break
                        }
                    } } finally {
                        // Cancelled while lifted: nothing dropped.
                        lifting?.let { letGo(it, false) }
                        pin?.unpin()
                        lifted = false
                    }
                    if (followed) {
                        val from = dx
                        val done = latest.value
                        released = done
                        acted?.let { done.on(it)?.run?.invoke() }
                        scope.launch {
                            settle.snapTo(from)
                            active = false
                            armed = false
                            settle.animateTo(0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.Out))
                            released = null
                        }
                    }
                }
            },
    ) {
        if (moved) {
            val action = (released ?: actions).let { if (toRight) it.right else it.left }
            if (action != null) {
                // Not armed yet, the colour is 60 % over the page; the label stays whole and readable on it.
                val fill = if (armed) action.color else action.color.copy(alpha = 0.6f).compositeOver(c.background)
                Box(
                    Modifier
                        .matchParentSize()
                        .padding(horizontal = if (item != null) GROUP_MARGIN else 8.dp)
                        .then(if (item != null) Modifier.groundFill(item, fill, inset = 0.dp) else Modifier.background(fill, RoundedCornerShape(EnsydoTokens.radius.row)))
                        .padding(horizontal = 16.dp),
                    contentAlignment = if (toRight) Alignment.CenterStart else Alignment.CenterEnd,
                ) {
                    Txt(action.label, Type.bodyMedium, c.inkOn(fill))
                }
            }
        }
        Box(
            Modifier
                .graphicsLayer {
                    translationX = offset()
                    // Lifted: under the finger, a little larger, on the raised surface's colour.
                    translationY = shift()
                    scaleX = lift()
                    scaleY = lift()
                }
                .dragCopy(
                    listDrop,
                    lifted,
                    inset = if (item != null) GROUP_MARGIN else 8.dp,
                    corner = EnsydoTokens.radius.row,
                    at = { Offset(left, top + shift()) },
                    grip = { grip },
                    up = up,
                    lift = lift,
                )
                .then(
                    if (ground != null) {
                        // Always on its ground: the group's colour, stronger when selected or lifted.
                        // (On an unbroken surface a selected row lies on it, so the surface isn't cut round its corners.)
                        Modifier
                            .then(if (item.look.line && selected && !up && !moved) Modifier.groundFill(item, item.tint.fill) else Modifier)
                            .groundFill(ground, if (up || selected) ground.tint.strong else ground.tint.fill, shadow = if (up) c.shadowFloat else null)
                            .groundLine(ground, inset) { up || selected || moved }
                    } else if (moved || selected || up) {
                        // The page's colour under the moved row (the highlight's when selected), rounded like its highlight.
                        Modifier.drawBehind {
                            val side = 8.dp.toPx()
                            drawRoundRect(
                                if (up) c.popover else if (selected) c.accent else c.background,
                                topLeft = Offset(side, 0f),
                                size = Size(size.width - 2 * side, size.height),
                                cornerRadius = CornerRadius(EnsydoTokens.radius.row.toPx()),
                            )
                        }
                    } else {
                        Modifier
                    },
                ),
        ) { CompositionLocalProvider(
            LocalColors provides if (ground != null && (up || selected)) ground.tint.strongColors else c,
            LocalRowShift provides offset,
            LocalRowGround provides ground,
            LocalRowActions provides actions,
        ) { content() } }
    }
}

/** How far the row is moved now, for what measures it (the card's ride starts from the row's place, not where the swipe has it). */
val LocalRowShift = staticCompositionLocalOf<() -> Float> { { 0f } }

/** The row's left edge to the checkbox's right: 8 dp (the page's) + 8 dp + the 30 dp box (TaskRow, ListScreen.kt). */
private val CHECK_ZONE = 46.dp

/** The pick box's zone at a row's end while selecting: the row's 8 + 8 dp end padding and its 30 dp box. */
private val PICK_ZONE = 46.dp

/** A right-click: [onClick] on its press, and the press and its release consumed, so a row under it neither opens nor is held. */
private suspend fun PointerInputScope.rightClick(onClick: () -> Unit) = awaitEachGesture {
    val press = awaitPointerEvent(PointerEventPass.Initial)
    if (press.type != PointerEventType.Press || !press.buttons.isSecondaryPressed) return@awaitEachGesture
    press.changes.forEach { it.consume() }
    onClick()
    do {
        val e = awaitPointerEvent(PointerEventPass.Initial)
        e.changes.forEach { it.consume() }
    } while (e.changes.any { it.pressed })
}
