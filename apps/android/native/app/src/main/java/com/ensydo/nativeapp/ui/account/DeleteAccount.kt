package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.movein.OnlyInOldCopy
import com.ensydo.nativeapp.movein.onlyInOldCopy
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * Your safety code (the web's ProfilePage, `settings_fingerprint`): the code the core worked out
 * for this account's keys, grouped as the web shows it, and what it's for.
 */
// @feature:account.safety-code
@Composable
internal fun SafetyCodeGroup(code: String?, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Group(stringResource(R.string.settings_fingerprint), modifier = modifier) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Txt(code ?: "…", Type.row.copy(fontFamily = FontFamily.Monospace), c.foreground, Modifier.testTag("my-fingerprint"), maxLines = Int.MAX_VALUE)
            Txt(stringResource(R.string.settings_fingerprint_desc), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
        }
    }
}

/** Settings › Profile's safety code: shown, it asks the core for the code ([onShown]). */
// @feature:account.safety-code
@Composable
fun SafetyCodeSection(code: String?, onShown: () -> Unit) {
    val shown by rememberUpdatedState(onShown)
    LaunchedEffect(Unit) { shown() }
    SafetyCodeGroup(code, Modifier.padding(top = 24.dp))
}

/** Delete account's group (the web's DeleteAccount, closed): what it does, and Delete… in red. */
// @feature:account.delete
@Composable
internal fun DeleteAccountGroup(onStart: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Group(stringResource(R.string.delete_account), modifier = modifier) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).testTag("delete-account").padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Txt(stringResource(R.string.delete_account_desc), Type.meta, c.mutedForeground, Modifier.weight(1f), maxLines = 3)
            QuietAction(stringResource(R.string.local_delete_go), "delete-account-start", destructive = true, onClick = onStart)
        }
    }
}

/**
 * The sheet's content while it shows: the core's Delete account screen for the picks so far (its
 * view model cleared with the sheet, so the core stops asking for the lists' people), drawn by
 * [DeleteAccountBody]. While the core works out a new pick, the last model stays.
 */
// @feature:account.delete
@Composable
fun ColumnScope.DeleteAccountSheet(
    screens: ScreenSource,
    state: AccountSettingsState,
    onDelete: (password: String, lists: List<Handover>) -> Unit,
    onCancel: () -> Unit,
) {
    var picks by remember { mutableStateOf(emptyList<Handover>()) }
    val store = remember(picks) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val vm = viewModel(owner) { DeleteAccountViewModel(screens, picks) }
    val s by vm.state.collectAsState()
    val ready = (s as? ScreenState.Ready)?.model
    var last by remember { mutableStateOf<DeleteAccountModel?>(null) }
    LaunchedEffect(ready) { if (ready != null) last = ready }
    DeleteAccountBody(
        ready ?: last,
        state,
        // The last model only draws until the new pick's comes: its handovers are the old picks.
        current = ready != null,
        onPick = { list, to -> picks = picks.filter { it.list != list } + Handover(list, to) },
        onDelete = onDelete,
        onCancel = onCancel,
    )
}

/**
 * Delete account's form (the web's DeleteAccount, open): what goes, each shared list the user owns
 * with who keeps it (or deleted for everyone), the password, the typed word (the web's DELETE) and
 * the red button. [model] null: the core hasn't worked the lists out yet. [current] false: [model]
 * is the one before the last pick, drawn until the core's comes, and can't be sent.
 */
