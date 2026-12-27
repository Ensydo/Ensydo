package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.FileDown
import com.ensydo.nativeapp.ui.lucide.LayoutTemplate
import com.ensydo.nativeapp.ui.tokens.Radii

/** The levels of a shared list's Notifications, in the web's order (`ListMenuItems.svelte`'s `NOTIFY`), with their words. */
private val NOTIFY = listOf(
    "default" to R.string.list_notify_default,
    "all" to R.string.list_notify_all,
    "mine" to R.string.list_notify_mine,
    "off" to R.string.list_notify_off,
)

/**
 * A shared list's Notifications (the web's list ⋯ `list-notify`): how much of what others do in it
 * is told, the level it has ([level], the core's) checked; [onPick] gets the one picked.
 */
// @feature:lists.notifications
@Composable
internal fun ListNotifyRow(level: String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val current = NOTIFY.firstOrNull { it.first == level } ?: NOTIFY.first()
    Box {
        MenuRow(LucidePaths.Bell, stringResource(R.string.list_notify), tag = "list-notify", sub = stringResource(current.second)) { open = true }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("list-notify-menu"),
        ) {
            for ((value, label) in NOTIFY) {
                val on = value == current.first
                DropdownMenuItem(
                    text = { Text(stringResource(label), maxLines = 1) },
                    leadingIcon = { if (on) Ico(LucidePaths.Check, c.foreground, 18.dp) else Spacer(Modifier.size(18.dp)) },
                    onClick = {
                        open = false
                        if (!on) onPick(value)
                    },
                    modifier = Modifier.testTag("list-notify-$value"),
                )
            }
        }
    }
}

/**
 * Copy & export (the web's list ⋯ `list-copies`): Duplicate where [onDuplicate] is given (not an
 * archived list), Save as template where [onSaveTemplate] is, then Export as JSON and as CSV
 * ([onExport] gets `json` or `csv`).
 */
// @feature:lists.menu @feature:lists.duplicate @feature:lists.export @feature:settings.templates
@Composable
internal fun ListCopiesRow(onDuplicate: (() -> Unit)?, onSaveTemplate: (() -> Unit)? = null, onExport: (kind: String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        MenuRow(LucidePaths.Copy, stringResource(R.string.list_copies), tag = "list-copies") { open = true }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("list-copies-menu"),
        ) {
            val pick = { run: () -> Unit -> open = false; run() }
            if (onDuplicate != null) CopiesItem(LucidePaths.Copy, R.string.duplicate, "list-duplicate") { pick(onDuplicate) }
            if (onSaveTemplate != null) CopiesItem(LucidePaths.LayoutTemplate, R.string.save_as_template, "list-save-template") { pick(onSaveTemplate) }
            if (onDuplicate != null || onSaveTemplate != null) MenuLine()
            CopiesItem(LucidePaths.FileDown, R.string.export_json_as, "list-export-json") { pick { onExport("json") } }
            CopiesItem(LucidePaths.FileDown, R.string.export_csv_as, "list-export-csv") { pick { onExport("csv") } }
        }
    }
}

@Composable
private fun CopiesItem(icon: List<String>, label: Int, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(stringResource(label), maxLines = 1) },
        leadingIcon = { Ico(icon, LocalColors.current.mutedForeground, 18.dp) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
    )
}
