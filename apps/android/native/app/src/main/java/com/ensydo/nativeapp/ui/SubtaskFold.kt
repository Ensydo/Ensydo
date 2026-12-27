package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.ChevronRight

/**
 * A row's subtasks fold (`actions.svelte.ts` `subtaskInfo`): [folded] while they're folded away,
 * [onToggle] folds or unfolds them. Given to the row by whoever lays its subtasks out (a list).
 */
@Immutable
data class RowFold(val folded: Boolean, val onToggle: () -> Unit)

/** The row drawn now's fold; null: its count is only a count (the ring), and it has no arrow ([FoldArrow]). */
val LocalRowFold = compositionLocalOf<RowFold?> { null }

/** Small in a row that opens the task, it's still 48 dp to the finger (as [SmallButton]): taps just beside it are its own, without making the row taller. */
@Composable
private fun FingerSized(content: @Composable () -> Unit) {
    val config = LocalViewConfiguration.current
    val finger = remember(config) { object : ViewConfiguration by config { override val minimumTouchTargetSize = DpSize(48.dp, 48.dp) } }
    CompositionLocalProvider(LocalViewConfiguration provides finger, content = content)
}

/**
 * The count of a task with subtasks (TaskRow.svelte's `subtask-count`): [content] (its ring and
 * done/total), a pill that fills while pressed; a tap folds them or unfolds them. TalkBack has
 * [FoldArrow] for it, which says the count too.
 */
// @feature:tasks.subtask-fold
@Composable
internal fun FoldCount(fold: RowFold, content: @Composable () -> Unit) = FingerSized {
    PressBox(
        onClick = fold.onToggle,
        shape = CircleShape,
        modifier = Modifier.semantics { hideFromAccessibility() }.testTag("subtask-count"),
    ) {
        Box(Modifier.padding(horizontal = 4.dp)) { content() }
    }
}

/**
 * The fold's arrow at the end of a task's row, in one column for every row that has one: right
 * while its subtasks are folded away, turning down while they show; a tap folds or unfolds them.
 * [both]: the count is of a checklist too (`progress_toggle`).
 */
// @feature:tasks.subtask-fold
@Composable
internal fun FoldArrow(done: Int, total: Int, both: Boolean, fold: RowFold, color: Color) = FingerSized {
    val motion = LocalMotion.current
    val turn by animateFloatAsState(if (fold.folded) 0f else 90f, motion.tween(EnsydoTokens.duration.quick, easing = Ease.Out), label = "subtaskFold")
    val words = stringResource(if (both) R.string.progress_toggle else R.string.subtasks_toggle, done, total)
    PressBox(
        onClick = fold.onToggle,
        shape = CircleShape,
        modifier = Modifier
            .size(24.dp)
            .semantics {
                contentDescription = words
                if (fold.folded) expand { fold.onToggle(); true } else collapse { fold.onToggle(); true }
            }
            .testTag("subtask-fold"),
    ) {
        Ico(LucidePaths.ChevronRight, color, 16.dp, modifier = Modifier.rotate(turn))
    }
}
