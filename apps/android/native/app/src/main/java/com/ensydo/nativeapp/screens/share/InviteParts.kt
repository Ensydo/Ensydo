package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.UserPlus

/**
 * The parts every Share sheet invites someone with (a list's, a routine's): the address field
 * ([SomeoneNew]) and the question after an invitation ([InviteAskDialog]). Their test tags start
 * with the sheet's own `tag` (`routine-share`, `list-invite`), so each sheet keeps its own.
 */

/** What an invitation asks before it goes out (the core's sharing outcomes `keyChanged` and `noAccount`). */
@Immutable
sealed interface InviteAsk {
    val email: String

    /** Their key changed since the user last shared with them: [fingerprint] is the security code to compare. */
    data class KeyChanged(override val email: String, val fingerprint: String) : InviteAsk

    /** Nobody with a confirmed [email] has an account here: email them an invitation instead. */
    data class NoAccount(override val email: String) : InviteAsk
}

/**
 * Someone new…: a button at the rows' edge, then an address field with Add in its place ([onAdd]
 * with what was typed, trimmed). [open]: the field from the start, and it stays after an Add (a
 * sheet that is only for inviting). [enabled]: Add can be tapped (off while an invitation is on
 * its way). [onType] hears what's typed, for suggestions.
 */
@Composable
fun SomeoneNew(
    onAdd: (String) -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
    open: Boolean = false,
    enabled: Boolean = true,
    onType: (String) -> Unit = {},
) {
    val c = LocalColors.current
    var adding by rememberSaveable { mutableStateOf(open) }
    var address by rememberSaveable { mutableStateOf("") }
    if (!adding) {
        TextButton(
            { adding = true },
            modifier.testTag("$tag-someone-new"),
            // Its icon on the rows' edge, under the faces.
            contentPadding = PaddingValues(end = 12.dp),
        ) {
            Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) { Ico(LucidePaths.UserPlus, LocalContentColor.current, 16.dp) }
            Spacer(Modifier.width(10.dp))
            Text(stringResource(R.string.routine_share_someone_new))
        }
        return
    }
    val add = {
        if (address.isNotBlank() && enabled) {
            onAdd(address.trim())
            address = ""
            onType("")
            adding = open
        }
    }
    Row(modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = address,
            onValueChange = {
                address = it
                onType(it)
            },
            modifier = Modifier.weight(1f).testTag("$tag-new-email"),
            placeholder = { Txt(stringResource(R.string.share_email_placeholder), Type.body, c.mutedForeground) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { add() }),
        )
        Button(onClick = add, enabled = address.isNotBlank() && enabled, modifier = Modifier.testTag("$tag-new-add")) {
            Text(stringResource(R.string.share_add))
        }
    }
}

/**
 * About one invitation (stock M3 dialog): a key that changed, with its security code, to trust
 * and invite; or an address with no account, to email an invitation. [onYes] sends it.
 */
// @feature:share.trust-new-key @feature:share.invite-by-email
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun InviteAskDialog(ask: InviteAsk, onYes: () -> Unit, onNo: () -> Unit, tag: String) {
    val c = LocalColors.current
    // The theme's dialog: the popover, its corners and text colours (ui/Material.kt).
    AlertDialog(
        onDismissRequest = onNo,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("$tag-ask"),
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when (ask) {
                    is InviteAsk.KeyChanged -> {
                        Text(stringResource(R.string.share_key_changed, ask.email))
                        Txt(stringResource(R.string.share_security_code), Type.rowMedium, c.foreground)
                        Txt(ask.fingerprint, Type.body, c.foreground, Modifier.testTag("$tag-fingerprint"))
                        Txt(stringResource(R.string.share_security_hint), Type.xs, c.mutedForeground, maxLines = 3)
                    }
                    is InviteAsk.NoAccount -> {
                        Text(stringResource(R.string.share_new_none, ask.email))
                        Txt(stringResource(R.string.share_new_email_desc), Type.xs, c.mutedForeground, maxLines = 4)
                    }
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onNo, modifier = Modifier.testTag("$tag-ask-no")) {
                Text(stringResource(R.string.action_cancel))
            }
        },
        confirmButton = {
            TextButton(onClick = onYes, modifier = Modifier.testTag("$tag-ask-yes")) {
                val yes = if (ask is InviteAsk.KeyChanged) R.string.share_trust_and_invite else R.string.share_new_email
                Text(stringResource(yes))
            }
        },
    )
}
