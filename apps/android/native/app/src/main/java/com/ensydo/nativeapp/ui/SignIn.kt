package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.ui.account.EncryptedNote
import com.ensydo.nativeapp.ui.account.PrivacySheet

/** What a sign-in's failure code means, in words (the code stays for anything unexpected). */
internal fun signInMessage(code: String): String = when (code) {
    "invalid_credentials", "wrong_password" -> "The email or password is wrong."
    "wrong_code" -> "That code isn't right. Try again."
    "expired" -> "This sign-in expired. Sign in again."
    "too_many_attempts" -> "Too many tries. Sign in again."
    "unreachable" -> "Can't reach the server. Check its address and your connection."
    "locked" -> "This device was signed out. Sign in again."
    else -> "Couldn't sign in ($code)."
}

@Composable
internal fun SignInError(code: String?, signUp: Boolean = false) {
    code ?: return
    Txt(signUpMessage(code, signUp) ?: signInMessage(code), Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("signin-error"), maxLines = 2)
}

/** The second step: the code from the authenticator app, or a backup code. */
@Composable
internal fun ColumnScope.TwoStepBody(state: UiState, onSubmit: (String) -> Unit, onBack: () -> Unit) {
    var code by remember { mutableStateOf("") }
    SheetTitle("Two-step sign-in")
    Txt(
        "Enter the code from your authenticator app, or a backup code.",
        Type.body,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        maxLines = 3,
    )
    // Not autofilled: the authenticator's code, not an SMS one (the web's autocomplete="off").
    SheetField("Code", code, { code = it.trim() }, "signin-code", keyboard = KeyboardType.Ascii, ime = ImeAction.Done)
    SignInError(state.signInError)
    PrimaryButton(
        if (state.signingIn) "Signing in…" else "Continue",
        "signin-code-submit",
        enabled = !state.signingIn && code.isNotBlank(),
    ) { onSubmit(code) }
    Txt(
        "Back",
        Type.row,
        LocalColors.current.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = onBack).testTag("signin-code-back"),
    )
    Spacer(Modifier.height(8.dp))
}

/** The sign-in's email: the login's username, which is an email address (the web's LoginScreen: autocomplete="username"). */
internal val EmailKind = ContentType.Username + ContentType.EmailAddress

@Composable
internal fun ColumnScope.SignInBody(
    state: UiState,
    onSignUp: (String, String, String) -> Unit = { _, _, _ -> },
    /** To "Create account" (true, with the server to ask) or back to signing in. */
    onMode: (Boolean, String) -> Unit = { _, _ -> },
    /** "Forgot password?", with the server to ask and the address typed. */
    onForgot: (String, String) -> Unit = { _, _ -> },
    /** The typed password, held by the sheet so the code step's Back finds it again (never saved state). */
    passwordState: MutableState<String> = remember { mutableStateOf("") },
    onSubmit: (String, String, String) -> Unit,
) {
    var server by rememberSaveable { mutableStateOf("https://app.ensydo.com") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by passwordState
    val up = state.signingUp
    // @feature:account.sign-up-invite-only
    // An invitation names the server, and the address it went to.
    val join = state.join
    LaunchedEffect(join?.server) { join?.server?.let { server = it } }
    LaunchedEffect(join?.email) { join?.email?.takeIf { it.isNotEmpty() && email.isEmpty() }?.let { email = it } }
    val joining = up && join != null
    if (up && join != null) {
        JoinHeader(join)
    } else {
        SheetTitle(if (up) stringResource(R.string.login_title_signup) else "Sign in")
        SheetField("Server", server, { server = it.trim() }, "signin-server", keyboard = KeyboardType.Uri)
    }
    SheetField("Email", email, { email = it.trim() }, "signin-email", EmailKind, KeyboardType.Email)
    SheetField(
        "Password",
        password,
        { password = it },
        "signin-password",
        if (up) ContentType.NewPassword else ContentType.Password,
        KeyboardType.Password,
        ImeAction.Done,
        secret = true,
    )
    if (!up) {
        // @feature:account.forgot-password
        // Always there: with mail the reset link, without it who can reset it (the web's LoginScreen).
        if (state.forgotAdmin) {
            Txt(
                stringResource(R.string.login_forgot_admin),
                Type.xs,
                LocalColors.current.mutedForeground,
                Modifier.padding(horizontal = 20.dp, vertical = 2.dp).testTag("forgot-admin"),
                maxLines = 3,
            )
        }
        Txt(
            stringResource(R.string.login_forgot),
            Type.row,
            LocalColors.current.mutedForeground,
            Modifier.align(Alignment.End).padding(horizontal = 20.dp, vertical = 4.dp).tap(enabled = !state.signingIn) { onForgot(server, email) }.testTag("login-forgot"),
        )
    }
    if (up) {
        Txt(
            stringResource(R.string.login_password_hint),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.padding(horizontal = 20.dp, vertical = 2.dp).testTag("signup-password-hint"),
            maxLines = 3,
        )
    }
    SignInError(state.signInError, signUp = up)
    val ready = !state.signingIn && server.isNotBlank() && email.isNotBlank() && password.isNotEmpty()
    // @feature:account.privacy-note
    // The privacy note, from under Create account or the sign-in's Privacy link.
    var privacy by rememberSaveable { mutableStateOf(false) }
    // No server asked yet: the note stays general.
    PrivacySheet(privacy, info = null, onDismiss = { privacy = false })
    if (up) {
        PrimaryButton(stringResource(R.string.login_create_account), "signup-submit", enabled = ready) {
            onSignUp(server, email, password)
        }
        // @feature:account.privacy-note
        EncryptedNote(onPrivacy = { privacy = true })
    } else {
        PrimaryButton(if (state.signingIn) "Signing in…" else "Sign in", "signin-submit", enabled = ready) {
            onSubmit(server, email, password)
        }
    }
    // @feature:account.sign-up
    Txt(
        stringResource(if (joining) R.string.join_have_account else if (up) R.string.login_to_login else R.string.login_to_signup),
        Type.row,
        LocalColors.current.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = { onMode(!up, server) }).testTag("signin-mode"),
    )
    // @feature:account.privacy-note
    if (!up) {
        Txt(
            stringResource(R.string.privacy),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.align(Alignment.CenterHorizontally).tap(onClick = { privacy = true }).padding(horizontal = 8.dp, vertical = 4.dp).testTag("login-privacy"),
        )
    }
    Spacer(Modifier.height(8.dp))
}
