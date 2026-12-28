package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.NameAndMarks
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordsAndEnd
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.EnsydoMenu
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.lucide.Bot
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.MenuLine
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/** What the people part did that the sheet's host acts on: the user left the list, or handed it over (a sync brings the roles). */
enum class PeopleDone { Left, OwnerMade }

/**
 * The people part's state: the core's [people]; the person whose details are shown ([details],
 * their id); the [ask] waiting for a confirm; [busy] while a change is on its way; [failed] when
 * the last one didn't go through, [noRoom] when that was because the next owner's account has no
 * room for the list; [stillIn] when someone taken out of an area is still in lists of it.
 */
@Immutable
data class SharePeopleState(
    val people: SharePeople = SharePeople(),
    val details: String? = null,
    val ask: PeopleAsk? = null,
    val busy: Boolean = false,
    val failed: Boolean = false,
    val noRoom: Boolean = false,
    val stillIn: StillInLists? = null,
) {
    /** The person whose details are shown, as the core has them now (roles change while it's open). */
    val shown: SharePerson? get() = details?.let { id -> people.people.firstOrNull { it.id == id } }
}

/** The person removed ([name]; empty: they have none) and the [lists] they're still in. */
@Immutable
data class StillInLists(val name: String, val lists: List<SharingDone.StillIn>)

/**
 * A list's people in its Share sheet (the core's members screen, and the sharing flows
 * `remove`, `withdrawInvite`, `makeOwner` and `leave`). The core asks the server for the people
 * while the sheet shows, and again after each change; their ends come back as the driver's
 * sharing notifications ([ScreenSource.checkins]), read off the main thread.
 */
class SharePeopleViewModel(private val screens: ScreenSource, private val listId: String) : ViewModel() {
    private val _state = MutableStateFlow(SharePeopleState())
    val state: StateFlow<SharePeopleState> = _state.asStateFlow()

    private val _done = MutableSharedFlow<PeopleDone>(extraBufferCapacity = 4)

    /** A leave or a hand-over that went through. */
    val done: SharedFlow<PeopleDone> = _done.asSharedFlow()

    /** The name of the person the last [remove] was about: they're gone from [SharePeopleState.people] when it ends. */
    @Volatile
    private var removing = ""

    private val changed = MutableStateFlow(0L)
    private val key = ListPeople.key(listId)
    private val watch = screens.watch(key) { changed.update { it + 1 } }

    init {
        viewModelScope.launch(Dispatchers.Default) {
            changed.collectLatest {
                val people = try {
                    screens.read(key)?.let(::JSONObject)?.takeIf { it.optString("screen") == "members" }?.let(SharePeople::parse)
                } catch (e: JSONException) {
                    null
                }
                if (people != null) _state.update { it.copy(people = people) }
            }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.checkins.collect { json ->
                val d = SharingDone.parse(json) ?: return@collect
                if (d.list != listId || d.call !in CALLS) return@collect
                val failure = d.outcome as? SharingDone.Outcome.Failed
                val failed = failure != null
                _state.update { it.copy(busy = false, failed = failed, noRoom = d.call == "makeOwner" && failure?.status == 413) }
                if (failed) return@collect
                val still = (d.outcome as? SharingDone.Outcome.Removed)?.stillIn.orEmpty()
                if (still.isNotEmpty()) _state.update { it.copy(stillIn = StillInLists(removing, still)) }
                when (d.call) {
                    "leave" -> _done.emit(PeopleDone.Left)
                    "makeOwner" -> _done.emit(PeopleDone.OwnerMade)
                }
            }
        }
    }

    /** Shows [person]'s details (their security code), or the list again (null). */
    fun details(person: String?) = _state.update { it.copy(details = person) }

    /** Asks [ask] first (null: the question answered no). */
    fun ask(ask: PeopleAsk?) = _state.update { it.copy(ask = ask) }

    /** The question answered yes: the change goes out. */
    fun confirm() {
        val ask = _state.value.ask ?: return
        _state.update { it.copy(ask = null) }
        when (ask) {
            is PeopleAsk.Remove -> remove(ask.person)
            is PeopleAsk.MakeOwner -> send("makeOwner") { put("user", ask.person.id) }
            PeopleAsk.Leave -> send("leave") {}
        }
    }

    /** Removes [person] from the list, or withdraws their invitation (no question for an invitation, as on the web). */
    fun remove(person: SharePerson) {
        if (_state.value.details == person.id) details(null)
        if (!_state.value.busy) removing = person.name
        send("remove") { put("user", person.id) }
    }

    /** Withdraws an invitation by email. */
    fun withdraw(pending: SharePending) = send("withdrawInvite") { put("pending", pending.id) }

