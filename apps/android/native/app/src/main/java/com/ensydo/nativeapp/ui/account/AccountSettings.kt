package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Box
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.ActionItem
import com.ensydo.nativeapp.ui.rowHeight
import com.ensydo.nativeapp.ui.rowTap
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.FieldGroup
import com.ensydo.nativeapp.ui.FieldHint
import com.ensydo.nativeapp.ui.FormError
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.SheetLook
import com.ensydo.nativeapp.ui.SheetText
import com.ensydo.nativeapp.ui.tokens.FontWeights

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
    /** Moving the account to another address. */
    val emailChange: EmailChange = EmailChange(),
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
    /** Diagnostics about this user (`telemetry`); null until the core said. */
    val telemetry: Telemetry? = null,
    /** What this device chose for anonymous usage statistics (the core's `usage`); null: not asked yet. */
    val usage: Boolean? = null,
    /** Turning them on or off. */
    val telemetryBusy: Boolean = false,
    /** The last change didn't reach the server. */
    val telemetryError: Boolean = false,
    /** Deleting the account. */
    val deleteBusy: Boolean = false,
    /** Why the last delete failed (the core's code). */
    val deleteError: String? = null,
    /** Settings › Notifications' reminder emails (`reminderEmails`); null until the core said. */
    val reminderEmails: com.ensydo.nativeapp.screens.settings.ReminderEmails? = null,
    /** Settings' new recovery key. */
    val recovery: NewRecoveryKeyState = NewRecoveryKeyState(),
)

/**
 * Diagnostics (the server's `telemetry`): whether the server collects them, and about this user;
 * [usageStats]: whether it takes anonymous usage statistics (`me.usageStats`).
 */
@Immutable
data class Telemetry(val available: Boolean, val on: Boolean, val usageStats: Boolean = false)

/**
 * The Account section of Settings, one item of its list: a heading and the Sign-in group, with a
 * row for the email (confirmed or not, and Confirm) and one for the password (Change). Confirm and
 * Change open their form in a sheet of the section's own. Below them the signed-in devices
 * ([DevicesGroup]), the privacy note's row ([PrivacyGroup])
 * and Delete account ([DeleteAccountGroup]), whose form opens in a sheet
 * ([deleteSheet], the core's screen). Shown, it asks the core whether the address is confirmed
 * and for the devices ([onShown]).
 */
