package com.ensydo.nativeapp.screens.share

import android.content.ClipData
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MenuRow
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordsAndEnd
import com.ensydo.nativeapp.ui.account.ConfirmEmailBody
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.FormError
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.lucide.UserPlus
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.SheetGroup
import com.ensydo.nativeapp.ui.SheetGroups
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.SheetText
import com.ensydo.nativeapp.ui.tap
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
import java.util.Locale

/**
 * Inviting people to list [listId] through the core's sharing flows (`invite`, then on a changed
 * key `invite` with the fingerprint the user trusted, or on no account `inviteByEmail`), and this
 * user's `contacts` for suggestions. Their ends come back as the driver's sharing notifications
 * ([ScreenSource.checkins]), read off the main thread; what went out is told on [sent].
 */
class ListInviteViewModel(private val screens: ScreenSource, private val listId: String) : ViewModel() {
    private val _state = MutableStateFlow(ListInviteState())
    val state: StateFlow<ListInviteState> = _state.asStateFlow()

    private val _sent = MutableSharedFlow<Sent>(extraBufferCapacity = 8)

    /** Each invitation that went out (to an account, or by email). */
    val sent: SharedFlow<Sent> = _sent.asSharedFlow()

    private val typed = MutableStateFlow("")

    /** The list's people: the core's members screen, shown while the sheet is (the core asks the server). */
    private val peopleChanged = MutableStateFlow(0L)
    private val peopleKey = ListPeople.key(listId)
    private val watch = screens.watch(peopleKey) { peopleChanged.update { it + 1 } }

    init {
        viewModelScope.launch(Dispatchers.Default) {
            peopleChanged.collectLatest {
                val json = screens.read(peopleKey)?.let(::JSONObject)
                val people = try {
                    json?.takeIf { it.optString("screen") == "members" }?.let(ListPeople::parse)
                } catch (e: JSONException) {
                    null
                }
                if (people != null) _state.update { it.with(people) }
            }
        }
        // Subscribed at once (undispatched), before the contacts are asked for, so no end is
        // missed; each one is parsed on Default.
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.checkins.collect { json ->
                val done = SharingDone.parse(json) ?: return@collect
                var went: Sent? = null
                _state.update { s -> s.after(done, listId).let { (next, sent) -> went = sent; next } }
                went?.let { _sent.emit(it) }
            }
        }
        viewModelScope.launch(Dispatchers.Default) {
            typed.collectLatest { t -> _state.update { it.typing(t) } }
        }
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "sharing").put("event", "contacts").put("now", now) }
    }

    /** Invites [address] (typed, or a contact picked); nothing while one is on its way. */
    fun add(address: String) {
        if (address.isBlank() || _state.value.busy) return
        val now = System.currentTimeMillis()
        _state.update { it.adding(address) }
        screens.send { invite(now, address) }
    }

    /** The account's email got confirmed: the invite field is back. */
    fun confirmed() {
        _state.update { it.confirmed() }
    }

    /** Who is added next only looks at the list ([looks]), or can change it. */
    fun role(looks: Boolean) = _state.update { it.copy(looks = looks) }

    /** What's typed in the field, for the suggestions. */
    fun type(text: String) {
        typed.value = text
    }

    /** The ask answered: [yes] sends the invitation again (the key trusted, or by email). */
    fun answer(yes: Boolean) {
        val ask = _state.value.ask ?: return
        val now = System.currentTimeMillis()
        val locale = emailLocale()
        _state.update { it.answered(yes) }
        if (!yes) return
        screens.send {
            when (ask) {
                is InviteAsk.KeyChanged -> invite(now, ask.email).put("trustedFingerprint", ask.fingerprint)
                is InviteAsk.NoAccount -> JSONObject().put("feature", "sharing").put("event", "inviteByEmail").put("now", now)
                    .put("list", listId).put("email", ask.email).put("locale", locale).looking()
            }
        }
    }

    override fun onCleared() {
        watch.close()
    }

    private fun invite(now: Long, email: String) =
        JSONObject().put("feature", "sharing").put("event", "invite").put("now", now).put("list", listId).put("email", email).looking()

    /** The invitation is to look only, when that's what was picked. */
    private fun JSONObject.looking(): JSONObject = if (_state.value.looks) put("role", "viewer") else this

    private companion object {
        /** The language of an invitation by email: `de` or `en`, as the app's. */
        fun emailLocale(): String = if (Locale.getDefault().language == "de") "de" else "en"
    }
}

