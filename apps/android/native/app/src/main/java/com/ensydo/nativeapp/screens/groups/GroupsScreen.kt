package com.ensydo.nativeapp.screens.groups

import com.ensydo.nativeapp.ui.FieldAndButton
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.share.Contact
import com.ensydo.nativeapp.screens.share.InviteAskDialog
import com.ensydo.nativeapp.screens.share.NoMail
import com.ensydo.nativeapp.screens.share.SharePending
import com.ensydo.nativeapp.ui.Checkbox
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.GreyPage
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.scrollTo
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.NameAndMarks
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordsAndEnd
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.LogOut
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.Radii

/** A group's name is at most this long (the kernel's `MAX_GROUP_NAME`). */
private const val MAX_NAME = 100

/**
 * Settings › Groups (the web's GroupsPage.svelte at phone width): the groups the user is in, each
 * with the circles of its first people, how many they are and "Owner" when it's theirs; a tap
 * opens its page ([onOpen]). Below them a field makes a new one.
 */
// @feature:groups.manage
@Composable
fun GroupsScreen(vm: GroupsViewModel, onBack: () -> Unit, onOpen: (String) -> Unit) {
    val state by vm.state.collectAsState()
    val ui by vm.ui.collectAsState()
    GroupsContent(state, ui, vm, onBack, onOpen)
}

/** The list's page drawn from its [state] and [ui]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GroupsContent(state: ScreenState<GroupsModel>, ui: GroupsUi, actions: GroupsActions, onBack: () -> Unit, onOpen: (String) -> Unit) {
    val model = (state as? ScreenState.Ready)?.model
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val list = rememberErrorList(ui.failures)
    GreyPage { Column(Modifier.fillMaxSize().testTag(Route.Groups.tag)) {
        Bar(stringResource(R.string.settings_groups), "groups-back", onBack)
        if (model == null) return@Column
        LazyColumn(Modifier.fillMaxSize().testTag("groups-list"), state = list, contentPadding = PaddingValues(top = 4.dp, bottom = 24.dp + nav)) {
            if (model.offline || model.failed || ui.error != null) {
                item(key = "error", contentType = "error") { ErrorLine(ui.error ?: GroupsError.Offline) }
            }
            item(key = "groups", contentType = "group") {
                Group(null, modifier = Modifier.testTag("groups-page")) {
                    for (g in model.groups) GroupLine(g) { onOpen(g.id) }
                    if (model.groups.isEmpty() && !model.loading && !model.failed) {
                        Txt(stringResource(R.string.groups_none), Type.row, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 10.dp).testTag("groups-none"), maxLines = 4)
                    }
                    NewGroup(ui, actions::create)
                }
            }
        }
    } }
}

/** The stock Material 3 app bar of both pages: Back and the title. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Bar(title: String, backTag: String, onBack: () -> Unit) {
    val c = LocalColors.current
    val back = stringResource(R.string.action_back)
    TopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        navigationIcon = {
            IconButton(onClick = onBack, modifier = Modifier.testTag(backTag).semantics { contentDescription = back }) {
                Ico(LucidePaths.ArrowLeft, c.foreground)
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = c.background,
            titleContentColor = c.foreground,
            navigationIconContentColor = c.foreground,
            actionIconContentColor = c.foreground,
        ),
    )
}

/**
 * A page whose first row says why a change failed: with each of the [failures] it scrolls up to it, or
 * it would come above what's in sight, unseen and unsaid. One from before the page came is no reason to.
 */
@Composable
private fun rememberErrorList(failures: Int): LazyListState {
    val list = rememberLazyListState()
    val motion = LocalMotion.current
    val before = remember { failures }
    LaunchedEffect(failures) { if (failures > before) list.scrollTo(0, motion) }
    return list
}

