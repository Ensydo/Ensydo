package com.ensydo.nativeapp.screens.invitations

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.screens.share.SecurityCode
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.drawShadowLayers
import com.ensydo.nativeapp.ui.FieldGroup
import com.ensydo.nativeapp.ui.FieldHint
import com.ensydo.nativeapp.ui.joinedShape
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.PICK_GAP
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.TextAction
import kotlinx.coroutines.delay

/**
 * The app's invitations (App.kt provides them while signed in): the banner on top of every page
 * ([InvitationBanner], in `Page`) and Browse's rows ([InvitationRows]) read the same view model.
 */
val LocalInvitations = staticCompositionLocalOf<InvitationsViewModel?> { null }

/** What the invitations' controls do. */
class InvitationActions(
    val onAccept: (InvitationRow) -> Unit,
    val onDecline: (InvitationRow) -> Unit,
    val onShowAll: (Boolean) -> Unit,
)

private fun InvitationsViewModel.actions() = InvitationActions(::accept, ::decline, ::showAll)

/**
 * The banner on top of a page while invitations wait (InvitationBanner.svelte, vC9O7W9Q): one is
 * the banner itself (who, which list, Decline, Accept); several are one line whose Show opens them
 * in a sheet ([InvitationSheets]). No close: answering is the way out.
 */
// @feature:share.invitations
@Composable
fun InvitationBanner(vm: InvitationsViewModel, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    val actions = remember(vm) { vm.actions() }
    InvitationBannerContent(state, actions, modifier)
}

/**
 * The invitations' sheets, once for the app (App.kt), not in every page's banner: the banner's
 * sheet of all, and the name asked before accepting.
 */
// @feature:share.invitations
@Composable
fun InvitationSheets(vm: InvitationsViewModel) {
    val state by vm.state.collectAsState()
    val actions = remember(vm) { vm.actions() }
    EnsydoSheet(visible = state.sheet, onDismiss = { vm.showAll(false) }) {
        SheetForm {
            SheetHead(stringResource(R.string.nav_invitations), lines = 3)
            InvitationList(rememberHeld(state.sheet, state), actions, Modifier.padding(start = 12.dp, end = 12.dp, bottom = 16.dp), inSheet = true)
        }
    }
    NameSheet(state, onSave = vm::saveName, onSkip = vm::skipName, onDismiss = vm::closeName)
}

/**
 * Opens an accepted invitation once it's here (InvitationBanner.svelte's `open`): a list once
 * Browse has it (the sync after joining brought it), a watched list's or a routine's the Routines
 * page once the sync the accept asked for has run. Not here within [OPEN_WAIT_MS] (offline, or the
 * sync failed): it isn't opened at all, rather than much later, over whatever the user went on to.
 */
// @feature:share.invitations
@Composable
fun OpenAccepted(vm: InvitationsViewModel, browse: BrowseModel?, syncing: Boolean, open: (Opened) -> Unit) {
    val opened by vm.opened.collectAsState()
    // The sync after the accept started (and so, once it isn't syncing, has run).
    var synced by remember(opened) { mutableStateOf(false) }
    LaunchedEffect(opened, syncing) { if (opened != null && syncing) synced = true }
    val here = opened?.let { o -> if (o.routines) synced && !syncing else browse?.place(o.spaceId) != null } == true
    LaunchedEffect(opened, here) {
        val o = opened
        if (o != null && here) {
            vm.openedDone()
            open(o)
        }
    }
    LaunchedEffect(opened) {
        if (opened != null) {
            delay(OPEN_WAIT_MS)
            vm.openedDone()
        }
    }
}

/** How long an accepted invitation waits to be opened ([OpenAccepted]). */
const val OPEN_WAIT_MS = 30_000L