/** The invite part's view model for [listId] while it shows, cleared with it. */
@Composable
internal fun rememberListInvite(screens: ScreenSource, listId: String): ListInviteViewModel {
    val store = remember(screens, listId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    return viewModel(owner) { ListInviteViewModel(screens, listId) }
}

/**
 * Inviting someone to list [listId] (ShareDialog.svelte's add field, ShareInviteNew.svelte):
 * an address with Add, this user's contacts that match it, what went out from here, and the
 * questions an invitation asks (a changed key to trust, no account to email). [server] is the
 * address a server that can't email gives to pass on (null: none shown). [onDone] hears each
 * invitation that went out. Self-contained, for any Share sheet: it keeps its own state while
 * it shows.
 */
// @feature:share.invite @feature:share.invite-by-email @feature:share.trust-new-key
@Composable
fun ListInvite(screens: ScreenSource, listId: String, server: String?, onDone: (Sent) -> Unit, modifier: Modifier = Modifier) {
    ListInvite(rememberListInvite(screens, listId), server, onDone, modifier)
}

/** [ListInvite] over its view model [vm] (kept by the sheet while a person's details show). [area]: an area's words; [showSent]: what went out from here, for a sheet that doesn't show the list's people. */
@Composable
fun ListInvite(
    vm: ListInviteViewModel,
    server: String?,
    onDone: (Sent) -> Unit,
    modifier: Modifier = Modifier,
    area: Boolean = false,
    showSent: Boolean = true,
    confirmFirst: Boolean = false,
    onConfirm: () -> Unit = {},
) {
    val state by vm.state.collectAsState()
    val done by rememberUpdatedState(onDone)
    LaunchedEffect(vm) { vm.sent.collect { done(it) } }
    ListInviteContent(state, server, onAdd = vm::add, onType = vm::type, onAnswer = vm::answer, modifier = modifier, area = area, showSent = showSent, confirmFirst = confirmFirst, onConfirm = onConfirm, onRole = vm::role)
}

/**
 * [ListInvite] drawn from its [state]: the field, the error, the suggestions, a server without
 * mail, what went out, and the ask. [confirmFirst]: the account's email must be confirmed before
 * anyone is invited, so "Confirm your email first" with Confirm ([onConfirm]) is in the field's place.
 */
@Composable
fun ListInviteContent(
    state: ListInviteState,
    server: String?,
    onAdd: (String) -> Unit,
    onType: (String) -> Unit,
    onAnswer: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    area: Boolean = false,
    showSent: Boolean = true,
    confirmFirst: Boolean = false,
    onConfirm: () -> Unit = {},
    onRole: (Boolean) -> Unit = {},
) {
    val c = LocalColors.current
    // The ask is a sheet of its own; with nothing else to show (who only watches) there's no empty group.
    val error = state.error?.takeUnless { confirmFirst && it == InviteError.Unconfirmed }
    val any = state.people.canInvite || error != null || state.suggestions.isNotEmpty() || state.noMail != null || (showSent && state.sent.isNotEmpty())
    if (any) SheetGroup(modifier.testTag("list-invite")) {
        // Only an owner or an editor invites (ShareDialog.svelte `canInvite`).
        if (state.people.canInvite && confirmFirst) {
            ConfirmFirst(onConfirm)
        } else if (state.people.canInvite) {
            SomeoneNew(onAdd, tag = "list-invite", open = true, enabled = !state.busy, onType = onType)
            // What they'll be able to do, said in full. Not before the list's people came: a routine's Share asks its own way.
            if (state.people.known && !state.people.routine) AddingRole(state.looks, area, enabled = !state.busy, onRole = onRole)
        }
        error?.let { e ->
            val words = when (e) {
                InviteError.AlreadyMember -> if (area) R.string.share_area_already_member else R.string.share_already_member
                InviteError.TooMany -> R.string.share_too_many
                InviteError.Unconfirmed -> R.string.share_confirm_email_first
                InviteError.LookUnsupported -> R.string.share_look_unsupported
                InviteError.Offline -> R.string.settings_offline
            }
            FormError(stringResource(words), "list-invite-error")
        }
        if (state.suggestions.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().testTag("list-invite-suggestions")) {
                SectionLabel(stringResource(R.string.share_suggestions))
                for (s in state.suggestions) {
                    PersonLine(
                        LucidePaths.User,
                        s.name,
                        null,
                        Modifier.tap(enabled = !state.busy) { onAdd(s.email) }.testTag("list-invite-suggestion"),
                        under = s.email.takeIf { it != s.name },
                    )
                }
            }
        }
        state.noMail?.let { address ->
            Txt(stringResource(R.string.share_new_none, address), Type.body, c.foreground, Modifier.announced().testTag("list-invite-none"), maxLines = 3)
            NoMail(server)
        }
        if (showSent && state.sent.isNotEmpty()) {
            // Where the list's people will be: for now, who was invited from here.
            Column(Modifier.fillMaxWidth().testTag("list-invite-sent")) {
                for (s in state.sent) {
                    val label = when {
                        s.via == SentVia.Account -> R.string.share_pending
                        // Without user discovery every one reads the same (PendingInvites.svelte).
                        !state.discovery -> R.string.share_pending_waiting
                        s.via == SentVia.Email -> R.string.share_pending_email
                        else -> R.string.share_pending_admin
                    }
                    PersonLine(if (s.via == SentVia.Account) LucidePaths.User else LucidePaths.Mail, s.email, stringResource(label), Modifier.testTag("list-invite-sent-row"))
                }
            }
        }
    }
    state.ask?.let { a -> InviteAskDialog(a, onYes = { onAnswer(true) }, onNo = { onAnswer(false) }, tag = "list-invite") }
}