/** Why the last change didn't go through, or that the groups couldn't be asked for. */
@Composable
private fun ErrorLine(error: GroupsError, owner: String = "") {
    val words = when (error) {
        GroupsError.AlreadyMember -> stringResource(R.string.groups_already_member)
        GroupsError.Full -> stringResource(R.string.groups_full)
        GroupsError.TooMany -> stringResource(R.string.share_too_many)
        GroupsError.Unconfirmed -> stringResource(R.string.share_confirm_email_first)
        GroupsError.NoRoom -> stringResource(R.string.groups_leave_no_room, owner.ifEmpty { stringResource(R.string.untitled) })
        GroupsError.Offline -> stringResource(R.string.settings_offline)
    }
    Txt(words, Type.row, LocalColors.current.destructive, Modifier.padding(start = 24.dp, end = 24.dp, bottom = 12.dp).announced().testTag("groups-error"), maxLines = 4)
}

/** A group's row: its first people's circles, its name, how many and "Owner", and ›. */
@Composable
private fun GroupLine(g: GroupItem, onOpen: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick = onOpen, modifier = Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).testTag("group-row"), shape = RectangleShape, contentAlignment = Alignment.CenterStart) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                for (f in g.faces) {
                    // A ring in the row's colour sets each circle off the one under it.
                    Box(Modifier.background(c.item, CircleShape).padding(2.dp)) { PersonAvatar(f, 28.dp) }
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Txt(g.name ?: stringResource(R.string.groups_unnamed), Type.rowMedium, c.foreground, maxLines = atLarge())
                val count = pluralStringResource(R.plurals.groups_people_count, g.count, g.count)
                Txt(if (g.mine) "$count · ${stringResource(R.string.share_owner)}" else count, Type.meta, c.mutedForeground)
            }
            Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
        }
    }
}

/** A field and a button inside a group's rows (a new group's name, an address, a new name). */
@Composable
private fun FieldRow(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    tag: String,
    button: String,
    buttonTag: String,
    enabled: Boolean,
    email: Boolean = false,
    quiet: Boolean = false,
    onGo: () -> Unit,
) {
    FieldAndButton(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), { field ->
        SheetField(
            label = null,
            value = value,
            onChange = onChange,
            tag = tag,
            keyboard = if (email) KeyboardType.Email else KeyboardType.Text,
            ime = ImeAction.Done,
            capitals = if (email) KeyboardCapitalization.None else KeyboardCapitalization.Sentences,
            inset = 0.dp,
            modifier = field,
            placeholder = placeholder,
            description = placeholder,
            onDone = { if (enabled) onGo() },
        )
    }) {
        if (quiet) {
            QuietAction(button, buttonTag, enabled = enabled, onClick = onGo)
        } else {
            PrimaryButton(button, buttonTag, enabled = enabled, modifier = Modifier, onClick = onGo)
        }
    }
}

/** A new group's name, and Create. */
@Composable
private fun NewGroup(ui: GroupsUi, onCreate: (String) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    // Made: the field empties.
    LaunchedEffect(ui.created) { if (ui.created > 0) name = "" }
    FieldRow(
        name,
        { name = it.take(MAX_NAME) },
        stringResource(R.string.groups_new_name),
        "new-group-name",
        stringResource(R.string.groups_create),
        "new-group-create",
        enabled = !ui.busy && name.isNotBlank(),
    ) { onCreate(name) }
}

/** What waits for a confirm on a group's page (the web's AlertDialog): make someone the owner, remove them, end the group. */
private sealed interface GroupAsk {
    data class Owner(val who: GroupPerson) : GroupAsk

    data class Remove(val who: GroupPerson) : GroupAsk

    data object End : GroupAsk
}

/**
 * A group's page (the web's GroupPage.svelte at phone width), group [id] of the core's groups
 * screen; [server] is the address a server without mail asks to pass on. It closes when the group
 * is gone (ended, left, removed from it).
 */
