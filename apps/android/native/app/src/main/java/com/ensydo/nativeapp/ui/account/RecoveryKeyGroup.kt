package com.ensydo.nativeapp.ui.account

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
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.ActionRow
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.largestLetters
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.EnsydoTokens

/**
 * Settings' new recovery key (KeySettings.svelte), as the core answered: asking for the password,
 * then the key to keep, then the key typed in again. One snapshot in [AccountSettingsState].
 */
@Immutable
data class NewRecoveryKeyState(
    /** The core is checking the password, or saving the key. */
    val busy: Boolean = false,
    /** Why the last step failed (the core's code). */
    val error: String? = null,
    /** The new key, shown until it's saved or the form closes; never kept elsewhere. */
    val key: RecoveryKey? = null,
    /** Just saved: said under the group. */
    val saved: Boolean = false,
)

/** What the recovery key's forms send: a new key for the password, saving it typed again, closing. */
class RecoveryKeyActionsVm(
    val onNew: (current: String) -> Unit,
    val onSave: (typed: String) -> Unit,
    val onClose: () -> Unit,
)

/** A failure of the new key's steps in the web's words (KeySettings' `failure`, RecoveryKeyForm's). */
@Composable
private fun newKeyMessage(code: String): String = stringResource(
    when (code) {
        // Android asks for the password only (the server checks it): the web's reauth words.
        "invalid_credentials", "wrong_password" -> R.string.reauth_wrong_password
        "too_many_attempts" -> R.string.login_too_many
        "not_same" -> R.string.rk_not_same
        "keys_changed", "no_new_key" -> R.string.keys_changed
        "reauth_required" -> R.string.reauth_cancelled
        "unreachable" -> R.string.rk_save_failed
        else -> R.string.login_failed
    },
)

/**
 * The group "If you have nothing else" (KeySettings.svelte): the recovery key's row and its New key,
 * which opens the new key's form in a sheet ([NewRecoveryKeyBody]); a saved one is said below.
 */
// @feature:backup.recovery-key-new
@Composable
fun RecoveryKeyGroup(state: NewRecoveryKeyState, email: String, actions: RecoveryKeyActionsVm, modifier: Modifier = Modifier, unsaved: Boolean = false) {
    val c = LocalColors.current
    var open by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.saved) { if (state.saved) open = false }
    Column(modifier.testTag("settings-recovery")) {
        Group(stringResource(R.string.settings_backup_ways)) {
            ActionRow(
                vertical = 10.dp,
                modifier = Modifier.testTag("key-recovery"),
                label = {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Txt(stringResource(R.string.recovery_key), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                        Txt(stringResource(if (unsaved) R.string.recovery_unsaved_desc else R.string.settings_recovery_desc_password), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
                    }
                },
            ) {
                QuietAction(stringResource(R.string.keys_new), "key-recovery-new") { open = true }
            }
        }
        if (state.saved) {
            Row(
                Modifier.padding(horizontal = 16.dp, vertical = 6.dp).announced().testTag("key-recovery-saved"),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Ico(LucidePaths.Check, c.success, 14.dp, modifier = Modifier.padding(top = 2.dp))
                Txt(stringResource(R.string.keys_recovery_saved), Type.meta, c.mutedForeground, maxLines = 3)
            }
        }
    }
    // While the key shows, only its own buttons close it, and the window stays out of screenshots.
    EnsydoSheet(
        visible = open,
        dismissible = state.key == null,
        onDismiss = {
            if (!state.busy) {
                open = false
                actions.onClose()
            }
        },
    ) {
        NewRecoveryKeyBody(state, email, actions, unsaved = unsaved) {
            open = false
            actions.onClose()
        }
    }
}

/**
 * The new key's form (KeySettings.svelte, RecoveryKeyForm.svelte): the current password first;
 * then the key with ways to keep it and "I saved it"; then, the key out of sight, typed in again
 * before it replaces the old one. [desc] and [save]: a local profile's words (Settings › Your data's
 * backup, whose key is made without a password), else an account's. [unsaved]: there's no saved key for it to replace.
 */
