package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.NotYet
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.account.PrivacyGroup
import com.ensydo.nativeapp.ui.account.Telemetry
import com.ensydo.nativeapp.ui.announced

/**
 * Settings › Privacy & security (PrivacyPage.svelte) holds the account: how you sign in, passkeys,
 * the devices signed in, the password, and what the app sends ([PrivacySwitches]). A local profile
 * has no account: its page is Privacy, and says that nothing is reported (the web's
 * `local-diagnostics`: this app sends no diagnostics; the web's line after it, what a report
 * switch sends, waits for this app's reports, feedback.crash-report), then the report switches (on
 * this device: no sync) and the links, as the web's local `privacy()`.
 * Both have the app's lock, off unless switched on, and Titles for links on this phone, on unless switched off.
 */
internal val privacyPage: SettingsPage = { a ->
    val account = a.account
    val linkTitles = a.linkTitles
    // First, on this phone alone: the account below ends with deleting it, and nobody looks for more there.
    a.appLock?.let { lock -> item(key = "app-lock", contentType = "section") { lock() } }
    // Signed in: the Sign-in group (the web's SignInGroup.svelte).
    if (account != null) {
        item(key = "account", contentType = "section") { Box(Modifier.padding(bottom = 24.dp)) { account() } }
    } else {
        item(key = "local", contentType = "section") {
            if (LocalNoAccount.current) {
                Column(Modifier.padding(bottom = 24.dp)) {
                    // @feature:onboarding.local-mode
                    Group(null) {
                        Txt(
                            stringResource(R.string.privacy_local_diagnostics),
                            Type.meta,
                            LocalColors.current.foreground,
                            Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("local-diagnostics"),
                            maxLines = 3,
                        )
                    }
                    PrivacySwitches(null, false, {}, a.synced, a.onSync)
                    // @feature:account.privacy-note
                    PrivacyGroup(null, {}, Modifier.padding(top = 24.dp), titled = false)
                }
            } else if (linkTitles == null && a.appLock == null) {
                // Neither an account nor the switch (not read yet): nothing of this page is built here.
                NotYet()
            }
        }
    }
    // Titles for typed links (u16iJLeB): on this phone, on unless switched off here. The phone
    // reads the page itself, which tells that website the link; the switch stops it
    // (LinkTitlesStore). Without an account too: no server is involved.
    if (linkTitles != null) {
        item(key = "link-titles", contentType = "group") {
            Group(null, modifier = Modifier.padding(bottom = 24.dp), note = stringResource(R.string.link_titles_phone)) {
                // @feature:tasks.link-titles
                SwitchRow(stringResource(R.string.link_titles), linkTitles, "settings-link-titles", stringResource(R.string.link_titles_desc)) {
                    a.onLinkTitles(it)
                }
            }
        }
    }
}

/**
 * Privacy's switches (PrivacyPage.svelte's `privacy`), above its links: Send diagnostics, where the
 * server collects them ([telemetry], the account's: saved on the server, [onTelemetry]; [failed]:
 * the last change didn't reach it), Share anonymous usage statistics where the server takes them
 * (this device's choice, [usage]: the core's `usage`, [onUsage]), then Ask to send a report and
 * Always send crash reports (synced, [synced]: they wait for the core). Link titles aren't here: this app reads a page's
 * title itself.
 */
// @feature:settings.diagnostics
// @feature:settings.privacy-security
@Composable
internal fun PrivacySwitches(
    telemetry: Telemetry?,
    failed: Boolean,
    onTelemetry: (Boolean) -> Unit,
    synced: SettingsModel?,
    onSync: (String, Any) -> Unit,
    modifier: Modifier = Modifier,
    usage: Boolean? = null,
    onUsage: (Boolean) -> Unit = {},
) {
    Column(modifier) {
        if (telemetry?.available == true) {
            Group(null, modifier = Modifier.padding(top = 24.dp)) {
                SwitchRow(
                    stringResource(R.string.settings_telemetry),
                    telemetry.on,
                    "settings-telemetry",
                    stringResource(R.string.settings_telemetry_desc),
                ) { onTelemetry(it) }
            }
            if (failed) {
                Txt(
                    stringResource(R.string.settings_offline),
                    Type.meta,
                    LocalColors.current.destructive,
                    Modifier.announced().padding(start = 24.dp, end = 24.dp, top = 6.dp).testTag("settings-telemetry-error"),
                    maxLines = 3,
                )
            }
        }
        // Per device (pYYOGHqD): what the one-time question set.
        if (telemetry?.usageStats == true) {
            Group(null, modifier = Modifier.padding(top = 24.dp)) {
                SwitchRow(
                    stringResource(R.string.usage_setting),
                    usage == true,
                    "settings-usage-stats",
                    stringResource(R.string.usage_setting_desc),
                ) { onUsage(it) }
            }
        }
        if (synced != null) {
            Group(null, modifier = Modifier.padding(top = 24.dp)) {
                SwitchRow(
                    stringResource(R.string.report_ask_setting),
                    synced.askReports,
                    "settings-ask-reports",
                    stringResource(R.string.report_ask_setting_desc),
                ) { onSync("askReports", it) }
                SwitchRow(
                    stringResource(R.string.report_always_setting),
                    synced.alwaysReports,
                    "settings-always-reports",
                    stringResource(R.string.report_always_setting_desc),
                ) { onSync("alwaysReports", it) }
            }
        }
    }
}