/** What a group of the sheet holds, over it: small and grey (as the sheets' field labels). */
@Composable
internal fun SectionLabel(text: String) {
    Txt(text, Type.meta, LocalColors.current.mutedForeground, Modifier.padding(bottom = 2.dp).semantics { heading() })
}

/** A person: a circle with [icon], their [email] (or name) with [under] it, and [trailing] words on the right. */
@Composable
private fun PersonLine(icon: List<String>, email: String, trailing: String?, modifier: Modifier, under: String? = null) {
    val c = LocalColors.current
    Row(
        modifier.fillMaxWidth().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(28.dp).background(c.fillQuiet, CircleShape), contentAlignment = Alignment.Center) { Ico(icon, c.foreground, 15.dp) }
        WordsAndEnd(10.dp, words = {
            Column {
                Txt(email, Type.body, c.foreground, maxLines = atLarge())
                under?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = atLarge()) }
            }
        }) {
            trailing?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = atLarge(3, 2)) }
        }
    }
}

/** "Confirm your email first" with Confirm, where the address field was (ShareDialog.svelte `confirmFirst`). */
@Composable
private fun ConfirmFirst(onConfirm: () -> Unit) {
    Column(Modifier.fillMaxWidth().testTag("share-confirm-first"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(R.string.share_confirm_email_first), Type.body, LocalColors.current.foreground, maxLines = 3)
        OutlinedButton(onClick = onConfirm, modifier = Modifier.testTag("share-confirm-open")) { Text(stringResource(R.string.email_confirm_action)) }
    }
}

/** The server can't send email (ShareInviteNew.svelte, no mail): its address to pass on, with Copy. [tag] starts its test tags. */
@Composable
internal fun NoMail(server: String?, tag: String = "list-invite") {
    val c = LocalColors.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().testTag("$tag-no-mail"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(R.string.share_new_no_mail), Type.xs, c.mutedForeground, maxLines = 4)
        if (server != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Txt(
                    server,
                    Type.xs,
                    c.foreground,
                    Modifier
                        .weight(1f)
                        .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                        .testTag("$tag-address"),
                )
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(server, server)))
                            copied = true
                        }
                    },
                    modifier = Modifier.testTag("$tag-copy"),
                ) { Text(stringResource(if (copied) R.string.share_new_copied else R.string.action_copy)) }
            }
        }
    }
}

/** The top of a list's (or an [area]'s) Share sheet: "Share “{name}”" and what sharing does (the web's dialog title and description). */
@Composable
fun ListShareHead(name: String, area: Boolean = false) {
    SheetHead(stringResource(R.string.share_title, name.ifEmpty { stringResource(R.string.untitled) }), lines = 3)
    SheetText(stringResource(if (area) R.string.share_area_desc else R.string.share_desc), modifier = Modifier.padding(bottom = 6.dp))
}

/**
 * A list's (or an [area]'s: sharing it shares its lists) Share sheet: [ListInvite] under
 * [ListShareHead], then its people ([SharePeopleContent]); a person's details
 * ([PersonDetails]) in its place while they show, Back returning to it. [onPeople] hears a
 * leave or a hand-over that went through. With [confirm], an account whose email isn't
 * confirmed confirms it here first (the web's ConfirmEmail in the sheet), in the sheet's place.
 */
