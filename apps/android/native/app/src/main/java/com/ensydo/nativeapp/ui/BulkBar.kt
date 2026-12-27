package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.BottomAppBar
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.selection.SelectionModel
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.Pin
import com.ensydo.nativeapp.ui.lucide.PinOff
import com.ensydo.nativeapp.ui.lucide.SquareCheck
import com.ensydo.nativeapp.ui.lucide.StickyNote
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.UserRound
import com.ensydo.nativeapp.ui.lucide.X

/**
 * The bar at the bottom while tasks are selected (wACw0oRv; the web's `BatchBar` on a phone): a
 * stock Material 3 bottom app bar, styled from the tokens, in place of the nav pill, with a
 * hairline over it. Clear and the count (a number, as the web's; said in full), then Date (the When picker), Done (when some are open), Move (its sheet),
 * Tags (the tag sheet), Delete, and More: Pin (Unpin when every one is pinned), Assign (the member
 * picker, when their list is shared), Priority (its sheet) and Turn into a note or a task, which keep the
 * selection, as on the web.
 */
// @feature:tasks.selection
@Composable
fun BulkBar(
    selection: SelectionModel,
    onClear: () -> Unit,
    onDate: () -> Unit,
    onDone: () -> Unit,
    /** The Move sheet ([movePage]); null: they have no lists to go to. */
    onMove: (() -> Unit)?,
    onDelete: () -> Unit,
    onPin: () -> Unit,
    /** The priority sheet ([priorityPage]). */
    onPriority: () -> Unit,
    onConvert: (note: Boolean) -> Unit,
    onTags: () -> Unit,
    /** Assign (the member picker), offered when their one list is shared; null: not offered. */
    onAssign: (() -> Unit)?,
    modifier: Modifier = Modifier,
    /** Counts asks to open More from elsewhere (a right-click on a picked row); each new one opens it. */
    moreAsked: Int = 0,
) {
    val c = LocalColors.current
    if (onMove != null) {
        val moveKey = LocalMoveKey.current
        val move by rememberUpdatedState(onMove)
        LaunchedEffect(moveKey) { moveKey.collect { move() } }
    }
    var more by remember { mutableStateOf(false) }
    // Only an ask made while the bar is there opens it: one from before (the bar shown again) doesn't.
    var seenAsk by remember { mutableIntStateOf(moreAsked) }
    LaunchedEffect(moreAsked) {
        if (moreAsked != seenAsk) {
            seenAsk = moreAsked
            more = true
        }
    }
    val count = stringResource(R.string.batch_count, selection.ids.size)
    val edge = c.border
    val line = Modifier.drawWithContent {
        drawContent()
        drawRect(edge, size = Size(size.width, 1.dp.toPx()))
    }
    BottomAppBar(modifier.then(line).testTag("bulk-bar"), containerColor = MaterialTheme.colorScheme.surfaceContainer) {
        BarButton(stringResource(R.string.batch_clear), "bulk-clear", onClear) { Ico(LucidePaths.X, c.foreground) }
        Text(
            selection.ids.size.toString(),
            Modifier.weight(1f).padding(start = 4.dp).testTag("bulk-count").semantics { contentDescription = count },
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
        )
        if (selection.dates != null) {
            BarButton(stringResource(R.string.batch_date), "bulk-date", onDate) { Ico(LucidePaths.CalendarDays, c.mutedForeground) }
        }
        if (selection.open > 0) {
            BarButton(stringResource(R.string.batch_done), "bulk-done", onDone) { Ico(LucidePaths.CircleCheck, c.mutedForeground) }
        }
        if (onMove != null) {
            BarButton(stringResource(R.string.batch_move), "bulk-move", onMove) { Ico(LucidePaths.FolderInput, c.mutedForeground) }
        }
        BarButton(stringResource(R.string.tags), "bulk-tags", onTags) { Ico(LucidePaths.Tag, c.mutedForeground) }
        BarButton(stringResource(R.string.action_delete), "bulk-delete", onDelete) { Ico(LucidePaths.Trash2, c.destructive) }
        Box {
            BarButton(stringResource(R.string.batch_more), "bulk-more", { more = true }) { Ico(LucidePaths.Ellipsis, c.mutedForeground) }
            EnsydoMenu(more, { more = false }, Modifier.testTag("bulk-more-menu")) {
                EnsydoMenuItem(
                    stringResource(if (selection.pinned) R.string.batch_unpin else R.string.batch_pin),
                    "bulk-pin",
                    icon = if (selection.pinned) LucidePaths.PinOff else LucidePaths.Pin,
                    onClick = onPin,
                )
                if (onAssign != null) EnsydoMenuItem(stringResource(R.string.assign), "bulk-assign", icon = LucidePaths.UserRound, onClick = onAssign)
                EnsydoMenuItem(stringResource(R.string.batch_priority), "bulk-priority", icon = LucidePaths.Flag, onClick = onPriority)
                if (selection.toNote || selection.toTask) MenuLine()
                if (selection.toNote) EnsydoMenuItem(stringResource(R.string.batch_to_note), "bulk-to-note", icon = LucidePaths.StickyNote) { onConvert(true) }
                if (selection.toTask) EnsydoMenuItem(stringResource(R.string.batch_to_task), "bulk-to-task", icon = LucidePaths.SquareCheck) { onConvert(false) }
            }
        }
    }
}

/** A priority's name, none included. */
@Composable
internal fun priorityName(p: Int): String = stringResource(
    when (p) {
        3 -> R.string.priority_high
        2 -> R.string.priority_medium
        1 -> R.string.priority_low
        else -> R.string.priority_none
    },
)

/** A stock icon button with its label for screen readers and a tag for the smoke run. */
@Composable
private fun BarButton(label: String, tag: String, onClick: () -> Unit, icon: @Composable () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.testTag(tag).semantics { contentDescription = label }) { icon() }
}

@Preview(name = "Light", widthDp = 412, showBackground = true)
@Preview(name = "Dark", widthDp = 412, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun BulkBarPreview() {
    EnsydoTheme {
        BulkBar(
            SelectionModel(listOf("a", "b", "c"), "work", open = 2, pinned = false),
            {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
        )
    }
}
