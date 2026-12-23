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
import com.ensydo.nativeapp.ui.account.Telemetry

/**
 * Settings › Privacy & security (PrivacyPage.svelte) holds the account: how you sign in, passkeys,
 * the devices signed in, the password, and what the app sends ([PrivacySwitches]). A local profile
 * has no account: its page is Privacy, and says that nothing is reported (the web's
 * `local-diagnostics`: this app sends no diagnostics).
 * Both have Titles for links on this phone, on unless switched off.
 */
internal val privacyPage: SettingsPage = { a ->
    val account = a.account
    val linkTitles = a.linkTitles
    // Signed in: the Sign-in group (the web's SignInGroup.svelte, at the page's top).
    if (account != null) {
        item(key = "account", contentType = "section") { Box(Modifier.padding(bottom = 24.dp)) { account() } }
    } else {
        item(key = "local", contentType = "section") {
            if (LocalNoAccount.current) {
                // @feature:onboarding.local-mode
                Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
                    Txt(
                        stringResource(R.string.privacy_local_diagnostics),
                        Type.meta,
                        LocalColors.current.foreground,
                        Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("local-diagnostics"),
                        maxLines = 3,
                    )
                }
            } else if (linkTitles == null) {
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
 * the last change didn't reach it), then Ask to send a report and Always send crash reports
 * (synced, [synced]: they wait for the core). Link titles aren't here: this app reads a page's
 * title itself, as the web's native apps (`!isNative`).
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
                    Modifier.padding(start = 24.dp, end = 24.dp, top = 6.dp).testTag("settings-telemetry-error"),
                    maxLines = 3,
                )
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
