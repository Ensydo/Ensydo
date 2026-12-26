package com.ensydo.nativeapp.screens.onboarding

import android.text.format.DateUtils
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.LostData
import com.ensydo.nativeapp.ui.ActionRow
import com.ensydo.nativeapp.ui.DialogText
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.keyFocus

/** What the page of the tasks that don't open asks for. */
class LostActions(
    val onLogin: () -> Unit = {},
    val onOpen: (Int, String) -> Unit = { _, _ -> },
    val onDelete: (Int) -> Unit = {},
    val onWithout: () -> Unit = {},
    val onTryAgain: () -> Unit = {},
)

/**
 * In the start screen's place, in the look of the old app's move (`MoveInScreen`): the tasks whose key this
 * phone has lost ([Aside]), and for each what opens it again. After a way back that failed ([LostData.failed])
 * only another try, or going on without.
 */
// @feature:app.lost-key
@Composable
fun LostScreen(data: LostData, on: LostActions) {
    val c = LocalColors.current
    val title = stringResource(if (data.failed) R.string.lost_failed_title else if (data.kept) R.string.lost_kept_title else R.string.lost_title)
    BackHandler(enabled = !data.failed) { on.onWithout() }
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .safeDrawingPadding()
            .imePadding()
            .semantics { paneTitle = title }
            .keyFocus()
            .testTag("lost"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Txt(title, Type.title, c.foreground, Modifier.fillMaxWidth().semantics { heading() }.testTag("lost-title"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Txt(stringResource(if (data.failed) R.string.lost_failed_text else if (data.kept) R.string.lost_kept_text else R.string.lost_text), Type.body, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
            if (data.failed) {
                Spacer(Modifier.height(48.dp))
                OutlinedButton(on.onTryAgain, Modifier.testTag("lost-retry"), enabled = !data.busy) { Text(stringResource(R.string.action_try_again)) }
                if (data.problem != null) Problem(data.problem.kind)
            } else {
                for (lost in data.stores) key(lost.n) {
                    Spacer(Modifier.height(40.dp))
                    Store(lost, data.stores, data.problem?.takeIf { it.n == lost.n }?.kind, !data.busy, on)
                }
                Spacer(Modifier.height(32.dp))
            }
            Spacer(Modifier.height(8.dp))
            TextButton(on.onWithout, Modifier.testTag("lost-without"), enabled = !data.busy) { Text(stringResource(R.string.lost_without), color = c.mutedForeground) }
        }
    }
}

@Composable
private fun Store(lost: Aside.Lost, among: List<Aside.Lost>, problem: LostData.Kind?, enabled: Boolean, on: LostActions) {
    val c = LocalColors.current
    val owner = lost.owner
    Txt(whose(lost), Type.row, c.foreground, Modifier.fillMaxWidth().semantics { heading() }.testTag("lost-whose-${lost.n}"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Txt(lastUsed(lost), Type.xs, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(8.dp))
    Txt(stringResource(how(lost)), Type.body, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(16.dp))
    when {
        lost.kept && owner?.local == true -> OutlinedButton({ on.onOpen(lost.n, "") }, Modifier.named(R.string.lost_open, lost, among).testTag("lost-open-${lost.n}"), enabled = enabled) { Text(stringResource(R.string.lost_open)) }
        owner?.local == true && owner.opens -> RecoveryKeyField(lost, among, problem == LostData.Kind.Wrong, enabled, on)
        owner?.local != true -> OutlinedButton(on.onLogin, Modifier.named(R.string.action_login, lost, among).testTag("lost-login-${lost.n}"), enabled = enabled) { Text(stringResource(R.string.action_login)) }
    }
    if (problem != null) Problem(problem)
    Deleting(lost, on.onDelete) { ask ->
        TextButton(ask, Modifier.named(R.string.lost_delete, lost, among).testTag("lost-delete-${lost.n}"), enabled = enabled) { Text(stringResource(R.string.lost_delete), color = c.destructive) }
    }
}

@Composable
private fun RecoveryKeyField(lost: Aside.Lost, among: List<Aside.Lost>, wrong: Boolean, enabled: Boolean, on: LostActions) {
    val n = lost.n
    Secret()
    // Not kept in the activity's saved state: that goes to the disk.
    var typed by remember { mutableStateOf("") }
    val open = {
        val key = typed
        if (enabled && key.isNotBlank()) {
            typed = ""
            on.onOpen(n, key)
        }
    }
    SheetField(
        stringResource(R.string.recovery_key),
        typed,
        { typed = it },
        "lost-key-$n",
        keyboard = KeyboardType.Password,
        ime = ImeAction.Done,
        secret = true,
        onDone = open,
        inset = 0.dp,
        autoCorrect = false,
        error = if (wrong) stringResource(R.string.pass_wrong_recovery_key) else null,
    )
    Spacer(Modifier.height(8.dp))
    OutlinedButton(open, Modifier.named(R.string.move_in_unlock, lost, among).testTag("lost-open-$n"), enabled = enabled && typed.isNotBlank()) { Text(stringResource(R.string.move_in_unlock)) }
}

/** A recovery key is typed here: kept out of screenshots and the recent apps while it shows. */
@Composable
private fun Secret() {
    val window = LocalActivity.current?.window ?: return
    DisposableEffect(window) {
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
}

@Composable
private fun Problem(kind: LostData.Kind) = Txt(
    stringResource(
        when (kind) {
            LostData.Kind.Wrong -> R.string.pass_wrong_recovery_key
            LostData.Kind.Closed -> R.string.lost_closed
            LostData.Kind.Occupied -> R.string.lost_occupied
            LostData.Kind.Failed -> R.string.lost_not_now
        },
    ),
    Type.xs,
    LocalColors.current.destructive,
    Modifier.fillMaxWidth().padding(vertical = 4.dp).announced().testTag("lost-problem"),
    maxLines = Int.MAX_VALUE,
    align = TextAlign.Center,
)

/** TalkBack names [action]'s button with whose tasks it's for, and when they were last used if others [among] them are called the same. */
@Composable
private fun Modifier.named(action: Int, lost: Aside.Lost, among: List<Aside.Lost>): Modifier {
    val whose = whose(lost)
    val alike = among.count { whose(it) == whose } > 1
    val name = listOfNotNull(stringResource(action), whose, if (alike) lastUsed(lost) else null).joinToString()
    return semantics { contentDescription = name }
}

@Composable
private fun whose(lost: Aside.Lost): String = when {
    lost.owner == null -> stringResource(R.string.lost_whose_unknown)
    lost.owner.local -> stringResource(R.string.lost_whose_local)
    // Somebody else may be reading this: nothing of whose it is.
    lost.kept -> stringResource(R.string.lost_whose_kept)
    else -> stringResource(R.string.lost_whose_account, lost.owner.server.substringAfter("://").trimEnd('/'))
}

@Composable
private fun lastUsed(lost: Aside.Lost): String =
    stringResource(R.string.lost_last_used, DateUtils.formatDateTime(LocalContext.current, lost.at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_YEAR))

private fun how(lost: Aside.Lost): Int = when {
    lost.owner == null -> R.string.lost_how_unknown
    lost.kept -> if (lost.owner.local) R.string.lost_how_kept_local else R.string.lost_how_kept_account
    lost.owner.local -> if (lost.owner.opens) R.string.lost_how_local else R.string.lost_how_never
    else -> if (lost.owner.opens) R.string.lost_how_account else R.string.lost_how_synced
}

/** [button] asks once more, naming whose it is: nothing brings it back. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun Deleting(lost: Aside.Lost, onDelete: (Int) -> Unit, button: @Composable (() -> Unit) -> Unit) {
    val c = LocalColors.current
    var asking by remember { mutableStateOf(false) }
    button { asking = true }
    if (!asking) return
    AlertDialog(
        onDismissRequest = { asking = false },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("lost-delete-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.lost_delete_title)) },
        text = { DialogText(listOfNotNull(whose(lost), lastUsed(lost), if (lost.kept) stringResource(R.string.lost_delete_kept) else null, stringResource(R.string.lost_delete_text)).joinToString("\n")) },
        dismissButton = {
            TextButton({ asking = false }, Modifier.testTag("lost-delete-cancel")) { Text(stringResource(R.string.action_cancel), color = c.foreground) }
        },
        confirmButton = {
            TextButton(
                {
                    asking = false
                    onDelete(lost.n)
                },
                Modifier.testTag("lost-delete-confirm"),
            ) { Text(stringResource(R.string.action_delete), color = c.destructive) }
        },
    )
}

/** Settings › Your data while there are such tasks: whose they are, where they're opened, and Delete. */
// @feature:app.lost-key
@Composable
fun LostGroup(data: LostData, onDelete: (Int) -> Unit) {
    if (data.stores.isEmpty()) return
    val c = LocalColors.current
    Group(stringResource(if (data.kept) R.string.lost_kept_title else R.string.lost_group), modifier = Modifier.padding(bottom = 24.dp).testTag("settings-lost"), note = stringResource(if (data.kept) R.string.lost_kept_note else R.string.lost_group_note)) {
        for (lost in data.stores) key(lost.n) {
            ActionRow(label = {
                Column {
                    Txt(whose(lost), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                    Txt(lastUsed(lost), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
                    if (data.problem?.n == lost.n) Problem(data.problem.kind)
                }
            }) {
                Deleting(lost, onDelete) { ask -> QuietAction(stringResource(R.string.action_delete), "settings-lost-delete-${lost.n}", modifier = Modifier.named(R.string.action_delete, lost, data.stores), enabled = !data.busy, destructive = true, onClick = ask) }
            }
        }
    }
}

/** How a way back after a log-in ended, said over the app. */
// @feature:app.lost-key
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun LostSaid(said: Aside.Said?, onHeard: () -> Unit) {
    if (said != Aside.Said.Closed && said != Aside.Said.OldToo) return
    val c = LocalColors.current
    val closed = said == Aside.Said.Closed
    AlertDialog(
        onDismissRequest = onHeard,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("lost-said"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(if (closed) R.string.lost_said_closed_title else R.string.lost_said_old_title)) },
        text = { DialogText(stringResource(if (closed) R.string.lost_said_closed_text else R.string.lost_said_old_text)) },
        confirmButton = {
            TextButton(onHeard, Modifier.testTag("lost-said-ok")) { Text(stringResource(R.string.action_continue), color = c.foreground) }
        },
    )
}

/**
 * A log-in, a sign-up or Get started met another account's tasks, still on this phone ([shown]): they may go
 * aside, whole and sealed, until that account logs in here ([Aside.setAside]). Nothing says whose they are.
 */
// @feature:app.lost-key
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun SetAsideDialog(shown: Boolean, onSetAside: () -> Unit) {
    var open by remember(shown) { mutableStateOf(shown) }
    if (!open) return
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = { open = false },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("set-aside"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.set_aside_title)) },
        text = { DialogText(stringResource(R.string.set_aside_text)) },
        dismissButton = {
            TextButton({ open = false }, Modifier.testTag("set-aside-cancel")) { Text(stringResource(R.string.action_cancel), color = c.foreground) }
        },
        confirmButton = {
            TextButton(
                {
                    open = false
                    onSetAside()
                },
                Modifier.testTag("set-aside-confirm"),
            ) { Text(stringResource(R.string.set_aside_go), color = c.foreground) }
        },
    )
}
