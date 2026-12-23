package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.ui.account.AccountSettingsState

/**
 * Confirming the account's email inside a Share sheet (ShareDialog.svelte's `confirmFirst` with
 * ConfirmEmail): the [account]'s state of it (the app's, as Settings › Account shows it), the
 * [email] the code goes to, and the app's flows: [onShown] asks whether it's confirmed when the
 * sheet opens, [onSend] mails a code, [onConfirm] confirms with one.
 */
@Immutable
class ShareConfirm(
    val account: AccountSettingsState,
    val email: String,
    val onShown: () -> Unit,
    val onSend: () -> Unit,
    val onConfirm: (String) -> Unit,
) {
    /** Known to be unconfirmed (the web's `unconfirmed(app.me)`). */
    val unconfirmed: Boolean get() = account.emailVerified == false && !account.emailConfirmed

    /** Confirmed here or known to be. */
    val confirmed: Boolean get() = account.emailConfirmed || account.emailVerified == true
}

/** The Share sheets' [ShareConfirm] over the app's [vm] in its [state], made anew only when what it holds changed. */
@Composable
fun rememberShareConfirm(vm: AppViewModel, state: UiState): ShareConfirm {
    val account = state.accountSettings
    val email = state.session?.email.orEmpty()
    return remember(vm, account, email) { ShareConfirm(account, email, vm::shareShown, vm::sendEmailCode, vm::confirmEmail) }
}
