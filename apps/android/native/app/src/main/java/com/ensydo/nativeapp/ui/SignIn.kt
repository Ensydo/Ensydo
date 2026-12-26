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
import com.ensydo.nativeapp.ui.account.BrowserSignInButton
import com.ensydo.nativeapp.ui.account.EncryptedNote
import com.ensydo.nativeapp.ui.account.browserSignInMessage
import com.ensydo.nativeapp.ui.account.PasskeySignInButton
import com.ensydo.nativeapp.ui.account.passkeySignInMessage
import com.ensydo.nativeapp.ui.account.PrivacySheet

/** What a sign-in's failure code means, in words (the code stays for anything unexpected); [backup]: a backup code was typed. */
@Composable
internal fun signInMessage(code: String, backup: Boolean = false): String = when (code) {
    "invalid_credentials", "wrong_password" -> stringResource(R.string.login_invalid)
    "wrong_code" -> stringResource(if (backup) R.string.two_step_login_wrong_backup else R.string.two_step_login_wrong)
    "expired" -> stringResource(R.string.two_step_login_expired)
    "too_many_attempts" -> stringResource(R.string.login_too_many)
    // (invite_unreachable: the server of an invitation Google Play brought, said yes to.)
    "unreachable", "invite_unreachable" -> stringResource(R.string.login_unreachable)
    "locked" -> stringResource(R.string.session_expired)
    "bound", "bound_stays" -> stringResource(R.string.login_bound)
    "aside_failed" -> stringResource(R.string.lost_not_now)
    else -> "${stringResource(R.string.login_failed)} ($code)"
}

@Composable
internal fun SignInError(code: String?, signUp: Boolean = false, backup: Boolean = false) {
    code ?: return
    Txt(
        passkeySignInMessage(code) ?: browserSignInMessage(code) ?: signUpMessage(code, signUp) ?: signInMessage(code, backup),
        Type.xs,
        LocalColors.current.destructive,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("signin-error"),
        maxLines = 4,
    )
}

/** Why "Create account" went back to signing in: the server takes no new accounts, or only with an invitation. */
private val NO_SIGN_UP = setOf("invite_only", "signup_disabled")

/** [NO_SIGN_UP] in words: how this server is, not something done wrong, so quiet as on the web. */
@Composable
private fun NoSignUp(code: String) = Txt(
    signUpMessage(code).orEmpty(),
    Type.xs,
    LocalColors.current.mutedForeground,
    Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("signin-no-signup"),
    maxLines = 4,
)

