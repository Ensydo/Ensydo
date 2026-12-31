package com.ensydo.nativeapp.lock

import android.os.Build
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.settings.SelectRow
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced

/** Settings › Privacy: the app's lock, on this phone alone. */
@Composable
internal fun LockSettings(control: LockControl) {
    val state by control.state.collectAsState()
    LockGroup(state, control.set)
}

// @feature:settings.app-lock
@Composable
internal fun LockGroup(s: LockState, onSet: (LockSetting?) -> Unit, screenshots: Boolean = Build.VERSION.SDK_INT >= 33) {
    val set = s.setting
    val note = stringResource(R.string.app_lock_note)
    Column(Modifier.padding(bottom = 24.dp)) {
        Group(null, note = if (screenshots) note else "$note ${stringResource(R.string.app_lock_note_screenshots)}") {
            SwitchRow(
                stringResource(R.string.app_lock),
                set != null,
                "settings-app-lock",
                stringResource(
                    when {
                        s.secure != false -> R.string.app_lock_desc
                        set != null -> R.string.app_lock_paused
                        else -> R.string.app_lock_needs
                    },
                ),
                enabled = !s.busy && (set != null || s.secure == true),
            ) { onSet(if (it) LockSetting() else null) }
            if (set != null) {
                SelectRow(
                    stringResource(R.string.app_lock_after),
                    LockAfter.entries,
                    set.after,
                    "settings-app-lock-after",
                    label = { afterLabel(it) },
                    key = { it.name },
                    desc = stringResource(R.string.app_lock_after_desc),
                ) { onSet(set.copy(after = it)) }
                SwitchRow(
                    stringResource(R.string.app_lock_shows),
                    set.showsTasks,
                    "settings-app-lock-shows",
                    stringResource(R.string.app_lock_shows_desc),
                    enabled = !s.busy,
                ) { onSet(set.copy(showsTasks = it)) }
            }
        }
        if (s.failed) {
            Txt(
                stringResource(R.string.app_lock_failed),
                Type.meta,
                LocalColors.current.destructive,
                Modifier.announced().padding(start = 24.dp, end = 24.dp, top = 6.dp).testTag("settings-app-lock-failed"),
                maxLines = Int.MAX_VALUE,
            )
        }
    }
}

@Composable
private fun afterLabel(a: LockAfter): String = when (a) {
    LockAfter.AtOnce -> stringResource(R.string.app_lock_at_once)
    LockAfter.OneHour -> stringResource(R.string.app_lock_hour)
    else -> (a.ms / 60_000L).toInt().let { pluralStringResource(R.plurals.app_lock_minutes, it, it) }
}
