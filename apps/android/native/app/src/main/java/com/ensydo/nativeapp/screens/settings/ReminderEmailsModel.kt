package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * Settings › Notifications' reminder emails (a1jkqT0O), as the core's `reminderEmails` said:
 * [available] when this server mails and the account has an address, [on] when they're sent,
 * [verified] whether the address is confirmed (none go to one that isn't), [email] it. [busy]
 * while a change is on its way, [failed] when the last one didn't go through.
 */
@Immutable
data class ReminderEmails(
    val available: Boolean,
    val on: Boolean,
    val verified: Boolean,
    val email: String,
    val busy: Boolean = false,
    val failed: Boolean = false,
) {
    companion object {
        /** The core's `reminderEmails` outcome. */
        fun parse(o: JSONObject) = ReminderEmails(
            available = o.optBoolean("available"),
            on = o.optBoolean("on"),
            verified = o.optBoolean("verified"),
            email = if (o.isNull("email")) "" else o.optString("email"),
        )
    }
}