/** The second step: the code from the authenticator app, or a backup code. */
@Composable
internal fun ColumnScope.TwoStepBody(state: UiState, onSubmit: (String) -> Unit, onBack: () -> Unit) {
    var code by remember { mutableStateOf("") }
    // Only the words change: the server takes either code.
    var backup by rememberSaveable { mutableStateOf(false) }
    // The last code's error is about that code: gone once the other kind is asked for.
    var switched by remember(state.signInError) { mutableStateOf(false) }
    val muted = LocalColors.current.mutedForeground
    SheetTitle(stringResource(R.string.two_step_login_title))
    Txt(
        stringResource(if (backup) R.string.two_step_login_backup_sub else R.string.two_step_login_sub),
        Type.body,
        muted,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        maxLines = 3,
    )
    // Not autofilled: the authenticator's code, not an SMS one (the web's autocomplete="off").
    SheetField(
        stringResource(if (backup) R.string.two_step_login_backup_label else R.string.two_step_login_label),
        code,
        { code = it.trim() },
        "signin-code",
        keyboard = KeyboardType.Ascii,
        ime = ImeAction.Done,
    )
    if (!switched) SignInError(state.signInError, backup = backup)
    PrimaryButton(stringResource(R.string.action_login), "signin-code-submit", enabled = !state.signingIn && code.isNotBlank()) { onSubmit(code) }
    TextAction(
        stringResource(if (backup) R.string.two_step_login_use_app else R.string.two_step_login_use_backup),
        "signin-code-other",
        Modifier.align(Alignment.CenterHorizontally),
        enabled = !state.signingIn,
    ) {
        backup = !backup
        code = ""
        switched = true
    }
    TextAction(stringResource(R.string.action_back), "signin-code-back", Modifier.align(Alignment.CenterHorizontally), onClick = onBack)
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
    /** "Log in with a passkey", with the server to sign in to; null: not offered. */
    onPasskey: ((String) -> Unit)? = null,
    /** "Continue with the browser", with the server to sign in to; null: not offered. */
    onBrowser: ((String) -> Unit)? = null,
    /** An invitation opened over a local profile, whose tasks wait for it: back to that profile. */
    onKeepThisDevice: () -> Unit = {},
    onSubmit: (String, String, String) -> Unit,
) {
    var server by rememberSaveable { mutableStateOf(DEFAULT_SERVER) }
    var email by rememberSaveable { mutableStateOf("") }
    var password by passwordState
    val up = state.signingUp
    // @feature:account.sign-up-invite-only
    // An invitation names the server, and the address it went to.
    val join = state.join
    LaunchedEffect(join?.server) { join?.server?.let { server = it } }
    // Once: the server typed over it stays, on a rotation too.
    var fromBrowser by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(state.fromBrowser) {
        state.fromBrowser?.takeIf { it != fromBrowser }?.let { server = it }
        fromBrowser = state.fromBrowser
    }
    LaunchedEffect(join?.email) { join?.email?.takeIf { it.isNotEmpty() && email.isEmpty() }?.let { email = it } }
    val joining = up && join != null
    if (up && join != null) {
        JoinHeader(join)
    } else {
        SheetTitle(if (up) stringResource(R.string.login_title_signup) else stringResource(R.string.login_title))
        SheetField(stringResource(R.string.login_server), server, { server = it.trim() }, "signin-server", keyboard = KeyboardType.Uri)
    }
    // @feature:account.app-handoff
    // Installed from a signed-in browser's link: its way comes first, the others stay below (as on the web).
    val browserFirst = state.fromBrowser != null && !up && onBrowser != null
    if (browserFirst) BrowserSignInButton(enabled = !state.signingIn && server.isNotBlank()) { onBrowser(server) }
    SheetField(stringResource(R.string.login_email), email, { email = it.trim() }, "signin-email", EmailKind, KeyboardType.Email)
    SheetField(
        stringResource(R.string.login_password),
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
                Modifier.padding(horizontal = 20.dp, vertical = 2.dp).announced().testTag("forgot-admin"),
                maxLines = 3,
            )
        }
        TextAction(stringResource(R.string.login_forgot), "login-forgot", Modifier.align(Alignment.End).padding(horizontal = 8.dp), enabled = !state.signingIn) {
            onForgot(server, email)
        }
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
    if (!up && state.signInError in NO_SIGN_UP) NoSignUp(state.signInError!!) else SignInError(state.signInError, signUp = up)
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
        PrimaryButton(stringResource(R.string.login_title), "signin-submit", enabled = ready) {
            onSubmit(server, email, password)
        }
        // @feature:account.login-passkey
        // @feature:account.unlock-passkey
        if (onPasskey != null) {
            PasskeySignInButton(enabled = !state.signingIn && server.isNotBlank()) { onPasskey(server) }
        }
        // @feature:account.app-handoff
        if (onBrowser != null && !joining && !browserFirst) {
            BrowserSignInButton(enabled = !state.signingIn && server.isNotBlank()) { onBrowser(server) }
        }
    }
    // @feature:account.sign-up
    TextAction(
        stringResource(if (joining) R.string.join_have_account else if (up) R.string.login_to_login else R.string.login_to_signup),
        "signin-mode",
        Modifier.align(Alignment.CenterHorizontally),
    ) { onMode(!up, server) }
    // @feature:account.app-handoff
    // A local profile's tasks wait for an account (an invitation, or Start syncing; the web's
    // move-cancel): they stay on this device instead.
    if (state.localMoving) {
        TextAction(stringResource(R.string.move_back), "move-cancel", Modifier.align(Alignment.CenterHorizontally), enabled = !state.signingIn, onClick = onKeepThisDevice)
    }
    // @feature:account.privacy-note
    if (!up) {
        TextAction(stringResource(R.string.privacy), "login-privacy", Modifier.align(Alignment.CenterHorizontally), style = Type.xs) { privacy = true }
    }
    Spacer(Modifier.height(8.dp))
}