/** [InvitationBanner] drawn from its [state], as wide as its place: the caller keeps the margins. */
@Composable
fun InvitationBannerContent(state: InvitationsState, actions: InvitationActions, modifier: Modifier = Modifier) {
    val rows = state.model.invitations
    if (rows.isEmpty()) return
    val c = LocalColors.current
    val r = EnsydoTokens.radius.sheet
    Column(
        modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .testTag("invitation-banner")
            .drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, size, r.toPx()) }
            .background(c.island, RoundedCornerShape(r))
            .padding(start = 10.dp, end = 12.dp, top = 10.dp, bottom = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val one = rows.singleOrNull()
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
            if (one != null) {
                PersonAvatar(one.avatar, 36.dp)
            } else {
                Box(Modifier.size(36.dp).background(c.fillQuiet, CircleShape), contentAlignment = Alignment.Center) {
                    Ico(LucidePaths.Mail, c.primary, 18.dp)
                }
            }
            Column(Modifier.weight(1f).padding(top = 7.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val title = if (one != null) {
                    val words = when (one.kind) {
                        InviteKind.Look -> R.string.invite_banner_look
                        InviteKind.Watch -> R.string.invite_banner_watch
                        InviteKind.Routine -> R.string.invite_banner_routine
                        InviteKind.List, InviteKind.Group -> R.string.invite_banner
                    }
                    val who = one.name.ifEmpty { "?" }
                    if (one.kind == InviteKind.Group) groupWords(one, who) else stringResource(words, who, one.list ?: "…")
                } else {
                    stringResource(if (rows.any { it.kind == InviteKind.Group }) R.string.invite_banner_many_any else R.string.invite_banner_many, rows.size)
                }
                Txt(title, Type.rowSemibold, c.foreground, Modifier.testTag("invitation-banner-text"), maxLines = 3)
                if (one != null) {
                    one.shownEmail?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = atLarge()) }
                    Warning(one)
                    Code(one)
                }
                if (state.keyChanged) Txt(stringResource(R.string.share_request_changed), Type.xs, c.destructive, Modifier.announced(), maxLines = 4)
                if (state.failed) Txt(stringResource(R.string.invite_unreadable), Type.xs, c.destructive, Modifier.announced(), maxLines = 3)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            if (one != null) {
                Answers(one, state.answering != null, actions, "invitation-banner")
            } else {
                Button(onClick = { actions.onShowAll(true) }, modifier = Modifier.testTag("invitation-banner-show")) {
                    Text(stringResource(R.string.invite_banner_show))
                }
            }
        }
    }
}

/** A changed key, or one that can't be opened (InvitationBanner.svelte's lines under the title). */
@Composable
private fun Warning(row: InvitationRow) {
    val c = LocalColors.current
    when {
        row.keyChanged -> Txt(stringResource(R.string.invite_key_changed), Type.xs, c.destructive, maxLines = 3)
        !row.canAccept -> Txt(stringResource(R.string.invite_unreadable), Type.xs, c.destructive, Modifier.announced(), maxLines = 3)
    }
}

/** "Ann invited you to the group Family and 2 lists" (GroupInvitations.svelte). */
// @feature:share.groups
@Composable
private fun groupWords(row: InvitationRow, who: String): String {
    val group = row.list ?: stringResource(R.string.groups_unnamed)
    return if (row.lists == 0) stringResource(R.string.groups_invitation, who, group)
    else pluralStringResource(R.plurals.groups_invitation_lists, row.lists, who, group, row.lists)
}

/** The security code of a group's changed key: Accept trusts it, so it's on screen to compare. */
@Composable
private fun Code(row: InvitationRow) {
    if (row.kind == InviteKind.Group && row.keyChanged && row.fingerprint.isNotEmpty()) SecurityCode(row.fingerprint, "group-invitation-code")
}

/** Decline and Accept (destructive after a key change; off for one that can't be opened). */
@Composable
private fun Answers(row: InvitationRow, busy: Boolean, actions: InvitationActions, tag: String) {
    val c = LocalColors.current
    TextButton(onClick = { actions.onDecline(row) }, enabled = !busy, modifier = Modifier.testTag("$tag-decline")) {
        Text(stringResource(R.string.invite_decline), color = c.foreground)
    }
    Button(
        onClick = { actions.onAccept(row) },
        enabled = !busy && row.canAccept,
        colors = if (row.keyChanged) ButtonDefaults.buttonColors(containerColor = c.destructive) else ButtonDefaults.buttonColors(),
        modifier = Modifier.testTag("$tag-accept"),
    ) { Text(stringResource(R.string.invite_accept)) }
}

