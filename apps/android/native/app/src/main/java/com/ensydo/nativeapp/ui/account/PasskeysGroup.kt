package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.timeAgo

/** What the group's taps do ([PasskeyFlows]' calls). */
@Immutable
class PasskeysActions(
    val shown: () -> Unit = {},
    val add: () -> Unit = {},
    val enableUnlock: (PasskeyRow) -> Unit = {},
    val askRemove: (PasskeyRow) -> Unit = {},
    val remove: () -> Unit = {},
    val cancelRemove: () -> Unit = {},
    val reauthPassword: (password: String) -> Unit = {},
    val reauthPasskey: () -> Unit = {},
    val closeReauth: () -> Unit = {},
)

/** The [PasskeyFlows]' taps, for [PasskeysGroup]; "Confirm it's you"'s password goes with the account's [email]. */
fun PasskeyFlows.actions(email: String) = PasskeysActions(
    shown = ::shown,
    add = ::add,
    enableUnlock = ::enableUnlock,
    askRemove = ::askRemove,
    remove = ::remove,
    cancelRemove = ::cancelRemove,
    reauthPassword = { reauthPassword(email, it) },
    reauthPasskey = ::reauthPasskey,
    closeReauth = ::closeReauth,
)

/**
 * Settings › Account › Passkeys (the web's PasskeyList on its Passkeys page): each passkey with
 * where it lives, whether it unlocks too ("Unlock with it too" when not), when it was added and
 * last used, and Remove (confirmed in a dialog); then "Add a passkey", which opens the system's
 * passkey sheet (Credential Manager). A change the server wants a fresh sign-in for asks "Confirm
 * it's you" first (the password, or a passkey).
 */
// @feature:account.passkeys
// @feature:account.unlock-passkey
@Composable
fun PasskeysGroup(state: PasskeysState, on: PasskeysActions, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val shown by rememberUpdatedState(on.shown)
    LaunchedEffect(Unit) { shown() }
    val rows = state.rows
    val busy = state.busy != null
    Column(modifier.testTag("passkeys-section")) {
        Group(stringResource(R.string.settings_passkeys)) {
            when {
                rows == null && state.loadFailed ->
                    Txt(stringResource(R.string.passkeys_load_failed), Type.meta, c.destructive, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).announced().testTag("passkeys-load-failed"), maxLines = 3)
                rows == null ->
                    Txt(stringResource(R.string.loading), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("passkeys-loading"))
                rows.isEmpty() ->
                    Txt(stringResource(R.string.passkeys_none), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("passkeys-none"))
                // No rules between them: each row's own room sets them apart.
                else -> rows.forEach { row -> PasskeyItem(row, enabled = !busy, on) }
            }
            QuietAction(
                stringResource(if (state.busy == PasskeyAction.Add) R.string.passkeys_adding else R.string.passkeys_add),
                "passkeys-add",
                enabled = !busy,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                onClick = on.add,
            )
        }
        // What a passkey does, whole (the group's note is one line).
        Txt(stringResource(R.string.settings_passkeys_desc_password), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 24.dp, vertical = 6.dp), maxLines = 5)
        state.notice?.let { notice ->
            Txt(
                stringResource(
                    when (notice) {
                        PasskeyNotice.Added -> R.string.passkeys_added
                        PasskeyNotice.AddedSignInOnly -> R.string.passkeys_added_signin_password
                        PasskeyNotice.NoPrf -> R.string.passkeys_no_prf
                    },
                ),
                Type.meta,
                c.mutedForeground,
                Modifier.padding(horizontal = 24.dp, vertical = 6.dp).announced().testTag("passkeys-notice"),
                maxLines = 4,
            )
        }
        if (!state.reauth) {
            state.error?.let { Txt(passkeyMessage(it), Type.meta, c.destructive, Modifier.padding(horizontal = 24.dp, vertical = 6.dp).announced().testTag("passkeys-error"), maxLines = 3) }
        }
    }
    state.removing?.let { RemoveDialog(it, on) }
    EnsydoSheet(visible = state.reauth, onDismiss = on.closeReauth) {
        SheetForm {
            ReauthBody(
                TwoStepState(busy = busy, error = state.error),
                TwoStepActions(reauth = on.reauthPassword, close = on.closeReauth, passkey = { checking -> ReauthPasskeyButton(checking, on.reauthPasskey) }),
            )
        }
    }
}

/** One passkey: where it lives, whether it unlocks, its times, and its actions. */
@Composable
private fun PasskeyItem(row: PasskeyRow, enabled: Boolean, on: PasskeysActions) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("passkey").padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Txt(row.provider ?: stringResource(R.string.passkeys_generic), Type.rowMedium, c.foreground, Modifier.testTag("passkey-name"), maxLines = atLarge())
        Txt(
            stringResource(if (row.unlocks) R.string.passkeys_unlocks else R.string.passkeys_signs_in),
            Type.meta,
            if (row.unlocks) c.success else c.mutedForeground,
            Modifier.testTag("passkey-unlocks"),
            maxLines = atLarge(),
        )
        Txt(
            if (row.used) {
                stringResource(R.string.passkeys_times, timeAgo(row.created), timeAgo(row.usedAgo))
            } else {
                stringResource(R.string.passkeys_times_unused, timeAgo(row.created))
            },
            Type.xs,
            c.mutedForeground,
            maxLines = atLarge(4, 2),
        )
        FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!row.unlocks) {
                QuietAction(stringResource(R.string.passkeys_enable_unlock), "passkey-enable-unlock", enabled = enabled) { on.enableUnlock(row) }
            }
            QuietAction(stringResource(R.string.passkeys_remove), "passkey-remove", enabled = enabled, destructive = true) { on.askRemove(row) }
        }
    }
}

/** "Confirm it's you" with a passkey (the web's ReauthDialog's "Use a passkey"). */
// @feature:account.reauth
@Composable
internal fun ColumnScope.ReauthPasskeyButton(busy: Boolean, onClick: () -> Unit) {
    QuietAction(
        stringResource(R.string.reauth_passkey),
        "reauth-passkey",
        enabled = !busy,
        modifier = Modifier.align(Alignment.CenterHorizontally).padding(vertical = 4.dp),
        onClick = onClick,
    )
}

/** "Remove this passkey?": the web's confirmation, in a Material dialog. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun RemoveDialog(row: PasskeyRow, on: PasskeysActions) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = on.cancelRemove,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("passkey-remove-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.passkeys_remove_title)) },
        text = {
            Text(row.provider?.let { stringResource(R.string.passkeys_remove_desc, it) } ?: stringResource(R.string.passkeys_remove_desc_generic))
        },
        dismissButton = {
            TextButton(onClick = on.cancelRemove, modifier = Modifier.testTag("passkey-remove-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = on.remove, modifier = Modifier.testTag("passkey-remove-yes")) {
                Text(stringResource(R.string.passkeys_remove), color = c.destructive)
            }
        },
    )
}

/** A passkey flow's failure code in the web's words (PasskeyList's `failed`, ReauthDialog's). */
@Composable
internal fun passkeyMessage(code: String): String = stringResource(
    when (code) {
        "exists" -> R.string.passkeys_exists
        "none" -> R.string.passkeys_none_here
        "unknown_passkey" -> R.string.passkeys_unknown
        "too_many_attempts" -> R.string.passkeys_too_many
        "invalid_credentials" -> R.string.reauth_wrong_password
        "reauth_cancelled" -> R.string.reauth_cancelled
        "reauth_passkey_failed" -> R.string.reauth_passkey_failed
        "unreachable" -> R.string.settings_offline
        else -> R.string.passkeys_failed
    },
)
