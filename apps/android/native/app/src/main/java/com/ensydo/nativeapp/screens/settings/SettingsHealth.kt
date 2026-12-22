package com.ensydo.nativeapp.screens.settings

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.reminders.DeviceHealth
import com.ensydo.nativeapp.reminders.HealthFix
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.BellRing
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch

/**
 * Settings › Notifications › On this phone (NativeHealth.svelte): what keeps reminders from coming
 * on time here, each with Fix (the system's page for it) while it does; the next reminder; and a
 * test reminder in a minute, which comes the way a reminder does (an exact alarm).
 */
internal fun LazyListScope.deviceHealth(device: DeviceNotify, onFix: (HealthFix) -> Unit, onTestLater: () -> Unit) {
    val h = device.health ?: return
    item(key = "device-health", contentType = "group") {
        // @feature:reminders.device-health
        Group(stringResource(R.string.native_check), modifier = Modifier.padding(top = 24.dp).testTag("native-health")) {
            Check(h.notifications, R.string.native_check_notifications, R.string.native_check_notifications_off, "health-notifications") { onFix(HealthFix.Notifications) }
            Rule()
            Check(h.exactAlarms, R.string.native_check_exact, R.string.native_check_exact_off, "health-exact") { onFix(HealthFix.ExactAlarms) }
            Rule()
            Check(h.unrestricted, R.string.native_check_battery, R.string.native_check_battery_off, "health-battery") { onFix(HealthFix.Battery) }
            if (h.keptIfUnused != null) {
                Rule()
                Check(h.keptIfUnused, R.string.native_check_unused, R.string.native_check_unused_off, "health-unused") { onFix(HealthFix.Unused) }
            }
            if (h.restricted) {
                Rule()
                Check(false, R.string.native_check_restricted, R.string.native_check_restricted, "health-restricted") { onFix(HealthFix.Battery) }
            }
            Rule()
            Txt(nextLine(h), Type.meta, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 10.dp).testTag("health-next"), maxLines = 3)
            Rule()
            TestLater(device.testSent, onTestLater)
        }
    }
}

/** "Next reminder: Call mom, Dec 23, 09:00", or none coming. */
@Composable
private fun nextLine(h: DeviceHealth): String {
    val next = h.next ?: return stringResource(R.string.native_check_next_none)
    val context = LocalContext.current
    val title = next.first.ifEmpty { stringResource(R.string.notif_untitled) }
    val whenText = DateUtils.formatDateTime(context, next.second, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_MONTH)
    return stringResource(R.string.native_check_next, title, whenText)
}

/** A check: ticked, or a warning with its Fix. */
@Composable
private fun Check(ok: Boolean, okText: Int, offText: Int, tag: String, onFix: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 8.dp).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Ico(if (ok) LucidePaths.Check else LucidePaths.TriangleAlert, if (ok) c.success else c.warning, 16.dp)
        Txt(stringResource(if (ok) okText else offText), Type.row, c.foreground, Modifier.weight(1f), maxLines = 4)
        if (!ok) {
            OutlinedButton(onFix, Modifier.testTag("$tag-fix"), contentPadding = PaddingValues(horizontal = 12.dp)) {
                Text(stringResource(R.string.native_check_fix))
            }
        }
    }
}

/** "Send a test reminder in a minute"; once asked, that it's coming. */
@Composable
private fun TestLater(sent: Boolean, onTestLater: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).tap(onClick = onTestLater).testTag("native-test").padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Ico(LucidePaths.BellRing, c.primaryText, 16.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(stringResource(R.string.native_check_test), Type.rowMedium, c.primaryText, maxLines = 2)
            if (sent) Txt(stringResource(R.string.native_check_test_sent), Type.meta, c.mutedForeground, Modifier.testTag("native-test-sent"), maxLines = 2)
        }
    }
}
