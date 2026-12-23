package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.NotYet
import com.ensydo.nativeapp.ui.SwitchRow

/**
 * Settings › Privacy & security (PrivacyPage.svelte) holds the account: how you sign in, passkeys,
 * the devices signed in, the password; and Titles for links on this phone, on unless switched off.
 */
internal val privacyPage: SettingsPage = { a ->
    val account = a.account
    // Signed in: the Sign-in group (the web's SignInGroup.svelte, at the page's top).
    if (account != null) {
        item(key = "account", contentType = "section") { Box(Modifier.padding(bottom = 24.dp)) { account() } }
    }
    // Titles for typed links (u16iJLeB): on this phone, on unless switched off here. The phone
    // reads the page itself, which tells that website the link; the switch stops it
    // (LinkTitlesStore). Without an account too: no server is involved.
    val linkTitles = a.linkTitles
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
    // Neither (no account, the switch not read yet): nothing of this page is built here.
    if (account == null && linkTitles == null) {
        item(key = "not-yet", contentType = "stub") { NotYet() }
    }
}
