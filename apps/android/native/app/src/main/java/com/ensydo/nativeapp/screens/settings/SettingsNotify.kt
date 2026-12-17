package com.ensydo.nativeapp.screens.settings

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
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.dates.reminderLabel
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import org.json.JSONObject

/** A section's heading on the page (Appearance's, Notifications', Language & region's). */
@Composable
private fun Heading(text: String, tag: String) {
    Txt(
        text,
        Type.section,
        LocalColors.current.foreground,
        Modifier.padding(start = 16.dp, top = 8.dp, bottom = 12.dp).testTag(tag),
    )
}

/**
 * Settings › Notifications (NotificationsPage.svelte): Reminders, with this device's
 * notifications (allowed, the test one) and the synced pickers (the default reminder, the overdue
 * digest, the streak reminder, as the core lists them); then the activity in shared lists and the
 * user's other devices, synced switches. The synced rows wait for the core's model.
 */
internal fun LazyListScope.notifications(
    synced: SettingsModel?,
    device: DeviceNotify,
    onSync: (String, Any) -> Unit,
    onSyncAll: (Map<String, Any>) -> Unit,
    onDevice: () -> Unit,
    onTest: () -> Unit,
) {
    item(key = "notifications", contentType = "heading") {
        Heading(stringResource(R.string.settings_notifications), "settings-notifications")
    }
    item(key = "reminders", contentType = "group") {
        val c = LocalColors.current
        val words = currentRowWords()
        Group(stringResource(R.string.reminders)) {
            if (device.allowed != null) {
                // @feature:settings.notifications
                SwitchRow(stringResource(R.string.settings_notifications_here), device.allowed, "settings-notifications-here") { onDevice() }
                if (device.allowed) {
                    Rule()
                    // @feature:settings.notifications
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = ControlsTouch.control)
                            .tap(onClick = onTest)
                            .testTag("settings-notifications-test")
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Txt(stringResource(R.string.settings_notifications_test), Type.rowMedium, c.primaryText)
                    }
                }
            }
            if (synced != null) {
                val n = synced.notify
                if (device.allowed != null) Rule()
                // @feature:settings.notifications
                SelectRow(
                    stringResource(R.string.default_reminder),
                    n.reminders,
                    n.reminder,
                    "settings-default-reminder",
                    label = { r -> r.word?.let { reminderLabel(it, words) } ?: stringResource(R.string.default_reminder_off) },
                    key = { r -> r.minutes?.toString() ?: "off" },
                    desc = stringResource(R.string.default_reminder_desc),
                ) { r -> onSync("defaultReminder", r.minutes ?: JSONObject.NULL) }
                Rule()
                // @feature:settings.notifications
                SelectRow(
                    stringResource(R.string.nudge_setting),
                    n.nudges,
                    n.nudge,
                    "settings-overdue-nudge",
                    label = { nudgeLabel(it, words) },
                    key = { d -> d.time?.let { "${d.days}-$it" } ?: d.days },
                    desc = stringResource(R.string.nudge_setting_desc),
                ) { d -> onSyncAll(listOfNotNull("overdueNudge" to d.days, d.time?.let { "overdueNudgeTime" to it }).toMap()) }
                Rule()
                // @feature:settings.notifications
                SelectRow(
                    stringResource(R.string.streak_setting),
                    n.streaks,
                    n.streak,
                    "settings-streak-reminder",
                    label = { t -> t?.let(words::time) ?: stringResource(R.string.nudge_off) },
                    key = { t -> t ?: "off" },
                    desc = stringResource(R.string.streak_setting_desc),
                ) { t -> onSyncAll(listOfNotNull("streakReminder" to if (t == null) "off" else "on", t?.let { "streakReminderTime" to it }).toMap()) }
            }
        }
        if (device.testFailed) {
            Txt(
                stringResource(R.string.settings_notifications_test_failed),
                Type.meta,
                c.destructive,
                Modifier.padding(horizontal = 24.dp, vertical = 6.dp).testTag("settings-notifications-test-failed"),
            )
        }
    }
    if (synced == null) return
    // Worked out on each device (the web's lib/activity.ts): the defaults; a list can say otherwise.
    item(key = "activity", contentType = "group") {
        Group(
            stringResource(R.string.settings_activity),
            modifier = Modifier.padding(top = 24.dp),
            note = stringResource(R.string.settings_activity_desc),
        ) {
            // @feature:settings.notifications
            SwitchRow(stringResource(R.string.notify_assigned), synced.notifyAssigned, "settings-notify-assigned") { onSync("notifyAssigned", it) }
            Rule()
            // @feature:settings.notifications
            SwitchRow(
                stringResource(R.string.notify_comments),
                synced.notifyComments,
                "settings-notify-comments",
                stringResource(R.string.notify_comments_desc),
            ) { onSync("notifyComments", it) }
            Rule()
            // @feature:settings.notifications
            SwitchRow(stringResource(R.string.notify_completed), synced.notifyCompleted, "settings-notify-completed") { onSync("notifyCompleted", it) }
            Rule()
            // @feature:settings.notifications
            SwitchRow(stringResource(R.string.notify_all), synced.notifyAll, "settings-notify-all", stringResource(R.string.notify_all_desc)) {
                onSync("notifyAll", it)
            }
        }
    }
    item(key = "own-devices", contentType = "group") {
        Group(stringResource(R.string.settings_own_devices), modifier = Modifier.padding(top = 24.dp, bottom = 24.dp)) {
            // @feature:settings.notifications
            SwitchRow(
                stringResource(R.string.notify_own_devices),
                synced.notifyOwnDevices,
                "settings-notify-own-devices",
                stringResource(R.string.notify_own_devices_desc),
            ) { onSync("notifyOwnDevices", it) }
        }
    }
}

/** "Off", or the days and the time ("Every day, 09:00"; NotificationsPage.svelte `nudgeLabel`). */
@Composable
private fun nudgeLabel(d: NudgeChoice, words: RowWords): String {
    val time = d.time ?: return stringResource(R.string.nudge_off)
    val days = stringResource(if (d.days == "weekdays") R.string.nudge_weekdays else R.string.nudge_daily)
    return "$days, ${words.time(time)}"
}

/**
 * Settings › Language & region (GeneralPage.svelte): the app's language on this device. Not
 * shown without a choice ([language] `null`: before Android 13, the app speaks the system's).
 */
internal fun LazyListScope.language(language: LanguageChoice?, onLanguage: (LanguageChoice) -> Unit) {
    if (language == null) return
    item(key = "general", contentType = "heading") {
        Heading(stringResource(R.string.settings_general), "settings-general")
    }
    item(key = "language", contentType = "group") {
        Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
            // @feature:settings.language
            SelectRow(
                stringResource(R.string.settings_language),
                LanguageChoice.entries,
                language,
                "settings-language",
                label = { languageLabel(it) },
                key = { it.key },
            ) { onLanguage(it) }
        }
    }
}

/** Each language in its own name; the system's in the app's. */
@Composable
private fun languageLabel(l: LanguageChoice) = stringResource(
    when (l) {
        LanguageChoice.System -> R.string.language_system_app
        LanguageChoice.English -> R.string.language_en
        LanguageChoice.Deutsch -> R.string.language_de
    },
)