/**
 * Each invitation with Decline and Accept (Invitations.svelte): in the banner's sheet of all,
 * and on top of Browse. [inSheet]: joined into one of the sheet's groups.
 */
// @feature:share.invitations
@Composable
fun InvitationList(state: InvitationsState, actions: InvitationActions, modifier: Modifier = Modifier, inSheet: Boolean = false) {
    val c = LocalColors.current
    val rows = state.model.invitations
    Column(modifier.fillMaxWidth().testTag("invitations"), verticalArrangement = Arrangement.spacedBy(if (inSheet) PICK_GAP else 8.dp)) {
        rows.forEachIndexed { i, row ->
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(if (inSheet) c.item else c.fillQuiet, if (inSheet) joinedShape(i, rows.size) else RoundedCornerShape(EnsydoTokens.radius.control))
                    .padding(start = if (inSheet) 16.dp else 12.dp, end = 8.dp, top = 10.dp, bottom = 4.dp)
                    .testTag("invitation"),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                val words = when (row.kind) {
                    InviteKind.Look -> R.string.invite_from_look
                    InviteKind.Watch -> R.string.invite_from_watch
                    InviteKind.Routine -> R.string.invite_from_routine
                    InviteKind.List, InviteKind.Group -> R.string.invite_from
                }
                val who = row.email ?: "?"
                Txt(if (row.kind == InviteKind.Group) groupWords(row, who) else stringResource(words, who, row.list ?: "…"), Type.body, c.foreground, maxLines = 3)
                Warning(row)
                Code(row)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    Answers(row, state.answering == row.shareId, actions, "invitation")
                }
            }
        }
    }
}

/** Browse's invitations, on top (the web's phone shows them on top of All lists). */
// @feature:share.invitations
@Composable
fun InvitationRows() {
    val vm = LocalInvitations.current ?: return
    val state by vm.state.collectAsState()
    if (state.model.invitations.isEmpty()) return
    val actions = remember(vm) { vm.actions() }
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).testTag("browse-invitations")) {
        Txt(stringResource(R.string.nav_invitations), Type.label, c.mutedForeground, Modifier.padding(start = 4.dp, bottom = 6.dp).semantics { heading() })
        InvitationList(state, actions)
    }
}

/**
 * "Add your name so Alice knows it's you" (NamePrompt.svelte, ddtwhtV0), asked when Accept is
 * tapped while the profile has no name: the field starts from a guess from the address; Save
 * names the user and accepts, Accept accepts without a name.
 */
// @feature:share.name-prompt
@Composable
fun NameSheet(state: InvitationsState, onSave: (String) -> Unit, onSkip: () -> Unit, onDismiss: () -> Unit) {
    EnsydoSheet(visible = state.naming != null, onDismiss = onDismiss) {
        val s = rememberHeld(state.naming != null, state)
        SheetForm {
            val row = s.naming ?: return@SheetForm
            NameSheetContent(row, s.model.nameGuess, s.answering != null, onSave, onSkip)
        }
    }
}

/** [NameSheet]'s inside. */
@Composable
fun NameSheetContent(row: InvitationRow, guess: String, busy: Boolean, onSave: (String) -> Unit, onSkip: () -> Unit) {
    var name by remember(row.shareId) { mutableStateOf(guess) }
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("name-prompt")) {
        SheetHead(if (row.name.isEmpty()) stringResource(R.string.name_prompt_they) else stringResource(R.string.name_prompt, row.name), lines = 3)
        FieldGroup {
            SheetField(stringResource(R.string.name_label), name, { name = it.take(100) }, "name-prompt-field", ime = ImeAction.Done, onDone = { onSave(name) }, inset = 0.dp)
            FieldHint(stringResource(R.string.name_encrypted))
        }
        PrimaryButton(stringResource(R.string.action_save), "name-prompt-save", enabled = !busy && name.isNotBlank()) { onSave(name) }
        TextAction(stringResource(R.string.invite_accept), "name-prompt-skip", Modifier.align(Alignment.CenterHorizontally), enabled = !busy, color = LocalColors.current.foreground, onClick = onSkip)
    }
}