// @feature:backup.recovery-key-new
// @feature:backup.recovery-key
@Composable
internal fun ColumnScope.NewRecoveryKeyBody(
    state: NewRecoveryKeyState,
    email: String,
    actions: RecoveryKeyActionsVm,
    desc: String? = null,
    save: String? = null,
    unsaved: Boolean = false,
    onCancel: () -> Unit,
) {
    val c = LocalColors.current
    // Secrets stay in memory only: never in the saved state a rotation or process death writes.
    var current by remember { mutableStateOf("") }
    var typed by remember { mutableStateOf("") }
    var confirming by remember(state.key) { mutableStateOf(false) }
    var fileError by remember { mutableStateOf<String?>(null) }
    val key = state.key
    // Each step starts at its top.
    val step = if (key == null) 0 else if (!confirming) 1 else 2
    val title = stringResource(listOf(R.string.recovery_key, R.string.rk_title, R.string.rk_confirm_title)[step])
    val wrong = state.error?.let { newKeyMessage(it) }
    SheetForm(step, title) {
        when {
            key == null -> {
                SheetTitle(title)
                Txt(stringResource(if (unsaved) R.string.reauth_title else R.string.keys_recovery_intro), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
                SheetField(
                    stringResource(R.string.settings_password_current),
                    current,
                    { current = it },
                    "key-current",
                    ContentType.Password,
                    KeyboardType.Password,
                    ImeAction.Done,
                    secret = true,
                    error = wrong,
                )
                wrong?.let { FormLine(it, "key-error") }
                PrimaryButton(
                    stringResource(if (state.busy) R.string.status_saving else R.string.action_continue),
                    "key-continue",
                    enabled = !state.busy && current.isNotEmpty(),
                ) { actions.onNew(current) }
            }
            !confirming -> {
                SheetTitle(title)
                Txt(desc ?: stringResource(R.string.keys_recovery_new_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 6)
                KeyBox(key)
                RecoveryKeyActions(key, email, onError = { fileError = it })
                fileError?.let { FormLine(it, "rk-file-error") }
                PrimaryButton(stringResource(R.string.rk_saved_next), "rk-next") {
                    typed = ""
                    confirming = true
                }
            }
            else -> {
                SheetTitle(title)
                Txt(stringResource(R.string.rk_confirm_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
                SheetField(
                    stringResource(R.string.rk_confirm),
                    typed,
                    { typed = it },
                    "rk-confirm",
                    ContentType.Password,
                    KeyboardType.Password,
                    ImeAction.Done,
                    capitals = KeyboardCapitalization.Characters,
                    error = wrong,
                )
                wrong?.let { FormLine(it, "rk-confirm-error") }
                PrimaryButton(
                    if (state.busy) stringResource(R.string.status_saving) else save ?: stringResource(R.string.keys_recovery_save),
                    "rk-save",
                    enabled = !state.busy && typed.isNotBlank(),
                ) { actions.onSave(typed) }
                TextAction(
                    stringResource(R.string.rk_show_again),
                    "rk-show-again",
                    Modifier.align(Alignment.CenterHorizontally),
                    enabled = !state.busy,
                    color = c.primaryText,
                ) { confirming = false }
            }
        }
        TextAction(
            stringResource(R.string.action_cancel),
            "key-cancel",
            Modifier.align(Alignment.CenterHorizontally),
            enabled = !state.busy,
            onClick = onCancel,
        )
        Spacer(Modifier.height(8.dp))
    }
}

/** The key, selectable, in its groups of four (RecoveryKeyForm's grid: never broken inside a group). */
@Composable
internal fun KeyBox(key: RecoveryKey) {
    val c = LocalColors.current
    // (Two groups to a line with the largest letters.)
    val lines = key.value.split('-').chunked(if (largestLetters()) 2 else 4).joinToString("\n") { it.joinToString("-") }
    SelectionContainer(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        Txt(
            lines,
            Type.input,
            c.foreground,
            Modifier
                .fillMaxWidth()
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.surface))
                .padding(horizontal = 12.dp, vertical = 14.dp)
                .testTag("rk-key"),
            align = TextAlign.Center,
            maxLines = Int.MAX_VALUE,
        )
    }
}

@Composable
internal fun FormLine(text: String, tag: String) {
    Txt(text, Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag(tag), maxLines = 4)
}
