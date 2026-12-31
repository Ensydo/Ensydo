package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ResetStep
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.UiState

/**
 * A forgotten password's failure code in the web's words (LoginScreen's `messages` and
 * ResetPassword's own); null for the sign-in's codes, which [SignInError] words.
 */
@Composable
internal fun resetMessage(code: String, backup: Boolean = false): String? = when (code) {
    "invalid_token" -> stringResource(R.string.login_reset_invalid)
    "keys_changed" -> stringResource(R.string.reset_keys_changed)
    "wrong_recovery_key" -> stringResource(R.string.reset_key_wrong)
    "malformed_recovery_key" -> stringResource(R.string.reset_key_format)
    "wrong_code" -> stringResource(if (backup) R.string.two_step_login_wrong_backup else R.string.two_step_login_wrong)
    // The core's minimum (the web's `minlength`): the hint says it.
    "password_too_short" -> stringResource(R.string.login_password_hint)
    "too_many_attempts" -> stringResource(R.string.login_too_many)
    // A server that can't mail: only its admin resets a password there.
    "unavailable" -> stringResource(R.string.login_forgot_admin)
    "unreachable" -> stringResource(R.string.login_unreachable)
    "failed" -> stringResource(R.string.login_failed)
    else -> null
}

@Composable
private fun ResetError(code: String?, backup: Boolean = false, inset: Dp = 0.dp) {
    code ?: return
    val m = resetMessage(code, backup)
    if (m == null) {
        SignInError(code, inset = inset)
        return
    }
    FormError(m, "signin-error", inset)
}

/** A note on the page, a white group (the web's KeyWarning and the start-over list). */
@Composable
private fun Note(tag: String, content: @Composable ColumnScope.() -> Unit) =
    FieldGroup { Column(Modifier.testTag(tag), verticalArrangement = Arrangement.spacedBy(4.dp), content = content) }

/**
 * "Reset your password" (the web's forgot form): the warning that only the recovery key opens
 * the data, the address, and "Send link".
 */