// @feature:account.change-email
// @feature:account.change-password
// @feature:account.delete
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
    /** Changes the address: without a code, the core mails one to it first. */
    onChangeEmail: (to: String, password: String, code: String?) -> Unit = { _, _, _ -> },
    /** "Another address", once the code went out. */
    onOtherEmail: () -> Unit = {},
    /** A device's Log out (this device's logs this device out). */
    onLogOutDevice: (DeviceRow) -> Unit = {},
    /** "Log out all other devices", confirmed. */
    onLogOutOthers: () -> Unit = {},
    /** The privacy note opened: the server is asked about itself. */
    onPrivacyOpened: () -> Unit = {},
    /** The recovery key's New key (null: no recovery key group). */
    recovery: RecoveryKeyActionsVm? = null,
    /** No recovery key is saved yet ([RecoveryUnsaved]): its row says so. */
    recoveryUnsaved: Boolean = false,
    /** Settings › Privacy's switches (diagnostics, reports), above its links. */
    privacy: (@Composable () -> Unit)? = null,
    /** Delete account's form, in its sheet (null: no Delete account); `close` closes the sheet. */
    deleteSheet: (@Composable ColumnScope.(close: () -> Unit) -> Unit)? = null,
    /** Two-step sign-in's row of the Sign-in group ([TwoStepRow]); null: none. */
    twoStep: (@Composable () -> Unit)? = null,
    /** The Passkeys group ([PasskeysGroup]), under Sign-in; null: none. */
    passkeys: (@Composable (Modifier) -> Unit)? = null,
    /** "Unlock another device" ([UnlockOtherGroup]), under the signed-in devices; null: none. */
    unlockOther: (@Composable (Modifier) -> Unit)? = null,
) {
    val c = LocalColors.current
    val shown by rememberUpdatedState(onShown)
    LaunchedEffect(Unit) { shown() }
    var confirming by rememberSaveable { mutableStateOf(false) }
    var moving by rememberSaveable { mutableStateOf(false) }
    var changing by rememberSaveable { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    // Done: the form closes, and its row says so.
    LaunchedEffect(state.emailConfirmed) { if (state.emailConfirmed) confirming = false }
    LaunchedEffect(state.emailChange.done) { if (state.emailChange.done != null) moving = false }
    LaunchedEffect(state.passwordChanged) { if (state.passwordChanged) changing = false }

    Column(modifier.testTag("settings-account")) {
        Txt(
            stringResource(R.string.account),
            Type.section,
            c.foreground,
            Modifier.padding(start = 16.dp, top = 8.dp, bottom = 12.dp).semantics { heading() },
        )
        Group(stringResource(R.string.sign_in_title)) {
            // @feature:account.email-confirm
            SettingRow(
                stringResource(R.string.email_status),
                email,
                "settings-email",
                // @feature:account.change-email
                action = stringResource(R.string.action_change) to {
                    onFormOpened()
                    moving = true
                },
            ) {
                when {
                    state.emailChange.done != null -> Done(stringResource(R.string.email_change_done, state.emailChange.done), "settings-email-changed")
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
            if (state.emailVerified == false && !state.emailConfirmed && state.emailChange.done == null) {
                ActionItem(stringResource(R.string.email_confirm_action), "settings-email-confirm") {
                    onFormOpened()
                    confirming = true
                }
            }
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
                twoStep()
            }
        }
        // @feature:account.passkeys
        passkeys?.invoke(Modifier.padding(top = 24.dp))
        // The ways back in after signing in (PrivacyPage.svelte: KeySettings before the devices).
        // @feature:backup.recovery-key-new
        if (recovery != null) RecoveryKeyGroup(state.recovery, email, recovery, Modifier.padding(top = 24.dp), unsaved = recoveryUnsaved)
        // @feature:account.logout-others
        DevicesGroup(state, onLogOutDevice, onLogOutOthers, Modifier.padding(top = 24.dp))
        // @feature:account.unlock-other-device
        unlockOther?.invoke(Modifier.padding(top = 24.dp))
        privacy?.invoke()
        // @feature:account.privacy-note
        PrivacyGroup(state.instance, onPrivacyOpened, Modifier.padding(top = 24.dp))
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

    EnsydoSheet(visible = confirming, onDismiss = { confirming = false }, look = SheetLook.Tiles) {
        // (Once it's done the form stays as it was while the sheet rides down.)
        SheetForm { ConfirmEmailBody(rememberHeld(confirming && !state.emailConfirmed, state), email, onSendCode, onConfirmEmail, onCancel = { confirming = false }) }
    }
    EnsydoSheet(visible = moving, onDismiss = { moving = false }, look = SheetLook.Tiles) {
        SheetForm { ChangeEmailBody(rememberHeld(moving && state.emailChange.done == null, state.emailChange), onChangeEmail, onOtherEmail, onCancel = { moving = false }) }
    }
    EnsydoSheet(visible = changing, onDismiss = { changing = false }, look = SheetLook.Tiles) {
        SheetForm { ChangePasswordBody(state, onChangePassword, onCancel = { changing = false }) }
    }
    if (deleteSheet != null) {
        EnsydoSheet(visible = deleting, onDismiss = { if (!state.deleteBusy) deleting = false }, look = SheetLook.Tiles) {
            deleteSheet { deleting = false }
        }
    }
}

/** A failure code of Settings › Account in the web's words (ChangePassword's, ConfirmEmail's and EmailStatus' maps). */
@Composable
internal fun accountMessage(code: String, password: Boolean): String = stringResource(
    when (code) {
        "invalid_credentials" -> if (password) R.string.settings_password_wrong else R.string.login_failed
        "no_mail" -> R.string.email_confirm_no_mail
        "email_taken" -> R.string.email_change_taken
        "same_email" -> R.string.email_change_same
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
    SheetHead(stringResource(R.string.settings_change_password), lines = 3)
    val error = if (mismatch) stringResource(R.string.login_password_mismatch) else state.passwordError?.let { accountMessage(it, password = true) }
    FieldGroup {
        SheetField(
            stringResource(R.string.settings_password_current),
            current,
            { current = it },
            "password-current",
            ContentType.Password,
            KeyboardType.Password,
            secret = true,
            inset = 0.dp,
        )
        SheetField(
            stringResource(R.string.settings_password_new),
            next,
            { next = it },
            "password-new",
            ContentType.NewPassword,
            KeyboardType.Password,
            secret = true,
            inset = 0.dp,
        )
        FieldHint(stringResource(R.string.login_password_hint))
        SheetField(
            stringResource(R.string.login_password_repeat),
            repeat,
            { repeat = it },
            "password-repeat",
            ContentType.NewPassword,
            KeyboardType.Password,
            ImeAction.Done,
            secret = true,
            inset = 0.dp,
        )
        if (error != null) FormError(error, "password-error")
    }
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
    SheetHead(stringResource(R.string.email_status), lines = 3)
    val error = state.emailError?.let { accountMessage(it, password = false) }
    if (state.codeSent) {
        FieldGroup {
            SheetField(
                stringResource(R.string.email_code_label),
                code,
                { v -> code = v.filter(Char::isDigit).take(6) },
                "email-confirm-code",
                ContentType.SmsOtpCode,
                KeyboardType.NumberPassword,
                ImeAction.Done,
                inset = 0.dp,
            )
            FieldHint(stringResource(R.string.email_code_sent, email))
            SmallAction(stringResource(R.string.email_code_again), "email-confirm-again", enabled = !busy, onClick = onSendCode)
            if (error != null) FormError(error, "email-confirm-error")
        }
    } else {
        SheetText(stringResource(R.string.email_confirm_hint, email))
        if (error != null) FormError(error, "email-confirm-error", inset = 20.dp)
    }
    PrimaryButton(
        stringResource(if (state.codeSent) R.string.email_confirm_action else R.string.email_code_send),
        "email-confirm-submit",
        enabled = !busy && (!state.codeSent || code.length == 6),
    ) {
        if (state.codeSent) onConfirm(code) else onSendCode()
    }
    Cancel(busy, "email-confirm-cancel", onCancel)
}

/** A form's small link under its field (another code, another address). */
@Composable
internal fun SmallAction(text: String, tag: String, enabled: Boolean = true, onClick: () -> Unit) =
    TextAction(text, tag, enabled = enabled, style = Type.meta.copy(fontWeight = FontWeights.fontMedium), color = LocalColors.current.primaryText, inset = 0.dp, onClick = onClick)

@Composable
internal fun ColumnScope.Cancel(busy: Boolean, tag: String, onCancel: () -> Unit) {
    TextAction(stringResource(R.string.action_cancel), tag, Modifier.align(Alignment.CenterHorizontally), enabled = !busy, onClick = onCancel)
    Spacer(Modifier.height(8.dp))
}

/** A done action's note in its row (the web's check and muted line, `role="status"`). */
@Composable
private fun Done(text: String, tag: String) {
    val c = LocalColors.current
    Row(Modifier.announced().testTag(tag), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Ico(LucidePaths.Check, c.success, 14.dp, modifier = Modifier.padding(top = 2.dp))
        Txt(text, Type.meta, c.mutedForeground, maxLines = 3)
    }
}

/**
 * A setting that opens a form: its name, what it is ([desc]) and its state below ([details]), and ›.
 * The whole row opens it; TalkBack says the [action]'s word for that. [tag] is the row, [actionTag] its button.
 */
@Composable
internal fun SettingRow(
    title: String,
    desc: String,
    tag: String,
    action: Pair<String, () -> Unit>?,
    actionTag: String = "$tag-action",
    details: @Composable ColumnScope.() -> Unit = {},
) {
    val c = LocalColors.current
    Box(Modifier.testTag(tag)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = rowHeight(true))
                .then(if (action == null) Modifier else Modifier.rowTap(label = action.first, onClick = action.second).testTag(actionTag))
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                // ("Zwei-Faktor-Authentifizierung" at large text.)
                Txt(title, Type.row.copy(hyphens = Hyphens.Auto), c.foreground, maxLines = Int.MAX_VALUE)
                Txt(desc, Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
                details()
            }
            if (action != null) Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
        }
    }
}
