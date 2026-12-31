package com.ensydo.nativeapp.ui.account

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R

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
