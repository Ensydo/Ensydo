package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.BasicText
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * A task's subtasks on its card (the web's TaskDetailContent.svelte "Subtasks" section): a heading
 * with how many are done and that they're tasks of their own in [listName], then the core's rows
 * (open ones first) on a muted surface of their own. A box ticks one off ([onCheck]); its title
 * opens its own card ([onOpen]). With [add], the surface ends in "Add a subtask" ([SubtaskAddField]),
 * and shows with only that when the ⋯ sheet's Subtask opened it on a task without any.
 */
// @feature:tasks.subtasks
@Composable
fun CardSubtasks(
    subtasks: List<TaskRow>,
    progress: Progress?,
    listName: String,
    /** Null: only looked at. */
    onCheck: ((TaskRow, Boolean) -> Unit)?,
    onOpen: (TaskRow) -> Unit,
    modifier: Modifier = Modifier,
    add: SubtaskAdd? = null,
) {
    val listed = subtasks.isNotEmpty() && progress != null
    if (!listed && add?.open != true) return
    val c = LocalColors.current
    val heading = Type.xs.copy(fontWeight = FontWeights.fontMedium)
    Column(modifier.fillMaxWidth().testTag("detail-subtasks"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (progress != null && listed) BasicText(
            buildAnnotatedString {
                append(stringResource(R.string.subtasks))
                append(" ")
                withStyle(SpanStyle(color = c.primaryText, fontFeatureSettings = "tnum")) { append("${progress.done}/${progress.total}") }
                append("  ")
                withStyle(SpanStyle(color = c.subtleForeground, fontWeight = FontWeights.fontNormal)) {
                    append(stringResource(R.string.subtasks_own, listName))
                }
            },
            Modifier.padding(start = 4.dp, end = 4.dp, bottom = 4.dp).testTag("subtasks-heading"),
            style = heading.copy(color = c.mutedForeground),
        )
        // The surface of their own (the web's bg-muted/60 rounded-lg p-1).
        Column(
            Modifier
                .fillMaxWidth()
                .background(c.muted.copy(alpha = 0.6f), RoundedCornerShape(Radii.radiusLg))
                .padding(4.dp),
        ) {
            subtasks.forEach { sub -> SubtaskRow(sub, onCheck, onOpen) }
            if (add != null) SubtaskAddField(add, subtasks = if (listed) subtasks.size else 0)
        }
    }
}

@Composable
private fun SubtaskRow(sub: TaskRow, onCheck: ((TaskRow, Boolean) -> Unit)?, onOpen: (TaskRow) -> Unit) {
    val c = LocalColors.current
    val check = stringResource(if (onCheck == null) (if (sub.done) R.string.look_row_done else R.string.look_row_open) else if (sub.done) R.string.mark_not_done else R.string.mark_done)
    // 28 high, as the web's rows (py-1 around a 20 line); the box's tap fills that height and reaches the title (the web's gap-2.5).
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(0.dp)) {
        Box(
            Modifier
                .size(width = 26.dp, height = 28.dp + lineGrowth(Type.body))
                .then(if (onCheck == null) Modifier.alpha(LOOKED_ALPHA) else Modifier.tap(role = Role.Checkbox) { onCheck(sub, !sub.done) })
                .testTag("subtask-check-${sub.id}")
                .semantics { contentDescription = check },
            contentAlignment = Alignment.CenterStart,
        ) {
            TaskBox(filled = sub.done, priority = sub.priority, size = 16.dp)
        }
        Row(
            Modifier.weight(1f).tap { onOpen(sub) }.padding(vertical = 4.dp).testTag("subtask-${sub.id}"),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Txt(
                sub.title.ifBlank { stringResource(R.string.untitled) },
                Type.body,
                if (sub.done) c.mutedForeground else c.foreground,
                Modifier.weight(1f),
                maxLines = 12,
            )
            // A task of its own: it opens, unlike a checklist line.
            Ico(LucidePaths.ChevronRight, c.subtleForeground, 16.dp, modifier = Modifier.padding(top = (2.dp + lineGrowth(Type.body) / 2).coerceAtLeast(0.dp)))
        }
    }
}
