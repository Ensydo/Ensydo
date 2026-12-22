package com.ensydo.nativeapp.ui

import android.content.ClipData
import android.content.ClipDescription
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.UiState
import kotlinx.coroutines.launch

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
        Txt(stringResource(R.string.email_code_wrong), Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("signin-error"), maxLines = 2)
    } else {
        SignInError(state.signInError, signUp = true)
    }
    PrimaryButton(stringResource(R.string.action_continue), "signup-code-submit", enabled = !state.signingIn && code.isNotBlank()) {
        onSubmit(code)
    }
    Txt(
        stringResource(R.string.signup_code_none) + " " + stringResource(R.string.email_code_again),
        Type.row,
        muted,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = onResend).testTag("signup-code-again"),
    )
    Txt(
        stringResource(R.string.action_back),
        Type.row,
        muted,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = onBack).testTag("signup-code-back"),
    )
    Spacer(Modifier.height(8.dp))
}

/**
 * The new account's recovery key, shown once (the web's RecoveryKeyForm, its first step): the key
 * to copy, and "I saved it". It's copied marked sensitive, so the keyboard's clipboard hides it.
 */
@Composable
internal fun ColumnScope.RecoveryKeyBody(key: RecoveryKey, onDone: () -> Unit) {
    val c = LocalColors.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    SheetTitle(stringResource(R.string.rk_title))
    Txt(stringResource(R.string.rk_desc_password), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 5)
    SelectionContainer(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        Txt(
            key.value,
            Type.input,
            c.foreground,
            Modifier
                .fillMaxWidth()
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                .padding(horizontal = 12.dp, vertical = 12.dp)
                .testTag("rk-key"),
            align = TextAlign.Center,
            maxLines = 3,
        )
    }
    Txt(
        stringResource(if (copied) R.string.action_copied else R.string.action_copy),
        Type.row,
        c.primaryText,
        Modifier
            .align(Alignment.CenterHorizontally)
            .padding(8.dp)
            .tap(onClick = {
                val clip = ClipData.newPlainText("", key.value).apply {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                    }
                }
                scope.launch {
                    clipboard.setClipEntry(ClipEntry(clip))
                    copied = true
                }
            })
            .testTag("rk-copy"),
    )
    PrimaryButton(stringResource(R.string.rk_saved_next), "rk-next", onClick = onDone)
    Spacer(Modifier.height(8.dp))
}
