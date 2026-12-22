package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.tokens.ControlsTouch

/**
 * Something that's on or off (the web's SettingsRow with a Switch): its name, what it does under
 * it ([desc]) and the switch. The whole row toggles and is one stop for TalkBack; [tag] is the row.
 */
@Composable
internal fun SwitchRow(
    title: String,
    on: Boolean,
    tag: String,
    desc: String? = null,
    enabled: Boolean = true,
    /** Its side margin: 12 in a filled block (the repeat page). */
    inset: Dp = 16.dp,
    onToggle: (Boolean) -> Unit,
) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = ControlsTouch.control)
            .toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = onToggle)
            .testTag(tag)
            .padding(horizontal = inset, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(title, Type.row, if (enabled) c.foreground else c.mutedForeground, maxLines = Int.MAX_VALUE)
            if (desc != null) Txt(desc, Type.meta, c.mutedForeground, Modifier.testTag("$tag-desc"), maxLines = Int.MAX_VALUE)
        }
        Switch(checked = on, onCheckedChange = null, enabled = enabled)
    }
}