    private fun send(event: String, more: JSONObject.() -> Unit) {
        if (_state.value.busy) return
        val now = System.currentTimeMillis()
        _state.update { it.copy(busy = true, failed = false, noRoom = false, stillIn = null) }
        screens.send { JSONObject().put("feature", "sharing").put("event", event).put("now", now).put("list", listId).apply(more) }
    }

    override fun onCleared() {
        watch.close()
    }

    private companion object {
        val CALLS = setOf("remove", "withdrawInvite", "makeOwner", "leave")
    }
}

/** The words of a person's [PersonRole] (the web's `roleOf`). */
@Composable
private fun roleWords(role: PersonRole): String = stringResource(
    when (role) {
        PersonRole.Owner -> R.string.share_owner
        PersonRole.Editor -> R.string.share_member
        PersonRole.Viewer -> R.string.routine_role_watches
        PersonRole.Invited -> R.string.share_pending
        PersonRole.InvitedToWatch -> R.string.share_pending_watch
    },
)

/** The name shown for [p] (the web's `nameOf`): theirs, else "Agent" for an agent, else "Untitled". */
@Composable
private fun nameOf(p: SharePerson): String = p.name.ifEmpty { stringResource(if (p.agent) R.string.agents_unnamed else R.string.untitled) }

/**
 * The people part of a Share sheet (ShareDialog.svelte's rows, PendingInvites.svelte and its
 * footer): the members and those invited, each with their circle, name, "(you)", an Agent badge
 * and a warning when their key changed; on the right their role, as a menu of what the user may
 * do about them (Make owner, Remove), or Withdraw for an invitation the user may take back. A tap
 * shows their details; a long press opens their menu. Then the invitations by email, "Only you
 * so far." and Leave list… for anyone but the owner.
 */
