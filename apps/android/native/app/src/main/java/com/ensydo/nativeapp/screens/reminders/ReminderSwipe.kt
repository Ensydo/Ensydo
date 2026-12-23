package com.ensydo.nativeapp.screens.reminders

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.AnchoredDraggableState
import androidx.compose.foundation.gestures.DraggableAnchors
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.anchoredDraggable
import androidx.compose.foundation.gestures.animateTo
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.AlarmClock
import com.ensydo.nativeapp.ui.lucide.Eye
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** Where a missed reminder's row rests: in place, or moved left over its actions. */
internal enum class Laid { Closed, Open }

/**
 * A missed reminder's swipe (`ReminderRow.svelte`, reminders.swipe): a swipe to the left lays its
 * actions open behind it, Seen (while it's new) and Snooze (a task's), and one to the right, or a
 * tap on the row, closes them again; acting closes them too. Stock anchored dragging (Material's
 * swipe mechanics) between the two places, so a fling counts as Android's swipes do. TalkBack
 * gets both as actions of the row's opener ([content]'s second modifier). Nothing to lay open: the row doesn't move.
 */
// @feature:reminders.swipe
@Composable
internal fun MissedSwipe(m: MissedReminder, actions: ReminderActions, content: @Composable (row: Modifier, opener: Modifier) -> Unit) {
    val c = LocalColors.current
    val r = m.last
    val canSeen = !m.seen
    val canSnooze = r.snoozable
    if (!canSeen && !canSnooze) return content(Modifier, Modifier)
    val scope = rememberCoroutineScope()
    val state = remember(r.id) { AnchoredDraggableState(Laid.Closed) }
    var width by remember { mutableIntStateOf(0) }
    // A new state (another reminder's) gets its anchors too, though the width stays.
    LaunchedEffect(state, width) {
        state.updateAnchors(DraggableAnchors { Laid.Closed at 0f; Laid.Open at -width.toFloat() })
    }
    val close: () -> Unit = { scope.launch { state.animateTo(Laid.Closed) } }
    val seen = stringResource(R.string.reminders_mark_seen)
    val snooze = stringResource(R.string.reminders_snooze)
    val said = listOfNotNull(
        if (canSeen) CustomAccessibilityAction(seen) { actions.onSeen(listOf(m)); true } else null,
        if (canSnooze) CustomAccessibilityAction(snooze) { actions.onSnooze(r); true } else null,
    )
    val open = state.settledValue == Laid.Open
    val moved = open || state.offset.let { !it.isNaN() && it < 0f }
    // Moved, it stays in its own column (the web's overflow-hidden): it slides under its edge.
    Box(Modifier.fillMaxWidth().clipToBounds()) {
        // Behind the row, at its end: what the swipe lays open (`reminder-swipe-actions`).
        // (In a box of the row's size: a list gives its items no height to fill.)
        Box(Modifier.matchParentSize(), contentAlignment = Alignment.CenterEnd) {
            Row(
                Modifier
                    .fillMaxHeight()
                    .padding(vertical = 2.dp)
                    .onSizeChanged { width = it.width }
                    // Not seen while the row covers it.
                    .alpha(if (moved) 1f else 0f)
                    // Nor heard: TalkBack has them as the opener's actions.
                    .then(if (moved) Modifier else Modifier.clearAndSetSemantics {})
                    .testTag("reminder-swipe-actions"),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (canSeen) {
                    SwipeButton(seen, LucidePaths.Eye, c.muted, c.foreground, "reminder-swipe-seen", enabled = open) {
                        actions.onSeen(listOf(m))
                        close()
                    }
                }
                if (canSnooze) {
                    SwipeButton(snooze, LucidePaths.AlarmClock, c.primary, c.onPrimary, "reminder-swipe-snooze", enabled = open) {
                        actions.onSnooze(r)
                        close()
                    }
                }
            }
        }
        content(
            Modifier
                .offset { IntOffset(state.offset.let { if (it.isNaN()) 0 else it.roundToInt() }, 0) }
                .anchoredDraggable(state, Orientation.Horizontal)
                // Open, a tap on the row only closes it (the web's tap elsewhere): its own tap doesn't act too.
                .then(
                    if (open) {
                        Modifier.pointerInput(Unit) {
                            awaitPointerEventScope {
                                while (true) {
                                    val down = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.pressed && !it.previousPressed } ?: continue
                                    var still = true
                                    while (true) {
                                        val e = awaitPointerEvent(PointerEventPass.Initial)
                                        val ch = e.changes.firstOrNull { it.id == down.id } ?: break
                                        if ((ch.position - down.position).getDistance() > viewConfiguration.touchSlop) still = false
                                        if (!ch.pressed) {
                                            if (still) {
                                                ch.consume()
                                                close()
                                            }
                                            break
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        Modifier
                    },
                )
                // The page's colour under it only while it's moved, over what it lays open.
                .then(if (moved) Modifier.background(c.background) else Modifier),
            // On what TalkBack focuses: the row's opener.
            Modifier.semantics { customActions = said },
        )
    }
}

/** One of the actions behind the row: its icon over its word, on its fill. */
@Composable
private fun SwipeButton(
    label: String,
    icon: List<String>,
    fill: androidx.compose.ui.graphics.Color,
    ink: androidx.compose.ui.graphics.Color,
    tag: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    PressBox(
        onClick = onClick,
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = fill,
        enabled = enabled,
        modifier = Modifier.fillMaxHeight().widthIn(min = 64.dp).testTag(tag),
    ) {
        Column(Modifier.padding(horizontal = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Ico(icon, ink, 16.dp)
            Box(Modifier.height(2.dp).width(0.dp))
            Txt(label, Type.xs, ink)
        }
    }
}
