package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type

/**
 * The sign-in sheet's "Continue with the browser" (the web's LoginScreen, `browser-login`): the
 * system browser, already signed in and unlocked there, signs this app in after one tap, with a
 * session of its own and the data's key (account.app-handoff).
 */
// @feature:account.app-handoff
@Composable
internal fun BrowserSignInButton(enabled: Boolean, onClick: () -> Unit) {
    Column {
        QuietAction(
            stringResource(R.string.login_browser),
            "signin-browser",
            enabled = enabled,
            // As tall as the passkey's above it.
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().heightIn(min = 48.dp),
            onClick = onClick,
        )
        Txt(
            stringResource(R.string.login_browser_hint),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.padding(horizontal = 20.dp, vertical = 2.dp).testTag("signin-browser-hint"),
            maxLines = 2,
        )
    }
}

/** A browser sign-in's failure in words; null for the other codes. */
@Composable
internal fun browserSignInMessage(code: String): String? = when (code) {
    "handoff_no_key" -> stringResource(R.string.login_browser_no_key)
    "handoff_expired" -> stringResource(R.string.login_browser_expired)
    else -> null
}
