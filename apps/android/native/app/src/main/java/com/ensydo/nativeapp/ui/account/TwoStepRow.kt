package com.ensydo.nativeapp.ui.account

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipDescription
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.Clipboard
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.largestLetters
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ShieldCheck
import com.ensydo.nativeapp.ui.EnsydoTokens
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.launch

/** What the row's taps do ([TwoStepFlows]'s calls). */
@Immutable
class TwoStepActions(
    val shown: () -> Unit = {},
    val setUp: () -> Unit = {},
    val confirm: (code: String) -> Unit = {},
    val manage: () -> Unit = {},
    val newCodes: () -> Unit = {},
    val askTurnOff: () -> Unit = {},
    val turnOff: () -> Unit = {},
    val reauth: (password: String) -> Unit = {},
    val close: () -> Unit = {},
    /**
     * "Confirm it's you" with a passkey instead (the web's ReauthDialog offers both): its button,
     * drawn under the password's, given whether a check is on the core (`busy`); null without
     * one. Its re-check ends as the core's `reauthed`, after which the shell calls
     * [TwoStepFlows.reauthed].
     */
    val passkey: (@Composable ColumnScope.(busy: Boolean) -> Unit)? = null,
)

/** The [TwoStepFlows]' taps, for [TwoStepRow]; the password goes with the account's [email]. */
fun TwoStepFlows.actions(email: String, passkey: (@Composable ColumnScope.(busy: Boolean) -> Unit)? = null) = TwoStepActions(
    shown = ::shown,
    setUp = ::setUp,
    confirm = ::confirm,
    manage = ::manage,
    newCodes = ::newCodes,
    askTurnOff = ::askTurnOff,
    turnOff = ::turnOff,
    reauth = { reauth(email, it) },
    close = ::close,
    passkey = passkey,
)

/**
 * Settings › Account › Two-factor authentication (the web's TwoStepSettings, a row of the
 * Sign-in group): whether it's on, and Set up or Manage. Each step opens in the row's sheet: the
 * secret with "Open in authenticator app" (the `otpauth://` link opens the app on this phone)
 * and the key to type or copy, then its first code; the backup codes to copy (marked sensitive)
 * and keep; new backup codes, and turning it off. A change the server wants a fresh sign-in for
 * asks "Confirm it's you" first ([ReauthBody]).
 */
// @feature:account.two-step
// @feature:account.reauth
@Composable
fun TwoStepRow(state: TwoStepState, on: TwoStepActions) {
    val c = LocalColors.current
    val shown by rememberUpdatedState(on.shown)
    LaunchedEffect(Unit) { shown() }
    val info = state.info
    SettingRow(
        stringResource(R.string.two_step),
        if (info?.on == true && info.since != null) {
            pluralStringResource(R.plurals.two_step_on_desc, info.backupCodes, sinceDate(info.since), info.backupCodes)
        } else {
            stringResource(R.string.two_step_desc)
        },
        "two-step",
        action = when {
            info?.on == true -> stringResource(R.string.two_step_manage) to on.manage
            info != null -> stringResource(R.string.two_step_set_up) to on.setUp
            else -> null
        },
    ) {
        when {
            info?.on == true -> Row(
                Modifier.testTag("two-step-state"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Ico(LucidePaths.ShieldCheck, c.success, 14.dp)
                Txt("${stringResource(R.string.two_step_method)} · ${stringResource(R.string.two_step_on_badge)}", Type.meta, c.success, maxLines = atLarge())
            }
            info != null ->
                Txt("${stringResource(R.string.two_step_method)} · ${stringResource(R.string.two_step_off)}", Type.meta, c.mutedForeground, Modifier.testTag("two-step-state"), maxLines = atLarge())
            state.loadFailed -> Txt(stringResource(R.string.settings_offline), Type.meta, c.destructive, maxLines = 3)
            else -> Txt(stringResource(R.string.loading), Type.meta, c.mutedForeground)
        }
        if (state.sheet == null && state.error != null) {
            Txt(twoStepMessage(state.error), Type.meta, c.destructive, Modifier.announced().testTag("two-step-error"), maxLines = 3)
        }
    }

    val sheet = state.sheet
    // The secret and the codes are kept out of screenshots and the recents: only their own buttons close them.
    val secret = sheet == TwoStepSheet.Setup || sheet == TwoStepSheet.Codes
    // While a change is on the core the sheet stays: its end decides what shows next.
    EnsydoSheet(visible = sheet != null, onDismiss = on.close, dismissible = !secret && !state.busy) {
        SheetForm(step = sheet) {
            when (sheet) {
                TwoStepSheet.Reauth -> ReauthBody(state, on)
                TwoStepSheet.Setup -> state.setup?.let { SetupBody(it, state, on) }
                TwoStepSheet.Codes -> state.codes?.let { CodesBody(it, on.close) }
                TwoStepSheet.Manage -> ManageBody(state, on)
                TwoStepSheet.ConfirmOff -> ConfirmOffBody(state, on)
                null -> Unit
            }
        }
    }
}

/** "3 Dec 2026" in the locale's order (the web's `toLocaleDateString` with a short month), in this device's zone. */
@Composable
private fun sinceDate(ms: Long): String {
    val locale = LocalConfiguration.current.locales[0]
    val format = remember(locale) {
        DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, "dMMMyyyy"), locale)
    }
    return Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(format)
}

