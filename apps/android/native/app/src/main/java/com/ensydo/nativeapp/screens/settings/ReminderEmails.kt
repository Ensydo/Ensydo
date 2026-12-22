package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.SwitchRow

/**
 * "Email me when a reminder is due" (NotificationsPage.svelte's `reminder-emails` row): to the
 * account's address, off and not to be turned on until it's confirmed; what the email says and
 * the daily limit under it.
 */
// @feature:reminders.email
@Composable
internal fun ReminderEmailsRow(emails: ReminderEmails, onToggle: (Boolean) -> Unit) {
    val waiting = !emails.verified
    val desc = stringResource(
        if (waiting) R.string.settings_reminder_emails_unconfirmed else R.string.settings_reminder_emails_desc,
        emails.email,
    ) + " " + stringResource(R.string.settings_reminder_emails_limit)
    SwitchRow(
        stringResource(R.string.settings_reminder_emails),
        !waiting && emails.on,
        "settings-reminder-emails",
        desc,
        enabled = !waiting && !emails.busy,
        onToggle = onToggle,
    )
}
