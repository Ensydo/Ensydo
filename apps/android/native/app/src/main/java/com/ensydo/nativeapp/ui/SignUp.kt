package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.ui.account.FormLine
import com.ensydo.nativeapp.ui.account.KeyBox
import com.ensydo.nativeapp.ui.account.RecoveryKeyActions
import com.ensydo.nativeapp.UiState
import uniffi.ensydo_core_uniffi.sameRecoveryKey

/** A sign-up's failure code in the web's words (LoginScreen's map); null for the sign-in's own codes. */
@Composable
internal fun signUpMessage(code: String, signUp: Boolean = true): String? = when (code) {
    "email_taken" -> stringResource(R.string.login_email_taken)
    "signup_disabled" -> stringResource(R.string.login_signup_disabled)
    "invite_only" -> stringResource(R.string.login_invite_only)
    "invalid_invite" -> stringResource(R.string.login_invalid_invite)
    "expired_code", "code_required" -> stringResource(R.string.email_code_expired)
    "password_login_disabled" -> stringResource(R.string.login_password_disabled)
    "blocked" -> stringResource(R.string.login_blocked)
    "too_many_attempts" -> if (signUp) stringResource(R.string.login_too_many) else null
    else -> null
}

/** Sign-up's second step: the 6-digit code mailed to the address (the web's "Check your email"). */
@Composable
internal fun ColumnScope.SignUpCodeBody(state: UiState, onSubmit: (String) -> Unit, onResend: () -> Unit, onBack: () -> Unit) {
    var code by rememberSaveable { mutableStateOf("") }
    val muted = LocalColors.current.mutedForeground
    SheetTitle(stringResource(R.string.signup_code_title))
    Txt(
        stringResource(R.string.signup_code_sub, state.signUpCodeTo.orEmpty()),
        Type.body,
        muted,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        maxLines = 4,
    )
    SheetField(
        stringResource(R.string.email_code_label),
        code,
        { code = it.trim() },
        "signup-code",
        ContentType.SmsOtpCode,
        KeyboardType.NumberPassword,
        ImeAction.Done,
    )
    // The two-step's "isn't right" is about an authenticator; this one is the email's.
    if (state.signInError == "wrong_code") {
        Txt(stringResource(R.string.email_code_wrong), Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("signin-error"), maxLines = Int.MAX_VALUE)
    } else {
        SignInError(state.signInError, signUp = true)
    }
    PrimaryButton(stringResource(R.string.action_continue), "signup-code-submit", enabled = !state.signingIn && code.isNotBlank()) {
        onSubmit(code)
    }
    TextAction(
        stringResource(R.string.signup_code_none) + " " + stringResource(R.string.email_code_again),
        "signup-code-again",
        Modifier.align(Alignment.CenterHorizontally),
        onClick = onResend,
    )
    TextAction(stringResource(R.string.action_back), "signup-code-back", Modifier.align(Alignment.CenterHorizontally), onClick = onBack)
    Spacer(Modifier.height(8.dp))
}

/**
 * The new account's recovery key, shown once (the web's RecoveryKeyForm at sign-up): the key and
 * ways to keep it ([RecoveryKeyActions]: copy, marked sensitive so the keyboard's clipboard hides
 * it; a text file; a PDF) and "I saved it"; then, the key out of sight, typed in again, which
 * [same] compares (the core's, however it was typed) before [onDone]. [account]: whose key, for the file.
 */
// @feature:backup.recovery-key
@Composable
internal fun ColumnScope.RecoveryKeyBody(
    key: RecoveryKey,
    account: String,
    same: (typed: String, key: RecoveryKey) -> Boolean = ::sameAsKey,
    onDone: () -> Unit,
) {
    val c = LocalColors.current
    var fileError by remember { mutableStateOf<String?>(null) }
    // The key typed in again stays in memory only: never in the saved state a rotation or process death writes.
    var typed by remember { mutableStateOf("") }
    var confirming by remember(key) { mutableStateOf(false) }
    var notSame by remember { mutableStateOf(false) }
    val title = stringResource(if (confirming) R.string.rk_confirm_title else R.string.rk_title)
    val wrong = if (notSame) stringResource(R.string.rk_not_same) else null
    // Each step starts at its top.
    SheetForm(confirming, title) {
        SheetTitle(title)
        if (!confirming) {
            Txt(stringResource(R.string.rk_desc_password), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 5)
            KeyBox(key)
            RecoveryKeyActions(key, account, onError = { fileError = it })
            fileError?.let { FormLine(it, "rk-file-error") }
            PrimaryButton(stringResource(R.string.rk_saved_next), "rk-next") {
                typed = ""
                notSame = false
                confirming = true
            }
        } else {
            Txt(stringResource(R.string.rk_confirm_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
            // No autofill: a password manager would offer to save it as the account's password.
            SheetField(
                stringResource(R.string.rk_confirm),
                typed,
                {
                    typed = it
                    notSame = false
                },
                "rk-confirm",
                null,
                KeyboardType.Password,
                ImeAction.Done,
                capitals = KeyboardCapitalization.Characters,
                autoCorrect = false,
                error = wrong,
            )
            wrong?.let { FormLine(it, "rk-confirm-error") }
            PrimaryButton(stringResource(R.string.rk_finish), "rk-save", enabled = typed.isNotBlank()) {
                if (same(typed, key)) onDone() else notSame = true
            }
            TextAction(
                stringResource(R.string.rk_show_again),
                "rk-show-again",
                Modifier.align(Alignment.CenterHorizontally),
                color = c.primaryText,
            ) { confirming = false }
        }
        Spacer(Modifier.height(8.dp))
    }
}

/** Whether [typed] is [key], however it was typed (the core's `same_recovery_key`, the web's `sameRecoveryKey`). */
internal fun sameAsKey(typed: String, key: RecoveryKey): Boolean = rust { sameRecoveryKey(typed, key.value) }
