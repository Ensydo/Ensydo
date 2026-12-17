package com.ensydo.nativeapp.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * A task's Move to (the web's `TaskMoveMenu` from the card's place): a stock Material 3 menu of
 * the lists, the Inbox first and then each area's in the core's Browse order, the task's own list
 * marked. [onPick] gets the list picked.
 */
// @feature:tasks.move
@Composable
fun MoveToMenu(expanded: Boolean, lists: BrowseModel, current: String?, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val c = LocalColors.current
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(Radii.radiusXl),
        modifier = Modifier.testTag("move-menu"),
    ) {
        val places = listOfNotNull(lists.inbox) + lists.areas.flatMap { it.lists }
        for (p in places) {
            DropdownMenuItem(
                text = { Text(p.name, maxLines = 1) },
                leadingIcon = { Ico(if (p.id == lists.inbox?.id) LucidePaths.Inbox else LucidePaths.List, c.mutedForeground, 18.dp) },
                trailingIcon = if (p.id == current) ({ Ico(LucidePaths.Check, c.foreground, 18.dp) }) else null,
                onClick = { onPick(p.id) },
                modifier = Modifier.testTag("move-to-" + p.id),
            )
        }
    }
}
