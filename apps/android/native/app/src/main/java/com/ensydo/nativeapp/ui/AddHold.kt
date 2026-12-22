package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

/**
 * + held's Ask, until Settings › Assist comes (AddHoldMenu.svelte's `hold-ask-soon`): a sheet
 * that says what it will do.
 */
// @feature:tasks.add-hold-menu
@Composable
fun AskSoonSheet(visible: Boolean, onDismiss: () -> Unit) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        val c = LocalColors.current
        Txt(stringResource(R.string.add_kind_ask), Type.section, c.foreground, Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 8.dp))
        Txt(
            stringResource(R.string.add_hold_ask_soon),
            Type.row,
            c.mutedForeground,
            Modifier.padding(start = 20.dp, end = 20.dp, bottom = 24.dp).testTag("hold-ask-soon"),
        )
    }
}
