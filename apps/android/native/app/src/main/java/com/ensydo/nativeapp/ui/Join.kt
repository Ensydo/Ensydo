package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.Join
import com.ensydo.nativeapp.LinkAsk
import com.ensydo.nativeapp.R

/** The join form's header (the web's LoginScreen in join mode): who invited, to which server. */
// @feature:account.sign-up-invite-only
@Composable
internal fun ColumnScope.JoinHeader(join: Join) {
    SheetTitle(join.from?.let { stringResource(R.string.join_title, it) } ?: stringResource(R.string.join_title_anon))
    Txt(
        stringResource(R.string.join_sub, join.host),
        Type.body,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("join-sub"),
        maxLines = 2,
    )
}

/**
 * The invitation was used, expired or withdrawn (the web's expired join screen): go on without an
 * account ([onStart]), or log in to an account there is ([onLogin]). [onKeepThisDevice]: opened
 * over a local profile whose tasks wait for it, which comes back with it.
 */
// @feature:account.sign-up-invite-only
@Composable
internal fun ColumnScope.JoinExpiredBody(onStart: () -> Unit, onLogin: () -> Unit, onKeepThisDevice: (() -> Unit)? = null) {
    SheetTitle(stringResource(R.string.join_expired_title))
    Txt(
        stringResource(R.string.join_invalid),
        Type.body,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("join-expired"),
        maxLines = 4,
    )
    PrimaryButton(stringResource(R.string.join_expired_start), "join-expired-start", onClick = onStart)
    TextAction(stringResource(R.string.action_login), "join-expired-login", Modifier.align(Alignment.CenterHorizontally), onClick = onLogin)
    // @feature:account.app-handoff
    if (onKeepThisDevice != null) {
        TextAction(stringResource(R.string.move_back), "move-cancel", Modifier.align(Alignment.CenterHorizontally), onClick = onKeepThisDevice)
    }
    Spacer(Modifier.height(8.dp))
}

/**
 * A join link came while an account is signed in (the web's `join_signed_in` note), or a reset
 * link ([text] `reset_signed_in`, [tag] `reset-signed-in`).
 */
// @feature:account.sign-up-invite-only
@Composable
internal fun JoinSignedInDialog(onDone: () -> Unit, text: Int = R.string.join_signed_in, tag: String = "join-signed-in", other: Pair<Int, () -> Unit>? = null) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onDone,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        textContentColor = c.mutedForeground,
        text = { Text(stringResource(text)) },
        confirmButton = {
            TextButton(onClick = onDone, modifier = Modifier.testTag("$tag-done")) {
                Text(stringResource(R.string.action_done), color = c.foreground)
            }
        },
        dismissButton = other?.let { (label, onOther) ->
            {
                TextButton(onClick = onOther, modifier = Modifier.testTag("$tag-other")) {
                    Text(stringResource(label), color = c.destructive)
                }
            }
        },
    )
}

/**
 * A link that leads to another server than the app's, asked about before anything goes there (the
 * web's JoinAskDialog): the server's address whole, and the one the app uses.
 */
// @feature:account.sign-up-invite-only
@Composable
internal fun LinkAskDialog(ask: LinkAsk, onAnswer: (Boolean) -> Unit) {
    val c = LocalColors.current
    val home = LinkAsk.HOME.substringAfter("://")
    AlertDialog(
        onDismissRequest = { onAnswer(false) },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("link-ask"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(if (ask.reset) R.string.reset_ask_title else if (ask.login) R.string.join_ask_login_title else R.string.join_ask_title, ask.host)) },
        text = {
            Text(
                if (ask.reset) {
                    stringResource(R.string.reset_ask_desc, home)
                } else if (ask.local) {
                    // @feature:account.app-handoff
                    // Over a local profile, also for the app's own server: an account there, the tasks moving in.
                    (if (ask.server == LinkAsk.HOME) "" else stringResource(R.string.join_ask_other, home) + " ") + stringResource(R.string.join_ask_local_desc, ask.host)
                } else {
                    stringResource(if (ask.login) R.string.join_ask_login_other else R.string.join_ask_other, home) + " " + stringResource(R.string.join_ask_desc, ask.host)
                },
            )
        },
        dismissButton = {
            TextButton(onClick = { onAnswer(false) }, modifier = Modifier.testTag("link-ask-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = { onAnswer(true) }, modifier = Modifier.testTag("link-ask-ok")) {
                Text(stringResource(R.string.action_continue), color = c.foreground)
            }
        },
    )
}
