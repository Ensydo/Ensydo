package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoverAsk
import com.ensydo.nativeapp.UiState

/** The recovery key step's failure in the web's words (PassphraseScreen's), or null for the sign-in's. */
@Composable
private fun recoverMessage(code: String): String? = when (code) {
    "wrong_recovery_key" -> stringResource(R.string.pass_wrong_recovery_key)
    "malformed_recovery_key" -> stringResource(R.string.reset_key_format)
    "keys_changed" -> stringResource(R.string.keys_changed)
    else -> null
}

/**
 * The password signed in but doesn't open the data (the web's PassphraseScreen in `recover` mode
 * after a login): why, the recovery key, and "Unlock and save", after which the password unlocks.
 * Back puts the sign-in aside. The key is typed here, so its sheet is kept out of screenshots (App.kt, `secure`).
 */
// @feature:account.unlock-recovery-key
@Composable
internal fun ColumnScope.RecoveryUnlockBody(
    state: UiState,
    ask: RecoverAsk,
    onUnlock: (String) -> Unit,
    onBack: () -> Unit,
    onOtherDevice: () -> Unit = {},
) {
    val c = LocalColors.current
    var key by remember { mutableStateOf("") }
    val busy = state.signingIn
    SheetTitle(stringResource(R.string.pass_title_recover))
    Txt(
        stringResource(if (ask.passphrase) R.string.pass_passphrase_gone else R.string.pass_password_reset),
        Type.bodyMedium,
        c.foreground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("recover-note"),
        maxLines = 3,
    )
    Txt(
        stringResource(R.string.pass_desc_recover_after_reset),
        Type.body,
        c.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        maxLines = 4,
    )
    SheetField(
        stringResource(R.string.recovery_key),
        key,
        { key = it },
        "recover-key",
        keyboard = KeyboardType.Password,
        ime = ImeAction.Done,
        onDone = { if (!busy && key.isNotBlank()) onUnlock(key) },
    )
    state.signInError?.let { code ->
        val m = recoverMessage(code)
        if (m == null) {
            SignInError(code)
        } else {
            Txt(m, Type.xs, c.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("signin-error"), maxLines = 3)
        }
    }
    PrimaryButton(
        stringResource(if (busy) R.string.pass_unlocking else R.string.pass_unlock_save),
        "recover-submit",
        enabled = !busy && key.isNotBlank(),
    ) { onUnlock(key) }
    // @feature:account.unlock-other-device
    Txt(
        stringResource(R.string.link_unlock),
        Type.row,
        // A second way, not the step's action: no colour of its own (colour used sparingly).
        c.foreground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(enabled = !busy, onClick = onOtherDevice).testTag("unlock-device"),
    )
    Txt(
        stringResource(R.string.action_back),
        Type.row,
        c.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(enabled = !busy, onClick = onBack).testTag("recover-back"),
    )
    Spacer(Modifier.height(8.dp))
}
