package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.reminders.BackgroundRuns
import com.ensydo.nativeapp.reminders.BackgroundSync
import com.ensydo.nativeapp.reminders.DeviceHealth
import com.ensydo.nativeapp.reminders.HealthFix
import com.ensydo.nativeapp.ui.ActionItem
import com.ensydo.nativeapp.ui.WordRow
import com.ensydo.nativeapp.ui.rowHeight
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.momentText

/**
 * Settings › Notifications › On this phone (NativeHealth.svelte): what keeps reminders from coming
 * on time here, each with Fix (the system's page for it) while it does; how updates from other
 * devices arrive and the choice of it (SettingsWake.kt); the next reminder; and a test reminder in a minute, which comes the way a reminder does (an exact alarm).
 */
internal fun LazyListScope.deviceHealth(device: DeviceNotify, onFix: (HealthFix) -> Unit, onTestLater: () -> Unit, onWake: (String) -> Unit = {}) {
    val h = device.health ?: return
    item(key = "device-health", contentType = "group") {
        // @feature:reminders.device-health
        Group(stringResource(R.string.native_check), modifier = Modifier.padding(top = 24.dp).testTag("native-health")) {
            Check(h.notifications, R.string.native_check_notifications, R.string.native_check_notifications_off, "health-notifications") { onFix(HealthFix.Notifications) }
            Check(h.exactAlarms, R.string.native_check_exact, R.string.native_check_exact_off, "health-exact") { onFix(HealthFix.ExactAlarms) }
            Check(h.unrestricted, R.string.native_check_battery, R.string.native_check_battery_off, "health-battery") { onFix(HealthFix.Battery) }
            if (h.keptIfUnused != null) {
                Check(h.keptIfUnused, R.string.native_check_unused, R.string.native_check_unused_off, "health-unused") { onFix(HealthFix.Unused) }
            }
            if (h.restricted) {
                Check(false, R.string.native_check_restricted, R.string.native_check_restricted, "health-restricted") { onFix(HealthFix.Battery) }
            }
            // How updates from other devices arrive, and the choice of it (reminders.push-choice).
            device.wake?.let { WakeRow(it) }
            device.wake?.let { WakeChoice(it, onWake) }
            Txt(nextLine(h), Type.meta, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 10.dp).testTag("health-next"), maxLines = 3)
            h.background?.let { FactLine(lastRunLine(it), "health-last-run") }
            device.wake?.let { LastWakeLine(it) }
            h.lastLate?.let { FactLine(stringResource(R.string.native_check_last_shown, it), "health-last-shown") }
            TestLater(device.testSent, onTestLater)
        }
    }
}

/** "Next reminder: Call mom, 12/23/2026, 09:00", or none coming. */
@Composable
private fun nextLine(h: DeviceHealth): String {
    val next = h.next ?: return stringResource(R.string.native_check_next_none)
    val title = next.first.ifEmpty { stringResource(R.string.notif_untitled) }
    return stringResource(R.string.native_check_next, title, momentText(next.second))
}

/** "Last background sync: 12/23/2026, 09:00 (worked)", or none yet. */
@Composable
private fun lastRunLine(b: BackgroundRuns): String {
    val (at, end) = b.last ?: return stringResource(R.string.native_check_last_run_none)
    val result = when (end) {
        BackgroundSync.Outcome.Synced -> R.string.native_check_run_synced
        BackgroundSync.Outcome.Live -> R.string.native_check_run_live
        BackgroundSync.Outcome.Skipped -> R.string.native_check_run_skipped
        BackgroundSync.Outcome.Failed -> R.string.native_check_run_failed
    }
    return stringResource(R.string.native_check_last_run, momentText(at), stringResource(result))
}

/** A quiet line of what happened last. */
@Composable
private fun FactLine(text: String, tag: String) =
    Txt(text, Type.meta, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 16.dp).padding(bottom = 10.dp).testTag(tag), maxLines = 3)

/** A check: ticked, or a warning with its Fix. */
@Composable
private fun Check(ok: Boolean, okText: Int, offText: Int, tag: String, onFix: () -> Unit) {
    val c = LocalColors.current
    val icon: @Composable () -> Unit = { Ico(if (ok) LucidePaths.Check else LucidePaths.TriangleAlert, if (ok) c.success else c.warning, 16.dp) }
    if (!ok) {
        WordRow(stringResource(R.string.native_check_fix), "$tag-fix", Modifier.testTag(tag), leading = icon, onClick = onFix) {
            Txt(stringResource(offText), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
        }
        return
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = rowHeight(false)).padding(horizontal = 16.dp, vertical = 8.dp).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        icon()
        Txt(stringResource(okText), Type.row, c.foreground, Modifier.weight(1f), maxLines = Int.MAX_VALUE)
    }
}

/** "Send a test reminder in a minute"; once asked, that it's coming. */
@Composable
private fun TestLater(sent: Boolean, onTestLater: () -> Unit) {
    ActionItem(stringResource(R.string.native_check_test), "native-test", onClick = onTestLater)
    if (sent) Txt(stringResource(R.string.native_check_test_sent), Type.meta, LocalColors.current.mutedForeground, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 10.dp).announced().testTag("native-test-sent"), maxLines = 2)
}
