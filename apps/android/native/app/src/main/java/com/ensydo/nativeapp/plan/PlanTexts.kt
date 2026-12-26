package com.ensydo.nativeapp.plan

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** A [Said] in this app's words; empty for a message only a newer core names. */
@Composable
fun said(s: Said): String {
    val res = saidRes(s.message) ?: return ""
    return when {
        s.date != null -> stringResource(res, planDay(s.date))
        s.days != null -> stringResource(res, s.days)
        else -> stringResource(res)
    }
}

/** The days left of the trial ("3 days left"). */
@Composable
fun daysLeft(days: Int): String = pluralStringResource(R.plurals.trial_days_left, days, days)

/** "1 Dec 2026" in the locale's order, in this device's zone (the web's `planDay`). */
@Composable
fun planDay(ms: Long): String {
    val locale = LocalConfiguration.current.locales[0]
    val format = remember(locale) {
        DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, "dMMMyyyy"), locale)
    }
    return Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(format)
}

/** The string of a message the core's plan names. */
@StringRes
internal fun saidRes(message: String): Int? = when (message) {
    "notice_sync_offer" -> R.string.notice_sync_offer
    "notice_sync_offer_detail" -> R.string.notice_sync_offer_detail
    "notice_sync_none" -> R.string.notice_sync_none
    "notice_sync_paused" -> R.string.notice_sync_paused
    "notice_sync_paused_play" -> R.string.notice_sync_paused_play
    "notice_trial_paused_play" -> R.string.notice_trial_paused_play
    "notice_trial_ends" -> R.string.notice_trial_ends
    "notice_trial_ends_play" -> R.string.notice_trial_ends_play
    "notice_payment_failed" -> R.string.notice_payment_failed
    "notice_payment_failed_detail" -> R.string.notice_payment_failed_detail
    "notice_free_ends" -> R.string.notice_free_ends
    "notice_free_ends_detail" -> R.string.notice_free_ends_detail
    "notice_shared_paused" -> R.string.notice_shared_paused
    "notice_shared_paused_detail" -> R.string.notice_shared_paused_detail
    "plan_none" -> R.string.plan_none
    "plan_none_desc" -> R.string.plan_none_desc
    "plan_month" -> R.string.plan_month
    "plan_year" -> R.string.plan_year
    "plan_renews" -> R.string.plan_renews
    "plan_ends" -> R.string.plan_ends
    "plan_past_due" -> R.string.plan_past_due
    "plan_paused" -> R.string.plan_paused
    "plan_paused_desc" -> R.string.plan_paused_desc
    "plan_free" -> R.string.plan_free
    "plan_free_until" -> R.string.plan_free_until
    "plan_free_given" -> R.string.plan_free_given
    "plan_free_admin" -> R.string.plan_free_admin
    "plan_trial_play" -> R.string.plan_trial_play
    "plan_paid_play" -> R.string.plan_paid_play
    "plan_ends_play" -> R.string.plan_ends_play
    "plan_trial_after" -> R.string.plan_trial_after
    "plan_trial_after_short" -> R.string.plan_trial_after_short
    "sync_trial_go" -> R.string.sync_trial_go
    "sync_trial_note_play" -> R.string.sync_trial_note_play
    else -> null
}