// @feature:account.forgot-password
@Composable
internal fun ForgotBody(state: UiState, onSend: (String) -> Unit, onBack: () -> Unit) {
    var email by remember { mutableStateOf(state.forgot?.email.orEmpty()) }
    val ready = !state.signingIn && email.isNotBlank()
    AuthPage(
        stringResource(R.string.login_forgot_title),
        "forgot-page",
        onBack,
        backTag = "forgot-back",
        backEnabled = !state.signingIn,
        sub = stringResource(R.string.login_forgot_text),
        foot = { PagePrimary(stringResource(R.string.login_forgot_send), "forgot-submit", enabled = ready) { onSend(email) } },
    ) {
        val c = LocalColors.current
        Note("forgot-warning") {
            Txt(stringResource(R.string.login_forgot_warning_title), Type.bodyMedium, c.foreground, maxLines = Int.MAX_VALUE)
            Txt(stringResource(R.string.login_forgot_warning), Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
        }
        SheetField(
            stringResource(R.string.login_email),
            email,
            { email = it.trim() },
            "forgot-email",
            EmailKind,
            KeyboardType.Email,
            ImeAction.Done,
            onDone = if (ready) ({ onSend(email) }) else null,
            inset = PAGE_INSET,
            outlined = true,
        )
        ResetError(state.signInError, inset = PAGE_INSET)
    }
}

/** "Check your email": the link went out (if the address has an account). */
// @feature:account.forgot-password
@Composable
internal fun ForgotSentBody(state: UiState, onAgain: () -> Unit, onBack: () -> Unit) = AuthPage(
    stringResource(R.string.login_sent_title),
    "forgot-sent-page",
    onBack,
    backTag = "forgot-sent-back",
    backEnabled = !state.signingIn,
    sub = stringResource(R.string.login_forgot_sent, state.forgot?.sentTo.orEmpty()),
    subTag = "forgot-sent",
    foot = {
        val wait = state.forgot?.resendIn ?: 0
        if (wait > 0) {
            Txt(
                stringResource(R.string.login_forgot_wait, "%d:%02d".format(wait / 60, wait % 60)),
                Type.row,
                LocalColors.current.mutedForeground,
                // (As tall as the line it becomes: nothing moves then.)
                Modifier.padding(top = 20.dp, bottom = 12.dp).testTag("forgot-resend"),
                maxLines = Int.MAX_VALUE,
                align = TextAlign.Center,
            )
        } else {
            PageAsk(stringResource(R.string.login_forgot_none), stringResource(R.string.login_forgot_again), "forgot-again", enabled = !state.signingIn, onClick = onAgain)
        }
    },
) {
    PagePicture(LucidePaths.Mail)
    ResetError(state.signInError, inset = PAGE_INSET)
}

/** Whether the sign-in shows a key in plain text (a recovery key typed, the device link): it stays out of screenshots then. */
internal val UiState.showsSignInKey: Boolean get() = recoverKey != null || linkShown != null || reset?.step == ResetStep.Key

/** What [ResetBody] does with the user's answers. */
internal class ResetActions(
    val onKey: (String) -> Unit = {},
    val onSave: (password: String, code: String?) -> Unit = { _, _ -> },
    val onStep: (ResetStep) -> Unit = {},
    val onRetry: () -> Unit = {},
    /** "Use a passkey instead": one of the account's passkeys opens the data. */
    val onPasskey: () -> Unit = {},
)

/**
 * A reset link's steps (the web's ResetPassword): the link checked, then for an account with data
 * its recovery key (or starting over without it), then the new password, with the
 * authenticator's code when two-step sign-in is on.
 */
// @feature:account.forgot-password
@Composable
internal fun ResetBody(state: UiState, actions: ResetActions, onBack: () -> Unit = {}, step: ResetStep? = state.reset?.step) {
    val r = state.reset ?: return
    val busy = state.signingIn
    when (step) {
        null -> {}
        ResetStep.Checking, ResetStep.CheckFailed -> AuthPage(
            stringResource(R.string.login_reset_title),
            "reset-check-page",
            onBack,
            backTag = "reset-back",
            backEnabled = !busy,
            sub = stringResource(R.string.reset_for, r.email),
            foot = { if (step == ResetStep.CheckFailed) PagePrimary(stringResource(R.string.action_try_again), "reset-retry", enabled = !busy, onClick = actions.onRetry) },
        ) {
            if (step == ResetStep.Checking) PageText(stringResource(R.string.reset_checking), "reset-checking") else ResetError(state.signInError, inset = PAGE_INSET)
        }
        // @feature:account.reset-recovery-key
        ResetStep.Key -> {
            var key by remember { mutableStateOf("") }
            val ready = !busy && key.isNotBlank()
            AuthPage(
                stringResource(R.string.reset_key_title),
                "reset-key-page",
                onBack,
                backTag = "reset-back",
                backEnabled = !busy,
                sub = stringResource(R.string.reset_key_desc, r.email),
                foot = {
                    PagePrimary(stringResource(R.string.action_continue), "reset-key-submit", enabled = ready) { actions.onKey(key) }
                    if (r.passkeys > 0) PageSecondary(stringResource(R.string.reset_use_passkey), "reset-use-passkey", enabled = !busy, onClick = actions.onPasskey)
                    TextAction(stringResource(R.string.reset_no_key), "reset-no-key", enabled = !busy) { actions.onStep(ResetStep.StartOver) }
                },
            ) {
                SheetField(
                    stringResource(R.string.recovery_key),
                    key,
                    { key = it },
                    "reset-key",
                    keyboard = KeyboardType.Ascii,
                    ime = ImeAction.Done,
                    onDone = if (ready) ({ actions.onKey(key) }) else null,
                    inset = PAGE_INSET,
                    outlined = true,
                )
                ResetError(state.signInError, inset = PAGE_INSET)
            }
        }
        ResetStep.StartOver -> {
            var understood by remember { mutableStateOf(false) }
            NewPassword(
                state,
                stringResource(R.string.reset_start_over_title),
                "reset-start-over-page",
                stringResource(R.string.reset_start_over_desc),
                stringResource(R.string.reset_start_over_button),
                onBack,
                actions.onSave,
                destructive = true,
                enabled = understood,
                more = { TextAction(stringResource(R.string.reset_found_key), "reset-found-key", enabled = !busy) { actions.onStep(ResetStep.Key) } },
            ) {
                val c = LocalColors.current
                Note("reset-start-over") {
                    Txt(stringResource(R.string.reset_start_over_list), Type.bodyMedium, c.foreground, maxLines = Int.MAX_VALUE)
                    for (item in listOf(R.string.reset_start_over_tasks, R.string.reset_start_over_lists, R.string.reset_start_over_files)) {
                        Txt("•  " + stringResource(item), Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
                    }
                    Spacer(Modifier.height(4.dp))
                    Txt(stringResource(R.string.reset_start_over_shared), Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
                }
                FieldGroup {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).tap(enabled = !busy, role = Role.Checkbox) { understood = !understood }.testTag("reset-understood"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = understood, onCheckedChange = null, enabled = !busy)
                        Spacer(Modifier.width(8.dp))
                        Txt(stringResource(R.string.reset_start_over_confirm), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                    }
                }
            }
        }
        ResetStep.Password -> NewPassword(
            state,
            stringResource(R.string.login_reset_title),
            "reset-password-page",
            stringResource(if (r.keyKept) R.string.reset_password_kept else R.string.reset_for, r.email),
            stringResource(R.string.login_reset_save),
            onBack,
            actions.onSave,
        )
    }
}

/** A page with the new password, the authenticator's code when two-step sign-in is on, and the step's button; [before] stands above the fields, [more] under the button. */
@Composable
private fun NewPassword(
    state: UiState,
    title: String,
    tag: String,
    sub: String,
    button: String,
    onBack: () -> Unit,
    onSave: (String, String?) -> Unit,
    destructive: Boolean = false,
    enabled: Boolean = true,
    more: @Composable ColumnScope.() -> Unit = {},
    before: @Composable ColumnScope.() -> Unit = {},
) {
    val twoStep = state.reset?.twoStep == true
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var backup by remember { mutableStateOf(false) }
    val ready = enabled && !state.signingIn && password.isNotEmpty() && (!twoStep || code.isNotBlank())
    val save = { onSave(password, code.takeIf { twoStep }) }
    // (Deleting everything takes the button itself, not the keyboard's Done.)
    val done = if (ready && !destructive) save else null
    AuthPage(
        title,
        tag,
        onBack,
        backTag = "reset-back",
        backEnabled = !state.signingIn,
        sub = sub,
        foot = {
            PagePrimary(button, "reset-submit", enabled = ready, destructive = destructive, onClick = save)
            more()
        },
    ) {
        before()
        SheetField(
            stringResource(R.string.login_password_new),
            password,
            { password = it },
            "reset-password",
            ContentType.NewPassword,
            KeyboardType.Password,
            if (twoStep) ImeAction.Next else ImeAction.Done,
            secret = true,
            onDone = done,
            inset = PAGE_INSET,
            outlined = true,
        )
        val under = Modifier.padding(horizontal = PAGE_INSET)
        FieldHint(stringResource(R.string.login_password_hint), modifier = under)
        if (twoStep) {
            Spacer(Modifier.height(8.dp))
            // Not autofilled: the authenticator's code, not an SMS one.
            SheetField(
                stringResource(if (backup) R.string.two_step_login_backup_label else R.string.two_step_login_label),
                code,
                { code = it.trim() },
                "reset-code",
                keyboard = KeyboardType.Ascii,
                ime = ImeAction.Done,
                onDone = done,
                inset = PAGE_INSET,
                outlined = true,
            )
            FieldHint(stringResource(if (backup) R.string.two_step_login_backup_sub else R.string.reset_two_step_hint), modifier = under)
            // Lost the phone: a backup code instead (the web's switch under the field).
            TextAction(
                stringResource(if (backup) R.string.two_step_login_use_app else R.string.two_step_login_use_backup),
                "reset-code-switch",
                enabled = !state.signingIn,
                style = Type.meta,
                color = LocalColors.current.foreground,
                inset = PAGE_INSET,
            ) {
                backup = !backup
                code = ""
            }
        }
        ResetError(state.signInError, backup, inset = PAGE_INSET)
    }
}