// @feature:share.members @feature:share.withdraw @feature:share.leave
@Composable
fun SharePeopleContent(
    state: SharePeopleState,
    onDetails: (String) -> Unit,
    onAsk: (PeopleAsk) -> Unit,
    onRemove: (SharePerson) -> Unit,
    onWithdraw: (SharePending) -> Unit,
    modifier: Modifier = Modifier,
    discovery: Boolean = true,
) {
    val c = LocalColors.current
    val p = state.people
    Column(modifier.fillMaxWidth().testTag("share-people")) {
        if (state.failed || p.failed) {
            val why = if (state.noRoom) R.string.share_make_owner_no_room else R.string.settings_offline
            Txt(stringResource(why), Type.body, c.destructive, Modifier.padding(vertical = 4.dp).announced().testTag("share-people-error"), maxLines = 3)
        }
        state.stillIn?.let { still ->
            val lists = still.lists.map { stringResource(R.string.share_still_in_list, it.name, it.owner) }
            val all = android.icu.text.ListFormatter.getInstance(LocalConfiguration.current.locales[0]).format(lists)
            val who = still.name.ifEmpty { stringResource(R.string.untitled) }
            Txt(stringResource(R.string.share_still_in, who, all), Type.body, c.destructive, Modifier.padding(vertical = 4.dp).announced().testTag("share-still-in"), maxLines = Int.MAX_VALUE)
        }
        for (person in p.people) PersonRow(person, state.busy, onDetails, onAsk, onRemove)
        // @feature:share.withdraw
        for (w in p.pending) {
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp).testTag("share-pending"), verticalAlignment = Alignment.CenterVertically) {
                // As wide as a person's circle, so the addresses line up.
                Box(Modifier.size(36.dp).background(c.fillQuiet, CircleShape), contentAlignment = Alignment.Center) { Ico(LucidePaths.Mail, c.mutedForeground, 18.dp) }
                Spacer(Modifier.width(12.dp))
                WordsAndEnd(words = {
                    Column {
                        Txt(w.email, Type.body, c.foreground, maxLines = atLarge())
                        // Without user discovery every one reads the same (PendingInvites.svelte).
                        val status = when {
                            !discovery -> R.string.share_pending_waiting
                            w.admin -> R.string.share_pending_admin
                            else -> R.string.share_pending_email
                        }
                        Txt(stringResource(status), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
                    }
                }) {
                    if (w.canWithdraw) {
                        val withdraw = stringResource(R.string.share_withdraw_label, w.email)
                        TextButton(onClick = { onWithdraw(w) }, enabled = !state.busy, modifier = Modifier.semantics { contentDescription = withdraw }.testTag("share-pending-withdraw")) {
                            Text(stringResource(R.string.share_withdraw), color = c.mutedForeground)
                        }
                    }
                }
            }
        }
        if (!p.loading && !p.failed && p.people.isEmpty()) {
            Txt(stringResource(R.string.share_only_you), Type.body, c.mutedForeground, Modifier.padding(vertical = 4.dp).testTag("share-only-you"))
        }
        // @feature:share.leave
        if (p.canLeave) {
            TextButton(
                onClick = { onAsk(PeopleAsk.Leave) },
                enabled = !state.busy,
                modifier = Modifier.align(Alignment.End).padding(top = 8.dp).testTag("share-leave"),
            ) { Text(stringResource(R.string.share_leave_more), color = c.destructive) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PersonRow(p: SharePerson, busy: Boolean, onDetails: (String) -> Unit, onAsk: (PeopleAsk) -> Unit, onRemove: (SharePerson) -> Unit) {
    val c = LocalColors.current
    val name = nameOf(p)
    val hasMenu = !p.invited && (p.canMakeOwner || p.canRemove)
    var menu by remember { mutableStateOf(false) }
    val details = stringResource(R.string.share_details_label, name)
    val withdraw = stringResource(R.string.share_withdraw_label, p.email ?: name)
    val options = stringResource(R.string.share_role_label, name, roleWords(p.role))
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(
                role = Role.Button,
                onClickLabel = details,
                onLongClickLabel = options,
                onLongClick = if (hasMenu && !busy) ({ menu = true }) else null,
                onClick = { onDetails(p.id) },
            )
            .padding(vertical = 6.dp)
            .testTag(if (p.invited) "share-invited" else "share-member"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PersonAvatar(p.avatar, 36.dp, Type.label)
        Spacer(Modifier.width(12.dp))
        WordsAndEnd(words = {
            Column {
                NameAndMarks(6.dp, name = { Txt(name, Type.body, c.foreground, it, maxLines = atLarge()) }) {
                    if (p.agent) AgentBadge()
                    if (p.me) Txt("(" + stringResource(R.string.share_you) + ")", Type.body, c.mutedForeground)
                    // @feature:share.security-code
                    if (p.keyChanged) KeyWarning(14)
                }
                p.email?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = atLarge()) }
            }
        }) {
            when {
                p.invited && p.canRemove -> TextButton(onClick = { onRemove(p) }, enabled = !busy, modifier = Modifier.semantics { contentDescription = withdraw }.testTag("share-withdraw")) {
                    Text(stringResource(R.string.share_withdraw), color = c.mutedForeground)
                }
                hasMenu -> Box {
                    val role = roleWords(p.role)
                    val label = stringResource(R.string.share_role_label, name, role)
                    TextButton(
                        onClick = { menu = true },
                        enabled = !busy,
                        contentPadding = PaddingValues(horizontal = 8.dp),
                        modifier = Modifier.semantics { contentDescription = label }.testTag("share-member-role"),
                    ) {
                        Text(role, color = c.mutedForeground)
                        Spacer(Modifier.width(2.dp))
                        Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
                    }
                    EnsydoMenu(menu, { menu = false }, Modifier.testTag("share-member-menu")) {
                        if (p.canMakeOwner) EnsydoMenuItem(stringResource(R.string.share_make_owner), "share-make-owner") { onAsk(PeopleAsk.MakeOwner(p)) }
                        if (p.canMakeOwner && p.canRemove) MenuLine()
                        if (p.canRemove) {
                            EnsydoMenuItem(stringResource(R.string.share_remove, p.email ?: name), "share-remove", destructive = true, lines = 3) { onAsk(PeopleAsk.Remove(p)) }
                        }
                    }
                }
                else -> Txt(roleWords(p.role), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 8.dp))
            }
        }
    }
}

