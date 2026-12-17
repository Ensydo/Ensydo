package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

/**
 * One entry of the task card's ⋯ sheet. The card has its own (Done, Pin, Delete); other features
 * add theirs through `TaskCardOverlay(moreEntries = …)`, built where the card is shown (App.kt),
 * and they appear after Pin, before Delete, as on the web's menu (TaskMenuBody).
 */
@Immutable
data class CardMenuEntry(
    /** Its test tag is `menu-<id>`. */
    val id: String,
    val label: String,
    /** A Lucide icon (`LucidePaths.…`). */
    val icon: List<String>,
    val destructive: Boolean = false,
    /**
     * The card closes first (as for ✓; a changed title is kept), then [onClick] runs. Else the card
     * stays open. A [destructive] one's card fades instead of riding back into a row that goes.
     */
    val closesCard: Boolean = false,
    val onClick: () -> Unit,
)

/**
 * The ⋯ sheet (the web's phone sheet for the task's menu): the stock sheet ([EnsydoSheet]) with
 * stock menu items and our Lucide icons, under the group's heading. A tap closes the sheet.
 */
@Composable
fun CardMoreSheet(visible: Boolean, entries: List<CardMenuEntry>, onPick: (CardMenuEntry) -> Unit, onDismiss: () -> Unit) {
    val c = LocalColors.current
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        Txt(
            stringResource(R.string.menu_group_task),
            Type.label,
            c.mutedForeground,
            Modifier.padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 4.dp).testTag("more-menu"),
        )
        for (e in entries) {
            val colors = menuItemColors(e.destructive)
            DropdownMenuItem(
                text = { Text(e.label, maxLines = 1) },
                leadingIcon = { Ico(e.icon, colors.leadingIconColor, 20.dp) },
                onClick = { onPick(e) },
                colors = colors,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp).testTag("menu-" + e.id),
            )
        }
        Spacer(Modifier.height(12.dp))
    }
}
