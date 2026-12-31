package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.ui.account.BrowserSignInButton
import com.ensydo.nativeapp.ui.account.EncryptedNote
import com.ensydo.nativeapp.ui.account.browserSignInMessage
import com.ensydo.nativeapp.ui.account.passkeySignInMessage
import com.ensydo.nativeapp.ui.account.PrivacySheet
import com.ensydo.nativeapp.ui.lucide.Server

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
internal fun SignInError(code: String?, signUp: Boolean = false, backup: Boolean = false, inset: Dp = 0.dp) {
    code ?: return
    FormError(passkeySignInMessage(code) ?: browserSignInMessage(code) ?: signUpMessage(code, signUp) ?: signInMessage(code, backup), "signin-error", inset)
}

/** Why "Create account" went back to signing in: the server takes no new accounts, or only with an invitation. */
private val NO_SIGN_UP = setOf("invite_only", "signup_disabled")

/** [NO_SIGN_UP] in words: how this server is, not something done wrong, so quiet as on the web. */
@Composable
private fun NoSignUp(code: String) = FieldHint(signUpMessage(code).orEmpty(), "signin-no-signup", Modifier.padding(horizontal = PAGE_INSET).announced())

/**
 * The second step: the authenticator app's six digits, which send themselves; [backup]: the page for a
 * backup code instead ([onBackup] goes there). The server takes either code.
 */
@Composable
internal fun TwoStepBody(state: UiState, onSubmit: (String) -> Unit, onBack: () -> Unit, backup: Boolean = false, onBackup: () -> Unit = {}) {
    var code by remember { mutableStateOf("") }
    // A wrong one is typed again.
    LaunchedEffect(state.signInError) { if (!backup && state.signInError == "wrong_code") code = "" }
    val send = { typed: String -> if (!state.signingIn) onSubmit(typed) }
    AuthPage(
        stringResource(if (backup) R.string.signin_backup_title else R.string.two_step_login_title),
        if (backup) "backup-code-page" else "two-step-page",
        onBack,
        backTag = if (backup) "signin-backup-back" else "signin-code-back",
        // (Back from the authenticator's code gives up a slow check.)
        backEnabled = !backup || !state.signingIn,
        sub = stringResource(if (backup) R.string.two_step_login_backup_sub else R.string.two_step_login_sub),
        foot = {
            // The digits send themselves; the button is there when they weren't taken for another reason than being wrong.
            if (backup) {
                PagePrimary(stringResource(R.string.action_login), "signin-code-submit", enabled = !state.signingIn && code.isNotBlank()) { send(code) }
            } else {
                if (code.length == CODE_DIGITS && state.signInError != null) PagePrimary(stringResource(R.string.action_login), "signin-code-submit", enabled = !state.signingIn) { send(code) }
                PageSecondary(stringResource(R.string.two_step_login_use_backup), "signin-code-other", enabled = !state.signingIn, onClick = onBackup)
            }
        },
    ) {
        if (backup) {
            SheetField(
                stringResource(R.string.two_step_login_backup_label),
                code,
                { code = it.trim() },
                "signin-code",
                keyboard = KeyboardType.Ascii,
                ime = ImeAction.Done,
                onDone = { if (code.isNotBlank()) send(code) },
                inset = PAGE_INSET,
                outlined = true,
                autoCorrect = false,
            )
        } else {
            // Not autofilled: the authenticator's code, not an SMS one (the web's autocomplete="off").
            CodeField(stringResource(R.string.two_step_login_label), code, { code = it }, "signin-code", send, busy = state.signingIn, error = state.signInError?.takeIf { it == "wrong_code" }?.let { signInMessage(it) })
        }
        SignInError(state.signInError, backup = backup, inset = PAGE_INSET)
    }
}

/** The sign-in's email: the login's username, which is an email address (the web's LoginScreen: autocomplete="username"). */
internal val EmailKind = ContentType.Username + ContentType.EmailAddress

/** What's typed on the sign-in's pages: kept while they are open, so Back from a later one finds it again. */
@Stable
internal class SignInFields(server: MutableState<String>, email: MutableState<String>, password: MutableState<String>) {
    var server by server
    var email by email