// @feature:share.invite @feature:share.members @feature:share.area
@Composable
fun ColumnScope.ListShareSheet(
    name: String,
    screens: ScreenSource,
    listId: String,
    server: String?,
    area: Boolean = false,
    confirm: ShareConfirm? = null,
    onPeople: (PeopleDone) -> Unit = {},
    onDone: (Sent) -> Unit,
) {
    val invite = rememberListInvite(screens, listId)
    val people = rememberSharePeople(screens, listId)
    val state by people.state.collectAsState()
    val inviting by invite.state.collectAsState()
    val told by rememberUpdatedState(onPeople)
    LaunchedEffect(people) { people.done.collect { told(it) } }
    val saved = rememberSaveableStateHolder()
    val shown = state.shown
    var confirming by rememberSaveable { mutableStateOf(false) }
    val shownFirst by rememberUpdatedState(confirm?.onShown)
    LaunchedEffect(Unit) { shownFirst?.invoke() }
    val confirmed = confirm?.confirmed == true
    LaunchedEffect(confirmed) {
        if (confirmed) {
            confirming = false
            invite.confirmed()
        }
    }
    // Confirmed here although it read as confirmed already (the server refused all the same): a
    // code went out and the confirm took it.
    val account = confirm?.account
    var codeWent by remember { mutableStateOf(false) }
    LaunchedEffect(account?.codeSent, account?.emailError, confirmed) {
        if (account?.codeSent == true) {
            codeWent = true
        } else if (codeWent && account != null && account.emailError == null && confirmed) {
            codeWent = false
            confirming = false
            invite.confirmed()
        }
    }
    // The server's refusal wins over what's known here (ShareDialog.svelte `confirmFirst`).
    val confirmFirst = confirm != null && (inviting.mustConfirm || (!confirmed && confirm.unconfirmed))
    if (confirming && confirm != null && confirmFirst) {
        // @feature:share.invite
        BackHandler { confirming = false }
        SheetForm { ConfirmEmailBody(confirm.account, confirm.email, confirm.onSend, confirm.onConfirm, onCancel = { confirming = false }) }
    } else if (shown != null) {
        BackHandler { people.details(null) }
        PersonDetails(shown, onBack = { people.details(null) }, routine = state.people.routine)
    } else {
        ListShareHead(name, area)
        SheetGroups {
            // What's typed stays while a person's details show.
            saved.SaveableStateProvider("invite") {
                ListInvite(invite, server, onDone, area = area, showSent = false, confirmFirst = confirmFirst, onConfirm = { confirming = true })
            }
            ShareAgents(screens, listId, invite, state.people)
            ShareGroups(screens, listId, name, looks = inviting.looks)
            SharePeopleContent(state, onDetails = people::details, onAsk = people::ask, onRemove = people::remove, onWithdraw = people::withdraw, onRole = people::role, onPendingRole = people::pendingRole, discovery = inviting.discovery)
            if (!area) ShareLink(screens, listId, name, state.people)
        }
    }
    state.ask?.let { a -> PeopleAskDialog(a, state.people, name, area, onYes = people::confirm, onNo = { people.ask(null) }) }
}

/** The people part's view model for [listId] while the sheet shows, cleared with it. */
@Composable
private fun rememberSharePeople(screens: ScreenSource, listId: String): SharePeopleViewModel {
    val store = remember(screens, listId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    return viewModel(owner) { SharePeopleViewModel(screens, listId) }
}

/** The list ⋮ menu's Share… (the web's list menu: its UserPlus and words). [onOpen] opens [ListShareHost]. */
// @feature:share.invite
@Composable
fun ShareListRow(onOpen: () -> Unit) {
    MenuRow(LucidePaths.UserPlus, stringResource(R.string.share_list), tag = "list-menu-share", onClick = onOpen)
}

/**
 * The Share sheet of list [listId] (named [name]; an [area]'s) while it's set; [onDismiss] closes
 * it. A leave closes it too and tells [onPeople], as a hand-over does (the host syncs).
 */
@Composable
fun ListShareHost(
    listId: String?,
    name: String,
    screens: ScreenSource,
    server: String?,
    area: Boolean = false,
    confirm: ShareConfirm? = null,
    onPeople: (PeopleDone) -> Unit = {},
    onDismiss: () -> Unit,
) {
    EnsydoSheet(visible = listId != null, onDismiss = onDismiss) {
        val (id, title) = rememberHeld(listId != null, listId to name)
        if (id != null) {
            ListShareSheet(title, screens, id, server, area, confirm, onPeople = {
                if (it == PeopleDone.Left) onDismiss()
                onPeople(it)
            }) {}
        }
    }
}
