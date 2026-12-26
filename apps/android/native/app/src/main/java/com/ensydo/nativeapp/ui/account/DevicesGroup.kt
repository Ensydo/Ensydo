package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.TitleAndValue
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.LogoutAlert
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Monitor
import com.ensydo.nativeapp.ui.lucide.Smartphone
import com.ensydo.nativeapp.ui.timeAgo
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * Settings › Account's signed-in devices (the web's "Signed in" list, DeviceList.svelte): each
 * device as the core listed it, this one first and marked, with Log out (asked first); then "Log out all other
 * devices", confirmed in a dialog, when there are others.
 */
// @feature:account.logout-others
@Composable
internal fun DevicesGroup(
    state: AccountSettingsState,
    onLogOut: (DeviceRow) -> Unit,
    onLogOutOthers: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val devices = state.devices
    var confirmAll by rememberSaveable { mutableStateOf(false) }
    var confirmOne by rememberSaveable { mutableStateOf<String?>(null) }
    Column(modifier.testTag("devices-section")) {
        Group(stringResource(R.string.apps_signed_in)) {
            if (devices == null) {
                // Not listed yet, or it couldn't be: the error below says which.
                if (state.devicesError == null) {
                    Txt(stringResource(R.string.loading), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("devices-loading"))
                }
            } else {
                devices.rows.forEach { row ->
                    DeviceItem(row, enabled = !state.devicesBusy, onLogOut = { if (row.current) onLogOut(row) else confirmOne = row.id })
                }
                if (devices.others > 0) {
                    QuietAction(
                        stringResource(R.string.devices_logout_others),
                        "devices-logout-others",
                        enabled = !state.devicesBusy,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    ) { confirmAll = true }
                }
            }
        }
        state.devicesError?.let { error ->
            Txt(
                stringResource(if (error == DevicesError.Load) R.string.devices_load_failed else R.string.devices_logout_failed),
                Type.meta,
                c.destructive,
                Modifier.padding(horizontal = 24.dp, vertical = 6.dp).announced().testTag("devices-error"),
                maxLines = 3,
            )
        }
    }
    // This phone's own is asked by the app, as the account sheet's Log out (LogoutAskDialog).
    devices?.rows?.find { it.id == confirmOne }?.let { row ->
        LogoutAlert(
            tag = "device-logout",
            title = stringResource(R.string.devices_logout_one_title, deviceLabel(row.name)),
            text = stringResource(R.string.devices_logout_one_text),
            onLogout = {
                confirmOne = null
                onLogOut(row)
            },
            onCancel = { confirmOne = null },
        )
    }
    val others = devices?.others ?: 0
    if (confirmAll && others > 0) {
        LogOutOthersDialog(
            others,
            onConfirm = {
                confirmAll = false
                onLogOutOthers()
            },
            onCancel = { confirmAll = false },
        )
    }
}

/** One device: its icon, its name (and "This device"), when it was last active and logged in, and Log out. */
@Composable
private fun DeviceItem(row: DeviceRow, enabled: Boolean, onLogOut: () -> Unit) {
    val c = LocalColors.current
    val name = deviceLabel(row.name)
    val logOut = stringResource(R.string.action_logout)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("device").padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(36.dp).clip(RoundedCornerShape(Radii.radiusLg)).background(c.muted),
            contentAlignment = Alignment.Center,
        ) {
            Ico(if (row.mobile) LucidePaths.Smartphone else LucidePaths.Monitor, c.mutedForeground, 18.dp)
        }
        // (Log out goes under it where they don't fit side by side.)
        TitleAndValue(
            Modifier.weight(1f),
            gap = 12.dp,
            title = {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Txt(name, Type.row, c.foreground, Modifier.weight(1f, fill = false), maxLines = atLarge())
                        if (row.current) {
                            val pill = RoundedCornerShape(50)
                            Txt(
                                stringResource(R.string.devices_this_badge),
                                Type.micro.copy(fontWeight = FontWeights.fontMedium),
                                c.mutedForeground,
                                Modifier.background(c.fillQuiet, pill).padding(horizontal = 8.dp, vertical = 2.dp).testTag("device-this"),
                            )
                        }
                    }
                    Txt(
                        stringResource(R.string.devices_times, timeAgo(row.active), timeAgo(row.created)),
                        Type.xs,
                        c.mutedForeground,
                        maxLines = atLarge(4, 2),
                    )
                }
            },
        ) {
            QuietAction(logOut, "device-logout", enabled = enabled, modifier = Modifier.semantics { contentDescription = "$logOut, $name" }, onClick = onLogOut)
        }
    }
}

/** The device's name in the web's words (`deviceLabel`), from the core's case. */
@Composable
internal fun deviceLabel(name: DeviceName): String {
    val generic = stringResource(R.string.device_browser)
    return when (name) {
        DeviceName.Unknown -> stringResource(R.string.device_unknown)
        DeviceName.App -> stringResource(R.string.device_app)
        DeviceName.Cli -> stringResource(R.string.device_cli)
        is DeviceName.Extension -> stringResource(R.string.device_extension, name.browser ?: generic)
        is DeviceName.Browser -> name.os?.let { stringResource(R.string.device_on, name.browser ?: generic, it) } ?: (name.browser ?: generic)
    }
}

/** "Log out the 2 other devices?": the web's confirmation, in a Material dialog. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun LogOutOthersDialog(count: Int, onConfirm: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("devices-logout-others-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        textContentColor = c.foreground,
        text = { Text(pluralStringResource(R.plurals.devices_logout_others_confirm, count, count)) },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("devices-logout-others-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("devices-logout-others-yes")) {
                Text(stringResource(R.string.devices_logout_others), color = c.destructive)
            }
        },
    )
}