/** The Agent badge next to an agent's name. */
@Composable
private fun AgentBadge() {
    val c = LocalColors.current
    Row(
        Modifier.background(c.fillQuiet, RoundedCornerShape(Radii.radiusPill)).padding(horizontal = 4.dp).testTag("share-agent-badge"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Ico(LucidePaths.Bot, c.mutedForeground, 12.dp)
        Txt(stringResource(R.string.agent_badge), Type.xs, c.mutedForeground)
    }
}

/** The warning that a person's key changed (the web's TriangleAlert), labelled for screen readers. */
@Composable
private fun KeyWarning(size: Int) {
    val c = LocalColors.current
    val label = stringResource(R.string.share_key_changed_short)
    Ico(LucidePaths.TriangleAlert, c.destructive, size.dp, modifier = Modifier.semantics { contentDescription = label }.testTag("share-key-changed"))
}

/**
 * A person's details instead of the list (ShareDialog.svelte `personDetails`): Back, their
 * circle, name, address and role, the warning when their key changed, and their security code
 * in groups of four to compare with the one on their phone.
 */
// @feature:share.security-code
@Composable
fun PersonDetails(p: SharePerson, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val name = nameOf(p)
    Column(modifier.fillMaxWidth().testTag("share-person-details"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        TextButton(onClick = onBack, contentPadding = PaddingValues(horizontal = 8.dp), modifier = Modifier.testTag("share-details-back")) {
            Ico(LucidePaths.ChevronLeft, c.foreground, 16.dp)
            Spacer(Modifier.width(4.dp))
            Text(stringResource(R.string.action_back), color = c.foreground)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            PersonAvatar(p.avatar, 48.dp, Type.sheetTitle)
            Spacer(Modifier.width(12.dp))
            Column {
                NameAndMarks(6.dp, name = { Txt(name, Type.rowMedium, c.foreground, it, maxLines = atLarge()) }) {
                    if (p.agent) AgentBadge()
                }
                if (!p.agent) p.email?.let { Txt(it, Type.body, c.mutedForeground, maxLines = atLarge()) }
                Txt(roleWords(p.role), Type.xs, c.mutedForeground)
            }
        }
        if (p.keyChanged) {
            Row(Modifier.testTag("share-details-key-changed"), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Ico(LucidePaths.TriangleAlert, c.destructive, 16.dp)
                Txt(stringResource(R.string.share_key_changed, p.email ?: name), Type.body, c.destructive, maxLines = 5)
            }
        }
        if (p.fingerprint.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Txt(stringResource(R.string.share_security_code), Type.rowMedium, c.foreground)
                // 8 groups of 4, two rows, as the web's (and Settings › Profile's).
                val groups = p.fingerprint.split(' ')
                Column(
                    Modifier.fillMaxWidth()
                        .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                        .padding(horizontal = 12.dp, vertical = 8.dp)
                        .testTag("share-security-code")
                        .clearAndSetSemantics { contentDescription = p.fingerprint },
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    for (line in groups.chunked(4)) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                            for (g in line) Txt(g, Type.body.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace), c.foreground)
                        }
                    }
                }
                if (!p.me) Txt(stringResource(R.string.share_security_hint), Type.xs, c.mutedForeground, maxLines = 3)
            }
        }
    }
}

/**
 * The people part's questions (stock M3 dialogs, as the web's AlertDialogs): remove someone,
 * hand the list over, leave it. [area]: an area's words. [name]: the list's.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun PeopleAskDialog(ask: PeopleAsk, people: SharePeople, name: String, area: Boolean, onYes: () -> Unit, onNo: () -> Unit) {
    val c = LocalColors.current
    val list = name.ifEmpty { stringResource(R.string.untitled) }
    val (title, text, yes) = when (ask) {
        is PeopleAsk.Remove -> Triple(
            stringResource(R.string.share_remove_title, ask.person.email ?: nameOf(ask.person), list),
            stringResource(if (area) R.string.share_area_remove_desc else R.string.share_remove_desc),
            stringResource(R.string.share_remove_confirm),
        )
        is PeopleAsk.MakeOwner -> Triple(
            stringResource(R.string.share_make_owner_title, ask.person.email ?: nameOf(ask.person)),
            stringResource(if (area) R.string.share_area_make_owner_desc else R.string.share_make_owner_desc, list),
            stringResource(R.string.share_make_owner_confirm),
        )
        // LeaveListDialog: "Stop watching" for a list the user only watches.
        PeopleAsk.Leave -> Triple(
            stringResource(if (people.watching) R.string.unwatch_title else R.string.leave_title, list),
            people.ownerName?.let { stringResource(if (people.watching) R.string.unwatch_desc else R.string.leave_desc, it) }
                ?: stringResource(if (people.watching) R.string.unwatch_desc_owner else R.string.leave_desc_owner),
            stringResource(if (people.watching) R.string.routine_unwatch else R.string.share_leave),
        )
    }
    val destructive = ask !is PeopleAsk.MakeOwner
    AlertDialog(
        onDismissRequest = onNo,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("share-people-ask"),
        title = { Text(title) },
        text = { Text(text) },
        dismissButton = {
            TextButton(onClick = onNo, modifier = Modifier.testTag("share-people-ask-no")) { Text(stringResource(R.string.action_cancel), color = LocalColors.current.foreground) }
        },
        confirmButton = {
            TextButton(onClick = onYes, modifier = Modifier.testTag("share-people-ask-yes")) {
                Text(yes, color = if (destructive) c.destructive else c.primaryText)
            }
        },
    )
}
