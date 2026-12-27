package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Constraints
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
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.TextSizes

/**
 * The bar at the bottom while tasks are selected (wACw0oRv; the web's `BatchBar` on a phone): a pill on the nav pill's
 * surface ([islandPill]), in its place. Clear and the count, then Date (the When picker), Done (when some are open),
 * Move (its sheet), Tags (the tag sheet), and More: Pin (Unpin when every one is pinned), Assign (the member picker,
 * when their list is shared), Priority (its sheet) and Turn into a note or a task, which keep the selection, as on
 * the web, and Delete.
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
    /** The pages, for a glass bar. */
    behind: GlassSource? = null,
) {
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
    val look = islandLook()
    Row(
        modifier
            .padding(start = Bar.edge(BarShape.Five), end = Bar.edge(BarShape.Five), bottom = Bar.bottom())
            .fillMaxWidth()
            .height(Bar.height(BarShape.Five))
            .islandPill(look, behind)
            // (A tap beside its buttons isn't one on the row behind it.)
            .pointerInput(Unit) {}
            .testTag("bulk-bar")
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val on = look.on
        BarButton(stringResource(R.string.batch_clear), "bulk-clear", onClear) { Ico(LucidePaths.X, on.foreground, ICON) }
        SelectedCount(count, selection.ids.size, on.foreground, Modifier.weight(1f))
        if (selection.dates != null) {
            BarButton(stringResource(R.string.batch_date), "bulk-date", onDate) { Ico(LucidePaths.CalendarDays, on.mutedForeground, ICON) }
        }
        if (selection.open > 0) {
            BarButton(stringResource(R.string.batch_done), "bulk-done", onDone) { Ico(LucidePaths.CircleCheck, on.mutedForeground, ICON) }
        }
        if (onMove != null) {
            BarButton(stringResource(R.string.batch_move), "bulk-move", onMove) { Ico(LucidePaths.FolderInput, on.mutedForeground, ICON) }
        }
        BarButton(stringResource(R.string.tags), "bulk-tags", onTags) { Ico(LucidePaths.Tag, on.mutedForeground, ICON) }
        Box {
            BarButton(stringResource(R.string.batch_more), "bulk-more", { more = true }) { Ico(LucidePaths.Ellipsis, on.mutedForeground, ICON) }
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
                MenuLine()
                EnsydoMenuItem(stringResource(R.string.action_delete), "bulk-delete", icon = LucidePaths.Trash2, destructive = true, onClick = onDelete)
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

/** How large the bar's icons are; its buttons are 44 dp, whatever the text's size. */
private val ICON = 22.dp

/** How far the number may reach into the buttons beside it, which are empty round their icons. */
private val INTO_BUTTONS = 6.dp

/**
 * How many are selected: "3 selected", or the number alone where that doesn't fit, smaller where even that is too wide
 * (a narrow phone, large text: the buttons keep their size). TalkBack always says [whole].
 */
@Composable
private fun SelectedCount(whole: String, count: Int, ink: Color, modifier: Modifier = Modifier) {
    val style = Type.rowSemibold.copy(fontSize = TextSizes.textBase, color = ink)
    Layout(
        {
            for (said in listOf(whole, count.toString())) BasicText(said, style = style, softWrap = false, maxLines = 1)
        },
        modifier.testTag("bulk-count").clearAndSetSemantics { contentDescription = whole },
    ) { (all, number), k ->
        val start = 4.dp.roundToPx()
        val room = k.maxWidth - start
        val shown = (if (all.maxIntrinsicWidth(k.maxHeight) <= room) all else number).measure(Constraints())
        layout(k.maxWidth, shown.height) {
            if (shown.width <= room) {
                shown.placeRelative(start, 0)
            } else {
                val fits = (k.maxWidth + 2 * INTO_BUTTONS.toPx()) / shown.width
                shown.placeRelativeWithLayer((k.maxWidth - shown.width) / 2, 0) {
                    scaleX = fits.coerceAtMost(1f)
                    scaleY = scaleX
                }
            }
        }
    }
}

/** A stock icon button with its label for screen readers and a tag for the smoke run. */
@Composable
private fun BarButton(label: String, tag: String, onClick: () -> Unit, icon: @Composable () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.size(ControlsTouch.control).testTag(tag).semantics { contentDescription = label }) { icon() }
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
