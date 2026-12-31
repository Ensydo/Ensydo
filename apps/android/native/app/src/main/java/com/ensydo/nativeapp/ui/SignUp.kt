package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.ui.account.KeyBox
import com.ensydo.nativeapp.ui.account.RecoveryKeyActions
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

/** Sign-up's second step: the 6-digit code mailed to the address, which sends itself with its last digit. */
@Composable
internal fun SignUpCodeBody(state: UiState, onSubmit: (String) -> Unit, onResend: () -> Unit, onBack: () -> Unit) {
    var code by rememberSaveable { mutableStateOf("") }
    // A wrong one is typed again.
    LaunchedEffect(state.signInError) { if (state.signInError == "wrong_code") code = "" }
    // The two-step's "isn't right" is about an authenticator; this one is the email's.
    val wrong = if (state.signInError == "wrong_code") stringResource(R.string.email_code_wrong) else null
    val send = { typed: String -> if (!state.signingIn) onSubmit(typed) }
    AuthPage(
        stringResource(R.string.signup_code_title),
        "signup-code-page",
        onBack,
        backTag = "signup-code-back",
        backEnabled = !state.signingIn,
        sub = stringResource(R.string.signup_code_sub, state.signUpCodeTo.orEmpty()),
        foot = {
            // The digits send themselves; the button is there when they weren't taken for another reason than being wrong.
            if (code.length == CODE_DIGITS && state.signInError != null && wrong == null) PagePrimary(stringResource(R.string.action_continue), "signup-code-submit", enabled = !state.signingIn) { send(code) }
            PageAsk(stringResource(R.string.signup_code_none), stringResource(R.string.email_code_again), "signup-code-again", enabled = !state.signingIn) {
                // The one typed is an old one from here on.
                code = ""
                onResend()
            }
        },
    ) {
        CodeField(stringResource(R.string.email_code_label), code, { code = it }, "signup-code", send, ContentType.SmsOtpCode, busy = state.signingIn, error = wrong)
        if (wrong != null) FormError(wrong, "signin-error", PAGE_INSET) else SignInError(state.signInError, signUp = true, inset = PAGE_INSET)
    }
}

/**
 * The new account's recovery key, shown once (the web's RecoveryKeyForm at sign-up): the key and
 * ways to keep it ([RecoveryKeyActions]: copy, marked sensitive so the keyboard's clipboard hides
 * it; a text file; a PDF) and "I saved it"; then, the key out of sight, typed in again, which
 * [same] compares (the core's, however it was typed) before [onDone]. [account]: whose key, for the file.
 */
// @feature:backup.recovery-key
@Composable
internal fun RecoveryKeyBody(
    key: RecoveryKey,
    account: String,
    same: (typed: String, key: RecoveryKey) -> Boolean = ::sameAsKey,
    onDone: () -> Unit,
) {
    var fileError by remember { mutableStateOf<String?>(null) }
    // The key typed in again stays in memory only: never in the saved state a rotation or process death writes.
    var typed by remember { mutableStateOf("") }
    var confirming by remember(key) { mutableStateOf(false) }
    var notSame by remember { mutableStateOf(false) }
    val wrong = if (notSame) stringResource(R.string.rk_not_same) else null
    val finish = { if (same(typed, key)) onDone() else notSame = true }
    // Each step starts at its top.
    androidx.compose.runtime.key(confirming) {
        if (!confirming) {
            // No way back: only the key typed in again goes on, or the one copy of it would be lost.
            AuthPage(
                stringResource(R.string.rk_title),
                "rk-page",
                onBack = null,
                sub = stringResource(R.string.rk_desc_password),
                foot = {
                    PagePrimary(stringResource(R.string.rk_saved_next), "rk-next") {
                        typed = ""
                        notSame = false
                        confirming = true
                    }
                },
            ) {
                KeyBox(key)
                RecoveryKeyActions(key, account, onError = { fileError = it }, onPage = true)
                fileError?.let { FormError(it, "rk-file-error", inset = PAGE_INSET) }
            }
        } else {
            AuthPage(
                stringResource(R.string.rk_confirm_title),
                "rk-confirm-page",
                onBack = null,
                sub = stringResource(R.string.rk_confirm_desc),
                foot = {
                    PagePrimary(stringResource(R.string.rk_finish), "rk-save", enabled = typed.isNotBlank(), onClick = finish)
                    PageSecondary(stringResource(R.string.rk_show_again), "rk-show-again") { confirming = false }
                },
            ) {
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
                    onDone = if (typed.isNotBlank()) finish else null,
                    autoCorrect = false,
                    error = wrong,
                    inset = PAGE_INSET,
                    outlined = true,
                )
                wrong?.let { FormError(it, "rk-confirm-error", PAGE_INSET) }
            }
        }
    }
}

/** Whether [typed] is [key], however it was typed (the core's `same_recovery_key`, the web's `sameRecoveryKey`). */
internal fun sameAsKey(typed: String, key: RecoveryKey): Boolean = rust { sameRecoveryKey(typed, key.value) }
