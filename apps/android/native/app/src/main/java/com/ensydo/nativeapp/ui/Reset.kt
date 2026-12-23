package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ResetStep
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
private fun ResetError(code: String?, backup: Boolean = false) {
    code ?: return
    val m = resetMessage(code, backup)
    if (m == null) {
        SignInError(code)
        return
    }
    Txt(m, Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("signin-error"), maxLines = 3)
}

@Composable
private fun Sub(text: String, tag: String? = null) = Txt(
    text,
    Type.body,
    LocalColors.current.mutedForeground,
    Modifier.padding(horizontal = 20.dp, vertical = 4.dp).then(if (tag != null) Modifier.testTag(tag) else Modifier),
    maxLines = 6,
)

/** A quiet link under the buttons (the web's QuietLink). */
@Composable
private fun ColumnScope.Quiet(text: String, tag: String, onClick: () -> Unit) =
    TextAction(text, tag, Modifier.align(Alignment.CenterHorizontally), onClick = onClick)

/** A bordered note in the sheet (the web's KeyWarning and the start-over list). */
@Composable
private fun Note(tag: String, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier
            .padding(horizontal = 16.dp, vertical = 6.dp)
            .fillMaxWidth()
            .background(LocalColors.current.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
            .padding(12.dp)
            .testTag(tag),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        content = content,
    )
}

/**
 * "Reset your password" (the web's forgot form): the warning that only the recovery key opens
 * the data, the address, and "Send link".
 */
// @feature:account.forgot-password
@Composable
internal fun ColumnScope.ForgotBody(state: UiState, onSend: (String) -> Unit, onBack: () -> Unit) {
    val c = LocalColors.current
    var email by remember { mutableStateOf(state.forgot?.email.orEmpty()) }
    SheetTitle(stringResource(R.string.login_forgot_title))
    Sub(stringResource(R.string.login_forgot_text))
    Note("forgot-warning") {
        Txt(stringResource(R.string.login_forgot_warning_title), Type.bodyMedium, c.foreground, maxLines = Int.MAX_VALUE)
        Txt(stringResource(R.string.login_forgot_warning), Type.body, c.mutedForeground, maxLines = 6)
    }
    SheetField(stringResource(R.string.login_email), email, { email = it.trim() }, "forgot-email", EmailKind, KeyboardType.Email, ImeAction.Done)
    ResetError(state.signInError)
    PrimaryButton(stringResource(R.string.login_forgot_send), "forgot-submit", enabled = !state.signingIn && email.isNotBlank()) { onSend(email) }
    Quiet(stringResource(R.string.action_back), "forgot-back", onBack)
    Spacer(Modifier.height(8.dp))
}

