package com.ensydo.nativeapp.screens.share

import com.ensydo.nativeapp.ui.FieldAndButton
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.ConfirmSheet
import com.ensydo.nativeapp.ui.FieldHint
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.UserPlus
import com.ensydo.nativeapp.ui.SheetGroup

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

    /**
     * Nobody with a confirmed [email] has an account here: email them an invitation instead, as
     * the server invites ([mode]; [discovery] off, any such address reads the same).
     */
    data class NoAccount(override val email: String, val mode: InviteMode = InviteMode.Email, val discovery: Boolean = true) : InviteAsk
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
    FieldAndButton(modifier.padding(top = 4.dp), { field ->
        SheetField(
            label = null,
            value = address,
            onChange = {
                address = it
                onType(it)
            },
            tag = "$tag-new-email",
            keyboard = KeyboardType.Email,
            ime = ImeAction.Done,
            inset = 0.dp,
            modifier = field,
            placeholder = stringResource(R.string.share_email_placeholder),
            description = stringResource(R.string.share_email_placeholder),
            onDone = { add() },
        )
    }) {
        PrimaryButton(stringResource(R.string.share_add), "$tag-new-add", enabled = address.isNotBlank() && enabled, modifier = Modifier, onClick = add)
    }
}

/** The signed-in server's address: what a server that can't send email asks to pass on ([NoMail]); null: none shown. */
val LocalServerAddress = staticCompositionLocalOf<String?> { null }

/**
 * About one invitation: a key that changed, with its security code, to trust
 * and invite; or an address with no account, worded as the server invites ([InviteAsk.NoAccount.mode],
 * ShareInviteNew.svelte; [newDesc] and [adminDesc]: what happens then, to a list's or a group's
 * invitation). [onYes] sends it.
 */
// @feature:share.trust-new-key @feature:share.invite-by-email
@Composable
fun InviteAskDialog(
    ask: InviteAsk,
    onYes: () -> Unit,
    onNo: () -> Unit,
    tag: String,
    @StringRes newDesc: Int = R.string.share_new_email_desc,
    @StringRes adminDesc: Int = R.string.share_new_admin_desc,
) {
    val c = LocalColors.current
    val none = ask as? InviteAsk.NoAccount
    // An older server can't hold an invitation, one without email can't send it: nothing to send.
    val sends = none == null || (none.mode != InviteMode.Unknown && none.mode != InviteMode.NoMail)
    ConfirmSheet(
        tag = "$tag-ask",
        title = null,
        // ShareInviteNew.svelte: by how the server invites.
        text = when {
            ask is InviteAsk.KeyChanged -> stringResource(R.string.share_key_changed, ask.email)
            none?.mode == InviteMode.Unknown -> stringResource(R.string.share_no_user)
            none?.mode != InviteMode.NoMail && none?.discovery == false -> stringResource(R.string.share_request_invite_desc)
            else -> stringResource(R.string.share_new_none, none?.email.orEmpty())
        },
        action = when {
            !sends -> null
            none == null -> stringResource(R.string.share_trust_and_invite)
            !none.discovery -> stringResource(R.string.share_request_invite, none.email)
            none.mode == InviteMode.Admin -> stringResource(R.string.share_new_admin, none.email)
            else -> stringResource(R.string.share_new_email)
        },
        yes = "$tag-ask-yes",
        no = "$tag-ask-no",
        dialog = "$tag-ask",
        destructive = false,
        onConfirm = onYes,
        onCancel = onNo,
    ) {
        val group = Modifier.padding(horizontal = 12.dp)
        val inside = PaddingValues(horizontal = 16.dp, vertical = 12.dp)
        when {
            ask is InviteAsk.KeyChanged -> SheetGroup(group, inside = inside) {
                Txt(stringResource(R.string.share_security_code), Type.meta, c.mutedForeground)
                // Whole at any text size: it's there to be compared.
                Txt(ask.fingerprint, Type.body, c.foreground, Modifier.testTag("$tag-fingerprint"), maxLines = Int.MAX_VALUE)
                Txt(stringResource(R.string.share_security_hint), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
            }
            // It can't send email: its address to pass on, nothing to send.
            none?.mode == InviteMode.NoMail -> SheetGroup(group, inside = inside) { NoMail(LocalServerAddress.current, tag) }
            sends && none?.discovery == true -> Txt(stringResource(if (none.mode == InviteMode.Admin) adminDesc else newDesc), Type.xs, c.mutedForeground, Modifier.padding(start = 20.dp, end = 20.dp, bottom = 12.dp), maxLines = Int.MAX_VALUE)
        }
    }
}

/**
 * Someone's security code, to compare with the one on their phone: 8 groups of 4 in two rows, as
 * the web's, whole at any text size; [hint]: how to compare it. [tag] is on the code.
 */
// @feature:share.security-code
@Composable
internal fun SecurityCode(fingerprint: String, tag: String, hint: Boolean = true) = SheetGroup {
    val c = LocalColors.current
    Txt(stringResource(R.string.share_security_code), Type.meta, c.mutedForeground)
    Column(
        Modifier.fillMaxWidth().testTag(tag).clearAndSetSemantics { contentDescription = fingerprint },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for (line in fingerprint.split(' ').chunked(4)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                for (g in line) Txt(g, Type.body.copy(fontFamily = FontFamily.Monospace), c.foreground)
            }
        }
    }
    if (hint) FieldHint(stringResource(R.string.share_security_hint))
}

/** A changed key's warning ([text]) in a sheet: its own group. */
@Composable
internal fun KeyChangedNote(text: String, tag: String) = SheetGroup(Modifier.testTag(tag)) {
    val c = LocalColors.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Ico(LucidePaths.TriangleAlert, c.destructive, 16.dp, modifier = Modifier.padding(top = 2.dp))
        Txt(text, Type.body, c.destructive, maxLines = Int.MAX_VALUE)
    }
}
