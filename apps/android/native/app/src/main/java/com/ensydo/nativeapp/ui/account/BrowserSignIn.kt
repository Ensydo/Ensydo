package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SecondaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type

/**
 * The log-in page's "Continue with the browser" for an app installed from a signed-in browser (the web's LoginScreen, `browser-login`): the
 * system browser, already signed in and unlocked there, signs this app in after one tap, with a
 * session of its own and the data's key (account.app-handoff).
 */
// @feature:account.app-handoff
@Composable
internal fun BrowserSignInButton(enabled: Boolean, onClick: () -> Unit) {
    Column {
        SecondaryButton(stringResource(R.string.login_browser), "signin-browser", enabled = enabled, lines = 2, onPage = true, onClick = onClick)
        Txt(
            stringResource(R.string.login_browser_hint),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.padding(horizontal = 12.dp, vertical = 2.dp).testTag("signin-browser-hint"),
            maxLines = Int.MAX_VALUE,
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
