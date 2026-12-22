package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * Settings › Account (the web's Sign-in group, SignInGroup.svelte): the email's confirmation and
 * the password change, as the core answered them. One snapshot in [com.ensydo.nativeapp.UiState].
 */
@Immutable
data class AccountSettingsState(
    /** Whether the address is confirmed (`emailStatus`); null until the core said. */
    val emailVerified: Boolean? = null,
    /** The confirmation's code was mailed: the form asks for it (and doesn't mail another on reopening). */
    val codeSent: Boolean = false,
    /** Mailing the code or confirming it. */
    val emailBusy: Boolean = false,
    /** Why the last mailing or confirming failed (the core's code, or `no_mail`). */
    val emailError: String? = null,
    /** Just confirmed: said in the email's row. */
    val emailConfirmed: Boolean = false,
    val passwordBusy: Boolean = false,
    /** Why the last change failed (the core's code). */
    val passwordError: String? = null,
    /** Just changed: said in the password's row. */
    val passwordChanged: Boolean = false,
    /** The signed-in devices (`sessions`); null until the core listed them. */
    val devices: Devices? = null,
    /** Logging a device out (one, or all the others). */
    val devicesBusy: Boolean = false,
    /** Why the list or the last log-out failed. */
    val devicesError: DevicesError? = null,
    /** What the server says about itself (`instance`), for the privacy note; null until asked, or when it couldn't say. */
    val instance: InstanceInfo? = null,
    /** This account's safety code as the core grouped it (`safetyCode`); null until it said. */
    val safetyCode: String? = null,
    /** Deleting the account. */
    val deleteBusy: Boolean = false,
    /** Why the last delete failed (the core's code). */
    val deleteError: String? = null,
)

/**
 * The Account section of Settings, one item of its list: a heading and the Sign-in group, with a
 * row for the email (confirmed or not, and Confirm) and one for the password (Change). Confirm and
 * Change open their form in a sheet of the section's own. Below them the signed-in devices
 * ([DevicesGroup]), the privacy note's row ([PrivacyGroup]), the user's safety code
 * ([SafetyCodeGroup]) and Delete account ([DeleteAccountGroup]), whose form opens in a sheet
 * ([deleteSheet], the core's screen). Shown, it asks the core whether the address is confirmed,
 * for the devices and for the safety code ([onShown]).
 */
// @feature:account.change-password
// @feature:account.delete
// @feature:account.safety-code
// @feature:account.email-confirm
// @feature:account.logout-others
// @feature:account.privacy-note
@Composable
fun AccountSettingsSection(
    state: AccountSettingsState,
    email: String,
    onShown: () -> Unit,
    onFormOpened: () -> Unit,
    onSendCode: () -> Unit,
    onConfirmEmail: (code: String) -> Unit,
    onChangePassword: (current: String, next: String) -> Unit,
    modifier: Modifier = Modifier,
    /** A device's Log out (this device's logs this device out). */
    onLogOutDevice: (DeviceRow) -> Unit = {},
    /** "Log out all other devices", confirmed. */
    onLogOutOthers: () -> Unit = {},
    /** The privacy note opened: the server is asked about itself. */
    onPrivacyOpened: () -> Unit = {},
    /** Delete account's form, in its sheet (null: no Delete account); `close` closes the sheet. */
    deleteSheet: (@Composable ColumnScope.(close: () -> Unit) -> Unit)? = null,
    /** Two-step sign-in's row of the Sign-in group ([TwoStepRow]); null: none. */
    twoStep: (@Composable () -> Unit)? = null,
) {
    val c = LocalColors.current
    val shown by rememberUpdatedState(onShown)
    LaunchedEffect(Unit) { shown() }
    var confirming by rememberSaveable { mutableStateOf(false) }
    var changing by rememberSaveable { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    // Done: the form closes, and its row says so.
    LaunchedEffect(state.emailConfirmed) { if (state.emailConfirmed) confirming = false }
    LaunchedEffect(state.passwordChanged) { if (state.passwordChanged) changing = false }

    Column(modifier.testTag("settings-account")) {
        Txt(
            stringResource(R.string.account),
            Type.section,
            c.foreground,
            Modifier.padding(start = 16.dp, top = 8.dp, bottom = 12.dp),
        )
        Group(stringResource(R.string.sign_in_title)) {
            // @feature:account.email-confirm
            SettingRow(
                stringResource(R.string.email_status),
                email,
                "settings-email",
                action = if (state.emailVerified == false && !state.emailConfirmed) {
                    stringResource(R.string.email_confirm_action) to {
                        onFormOpened()
                        confirming = true
                    }
                } else {
                    null
                },
            ) {
                when {
                    state.emailConfirmed -> Done(stringResource(R.string.email_verified), "settings-email-done")
                    state.emailVerified == false ->
                        Txt(stringResource(R.string.email_not_confirmed), Type.meta, c.warning, Modifier.testTag("settings-email-unconfirmed"), maxLines = 3)
                    state.emailVerified == true -> Row(
                        Modifier.testTag("settings-email-confirmed"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Ico(LucidePaths.Check, c.success, 14.dp)
                        Txt(stringResource(R.string.email_confirmed), Type.meta, c.success)
                    }
                }
            }
            Rule()
            // @feature:account.change-password
            SettingRow(
                stringResource(R.string.settings_account),
                stringResource(R.string.settings_password_desc),
                "settings-password",
                action = stringResource(R.string.action_change) to {
                    onFormOpened()
                    changing = true
                },
            ) {
                if (state.passwordChanged) Done(stringResource(R.string.settings_password_changed), "settings-password-done")
            }
            // @feature:account.two-step
            if (twoStep != null) {
                Rule()
                twoStep()
            }
        }
        // @feature:account.logout-others
        DevicesGroup(state, onLogOutDevice, onLogOutOthers, Modifier.padding(top = 24.dp))
        // @feature:account.privacy-note
        PrivacyGroup(state.instance, onPrivacyOpened, Modifier.padding(top = 24.dp))
        // @feature:account.safety-code
        SafetyCodeGroup(state.safetyCode, Modifier.padding(top = 24.dp))
        // @feature:account.delete
        if (deleteSheet != null) {
            DeleteAccountGroup(
                onStart = {
                    onFormOpened()
                    deleting = true
                },
                Modifier.padding(top = 24.dp),
            )
        }
    }

    EnsydoSheet(visible = confirming, onDismiss = { confirming = false }) {
        SheetForm { ConfirmEmailBody(state, email, onSendCode, onConfirmEmail, onCancel = { confirming = false }) }
    }
    EnsydoSheet(visible = changing, onDismiss = { changing = false }) {
        SheetForm { ChangePasswordBody(state, onChangePassword, onCancel = { changing = false }) }
    }
    if (deleteSheet != null) {
        EnsydoSheet(visible = deleting, onDismiss = { if (!state.deleteBusy) deleting = false }) {
            deleteSheet { deleting = false }
        }
    }
}

/** A failure code of Settings › Account in the web's words (ChangePassword's and ConfirmEmail's maps). */
@Composable
private fun accountMessage(code: String, password: Boolean): String = stringResource(
    when (code) {
        "invalid_credentials" -> if (password) R.string.settings_password_wrong else R.string.login_failed
        "no_mail" -> R.string.email_confirm_no_mail
        "wrong_code" -> R.string.email_code_wrong
        "expired_code" -> R.string.email_code_expired
        "too_many_attempts" -> R.string.login_too_many
        "unreachable" -> R.string.settings_offline
        else -> R.string.login_failed
    },
)

/**
 * The password change (the web's ChangePassword form): the current password, the new one twice.
 * That the two new ones match is checked here, as the web's form does; the rest is the core's.
 */
// @feature:account.change-password
@Composable
internal fun ColumnScope.ChangePasswordBody(state: AccountSettingsState, onSubmit: (current: String, next: String) -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    // Passwords stay in memory only: never in the saved state a rotation or process death writes.
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var repeat by remember { mutableStateOf("") }
    var mismatch by rememberSaveable { mutableStateOf(false) }
    val busy = state.passwordBusy
    SheetTitle(stringResource(R.string.settings_change_password))
    SheetField(
        stringResource(R.string.settings_password_current),
        current,
        { current = it },
        "password-current",
        ContentType.Password,
        KeyboardType.Password,
        secret = true,
    )
    SheetField(
        stringResource(R.string.settings_password_new),
        next,
        { next = it },
        "password-new",
        ContentType.NewPassword,
        KeyboardType.Password,
        secret = true,
    )
    Txt(stringResource(R.string.login_password_hint), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 2.dp), maxLines = 3)
    SheetField(
        stringResource(R.string.login_password_repeat),
        repeat,
        { repeat = it },
        "password-repeat",
        ContentType.NewPassword,
        KeyboardType.Password,
        ImeAction.Done,
        secret = true,
    )
    val error = if (mismatch) stringResource(R.string.login_password_mismatch) else state.passwordError?.let { accountMessage(it, password = true) }
    if (error != null) FormError(error, "password-error")
    PrimaryButton(
        stringResource(R.string.settings_change_password),
        "password-submit",
        enabled = !busy && current.isNotEmpty() && next.length >= 8 && repeat.isNotEmpty(),
    ) {
        mismatch = next != repeat
        if (!mismatch) onSubmit(current, next)
    }
    Cancel(busy, "password-cancel", onCancel)
}

/**
 * Confirms the account's address with a mailed code (the web's ConfirmEmail): opened, it mails the
 * code (unless one went out from here before), then asks for it; "Send a new code" mails another.
 */
// @feature:account.email-confirm
@Composable
internal fun ColumnScope.ConfirmEmailBody(
    state: AccountSettingsState,
    email: String,
    onSendCode: () -> Unit,
    onConfirm: (code: String) -> Unit,
    onCancel: () -> Unit,
) {
    val c = LocalColors.current
    var code by remember { mutableStateOf("") }
    val send by rememberUpdatedState(onSendCode)
    LaunchedEffect(Unit) { if (!state.codeSent && !state.emailBusy) send() }
    // A wrong or expired code is typed again.
    LaunchedEffect(state.emailError) { if (state.emailError != null) code = "" }
    val busy = state.emailBusy
    SheetTitle(stringResource(R.string.email_status))
    if (state.codeSent) {
        SheetField(
            stringResource(R.string.email_code_label),
            code,
            { v -> code = v.filter(Char::isDigit).take(6) },
            "email-confirm-code",
            ContentType.SmsOtpCode,
            KeyboardType.NumberPassword,
            ImeAction.Done,
        )
        Txt(stringResource(R.string.email_code_sent, email), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 2.dp), maxLines = 3)
        Txt(
            stringResource(R.string.email_code_again),
            Type.xs.copy(fontWeight = FontWeights.fontMedium),
            c.primaryText,
            Modifier.padding(horizontal = 20.dp, vertical = 6.dp).tap(enabled = !busy, onClick = onSendCode).testTag("email-confirm-again"),
        )
    } else {
        Txt(stringResource(R.string.email_confirm_hint, email), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 3)
    }
    state.emailError?.let { FormError(accountMessage(it, password = false), "email-confirm-error") }
    PrimaryButton(
        stringResource(if (state.codeSent) R.string.email_confirm_action else R.string.email_code_send),
        "email-confirm-submit",
        enabled = !busy && (!state.codeSent || code.length == 6),
    ) {
        if (state.codeSent) onConfirm(code) else onSendCode()
    }
    Cancel(busy, "email-confirm-cancel", onCancel)
}

@Composable
internal fun FormError(text: String, tag: String) {
    Txt(text, Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag(tag), maxLines = 3)
}

@Composable
internal fun ColumnScope.Cancel(busy: Boolean, tag: String, onCancel: () -> Unit) {
    Txt(
        stringResource(R.string.action_cancel),
        Type.row,
        LocalColors.current.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(enabled = !busy, onClick = onCancel).testTag(tag),
    )
    Spacer(Modifier.height(8.dp))
}

/** A done action's note in its row (the web's check and muted line, `role="status"`). */
@Composable
private fun Done(text: String, tag: String) {
    val c = LocalColors.current
    Row(Modifier.testTag(tag), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Ico(LucidePaths.Check, c.success, 14.dp, modifier = Modifier.padding(top = 2.dp))
        Txt(text, Type.meta, c.mutedForeground, maxLines = 3)
    }
}

/**
 * A setting's row (the web's SettingsFold): its name, what it is ([desc]) and its state below
 * ([details]), its action as a small outlined button at the end.
 */
@Composable
internal fun SettingRow(
    title: String,
    desc: String,
    tag: String,
    action: Pair<String, () -> Unit>?,
    details: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = ControlsTouch.control)
            .testTag(tag)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(title, Type.row, c.foreground)
            Txt(desc, Type.meta, c.mutedForeground, maxLines = 2)
            details()
        }
        if (action != null) OutlineAction(action.first, "$tag-action", onClick = action.second)
    }
}

/** A row's action: a small outlined button (the web's `variant="outline" size="sm"`). */
@Composable
internal fun OutlineAction(text: String, tag: String, enabled: Boolean = true, modifier: Modifier = Modifier, destructive: Boolean = false, onClick: () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusControl)
    PressBox(
        onClick = { if (enabled) onClick() },
        modifier = modifier
            .heightIn(min = ControlsTouch.controlSm)
            .border(1.dp, c.outline, shape)
            .testTag(tag),
        shape = shape,
    ) {
        val color = when {
            !enabled -> c.mutedForeground
            destructive -> c.destructive
            else -> c.foreground
        }
        Txt(text, Type.rowMedium, color, Modifier.padding(horizontal = 12.dp))
    }
}
