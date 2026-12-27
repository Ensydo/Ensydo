package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.rowTap
import com.ensydo.nativeapp.ui.rowHeight
import com.ensydo.nativeapp.ui.TitleAndValue
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.History
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.ListTree
import com.ensydo.nativeapp.ui.lucide.MessageSquarePlus
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.Pin
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.UserRound
import com.ensydo.nativeapp.ui.CardQuick
import com.ensydo.nativeapp.ui.tap

/** A detail action's icon and name (detail-actions.ts `DETAIL_ACTIONS`), by the core's id; null for one this app doesn't draw ([CardQuick.DRAWN]). */
internal fun detailActionLook(id: String): Pair<List<String>, Int>? = when (id) {
    "due" -> LucidePaths.CalendarDays to R.string.`when`
    "deadline" -> LucidePaths.Hourglass to R.string.deadline
    "priority" -> LucidePaths.Flag to R.string.priority
    "assign" -> LucidePaths.UserRound to R.string.assign
    "tags" -> LucidePaths.Tag to R.string.add_tag
    "subtask" -> LucidePaths.ListTree to R.string.add_subtask
    "checklist" -> LucidePaths.ListChecks to R.string.checklist
    "attach" -> LucidePaths.Paperclip to R.string.attach_file
    "comment" -> LucidePaths.MessageSquarePlus to R.string.comment_add
    "activity" -> LucidePaths.History to R.string.history_tab
    "follow" -> LucidePaths.Bell to R.string.follow_task
    "pin" -> LucidePaths.Pin to R.string.pin_task
    "link" -> LucidePaths.Link2 to R.string.copy_link
    "duplicate" -> LucidePaths.Copy to R.string.duplicate
    else -> null
}

/**
 * Settings › Appearance › Buttons in task details (AppearancePage.svelte's `detail-actions`):
 * how many are shown, and a tap there lists every action with its switch. Synced: a switch is the
 * core's `settings` `detailAction` event; what's on is the core's `detailShown`. Only the actions
 * this app's card draws ([CardQuick.DRAWN]) are listed and counted.
 */
// @feature:tasks.detail-actions
internal fun LazyListScope.detailActions(synced: SettingsModel?, onSwitch: (id: String, on: Boolean) -> Unit) {
    val options = synced?.detailOptions.orEmpty().filter { it in CardQuick.DRAWN }
    if (synced == null || options.isEmpty()) return
    val shown = synced.detailShown.count { it in CardQuick.DRAWN }
    item(key = "detail-actions", contentType = "group") {
        val c = LocalColors.current
        var open by rememberSaveable { mutableStateOf(false) }
        val state = stringResource(if (open) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
        Group(
            stringResource(R.string.settings_detail_actions),
            modifier = Modifier.padding(bottom = 24.dp).testTag("settings-detail-actions"),
            note = stringResource(R.string.settings_detail_actions_desc),
        ) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = rowHeight(false))
                    .rowTap { open = !open }
                    .semantics { stateDescription = state }
                    .testTag("detail-actions-toggle")
                    .padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                TitleAndValue(Modifier.weight(1f), gap = 12.dp, title = { Txt(stringResource(R.string.settings_detail_actions_choose), Type.row, c.foreground, maxLines = atLarge()) }) {
                    Txt(stringResource(R.string.settings_detail_actions_shown, shown), Type.row, c.mutedForeground)
                }
                Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp, modifier = Modifier.rotate(if (open) 180f else 0f))
            }
            if (open) {
                for (id in options) {
                    val (icon, name) = detailActionLook(id) ?: continue
                    DetailActionRow(icon, stringResource(name), id in synced.detailShown, id) { onSwitch(id, it) }
                }
            }
        }
    }
}

@Composable
private fun DetailActionRow(icon: List<String>, label: String, on: Boolean, id: String, onToggle: (Boolean) -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = rowHeight(false))
            .toggleable(on, role = Role.Switch, onValueChange = onToggle)
            .testTag("detail-action-$id")
            .padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Ico(icon, c.mutedForeground, 16.dp)
        Txt(label, Type.row, c.foreground, Modifier.weight(1f))
        Switch(checked = on, onCheckedChange = null)
    }
}
