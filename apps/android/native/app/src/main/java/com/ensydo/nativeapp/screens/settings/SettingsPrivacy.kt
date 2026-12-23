package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.NotYet
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type

/**
 * Settings › Privacy & security (PrivacyPage.svelte) holds the account: how you sign in, passkeys,
 * the devices signed in, the password. A local profile has no account: its page is Privacy, and
 * says that nothing is reported (the web's `local-diagnostics`: this app sends no diagnostics).
 */
internal val privacyPage: SettingsPage = { a ->
    val account = a.account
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
            } else {
                NotYet()
            }
        }
    }
}
