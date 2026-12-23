package com.ensydo.nativeapp.screens.settings

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.push.WakeState
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.tokens.ControlsTouch

/** Where UnifiedPush distributors are listed, for phones without one (NativeHealth.svelte's). */
private const val DISTRIBUTORS_URL = "https://unifiedpush.org/users/distributors/"

/**
 * On this phone's row for how updates from other devices arrive (NativeHealth.svelte's
 * `native-wake`): ticked once the server can wake this phone, else a warning; with no push
 * service at all, "Get one" opens UnifiedPush's list of distributors.
 */
// @feature:reminders.push-choice
@Composable
internal fun WakeRow(w: WakeState) {
    val c = LocalColors.current
    val uri = LocalUriHandler.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 8.dp).testTag("native-wake"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Ico(if (w.ready) LucidePaths.Check else LucidePaths.TriangleAlert, if (w.ready) c.success else c.warning, 16.dp)
        Txt(wakeText(w), Type.row, c.foreground, Modifier.weight(1f).testTag("native-wake-text"), maxLines = Int.MAX_VALUE)
        if (!w.fcmAvailable && w.distributors.isEmpty()) {
            QuietAction(stringResource(R.string.native_check_wake_get), "native-wake-get") { runCatching { uri.openUri(DISTRIBUTORS_URL) } }
        }
    }
}

/** The web's `wakeText`: what the transport does now, or why there's none. */
@Composable
private fun wakeText(w: WakeState): String {
    if (w.transport == "fcm") {
        return stringResource(if (w.ready) R.string.native_check_wake_fcm else R.string.native_check_wake_registering_fcm)
    }
    if (w.transport == "unifiedpush") {
        val name = w.distributor?.name.orEmpty()
        w.error?.let { return stringResource(R.string.native_check_wake_failed, name, it) }
        return stringResource(if (w.ready) R.string.native_check_wake_up else R.string.native_check_wake_registering, name)
    }
    if (w.choice == "off") return stringResource(R.string.native_check_wake_off)
    if (w.distributors.size > 1) return stringResource(R.string.native_check_wake_pick)
    return stringResource(R.string.native_check_wake_none)
}

/**
 * Instant updates through: Automatic, Google Play services (where it works), each UnifiedPush
 * distributor, Off; only when there's more than Automatic and Off to choose from, as on the web.
 * `wake-choice-<option>` each.
 */
// @feature:reminders.push-choice
@Composable
internal fun WakeChoice(w: WakeState, onWake: (String) -> Unit) {
    val options = w.options
    if (options.size <= 2) return
    val auto = stringResource(R.string.native_check_wake_auto)
    val google = stringResource(R.string.native_check_wake_google)
    val off = stringResource(R.string.native_check_wake_choice_off)
    SelectRow(
        stringResource(R.string.native_check_wake_choice),
        options,
        // A distributor picked once and since removed: shown as Automatic, which it now falls back to.
        w.choice.takeIf { it in options } ?: "auto",
        "wake-choice",
        label = { o ->
            when (o) {
                "auto" -> auto
                "fcm" -> google
                "off" -> off
                else -> w.distributors.firstOrNull { it.id == o }?.name ?: o
            }
        },
        onPick = onWake,
    )
}

/** "Last instant update: Dec 23, 09:00 (unifiedpush)", once one came. */
@Composable
internal fun LastWakeLine(w: WakeState) {
    val last = w.lastWake ?: return
    val context = LocalContext.current
    val whenText = DateUtils.formatDateTime(context, last.at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_MONTH)
    val via = last.urgency?.let { "${last.transport}, $it" } ?: last.transport
    Txt(
        stringResource(R.string.native_check_last_wake, whenText, via),
        Type.meta,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 16.dp).padding(bottom = 10.dp).testTag("native-last-wake"),
        maxLines = 3,
    )
}
