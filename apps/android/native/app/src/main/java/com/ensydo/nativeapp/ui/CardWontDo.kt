package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

/**
 * Won't do on a repeating task asks first (the web's WontDoDialog): just this one (it moves on to
 * the next, the given-up one kept as won't do) or the whole series. [repeat] is the rule as words.
 * [onPick] gets true for the series. Cancel, a drag or a tap outside asks nothing.
 */
// @feature:tasks.repeat-wont-do
@Composable
fun WontDoSheet(visible: Boolean, title: String, repeat: String, onPick: (series: Boolean) -> Unit, onDismiss: () -> Unit) {
    val c = LocalColors.current
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        Column(
            Modifier.padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 16.dp).testTag("wontdo-dialog"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Txt(stringResource(R.string.wontdo_repeat_title, title.trim().ifEmpty { stringResource(R.string.untitled) }), Type.section, c.foreground, maxLines = 3)
            Txt(stringResource(R.string.wontdo_repeat_desc, repeat), Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Button({ onPick(true) }, Modifier.fillMaxWidth().testTag("wontdo-series")) { Text(stringResource(R.string.wontdo_repeat_series)) }
                OutlinedButton({ onPick(false) }, Modifier.fillMaxWidth().testTag("wontdo-once"), colors = outlinedButtonColors()) { Text(stringResource(R.string.wontdo_repeat_once)) }
                OutlinedButton(onDismiss, Modifier.fillMaxWidth().testTag("wontdo-cancel"), colors = outlinedButtonColors()) { Text(stringResource(R.string.action_cancel)) }
            }
        }
    }
}
