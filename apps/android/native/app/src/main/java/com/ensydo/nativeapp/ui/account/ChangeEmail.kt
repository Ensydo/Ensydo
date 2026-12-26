package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EmailKind
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.FontWeights

/** Moving the account to another address, as the core answered it. */
@Immutable
data class EmailChange(
    /** Checking the password and mailing the code, or moving the account. */
    val busy: Boolean = false,
    /** The new address the code went to: the form asks for the code. */
    val sentTo: String? = null,
    /** Why the last step failed (the core's code). */
    val error: String? = null,
    /** Just moved to this address: said in the email's row. */
    val done: String? = null,
) {
    /** The last step failed. A password changed meanwhile is asked for again, before another code. */
    internal fun failed(code: String) = copy(busy = false, error = code, sentTo = sentTo.takeUnless { code == "invalid_credentials" })
}

/** The account signs in with [email] now; the code sent there confirmed it, unless the server says otherwise ([verified]). */
internal fun AccountSettingsState.emailMoved(email: String, verified: Boolean = true) =
    copy(emailChange = EmailChange(done = email), emailVerified = verified, reminderEmails = reminderEmails?.copy(email = email, verified = verified))

/**
 * The email's change (the web's form in EmailStatus.svelte): the new address and the password; once the
 * password was right and the code went out, only the code mailed to that address is asked for.
 */
// @feature:account.change-email
@Composable
internal fun ColumnScope.ChangeEmailBody(
    state: EmailChange,
    onSubmit: (to: String, password: String, code: String?) -> Unit,
    onOther: () -> Unit,
    onCancel: () -> Unit,
) {
    val c = LocalColors.current
    var to by rememberSaveable { mutableStateOf("") }
    // The password stays in memory only: never in the saved state a rotation or process death writes.
    var password by remember { mutableStateOf("") }
    // Asked until the core said it's right, and again in a form that lost it (a rotation).
    var ask by remember { mutableStateOf(true) }
    var code by remember { mutableStateOf("") }
    LaunchedEffect(state.sentTo) { if (state.sentTo != null && password.isNotEmpty()) ask = false }
    LaunchedEffect(state.error) {
        if (state.error == "invalid_credentials") ask = true
        // A wrong or expired code is typed again.
        if (state.error != null) code = ""
    }
    val sentTo = state.sentTo
    SheetTitle(stringResource(R.string.email_change))
    if (sentTo == null) {
        SheetField(stringResource(R.string.email_change_new), to, { to = it }, "email-change-new", EmailKind, KeyboardType.Email)
    }
    if (ask) {
        SheetField(
            stringResource(R.string.login_password),
            password,
            { password = it },
            "email-change-password",
            ContentType.Password,
            KeyboardType.Password,
            if (sentTo == null) ImeAction.Done else ImeAction.Next,
            secret = true,
        )
    }
    if (sentTo == null) {
        Txt(stringResource(R.string.email_change_hint_code), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 2.dp), maxLines = 4)
    } else {
        SheetField(
            stringResource(R.string.email_code_label),
            code,
            { v -> code = v.filter(Char::isDigit).take(6) },
            "email-change-code",
            ContentType.SmsOtpCode,
            KeyboardType.NumberPassword,
            ImeAction.Done,
        )
        Txt(stringResource(R.string.email_code_sent, sentTo), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 2.dp), maxLines = 4)
        Quiet(stringResource(R.string.email_code_again), "email-change-again", enabled = !state.busy && password.isNotEmpty()) {
            code = ""
            onSubmit(sentTo, password, null)
        }
        Quiet(stringResource(R.string.signup_other_email), "email-change-other", enabled = !state.busy) {
            code = ""
            onOther()
        }
    }
    state.error?.let { FormError(accountMessage(it, password = true), "email-change-error") }
    PrimaryButton(
        stringResource(if (sentTo == null) R.string.email_code_send else R.string.email_change),
        "email-change-submit",
        enabled = !state.busy && password.isNotEmpty() && if (sentTo == null) to.isNotBlank() else code.length == 6,
    ) { onSubmit(sentTo ?: to, password, code.takeIf { sentTo != null }) }
    Cancel(state.busy, "email-change-cancel", onCancel)
}

@Composable
private fun Quiet(text: String, tag: String, enabled: Boolean, onClick: () -> Unit) = TextAction(
    text,
    tag,
    Modifier.padding(horizontal = 8.dp),
    enabled = enabled,
    style = Type.xs.copy(fontWeight = FontWeights.fontMedium),
    color = LocalColors.current.primaryText,
    onClick = onClick,
)