// @feature:groups.manage
@Composable
fun GroupScreen(vm: GroupsViewModel, id: String, server: String?, onBack: () -> Unit) {
    val state by vm.state.collectAsState()
    val ui by vm.ui.collectAsState()
    val model = (state as? ScreenState.Ready)?.model
    val back by rememberUpdatedState(onBack)
    val missing = model != null && !model.loading && !model.failed && model.groups.none { it.id == id }
    LaunchedEffect(missing, ui.gone) { if (missing || ui.gone == id) back() }
    GroupContent(state, id, ui, vm, server, onBack)
}

/** A group's page drawn from the core's [state] (its group [id]) and [ui]. */
@Composable
fun GroupContent(state: ScreenState<GroupsModel>, id: String, ui: GroupsUi, actions: GroupsActions, server: String?, onBack: () -> Unit) {
    val model = (state as? ScreenState.Ready)?.model
    val group = model?.groups?.find { it.id == id }
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val c = LocalColors.current
    var ask by remember { mutableStateOf<GroupAsk?>(null) }
    val groupName = group?.name ?: stringResource(R.string.groups_unnamed)
    val list = rememberErrorList(ui.failures)
    GreyPage { Column(Modifier.fillMaxSize().testTag(Route.Group(id).tag)) {
        Bar(groupName, "group-back", onBack)
        if (group == null) return@Column
        LazyColumn(Modifier.fillMaxSize().testTag("group-page"), state = list, contentPadding = PaddingValues(top = 4.dp, bottom = 24.dp + nav), verticalArrangement = Arrangement.spacedBy(20.dp)) {
            if (model.offline || ui.error != null) {
                item(key = "error", contentType = "error") { ErrorLine(ui.error ?: GroupsError.Offline, group.ownerName) }
            }
            item(key = "people", contentType = "group") {
                Group(
                    stringResource(R.string.groups_people),
                    note = if (group.mine) stringResource(R.string.groups_people_note_owner) else stringResource(R.string.groups_people_note, group.ownerName.ifEmpty { stringResource(R.string.untitled) }),
                ) {
                    for (p in group.people) PersonLine(p, ui.busy, onWithdraw = { actions.remove(group.id, p.id) }, onAsk = { ask = it })
                    for (w in group.pending) PendingLine(w, ui.busy) { actions.withdrawPending(group.id, w.id) }
                    if (group.mine) Invite(group, ui, actions, server)
                }
            }
            if (group.mine) {
                item(key = "name", contentType = "group") {
                    Group(stringResource(R.string.groups_name)) {
                        var name by rememberSaveable(group.id) { mutableStateOf(group.name.orEmpty()) }
                        LaunchedEffect(ui.renamed) { if (ui.renamed > 0) name = name.trim() }
                        FieldRow(
                            name,
                            { name = it.take(MAX_NAME) },
                            stringResource(R.string.groups_name),
                            "group-name",
                            stringResource(R.string.groups_rename),
                            "group-rename",
                            enabled = !ui.busy && name.isNotBlank() && name.trim() != group.name,
                            quiet = true,
                        ) { actions.rename(group.id, name) }
                    }
                }
            }
            item(key = "shared", contentType = "group") {
                Group(stringResource(R.string.groups_shared), modifier = Modifier.testTag("group-shared")) {
                    if (group.shared.isEmpty()) {
                        Txt(stringResource(R.string.groups_shared_none, groupName), Type.row, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 10.dp), maxLines = 4)
                    }
                    for (s in group.shared) {
                        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = 16.dp, vertical = 10.dp).testTag("group-shared-row"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Ico(if (s.area) LucidePaths.Layers else LucidePaths.List, c.mutedForeground, 18.dp)
                            Txt(s.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground, Modifier.weight(1f))
                        }
                    }
                }
            }
            item(key = "end", contentType = "group") {
                Group(null, note = if (group.mine) stringResource(R.string.groups_owner_leave_hint) else null) {
                    if (group.mine) {
                        EndAction(stringResource(R.string.groups_end), LucidePaths.Trash2, "group-end", !ui.busy) { ask = GroupAsk.End }
                    } else {
                        EndAction(stringResource(R.string.groups_leave), LucidePaths.LogOut, "group-leave", !ui.busy) { actions.openLeave(group.id) }
                    }
                }
            }
        }
        ask?.let { a ->
            AskDialog(a, groupName, onYes = {
                ask = null
                when (a) {
                    is GroupAsk.Owner -> actions.makeOwner(group.id, a.who.id)
                    is GroupAsk.Remove -> actions.remove(group.id, a.who.id)
                    GroupAsk.End -> actions.end(group.id)
                }
            }, onNo = { ask = null })
        }
        ui.leaving?.let { owned ->
            LeaveDialog(groupName, group.ownerName, owned, onLeave = { actions.leave(group.id, it) }, onCancel = actions::closeLeave)
        }
        ui.ask?.let { a ->
            InviteAskDialog(a, onYes = { actions.answer(group.id, true) }, onNo = { actions.answer(group.id, false) }, tag = "group-invite", newDesc = R.string.groups_new_email_desc, adminDesc = R.string.groups_new_admin_desc)
        }
    } }
}