/** "Check your email": the link went out (if the address has an account). */
// @feature:account.forgot-password
@Composable
internal fun ColumnScope.ForgotSentBody(state: UiState, onAgain: () -> Unit, onBack: () -> Unit) {
    SheetTitle(stringResource(R.string.login_sent_title))
    Sub(stringResource(R.string.login_forgot_sent, state.forgot?.sentTo.orEmpty()), "forgot-sent")
    ResetError(state.signInError)
    PrimaryButton(stringResource(R.string.login_back_to_login), "forgot-sent-back", onClick = onBack)
    val c = LocalColors.current
    val wait = state.forgot?.resendIn ?: 0
    if (wait > 0) {
        Txt(
            stringResource(R.string.login_forgot_wait, "%d:%02d".format(wait / 60, wait % 60)),
            Type.xs,
            c.mutedForeground,
            Modifier.align(Alignment.CenterHorizontally).padding(8.dp).testTag("forgot-resend"),
            maxLines = Int.MAX_VALUE,
        )
    } else {
        // Only "Send it again" is the link (the web's QuietLink inside the line).
        Row(Modifier.align(Alignment.CenterHorizontally).testTag("forgot-resend"), verticalAlignment = Alignment.CenterVertically) {
            Txt(stringResource(R.string.login_forgot_none) + " ", Type.xs, c.mutedForeground)
            TextAction(
                stringResource(R.string.login_forgot_again),
                "forgot-again",
                enabled = !state.signingIn,
                style = Type.xs,
                color = c.foreground,
                inset = 0.dp,
                onClick = onAgain,
            )
        }
    }
    Spacer(Modifier.height(8.dp))
}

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
internal fun ColumnScope.ResetBody(state: UiState, actions: ResetActions) {
    val r = state.reset ?: return
    val c = LocalColors.current
    val busy = state.signingIn
    when (r.step) {
        ResetStep.Checking, ResetStep.CheckFailed -> {
            SheetTitle(stringResource(R.string.login_reset_title))
            Sub(stringResource(R.string.reset_for, r.email))
            if (r.step == ResetStep.Checking) {
                Sub(stringResource(R.string.reset_checking), "reset-checking")
            } else {
                ResetError(state.signInError)
                PrimaryButton(stringResource(R.string.action_try_again), "reset-retry", enabled = !busy, onClick = actions.onRetry)
            }
        }
        // @feature:account.reset-recovery-key
        ResetStep.Key -> {
            var key by remember { mutableStateOf("") }
            SheetTitle(stringResource(R.string.reset_key_title))
            Sub(stringResource(R.string.reset_key_desc, r.email))
            SheetField(stringResource(R.string.recovery_key), key, { key = it }, "reset-key", keyboard = KeyboardType.Ascii, ime = ImeAction.Done)
            ResetError(state.signInError)
            PrimaryButton(stringResource(R.string.action_continue), "reset-key-submit", enabled = !busy && key.isNotBlank()) { actions.onKey(key) }
            if (r.passkeys > 0) Quiet(stringResource(R.string.reset_use_passkey), "reset-use-passkey") { if (!busy) actions.onPasskey() }
            Quiet(stringResource(R.string.reset_no_key), "reset-no-key") { actions.onStep(ResetStep.StartOver) }
        }
        ResetStep.StartOver -> {
            var understood by remember { mutableStateOf(false) }
            SheetTitle(stringResource(R.string.reset_start_over_title))
            Sub(stringResource(R.string.reset_start_over_desc))
            Note("reset-start-over") {
                Txt(stringResource(R.string.reset_start_over_list), Type.bodyMedium, c.foreground)
                for (item in listOf(R.string.reset_start_over_tasks, R.string.reset_start_over_lists, R.string.reset_start_over_files)) {
                    Txt("•  " + stringResource(item), Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
                }
                Spacer(Modifier.height(4.dp))
                Txt(stringResource(R.string.reset_start_over_shared), Type.body, c.mutedForeground, maxLines = 4)
            }
            Row(
                Modifier
                    .padding(horizontal = 16.dp, vertical = 2.dp)
                    .fillMaxWidth()
                    .tap(enabled = !busy, role = Role.Checkbox) { understood = !understood }
                    .testTag("reset-understood"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Checkbox(checked = understood, onCheckedChange = null, enabled = !busy)
                Spacer(Modifier.width(8.dp))
                Txt(stringResource(R.string.reset_start_over_confirm), Type.row, c.foreground, maxLines = 3)
            }
            NewPassword(state, destructive = true, enabled = understood, button = stringResource(R.string.reset_start_over_button), onSave = actions.onSave)
            Quiet(stringResource(R.string.reset_found_key), "reset-found-key") { actions.onStep(ResetStep.Key) }
        }
        ResetStep.Password -> {
            SheetTitle(stringResource(R.string.login_reset_title))
            Sub(stringResource(if (r.keyKept) R.string.reset_password_kept else R.string.reset_for, r.email))
            NewPassword(state, destructive = false, enabled = true, button = stringResource(R.string.login_reset_save), onSave = actions.onSave)
        }
    }
    Spacer(Modifier.height(8.dp))
}

/** The new password, the authenticator's code when two-step sign-in is on, and the step's button. */
@Composable
private fun NewPassword(state: UiState, destructive: Boolean, enabled: Boolean, button: String, onSave: (String, String?) -> Unit) {
    val twoStep = state.reset?.twoStep == true
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var backup by remember { mutableStateOf(false) }
    SheetField(
        stringResource(R.string.login_password_new),
        password,
        { password = it },
        "reset-password",
        ContentType.NewPassword,
        KeyboardType.Password,
        if (twoStep) ImeAction.Next else ImeAction.Done,
        secret = true,
    )
    Txt(
        stringResource(R.string.login_password_hint),
        Type.xs,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 2.dp),
        maxLines = 3,
    )
    if (twoStep) {
        // Not autofilled: the authenticator's code, not an SMS one.
        SheetField(
            stringResource(if (backup) R.string.two_step_login_backup_label else R.string.two_step_login_label),
            code,
            { code = it.trim() },
            "reset-code",
            keyboard = KeyboardType.Ascii,
            ime = ImeAction.Done,
        )
        Txt(
            stringResource(if (backup) R.string.two_step_login_backup_sub else R.string.reset_two_step_hint),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.padding(horizontal = 20.dp, vertical = 2.dp),
            maxLines = 3,
        )
        // Lost the phone: a backup code instead (the web's switch under the field).
        TextAction(
            stringResource(if (backup) R.string.two_step_login_use_app else R.string.two_step_login_use_backup),
            "reset-code-switch",
            Modifier.padding(horizontal = 8.dp),
            enabled = !state.signingIn,
            style = Type.xs,
            color = LocalColors.current.foreground,
        ) {
            backup = !backup
            code = ""
        }
    }
    ResetError(state.signInError, backup)
    val ready = enabled && !state.signingIn && password.isNotEmpty() && (!twoStep || code.isNotBlank())
    PrimaryButton(button, "reset-submit", enabled = ready, destructive = destructive) { onSave(password, code.takeIf { twoStep }) }
}