    /** In memory only: never in the saved state a rotation or process death writes. */
    var password by password
}

/** [SignInFields] with what's known before anything is typed: an invitation's server and address, the server of the browser the app was installed from. */
@Composable
internal fun rememberSignInFields(state: UiState): SignInFields {
    val server = rememberSaveable { mutableStateOf(DEFAULT_SERVER) }
    val email = rememberSaveable { mutableStateOf("") }
    val password = remember { mutableStateOf("") }
    val fields = remember { SignInFields(server, email, password) }
    // @feature:account.sign-up-invite-only
    // An invitation names the server, and the address it went to.
    val join = state.join
    LaunchedEffect(join?.server) { join?.server?.let { fields.server = it } }
    LaunchedEffect(join?.email) { join?.email?.takeIf { it.isNotEmpty() && fields.email.isEmpty() }?.let { fields.email = it } }
    // Once: the server chosen over it stays, on a rotation too.
    var fromBrowser by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(state.fromBrowser) {
        state.fromBrowser?.takeIf { it != fromBrowser }?.let { fields.server = it }
        fromBrowser = state.fromBrowser
    }
    return fields
}

/** Which server it is, once that's another than Ensydo's own: only then is a server named at all. Plain http is said. */
@Composable
private fun ServerLine(server: String, enabled: Boolean, onChange: () -> Unit) {
    if (server == DEFAULT_SERVER) return
    val c = LocalColors.current
    val change = stringResource(R.string.signin_server_change)
    Row(
        Modifier.padding(horizontal = PAGE_INSET).fillMaxWidth().heightIn(min = 44.dp).tap(enabled = enabled, label = change, onClick = onChange).testTag("signin-server-line"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Ico(LucidePaths.Server, c.mutedForeground, 16.dp)
        Txt(server.removePrefix("https://"), Type.row, c.foreground, Modifier.weight(1f), maxLines = atLarge(3, 2))
        Txt(change, Type.rowSemibold, c.foreground)
    }
}

/**
 * Log in, or ([up]) create an account: email and password on a page of their own, the rest behind "More
 * ways to log in" (a passkey, the browser, another server).
 */
@Composable
internal fun SignInBody(
    state: UiState,
    onSignUp: (String, String, String) -> Unit = { _, _, _ -> },
    /** To "Create account" (true, with the server to ask) or back to signing in. */
    onMode: (Boolean, String) -> Unit = { _, _ -> },
    /** "Forgot password?", with the server to ask and the address typed. */
    onForgot: (String, String) -> Unit = { _, _ -> },
    /** "Log in with a passkey", with the server to sign in to; null: not offered. */
    onPasskey: ((String) -> Unit)? = null,
    /** "Continue with the browser", with the server to sign in to; null: not offered. */
    onBrowser: ((String) -> Unit)? = null,
    /** An invitation opened over a local profile, whose tasks wait for it: back to that profile. */
    onKeepThisDevice: () -> Unit = {},
    up: Boolean = state.signingUp,
    fields: SignInFields = rememberSignInFields(state),
    /** The page for another server. */
    onServer: () -> Unit = {},
    /** Something is typed: a passkey offered by itself is out of the way. */
    onTyping: () -> Unit = {},
    onBack: () -> Unit = {},
    onSubmit: (String, String, String) -> Unit,
) {
    val join = state.join.takeIf { up }
    val busy = state.signingIn
    // (The one the page names, also when another was chosen for the log-in since.)
    val server = join?.server ?: fields.server
    val ready = !busy && server.isNotBlank() && fields.email.isNotBlank() && fields.password.isNotEmpty()
    val send = { if (up) onSignUp(server, fields.email, fields.password) else onSubmit(server, fields.email, fields.password) }
    var more by rememberSaveable { mutableStateOf(false) }
    // @feature:account.privacy-note
    // The privacy note, from under Create account or the other ways. No server asked yet: it stays general.
    var privacy by rememberSaveable { mutableStateOf(false) }
    PrivacySheet(privacy, info = null, onDismiss = { privacy = false })
    if (!up) {
        MoreWaysSheet(
            more,
            enabled = !busy && server.isNotBlank(),
            onDismiss = { more = false },
            onPasskey = onPasskey?.let { go -> { more = false; go(server) } },
            onBrowser = onBrowser?.let { go -> { more = false; go(server) } },
            onServer = { more = false; onServer() },
            onPrivacy = { more = false; privacy = true },
        )
    }
    AuthPage(
        title = when {
            join != null -> join.from?.let { stringResource(R.string.join_title, it) } ?: stringResource(R.string.join_title_anon)
            up -> stringResource(R.string.login_title_signup)
            else -> stringResource(R.string.login_title)
        },
        tag = if (up) "signup-page" else "login-page",
        onBack = onBack,
        backEnabled = !(up && join == null && busy && !state.askingSignUp),
        // @feature:account.sign-up-invite-only
        sub = if (join != null) stringResource(R.string.join_sub, join.host) else if (up) stringResource(R.string.signup_sub) else null,
        subTag = "join-sub".takeIf { join != null },
        foot = {
            if (up) {
                PagePrimary(stringResource(R.string.login_create_account), "signup-submit", enabled = ready, onClick = send)
                // @feature:account.privacy-note
                EncryptedNote(onPrivacy = { privacy = true })
                // @feature:account.sign-up
                PageAsk(stringResource(R.string.signin_have_account), stringResource(R.string.login_title), "signin-mode", enabled = !busy) { onMode(false, server) }
            } else {
                PagePrimary(stringResource(R.string.login_title), "signin-submit", enabled = ready, onClick = send)
                PageSecondary(stringResource(R.string.signin_more), "signin-more", enabled = !busy) { more = true }
                PageAsk(stringResource(R.string.signin_new_here), stringResource(R.string.login_create_account), "signin-mode", enabled = !busy) { onMode(true, server) }
            }
            // @feature:account.app-handoff
            // A local profile's tasks wait for an account (an invitation, or Start syncing; the web's
            // move-cancel): they stay on this device instead.
            if (state.localMoving) TextAction(stringResource(R.string.move_back), "move-cancel", enabled = !busy, onClick = onKeepThisDevice)
        },
    ) {
        // (An invitation is to its own server.)
        if (join == null) ServerLine(server, enabled = !busy, onServer)
        // @feature:account.app-handoff
        // Installed from a signed-in browser's link: its way comes first (as on the web).
        if (state.fromBrowser != null && !up && onBrowser != null) {
            BrowserSignInButton(enabled = !busy && server.isNotBlank()) { onBrowser(server) }
        }
        SheetField(
            stringResource(R.string.login_email),
            fields.email,
            {
                fields.email = it.trim()
                onTyping()
            },
            "signin-email",
            EmailKind,
            KeyboardType.Email,
            inset = PAGE_INSET,
            outlined = true,
        )
        SheetField(
            stringResource(R.string.login_password),
            fields.password,
            {
                fields.password = it
                onTyping()
            },
            "signin-password",
            if (up) ContentType.NewPassword else ContentType.Password,
            KeyboardType.Password,
            ImeAction.Done,
            secret = true,
            onDone = if (ready) send else null,
            inset = PAGE_INSET,
            outlined = true,
        )
        if (up) FieldHint(stringResource(R.string.login_password_hint), "signup-password-hint", Modifier.padding(horizontal = PAGE_INSET))
        if (!up && state.signInError in NO_SIGN_UP) NoSignUp(state.signInError!!) else SignInError(state.signInError, signUp = up, inset = PAGE_INSET)
        if (!up) {
            // @feature:account.forgot-password
            // Always there: with mail the reset link, without it who can reset it (the web's LoginScreen).
            if (state.forgotAdmin) FieldHint(stringResource(R.string.login_forgot_admin), "forgot-admin", Modifier.padding(horizontal = PAGE_INSET).announced())
            TextAction(stringResource(R.string.login_forgot), "login-forgot", Modifier.align(Alignment.End), enabled = !busy, inset = PAGE_INSET) { onForgot(server, fields.email) }
        }
    }
}