/** End group or Leave group: a destructive row with its icon. */
@Composable
private fun EndAction(text: String, icon: List<String>, tag: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).testTag(tag), shape = RectangleShape, contentAlignment = Alignment.CenterStart) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Ico(icon, c.destructive, 18.dp)
            Txt(text, Type.rowMedium, c.destructive)
        }
    }
}

/** The shown name of [p] (the web's `nameOf`): theirs, else their address, else "Untitled". */
@Composable
private fun nameOf(p: GroupPerson): String = p.name.ifEmpty { p.email ?: stringResource(R.string.untitled) }

/**
 * Someone in the group or invited to it: their circle, name, "(you)" and address; on the right
 * Withdraw (the owner's, on an invitation), the role as the owner's menu (Make owner, Remove; a
 * long press opens it too), or the role's words.
 */
@Composable
private fun PersonLine(p: GroupPerson, busy: Boolean, onWithdraw: () -> Unit, onAsk: (GroupAsk) -> Unit) {
    val c = LocalColors.current
    val name = nameOf(p)
    var menu by remember { mutableStateOf(false) }
    val role = stringResource(
        when {
            p.invited -> R.string.share_pending
            p.owner -> R.string.share_owner
            else -> R.string.groups_member
        },
    )
    Box(Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("group-person")) {
        MemberBox(p.canManage, enabled = !busy, holdLabel = stringResource(R.string.share_role_label, name, role), onOpen = { menu = true }) {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                PersonAvatar(p.avatar, 36.dp, Type.label)
                Spacer(Modifier.width(12.dp))
                WordsAndEnd(words = {
                    Column {
                        NameAndMarks(6.dp, name = { Txt(name, Type.row, c.foreground, it, maxLines = atLarge()) }) {
                            if (p.me) Txt("(" + stringResource(R.string.share_you) + ")", Type.row, c.mutedForeground)
                        }
                        p.email?.takeIf { it != name }?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = atLarge()) }
                    }
                }) {
                    when {
                        p.canWithdraw -> {
                            val label = stringResource(R.string.share_withdraw_label, p.email ?: name)
                            TextButton(onClick = onWithdraw, enabled = !busy, modifier = Modifier.semantics { contentDescription = label }.testTag("group-withdraw")) {
                                Text(stringResource(R.string.share_withdraw), color = c.mutedForeground)
                            }
                        }
                        p.canManage -> Box {
                            val label = stringResource(R.string.share_role_label, name, role)
                            TextButton(
                                onClick = { menu = true },
                                enabled = !busy,
                                contentPadding = PaddingValues(horizontal = 8.dp),
                                modifier = Modifier.semantics { contentDescription = label }.testTag("group-role"),
                            ) {
                                Text(role, color = c.mutedForeground)
                                Spacer(Modifier.width(2.dp))
                                Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
                            }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, shape = RoundedCornerShape(Radii.radiusXl), modifier = Modifier.testTag("group-menu")) {
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.share_make_owner)) },
                                    onClick = {
                                        menu = false
                                        onAsk(GroupAsk.Owner(p))
                                    },
                                    colors = menuItemColors(),
                                    modifier = Modifier.testTag("group-make-owner"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.share_remove, name)) },
                                    onClick = {
                                        menu = false
                                        onAsk(GroupAsk.Remove(p))
                                    },
                                    colors = menuItemColors(destructive = true),
                                    modifier = Modifier.testTag("group-remove"),
                                )
                            }
                        }
                        else -> Txt(role, Type.xs, c.mutedForeground, Modifier.padding(horizontal = 8.dp))
                    }
                }
            }
        }
    }
}

