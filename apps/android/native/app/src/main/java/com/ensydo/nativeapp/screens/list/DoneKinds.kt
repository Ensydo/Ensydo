package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.GROUP_MARGIN
import com.ensydo.nativeapp.ui.GROUP_PAD
import com.ensydo.nativeapp.ui.LocalGroupLook
import com.ensydo.nativeapp.ui.LocalRowGround
import com.ensydo.nativeapp.ui.groundFill

/** Which of its tasks a Completed section shows (the core's `DoneKind`), by the chips under its heading. */
enum class DoneKind(val id: String) {
    All("all"),
    Done("done"),
    WontDo("wontdo"),
    ;

    companion object {
        fun of(id: String?): DoneKind = entries.firstOrNull { it.id == id } ?: All
    }
}

/** A Completed section's tasks counted apart (the core's `Completed`): only one with won't-do tasks has it. [kind]: which its rows are. */
@Immutable
data class DoneSplit(val done: Int, val wontDo: Int, val kind: DoneKind)

/** What a tap on a Completed section's chips does: the page's view model asks the core for that kind. */
internal val LocalPickDoneKind = staticCompositionLocalOf<(DoneKind) -> Unit> { {} }

/**
 * Completed's heading (`DoneSection.svelte`): with won't-do tasks ([split]) it says how many of
 * each, and has chips under it to show one kind; in the heading's own item, so the rows' indices
 * stay as the core's. [chips]: not on the title that stays under the header.
 */
// @feature:tasks.wont-do
@Composable
internal fun CompletedHeading(split: DoneSplit?, onTap: (() -> Unit)?, modifier: Modifier = Modifier, chips: Boolean = true) {
    val counted = split?.let { "${it.done} · " + stringResource(R.string.wontdo_count, it.wontDo) }
    if (split == null || !chips) return PartHeadingRow(PartHead.Completed, folded = false, onTap = onTap, modifier = modifier, counted = counted)
    val ground = LocalRowGround.current
    // On its group, the heading and its chips are one top.
    Column(if (ground != null) Modifier.padding(bottom = ground.look.gap).groundFill(ground, ground.tint.cap) else Modifier) {
        PartHeadingRow(PartHead.Completed, folded = false, onTap = onTap, modifier = modifier, counted = counted, filled = false)
        val label = stringResource(R.string.view_completed)
        val pick = LocalPickDoneKind.current
        FlowRow(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = if (LocalGroupLook.current == null) 16.dp else GROUP_MARGIN + GROUP_PAD + 8.dp)
                .selectableGroup()
                .semantics { contentDescription = label }
                .testTag("completed-kinds"),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            for (kind in DoneKind.entries) Chip(stringResource(kind.label), kind == split.kind, "completed-kind-" + kind.id, { pick(kind) }, icon = null)
        }
    }
}

private val DoneKind.label: Int
    get() = when (this) {
        DoneKind.All -> R.string.wontdo_kind_all
        DoneKind.Done -> R.string.wontdo_kind_done
        DoneKind.WontDo -> R.string.wontdo_name
    }
