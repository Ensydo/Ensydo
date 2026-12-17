package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowseSection
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * A task's Move to (the web's `MoveToMenu` from the card's place): a stock Material 3 menu of the
 * lists, the Inbox first and then each area's in the core's Browse order, the task's own list
 * marked; its own list's sections come first, above a line. A list with sections opens a second
 * step: the list itself, then its sections. [onPick] gets the list picked and the section, null
 * for none.
 */
// @feature:tasks.move
@Composable
fun MoveToMenu(expanded: Boolean, lists: BrowseModel, current: String?, onDismiss: () -> Unit, onPick: (String, String?) -> Unit) {
    val c = LocalColors.current
    val places = listOfNotNull(lists.inbox) + lists.areas.flatMap { it.lists }
    var opened by remember(expanded) { mutableStateOf<String?>(null) }
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(Radii.radiusXl),
        modifier = Modifier.testTag("move-menu"),
    ) {
        val step = opened?.let(lists::place)
        if (step != null) {
            DropdownMenuItem(
                text = { Text(step.name, maxLines = 1) },
                leadingIcon = { Ico(LucidePaths.ChevronLeft, c.mutedForeground, 18.dp) },
                onClick = { opened = null },
                modifier = Modifier.testTag("move-back"),
            )
            DropdownMenuItem(
                text = { Text(step.name, maxLines = 1) },
                leadingIcon = { Ico(LucidePaths.List, c.mutedForeground, 18.dp) },
                onClick = { onPick(step.id, null) },
                modifier = Modifier.testTag("move-to-" + step.id),
            )
            for (s in step.sections) SectionItem(s, step.id, onPick)
            return@DropdownMenu
        }
        current?.let(lists::place)?.takeIf { it.sections.isNotEmpty() }?.let { own ->
            for (s in own.sections) SectionItem(s, own.id, onPick)
            HorizontalDivider(color = c.border)
        }
        for (p in places) {
            DropdownMenuItem(
                text = { Text(p.name, maxLines = 1) },
                leadingIcon = { Ico(if (p.id == lists.inbox?.id) LucidePaths.Inbox else LucidePaths.List, c.mutedForeground, 18.dp) },
                trailingIcon = when {
                    p.id == current -> ({ Ico(LucidePaths.Check, c.foreground, 18.dp) })
                    p.sections.isNotEmpty() -> ({ Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp) })
                    else -> null
                },
                onClick = { if (p.sections.isNotEmpty() && p.id != current) opened = p.id else onPick(p.id, null) },
                modifier = Modifier.testTag("move-to-" + p.id),
            )
        }
    }
}

/** A section of list [list], set in under the lists (`data-testid="move-section"` on the web). */
@Composable
private fun SectionItem(s: BrowseSection, list: String, onPick: (String, String?) -> Unit) {
    DropdownMenuItem(
        text = { Text(s.name, maxLines = 1) },
        onClick = { onPick(list, s.id) },
        contentPadding = PaddingValues(start = 46.dp, end = 12.dp),
        modifier = Modifier.testTag("move-section-" + s.id),
    )
}