/** An invitation by email (the owner's): the address, how it goes, and Withdraw. */
@Composable
private fun PendingLine(w: SharePending, busy: Boolean, onWithdraw: () -> Unit) {
    val c = LocalColors.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("group-pending"), verticalAlignment = Alignment.CenterVertically) {
        // As wide as a person's circle, so the addresses line up.
        Box(Modifier.background(c.fillQuiet, CircleShape).padding(9.dp), contentAlignment = Alignment.Center) { Ico(LucidePaths.Mail, c.mutedForeground, 18.dp) }
        Spacer(Modifier.width(12.dp))
        WordsAndEnd(words = {
            Column {
                Txt(w.email, Type.row, c.foreground, maxLines = atLarge())
                Txt(stringResource(if (w.admin) R.string.share_pending_admin else R.string.share_pending_email), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
            }
        }) {
            if (w.canWithdraw) {
                val label = stringResource(R.string.share_withdraw_label, w.email)
                TextButton(onClick = onWithdraw, enabled = !busy, modifier = Modifier.semantics { contentDescription = label }.testTag("group-pending-withdraw")) {
                    Text(stringResource(R.string.share_withdraw), color = c.mutedForeground)
                }
            }
        }
    }
}

/**
 * The owner's Invite: an address and Invite, this user's contacts that match what's typed
 * (invited at once), and the address to pass on when the server can't send email.
 */
@Composable
private fun Invite(group: GroupItem, ui: GroupsUi, actions: GroupsActions, server: String?) {
    val c = LocalColors.current
    var email by rememberSaveable(group.id) { mutableStateOf("") }
    // Went out: the field empties.
    LaunchedEffect(ui.sent) { if (ui.sent > 0) email = "" }
    FieldRow(
        email,
        { email = it },
        stringResource(R.string.share_email_placeholder),
        "group-invite-email",
        stringResource(R.string.groups_invite),
        "group-invite",
        enabled = !ui.busy && email.isNotBlank(),
        email = true,
    ) { actions.invite(group.id, email) }
    val suggestions = remember(ui.contacts, email, group, ui.busy) { GroupsViewModel.suggest(ui.contacts, email, group, ui.busy) }
    if (suggestions.isNotEmpty()) {
        Column(Modifier.fillMaxWidth().padding(bottom = 4.dp).testTag("group-suggestions")) {
            Txt(stringResource(R.string.share_suggestions), Type.label, c.mutedForeground, Modifier.padding(start = 16.dp, bottom = 4.dp))
            for (s in suggestions) Suggestion(s, !ui.busy) {
                email = s.email
                actions.invite(group.id, s.email)
            }
        }
    }
    // Nobody with that address, and the server can't email (ShareInviteNew.svelte): its address to pass on.
    ui.noMail?.let { address ->
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Txt(stringResource(R.string.share_new_none, address), Type.body, c.foreground, Modifier.announced().testTag("group-invite-none"), maxLines = 3)
            NoMail(server, tag = "group-invite")
        }
    }
}

