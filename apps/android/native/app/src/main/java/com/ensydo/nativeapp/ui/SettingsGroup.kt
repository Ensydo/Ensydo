package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

// Settings' groups, shared by every settings section (Appearance here, Account in ui/account/), so
// they all look the same.

/**
 * A group of settings (SettingsGroup.svelte): its name above (and where it applies, [scope]), its
 * rows in a rounded card split by hairlines, and a [note] below them. No [title]: the section's
 * heading names it.
 */
@Composable
internal fun Group(
    title: String?,
    scope: String? = null,
    modifier: Modifier = Modifier,
    note: String? = null,
    rows: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusPage)
    Column(modifier.padding(horizontal = 8.dp)) {
        if (title != null) Row(Modifier.padding(start = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Txt(title, Type.meta.copy(fontWeight = FontWeights.fontMedium), c.mutedForeground)
            if (scope != null) {
                Txt(
                    scope,
                    Type.micro,
                    c.mutedForeground,
                    Modifier.clip(RoundedCornerShape(50)).background(c.fillQuiet).padding(horizontal = 8.dp, vertical = 1.dp).testTag("settings-scope"),
                )
            }
        }
        Column(
            Modifier.fillMaxWidth().clip(shape).background(c.taskCard).border(1.dp, c.outline, shape).padding(vertical = 4.dp),
            content = rows,
        )
        if (note != null) Txt(note, Type.meta, c.mutedForeground, Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp), maxLines = Int.MAX_VALUE)
    }
}

/** The hairline between two rows of a group. */
@Composable
internal fun Rule() {
    Box(Modifier.fillMaxWidth().padding(start = 16.dp).height(Dp.Hairline).background(LocalColors.current.border))
}
