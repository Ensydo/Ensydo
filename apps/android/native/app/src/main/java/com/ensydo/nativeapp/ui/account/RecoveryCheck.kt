package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.ToastButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.announced

/** The recovery key check (recovery-check-offer.ts, RecoveryCheckDialog.svelte), as the core answered. */
@Immutable
data class RecoveryCheckState(
    /** The core said it's due: the offer shows. */
    val offered: Boolean = false,
    /** Check it: the dialog is open. */
    val dialog: Boolean = false,
    /** The core is checking the key typed. */
    val busy: Boolean = false,
    /** Why the last answer wasn't right: `wrong`, or `failed` (offline, …). */
    val error: String? = null,
    /** It was right: "That's your recovery key" is said once. */
    val ok: Boolean = false,
    /** Not now: "We'll ask again in a week" is said once. */
    val closed: Boolean = false,
)

/** What the check's offer and dialog send. */
class RecoveryCheckActions(
    val onCheck: () -> Unit,
    val onLost: () -> Unit,
    val onLater: () -> Unit,
    val onSubmit: (typed: String) -> Unit,
    val onDone: () -> Unit,
)

/**
 * The recovery key check's offer (the web's `recovery-check` warning, stock Material 3's
 * Snackbar): Check it opens the dialog, I can't find it goes where a new key is made, Not now asks
 * again in a week; then its note. [bottom] above the box's bottom.
 */
// @feature:backup.recovery-key-check
@Composable
fun BoxScope.RecoveryCheckHost(state: RecoveryCheckState, bottom: Dp, actions: RecoveryCheckActions) {
    val host = remember { SnackbarHostState() }
    val note = when {
        state.ok -> stringResource(R.string.rk_check_ok)
        state.closed -> stringResource(R.string.rk_check_offer_closed)
        else -> null
    }
    val done by rememberUpdatedState(actions.onDone)
    LaunchedEffect(note) {
        note ?: return@LaunchedEffect
        host.showSnackbar(note, duration = SnackbarDuration.Short)
        done()
    }
    val place = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = bottom)
    if (state.offered && !state.dialog) {
        Snackbar(place.announced().testTag("recovery-check-offer")) {
            Column(Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.rk_check_offer_title))
                Text(stringResource(R.string.rk_check_offer_text_password))
                FlowRow(Modifier.align(Alignment.End), horizontalArrangement = Arrangement.End) {
                    ToastButton(actions.onLater, Modifier.testTag("recovery-check-later")) { Text(stringResource(R.string.rk_check_offer_later)) }
                    ToastButton(actions.onLost, Modifier.testTag("recovery-check-lost")) { Text(stringResource(R.string.rk_check_offer_lost)) }
                    ToastButton(actions.onCheck, Modifier.testTag("recovery-check-open")) { Text(stringResource(R.string.rk_check_offer_check)) }
                }
            }
        }
    }
    SnackbarHost(host, place.testTag("recovery-check-note"))
    if (state.dialog) RecoveryCheckDialog(state, actions)
}

/**
 * The check (RecoveryCheckDialog.svelte): the key typed or pasted, checked on this device against
 * the recovery slot (the core's `checkRecoveryKey`); nothing changes but the schedule.
 */
// @feature:backup.recovery-key-check
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun RecoveryCheckDialog(state: RecoveryCheckState, actions: RecoveryCheckActions) {
    val c = LocalColors.current
    // The key stays in memory only.
    var typed by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { if (!state.busy) actions.onDone() },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("recovery-check"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.rk_check_title)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(stringResource(R.string.rk_check_desc))
                SheetField(
                    stringResource(R.string.rk_check_label),
                    typed,
                    { typed = it },
                    "recovery-check-input",
                    ContentType.Password,
                    KeyboardType.Password,
                    ImeAction.Done,
                    capitals = KeyboardCapitalization.Characters,
                    inset = 0.dp,
                )
                state.error?.let {
                    Txt(
                        stringResource(if (it == "wrong") R.string.rk_check_wrong else R.string.rk_check_failed),
                        Type.xs,
                        c.destructive,
                        Modifier.announced().testTag("recovery-check-error"),
                        maxLines = 4,
                    )
                }
            }
        },
        dismissButton = {
            TextButton(actions.onDone, enabled = !state.busy, modifier = Modifier.testTag("recovery-check-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(
                { actions.onSubmit(typed) },
                enabled = !state.busy && typed.isNotBlank(),
                modifier = Modifier.testTag("recovery-check-submit"),
            ) { Text(stringResource(R.string.rk_check_submit)) }
        },
    )
}