/** A member's line: a tap or a hold opens its menu ([onOpen]) where they can be managed ([press]), else only its words: no button that does nothing. */
@Composable
private fun MemberBox(press: Boolean, enabled: Boolean, holdLabel: String, onOpen: () -> Unit, content: @Composable () -> Unit) {
    if (!press) {
        Box(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, contentAlignment = Alignment.CenterStart) { content() }
        return
    }
    PressBox(
        onClick = { if (enabled) onOpen() },
        enabled = enabled,
        onHold = if (enabled) onOpen else null,
        holdLabel = holdLabel,
        modifier = Modifier.fillMaxWidth(),
        shape = RectangleShape,
        contentAlignment = Alignment.CenterStart,
    ) { content() }
}

/** A contact to invite with one tap. */
@Composable
private fun Suggestion(s: Contact, enabled: Boolean, onPick: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().tap(enabled = enabled, onClick = onPick).padding(horizontal = 16.dp, vertical = 8.dp).testTag("group-suggestion"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Ico(LucidePaths.User, c.mutedForeground, 18.dp)
        Txt(s.email, Type.row, c.foreground, Modifier.weight(1f), maxLines = atLarge())
    }
}

/** Make owner, Remove, End group: the web's AlertDialog, in a stock Material dialog. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun AskDialog(ask: GroupAsk, group: String, onYes: () -> Unit, onNo: () -> Unit) {
    val c = LocalColors.current
    val (title, desc, action) = when (ask) {
        is GroupAsk.Owner -> nameOf(ask.who).let { who ->
            Triple(stringResource(R.string.groups_make_owner_title, who, group), stringResource(R.string.groups_make_owner_desc, who), stringResource(R.string.share_make_owner_confirm))
        }
        is GroupAsk.Remove -> nameOf(ask.who).let { who ->
            Triple(stringResource(R.string.groups_remove_title, who, group), stringResource(R.string.groups_remove_desc, who, group), stringResource(R.string.share_remove_confirm))
        }
        GroupAsk.End -> Triple(stringResource(R.string.groups_end_title, group), stringResource(R.string.groups_end_desc), stringResource(R.string.groups_end))
    }
    AlertDialog(
        onDismissRequest = onNo,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("group-confirm-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(title) },
        text = { Text(desc) },
        dismissButton = {
            TextButton(onClick = onNo, modifier = Modifier.testTag("group-confirm-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onYes, modifier = Modifier.testTag("group-confirm")) {
                Text(action, color = if (ask is GroupAsk.Owner) c.foreground else c.destructive)
            }
        },
    )
}

/**
 * Leave group…: what the user loses, and the lists of theirs shared with the group ([owned]),
 * with "Hand them to {owner}" (off at first). [onLeave] with the lists that go along.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun LeaveDialog(group: String, ownerName: String, owned: kotlin.collections.List<OwnedList>, onLeave: (kotlin.collections.List<String>) -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    var handOver by rememberSaveable { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onCancel,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("group-leave-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.groups_leave_title, group)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.groups_leave_desc, group))
                if (owned.isNotEmpty()) {
                    Txt(stringResource(R.string.groups_leave_owned), Type.row, c.mutedForeground, maxLines = Int.MAX_VALUE)
                    for (l in owned) Txt(l.name.ifEmpty { stringResource(R.string.untitled) }, Type.row, c.foreground, Modifier.padding(start = 4.dp), maxLines = atLarge())
                    Row(
                        Modifier.fillMaxWidth().tap(role = Role.Checkbox) { handOver = !handOver }.semantics { toggleableState = ToggleableState(handOver) }.testTag("group-hand-over"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = handOver, onCheckedChange = null)
                        Spacer(Modifier.width(8.dp))
                        Txt(stringResource(R.string.groups_hand_over, ownerName.ifEmpty { stringResource(R.string.untitled) }), Type.row, c.foreground, maxLines = 3)
                    }
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("group-leave-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = { onLeave(if (handOver) owned.map { it.id } else emptyList()) }, modifier = Modifier.testTag("group-leave-confirm")) {
                Text(stringResource(R.string.groups_leave_confirm), color = c.destructive)
            }
        },
    )
}