/** A failure's code in the web's words (TwoStepSettings and ReauthDialog). */
@Composable
private fun twoStepMessage(code: String): String = stringResource(
    when (code) {
        "invalid_credentials" -> R.string.reauth_wrong_password
        "wrong_code" -> R.string.two_step_wrong_code
        "too_many_attempts" -> R.string.login_too_many
        "reauth_cancelled" -> R.string.reauth_cancelled
        "reauth_passkey_failed" -> R.string.reauth_passkey_failed
        else -> R.string.settings_offline
    },
)

/**
 * "Confirm it's you" (the web's ReauthDialog): the password, which the core checks, and a
 * passkey's button when [TwoStepActions.passkey] has one.
 */
// @feature:account.reauth
@Composable
internal fun ColumnScope.ReauthBody(state: TwoStepState, on: TwoStepActions) {
    val c = LocalColors.current
    // In memory only: never in the saved state a rotation or process death writes.
    var password by remember { mutableStateOf("") }
    val busy = state.busy
    SheetTitle(stringResource(R.string.reauth_title))
    Txt(stringResource(R.string.reauth_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
    SheetField(
        stringResource(R.string.login_password),
        password,
        { password = it },
        "reauth-password",
        ContentType.Password,
        KeyboardType.Password,
        ImeAction.Done,
        secret = true,
        onDone = { on.reauth(password) },
    )
    state.error?.let { FormError(twoStepMessage(it), "reauth-error") }
    PrimaryButton(stringResource(R.string.reauth_confirm), "reauth-confirm", enabled = !busy && password.isNotEmpty()) { on.reauth(password) }
    on.passkey?.invoke(this, busy)
    Cancel(busy, "reauth-cancel", on.close)
}

/**
 * The key in a box. Not selectable: the system's Copy would put it on the clipboard without the
 * sensitive mark; the Copy below it marks it.
 */
@Composable
private fun KeyBox(text: String, tag: String) {
    val c = LocalColors.current
    Txt(
        text,
        Type.input.copy(fontFamily = FontFamily.Monospace),
        c.foreground,
        Modifier
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .fillMaxWidth()
            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
            .padding(horizontal = 12.dp, vertical = 12.dp)
            .testTag(tag),
        align = TextAlign.Center,
        maxLines = Int.MAX_VALUE,
    )
}

/** Copies [text] marked sensitive, so the keyboard's clipboard and the system's preview hide it. */
private suspend fun copySensitive(clipboard: Clipboard, text: String) {
    val clip = ClipData.newPlainText("", text).apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
        }
    }
    clipboard.setClipEntry(ClipEntry(clip))
}

/** Opens the authenticator app with the `otpauth://` [uri]; without one, nothing happens (the key is there to type). */
private fun openAuthenticator(context: Context, uri: String) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
        // No authenticator app takes the link.
    }
}

/**
 * Setting up (the web's setup step): on a phone the authenticator app is on this device, so
 * "Open in authenticator app" hands it the secret (the web's QR code is for another device's
 * camera); else the key to type or copy. Then the code it shows turns it on.
 */
