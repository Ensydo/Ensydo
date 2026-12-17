package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.NotYet

/**
 * Settings › Privacy & security (PrivacyPage.svelte) holds the account: how you sign in, passkeys,
 * the devices signed in, the password.
 */
internal val privacyPage: SettingsPage = { a ->
    val account = a.account
    // Signed in: the Sign-in group (the web's SignInGroup.svelte, at the page's top).
    if (account != null) {
        item(key = "account", contentType = "section") { Box(Modifier.padding(bottom = 24.dp)) { account() } }
    } else {
        item(key = "not-yet", contentType = "stub") { NotYet() }
    }
}
