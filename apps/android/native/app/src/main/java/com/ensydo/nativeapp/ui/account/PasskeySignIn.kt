package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.QuietAction

/**
 * The sign-in sheet's "Log in with a passkey" (the web's LoginScreen): no address needed, the
 * system's sheet offers this phone's passkeys for the server. It unlocks too, where the passkey can
 * (its PRF output opens the data).
 */
// @feature:account.login-passkey
// @feature:account.unlock-passkey
@Composable
internal fun PasskeySignInButton(enabled: Boolean, onClick: () -> Unit) {
    QuietAction(
        stringResource(R.string.login_passkey),
        "signin-passkey",
        enabled = enabled,
        // As tall as Log in above it (the web's AuthButton).
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().heightIn(min = 48.dp),
        onClick = onClick,
    )
}

/** A passkey's failure on signing in or in a reset, in the web's words; null for the other codes. */
@Composable
internal fun passkeySignInMessage(code: String): String? = when (code) {
    "passkey_cant_unlock" -> stringResource(R.string.pass_passkey_cant_password)
    "wrong_passkey" -> stringResource(R.string.pass_passkey_wrong)
    "reset_passkey_cant" -> stringResource(R.string.reset_passkey_cant)
    "unknown_passkey" -> stringResource(R.string.passkeys_unknown)
    "none" -> stringResource(R.string.passkeys_none_here)
    else -> null
}