// @feature:account.two-step
@Composable
internal fun ColumnScope.SetupBody(setup: TwoStepEnd.Setup, state: TwoStepState, on: TwoStepActions) {
    val c = LocalColors.current
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf("") }
    // A wrong code is typed again.
    LaunchedEffect(state.error) { if (state.error != null) code = "" }
    val busy = state.busy
    SheetTitle(stringResource(R.string.two_step))
    PrimaryButton(stringResource(R.string.two_step_open_app), "two-step-open-app") { openAuthenticator(context, setup.uri) }
    Txt(stringResource(R.string.two_step_or_type), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = atLarge())
    KeyBox(setup.grouped, "two-step-key")
    TextAction(
        stringResource(if (copied) R.string.two_step_copied else R.string.two_step_copy),
        "two-step-copy-key",
        Modifier.align(Alignment.CenterHorizontally),
        color = c.primaryText,
    ) {
        scope.launch {
            copySensitive(clipboard, setup.secret)
            copied = true
        }
    }
    SheetField(
        stringResource(R.string.two_step_first_code),
        code,
        { v -> code = v.filter(Char::isDigit).take(6) },
        "two-step-code",
        ContentType.SmsOtpCode,
        KeyboardType.NumberPassword,
        ImeAction.Done,
        onDone = { if (code.length == 6) on.confirm(code) },
    )
    state.error?.let { FormError(twoStepMessage(it), "two-step-setup-error") }
    PrimaryButton(stringResource(R.string.two_step_turn_on), "two-step-turn-on", enabled = !busy && code.length == 6) { on.confirm(code) }
    Cancel(busy, "two-step-setup-cancel", on.close)
}

/**
 * The backup codes, shown once (the web's codes step): to copy, marked sensitive, and "I've kept
 * them", which closes the sheet.
 */
// @feature:account.two-step
@Composable
internal fun ColumnScope.CodesBody(codes: TwoStepEnd.Codes, onDone: () -> Unit) {
    val c = LocalColors.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    Row(
        Modifier.align(Alignment.CenterHorizontally).padding(start = 16.dp, end = 16.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Ico(LucidePaths.ShieldCheck, c.success, 18.dp)
        Txt(stringResource(R.string.two_step_codes_title), Type.sheetTitle, c.foreground, Modifier.semantics { heading() }, maxLines = Int.MAX_VALUE)
    }
    Txt(stringResource(R.string.two_step_codes_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 6)
    // Two to a line, as the web's grid; one with the largest letters, else a code is cut.
    val across = if (largestLetters()) 1 else 2
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("two-step-codes")) {
        codes.codes.chunked(across).forEach { pair ->
            Row(Modifier.fillMaxWidth()) {
                pair.forEach { code ->
                    Txt(code, Type.input.copy(fontFamily = FontFamily.Monospace), c.foreground, Modifier.weight(1f).padding(vertical = 2.dp), align = TextAlign.Center)
                }
                if (pair.size < across) Txt("", Type.input, c.foreground, Modifier.weight(1f))
            }
        }
    }
    QuietAction(
        stringResource(if (copied) R.string.two_step_copied else R.string.two_step_copy_codes),
        "two-step-copy-codes",
        modifier = Modifier.align(Alignment.CenterHorizontally).padding(4.dp),
    ) {
        scope.launch {
            copySensitive(clipboard, codes.codes.joinToString("\n"))
            copied = true
        }
    }
    PrimaryButton(stringResource(R.string.two_step_codes_kept), "two-step-codes-done", onClick = onDone)
    Spacer(Modifier.height(8.dp))
}

/** Manage (the web's manage step): new backup codes, or turn it off. */
// @feature:account.two-step
@Composable
internal fun ColumnScope.ManageBody(state: TwoStepState, on: TwoStepActions) {
    val busy = state.busy
    SheetTitle(stringResource(R.string.two_step))
    PrimaryButton(stringResource(R.string.two_step_new_codes), "two-step-new-codes", enabled = !busy, onClick = on.newCodes)
    QuietAction(
        stringResource(R.string.two_step_turn_off),
        "two-step-turn-off",
        enabled = !busy,
        destructive = true,
        modifier = Modifier.align(Alignment.CenterHorizontally).padding(4.dp),
        onClick = on.askTurnOff,
    )
    state.error?.let { FormError(twoStepMessage(it), "two-step-manage-error") }
    Cancel(busy, "two-step-manage-cancel", on.close)
}

/** "Turn two-factor authentication off?" */
// @feature:account.two-step
@Composable
internal fun ColumnScope.ConfirmOffBody(state: TwoStepState, on: TwoStepActions) {
    val c = LocalColors.current
    val busy = state.busy
    SheetTitle(stringResource(R.string.two_step))
    Txt(stringResource(R.string.two_step_off_confirm), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
    state.error?.let { FormError(twoStepMessage(it), "two-step-off-error") }
    PrimaryButton(stringResource(R.string.two_step_turn_off), "two-step-off-confirm", enabled = !busy, destructive = true, onClick = on.turnOff)
    Cancel(busy, "two-step-off-cancel", on.close)
}
