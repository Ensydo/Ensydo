package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRowGround
import com.ensydo.nativeapp.ui.SwipeAction
import com.ensydo.nativeapp.ui.SwipeActions
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.rememberHaptics
import kotlin.math.abs
import kotlin.math.min

/*
 * A routine row's swipe (`ListHabitRow.svelte` `swiped`, habits.swipe): one way checks it in, as
 * the user's task swipe marks done (right, unless only left is set to that), the other way skips
 * today, or doesn't skip it any more (Do routines only). Both are the core's check-in taps (the
 * ring's, and the details' Skip today). Never in a board's column, where a sideways swipe scrolls
 * the board, nor on an Each-of-us routine the user isn't in. Stock Material 3 mechanics
 * (SwipeToDismissBox) with the task row's look behind it; the row springs back once it acted.
 */

/**
 * What the swipe of routine [r] does each way, worded as the web's layer: Log a slip (Avoid),
 * Mark as not done (today's goal reached), One more (a count or an amount), Mark as done; and
 * Skip today or Don't skip today. Null where the row doesn't swipe.
 */
@Composable
internal fun routineSwipes(r: ListRoutine, taps: RoutineTaps): RoutineSwipes? {
    if (!r.takesPart) return null
    val c = LocalColors.current
    val task = LocalSynced.current.swipes["task"]
    // `checkDir`: left only when left marks done and right doesn't.
    val checkLeft = task?.left == "complete" && task.right != "complete"
    val checkLabel = stringResource(
        when {
            r.kind == "avoid" -> R.string.routine_card_slip_log
            r.done -> R.string.mark_not_done
            r.more -> R.string.habit_swipe_one_more
            else -> R.string.mark_done
        },
    )
    val skipLabel = stringResource(if (r.skipped) R.string.habit_unskip_today else R.string.habit_skip_today)
    return remember(r, taps, checkLeft, checkLabel, skipLabel, c) {
        val check = SwipeAction(checkLabel, if (r.kind == "avoid") c.warning else c.success) { taps.check(r) }
        // Only Do routines skip a day.
        val skip = taps.skip?.takeIf { r.kind == "build" }?.let { s -> SwipeAction(skipLabel, c.slate500) { s(r) } }
        RoutineSwipes(check, skip, checkLeft)
    }
}

/** A routine row's two swipes: [check] goes left when [checkLeft], else right; [skip] the other way. */
@Immutable
internal class RoutineSwipes(val check: SwipeAction, val skip: SwipeAction?, val checkLeft: Boolean) {
    val actions = if (checkLeft) SwipeActions(right = skip, left = check) else SwipeActions(right = check, left = skip)

    /** The same for TalkBack, which can't swipe: check in, then skip. */
    val accessibility = listOfNotNull(check, skip).map { a -> CustomAccessibilityAction(a.label) { a.run(); true } }
}

/**
 * A routine's row under a swipe ([actions]; null: it doesn't swipe). [content] draws the row with
 * the modifier it's given, which paints the row's own fill while it's moved. Acts by distance as
 * the task rows do: 110 dp, or 35 % of the row when that is less; a fling past Material's speed
 * acts too (Android's own swipe).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RoutineSwipeBox(actions: SwipeActions?, modifier: Modifier, content: @Composable (Modifier) -> Unit) {
    if (actions == null || (actions.right == null && actions.left == null)) return content(modifier)
    val c = LocalColors.current
    val density = LocalDensity.current
    val haptics = rememberHaptics()
    val latest by rememberUpdatedState(actions)
    val maxTrigger = with(density) { 110.dp.toPx() }
    // The finger: a swipe acts only once it's let go, and once. Past the trigger that is decided
    // here: with the finger at rest the state goes by half the row, whatever its threshold says.
    val touch = remember { Touch() }
    @Suppress("DEPRECATION")
    val state = rememberSwipeToDismissBoxState(
        // A fling short of the trigger acts here (it's asked while the row moves too). And the row
        // stays: it springs back from where it was let go.
        confirmValueChange = { v ->
            if (!touch.down && !touch.acted && v != SwipeToDismissBoxValue.Settled) {
                touch.acted = true
                (if (v == SwipeToDismissBoxValue.StartToEnd) latest.right else latest.left)?.run?.invoke()
            }
            false
        },
        positionalThreshold = { total -> min(maxTrigger, total * 0.35f) },
    )
    var trigger by remember { mutableFloatStateOf(Float.POSITIVE_INFINITY) }
    val armed by remember(state) { derivedStateOf { state.dismissDirection != SwipeToDismissBoxValue.Settled && abs(state.requireOffset()) >= trigger } }
    // A click as it arms (the task rows' tick).
    LaunchedEffect(state) {
        var was = false
        snapshotFlow { armed }.collect { now ->
            if (now != was) haptics.tick()
            was = now
        }
    }
    val fill = LocalRowGround.current?.tint?.fill ?: c.background
    val corner = EnsydoTokens.radius.row
    val shape = RoundedCornerShape(corner)
    SwipeToDismissBox(
        state = state,
        modifier = modifier.onSizeChanged { trigger = min(maxTrigger, it.width * 0.35f) }.pointerInput(touch) {
            awaitPointerEventScope {
                while (true) {
                    val e = awaitPointerEvent(PointerEventPass.Initial)
                    val pressed = e.changes.any { it.pressed }
                    if (pressed && !touch.down) touch.acted = false
                    if (!pressed && touch.down && !touch.acted) {
                        // Taken away (the back gesture): nothing acts.
                        val taken = e.changes.any { it.isConsumed }
                        val go = !taken && armed
                        touch.acted = taken || go
                        if (go) (if (state.requireOffset() > 0f) latest.right else latest.left)?.run?.invoke()
                    }
                    touch.down = pressed
                }
            }
        },
        enableDismissFromStartToEnd = actions.right != null,
        enableDismissFromEndToStart = actions.left != null,
        backgroundContent = {
            val right = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
            val action = if (right) actions.right else if (state.dismissDirection == SwipeToDismissBoxValue.EndToStart) actions.left else null
            if (action != null) {
                // Not armed yet, the colour is 60 % over the page; the label stays whole and readable on it.
                val bg = if (armed) action.color else action.color.copy(alpha = 0.6f).compositeOver(c.background)
                Box(
                    // Only as far as the row has left it (and its round corner): drawn right across, the
                    // colour would show as a fringe at the far corners, where the row's frame cuts them.
                    Modifier.fillMaxSize().drawBehind {
                        val bare = min(size.width, abs(state.requireOffset()) + corner.toPx())
                        clipRect(left = if (right) 0f else size.width - bare, right = if (right) bare else size.width) {
                            drawRoundRect(bg, cornerRadius = CornerRadius(corner.toPx()))
                        }
                    }.padding(horizontal = 16.dp),
                    contentAlignment = if (right) Alignment.CenterStart else Alignment.CenterEnd,
                ) { Txt(action.label, Type.bodyMedium, c.inkOn(bg)) }
            }
        },
    ) {
        val moved = state.dismissDirection != SwipeToDismissBoxValue.Settled
        content(if (moved) Modifier.background(fill, shape) else Modifier)
    }
}

/** Whether a finger is on the row, and whether its swipe has acted yet. */
private class Touch {
    var down = false
    var acted = false
}

/** On the check: a sideways drag that starts there isn't a swipe (as on a task's checkbox); its tap still checks in. */
internal fun Modifier.noSwipe(): Modifier = pointerInput(Unit) {
    detectHorizontalDragGestures { change, _ -> change.consume() }
}