// @feature:account.delete
@Composable
internal fun ColumnScope.DeleteAccountBody(
    model: DeleteAccountModel?,
    state: AccountSettingsState,
    current: Boolean = true,
    onPick: (list: String, to: String?) -> Unit,
    onDelete: (password: String, lists: List<Handover>) -> Unit,
    onCancel: () -> Unit,
    onlyInOldCopy: OnlyInOldCopy = onlyInOldCopy(),
) {
    val c = LocalColors.current
    // The password stays in memory only: never in the saved state a rotation or process death writes.
    var password by remember { mutableStateOf("") }
    // The web's typed word (DeleteAccount.svelte): the last step before the account is gone.
    var typed by rememberSaveable { mutableStateOf("") }
    var typedWrong by rememberSaveable { mutableStateOf(false) }
    val word = stringResource(R.string.delete_account_word)
    val busy = state.deleteBusy
    SheetTitle(stringResource(R.string.delete_account))
    // Its own scroll: the lists, two fields and the button outgrow a small phone with the keyboard up.
    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
        Txt(stringResource(R.string.delete_account_what), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 8)
        onlyInOldCopy.text?.let { Txt(it, Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("delete-account-old-copy"), maxLines = 8) }
        val lists = model?.lists.orEmpty()
        if (lists.isNotEmpty()) {
            Column(Modifier.padding(vertical = 8.dp)) {
                lists.forEach { l ->
                    HandoverPick(l, enabled = !busy, onPick = { to -> onPick(l.id, to) })
                }
            }
        }
        SheetField(
            stringResource(R.string.settings_password_current),
            password,
            { password = it },
            "delete-account-password",
            ContentType.Password,
            KeyboardType.Password,
            ImeAction.Done,
            secret = true,
        )
        SheetField(
            stringResource(R.string.delete_account_type, word),
            typed,
            { typed = it; typedWrong = false },
            "delete-account-word",
            ime = ImeAction.Done,
            keyboard = KeyboardType.Text,
            capitals = KeyboardCapitalization.Characters,
        )
        val error = when {
            typedWrong -> stringResource(R.string.delete_account_type_wrong, word)
            model?.failed == true -> stringResource(R.string.server_failed)
            else -> state.deleteError?.let { deleteMessage(it) }
        }
        if (error != null) {
            Txt(error, Type.xs, c.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("delete-account-error"), maxLines = 3)
        }
        PrimaryButton(
            stringResource(R.string.delete_account_confirm),
            "delete-account-confirm",
            enabled = !busy && current && model?.ready == true && onlyInOldCopy.known && password.isNotEmpty() && typed.isNotEmpty(),
            destructive = true,
        ) {
            if (typed.trim().uppercase() != word.uppercase()) typedWrong = true
            else onDelete(password, model!!.handovers)
        }
        TextAction(stringResource(R.string.action_cancel), "delete-account-cancel", Modifier.align(Alignment.CenterHorizontally), enabled = !busy, onClick = onCancel)
    }
}

/** A list to hand over: its name, what becomes of it, and the pick, a menu of its members and Delete for everyone. */
@Composable
private fun HandoverPick(row: HandoverRow, enabled: Boolean, onPick: (to: String?) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val label = row.heirs.firstOrNull { it.id == row.to }?.let { stringResource(R.string.delete_account_hand_to, it.name) }
        ?: stringResource(R.string.delete_account_delete_list)
    Row(
        Modifier.fillMaxWidth().testTag("delete-account-list").padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(row.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground, maxLines = atLarge())
            Txt(
                stringResource(if (row.to == null) R.string.delete_account_list_deleted else R.string.delete_account_list_kept),
                Type.meta,
                if (row.to == null) c.destructive else c.mutedForeground,
                maxLines = atLarge(4, 2),
            )
        }
        Box {
            QuietAction(label, "delete-account-pick", enabled = enabled) { open = true }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, shape = RoundedCornerShape(Radii.radiusXl), containerColor = c.popover) {
                row.heirs.forEach { h ->
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.delete_account_hand_to, h.name), maxLines = 1) },
                        onClick = {
                            open = false
                            onPick(h.id)
                        },
                        colors = menuItemColors(),
                        modifier = Modifier.testTag("delete-account-to-${h.id}"),
                    )
                }
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.delete_account_delete_list), maxLines = 1) },
                    onClick = {
                        open = false
                        onPick(null)
                    },
                    colors = menuItemColors(destructive = true),
                    modifier = Modifier.testTag("delete-account-to-none"),
                )
            }
        }
    }
}

/** A delete's failure code in the web's words (DeleteAccount's `messages`). */
@Composable
private fun deleteMessage(code: String): String = stringResource(
    when (code) {
        "invalid_credentials", "wrong_password" -> R.string.settings_password_wrong
        "too_many_attempts" -> R.string.login_too_many
        "last_admin" -> R.string.delete_account_last_admin
        "shared_lists" -> R.string.delete_account_lists_changed
        "unreachable" -> R.string.settings_offline
        else -> R.string.server_failed
    },
)
