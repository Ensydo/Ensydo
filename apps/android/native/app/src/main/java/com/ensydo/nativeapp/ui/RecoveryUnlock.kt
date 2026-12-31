package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
 * Back puts the sign-in aside. The key is typed here, so the page is kept out of screenshots (SignInPages).
 */
// @feature:account.unlock-recovery-key
@Composable
internal fun RecoveryUnlockBody(
    state: UiState,
    ask: RecoverAsk,
    onUnlock: (String) -> Unit,
    onBack: () -> Unit,
    onOtherDevice: () -> Unit = {},
) {
    var key by remember { mutableStateOf("") }
    val busy = state.signingIn
    AuthPage(
        stringResource(R.string.pass_title_recover),
        "recover-page",
        onBack,
        backTag = "recover-back",
        backEnabled = !busy,
        foot = {
            PagePrimary(stringResource(if (busy) R.string.pass_unlocking else R.string.pass_unlock_save), "recover-submit", enabled = !busy && key.isNotBlank()) { onUnlock(key) }
            // @feature:account.unlock-other-device
            PageSecondary(stringResource(R.string.link_unlock), "unlock-device", enabled = !busy, onClick = onOtherDevice)
        },
    ) {
        Txt(
            stringResource(if (ask.passphrase) R.string.pass_passphrase_gone else R.string.pass_password_reset),
            Type.rowMedium,
            LocalColors.current.foreground,
            Modifier.padding(horizontal = PAGE_INSET, vertical = 2.dp).testTag("recover-note"),
            maxLines = Int.MAX_VALUE,
        )
        PageText(stringResource(R.string.pass_desc_recover_after_reset))
        SheetField(
            stringResource(R.string.recovery_key),
            key,
            { key = it },
            "recover-key",
            keyboard = KeyboardType.Password,
            ime = ImeAction.Done,
            onDone = { if (!busy && key.isNotBlank()) onUnlock(key) },
            inset = PAGE_INSET,
            outlined = true,
        )
        state.signInError?.let { code ->
            val m = recoverMessage(code)
            if (m == null) SignInError(code, inset = PAGE_INSET) else FormError(m, "signin-error", PAGE_INSET)
        }
    }
}
