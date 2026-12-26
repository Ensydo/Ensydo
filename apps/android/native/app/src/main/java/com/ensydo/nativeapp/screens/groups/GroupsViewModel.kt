package com.ensydo.nativeapp.screens.groups

import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.screens.share.Contact
import com.ensydo.nativeapp.screens.share.InviteAsk
import com.ensydo.nativeapp.screens.share.InviteMode
import com.ensydo.nativeapp.screens.share.SharingDone
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Locale

/** Why a change didn't go through, in the web's words (GroupPage.svelte `failed`, ShareInviteNew's `error`). */
enum class GroupsError { AlreadyMember, Full, TooMany, Unconfirmed, NoRoom, Offline }

/**
 * What Settings › Groups shows besides the core's groups: [busy] while a change is on its way,
 * the [error] of the last one and how many went wrong so far ([failures]), the [ask] after an invitation (a changed key, no account), the
 * address the server can't email ([noMail]), the leave dialog's lists ([leaving], open while not
 * null), the user's [contacts] for suggestions; [sent], [created] and [renamed] count what went
 * through (a field clears), [gone] is the group just ended or left (its page closes).
 */
@Immutable
data class GroupsUi(
    val busy: Boolean = false,
    val error: GroupsError? = null,
    val failures: Int = 0,
    val ask: InviteAsk? = null,
    val noMail: String? = null,
    val leaving: List<OwnedList>? = null,
    val contacts: List<Contact> = emptyList(),
    val sent: Int = 0,
    val created: Int = 0,
    val renamed: Int = 0,
    val gone: String? = null,
)

/** What the groups pages do ([GroupsViewModel]); its own for tests and screenshots. */
interface GroupsActions {
    fun create(name: String)

    fun rename(group: String, name: String)

    fun invite(group: String, email: String)

    /** The [GroupsUi.ask] answered: [yes] invites (the key trusted, or by email). */
    fun answer(group: String, yes: Boolean)

    fun withdrawPending(group: String, pending: String)

    /** Removes [user] from the group, or withdraws their invitation. */
    fun remove(group: String, user: String)

    fun makeOwner(group: String, user: String)

    fun end(group: String)

    /** Leave group…: asks the core which of the user's lists are shared with it, then the dialog opens. */
    fun openLeave(group: String)

    fun closeLeave()

    /** Leaves, handing [handOver] (the user's lists shared with it) to the group's owner. */
    fun leave(group: String, handOver: List<String>)
}

/**
 * Settings › Groups and a group's page over the core's `groups` screen (feature `groups.manage`).
 * Every change is a groups event of the core (`features/groups.rs`); its end
 * ([ScreenSource.groupsDone]) updates [ui], read off the main thread. The groups themselves are
 * the screen's: the core asks the server again after each change.
 */
// @feature:groups.manage
class GroupsViewModel(screens: ScreenSource) : ScreenViewModel<GroupsModel>(screens, Route.Groups.coreKey), GroupsActions {
    private val _ui = MutableStateFlow(GroupsUi())
    val ui: StateFlow<GroupsUi> = _ui.asStateFlow()

    /** The event this page sent and waits for (only one at a time), and the address it invited. */
    private var waiting: String? = null
    private var invited: String? = null

    override fun parse(json: JSONObject) = GroupsModel.parse(json)

    init {
        // Subscribed at once (undispatched), before anything is sent, so no end is missed.
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.groupsDone.collect { json -> GroupsDone.parse(json)?.let(::ended) }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.checkins.collect { json ->
                val o = SharingDone.parse(json)?.outcome
                if (o is SharingDone.Outcome.Contacts) _ui.update { it.copy(contacts = o.contacts) }
            }
        }
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "sharing").put("event", "contacts").put("now", now) }
    }

    private fun send(event: String, vararg fields: Pair<String, Any?>) {
        val now = System.currentTimeMillis()
        waiting = event
        _ui.update { it.copy(busy = true, error = null, noMail = null) }
        screens.send {
            JSONObject().put("feature", "groups").put("event", event).put("now", now).also { e ->
                for ((k, v) in fields) if (v != null) e.put(k, v)
            }
        }
    }

    private fun busy() = _ui.value.busy

    override fun create(name: String) {
        if (name.isBlank() || busy()) return
        send("create", "name" to name.trim())
    }

    override fun rename(group: String, name: String) {
        if (name.isBlank() || busy()) return
        send("rename", "group" to group, "name" to name.trim())
    }

    override fun invite(group: String, email: String) {
        if (email.isBlank() || busy()) return
        invited = email.trim()
        _ui.update { it.copy(ask = null) }
        send("invite", "group" to group, "email" to email.trim())
    }

    override fun answer(group: String, yes: Boolean) {
        val ask = _ui.value.ask ?: return
        _ui.update { it.copy(ask = null) }
        if (!yes) return
        invited = ask.email
        when (ask) {
            is InviteAsk.KeyChanged -> send("invite", "group" to group, "email" to ask.email, "trustedFingerprint" to ask.fingerprint)
            is InviteAsk.NoAccount -> send("inviteByEmail", "group" to group, "email" to ask.email, "locale" to emailLocale())
        }
    }

    override fun withdrawPending(group: String, pending: String) = send("withdrawPending", "group" to group, "pending" to pending)

    override fun remove(group: String, user: String) = send("remove", "group" to group, "user" to user)

    override fun makeOwner(group: String, user: String) = send("makeOwner", "group" to group, "user" to user)

    override fun end(group: String) = send("end", "group" to group)

    override fun openLeave(group: String) = send("owned", "group" to group)

    override fun closeLeave() = _ui.update { it.copy(leaving = null) }

    override fun leave(group: String, handOver: List<String>) {
        _ui.update { it.copy(leaving = null) }
        send("leave", "group" to group, "handOver" to org.json.JSONArray(handOver))
    }

    private fun ended(done: GroupsDone) {
        if (done.call != waiting) return
        waiting = null
        val o = done.outcome
        if (o is GroupsDone.Outcome.Failed) Log.w(TAG, "${done.call}: ${o.code}")
        _ui.update { s ->
            val idle = s.copy(busy = false)
            when {
                o is GroupsDone.Outcome.Failed && done.call == "owned" -> idle.copy(leaving = emptyList())
                o is GroupsDone.Outcome.Failed -> idle.copy(error = errorOf(o), failures = s.failures + 1)
                o is GroupsDone.Outcome.Created -> idle.copy(created = s.created + 1)
                o is GroupsDone.Outcome.Owned -> idle.copy(leaving = o.lists)
                // As the server invites (ShareInviteNew.svelte); one that can't email: its address to pass on.
                o is GroupsDone.Outcome.NoAccount && o.invites == InviteMode.NoMail -> idle.copy(noMail = o.email)
                o is GroupsDone.Outcome.NoAccount -> idle.copy(ask = InviteAsk.NoAccount(o.email, o.invites, o.discovery))
                o is GroupsDone.Outcome.KeyChanged -> idle.copy(ask = InviteAsk.KeyChanged(o.email ?: invited.orEmpty(), o.fingerprint))
                o is GroupsDone.Outcome.NoMail -> idle.copy(noMail = invited)
                o is GroupsDone.Outcome.Invited || o is GroupsDone.Outcome.InvitedByEmail -> idle.copy(sent = s.sent + 1)
                done.call == "rename" -> idle.copy(renamed = s.renamed + 1)
                done.call == "end" || done.call == "leave" -> idle.copy(gone = done.group)
                else -> idle
            }
        }
    }

    companion object {
        private const val TAG = "EnsydoGroups"

        /** The language of an invitation by email: this device's, where the server has one. */
        internal fun emailLocale(): String = if (Locale.getDefault().language == "de") "de" else "en"

        /** The web's words for a failure's code. */
        internal fun errorOf(f: GroupsDone.Outcome.Failed): GroupsError = when {
            f.code == "already_member" -> GroupsError.AlreadyMember
            f.code == "group_full" -> GroupsError.Full
            f.code == "email_unconfirmed" -> GroupsError.Unconfirmed
            f.code == "too_many_attempts" || f.status == 429 -> GroupsError.TooMany
            // The owner's account has no room for a list handed over on leaving: still in the group.
            f.status == 413 -> GroupsError.NoRoom
            else -> GroupsError.Offline
        }

        /** At most this many suggestions (the web's). */
        private const val SUGGESTIONS = 5

        /**
         * The web's suggestions (GroupPage.svelte `suggestions`): nothing while a change is on its
         * way; else the contacts whose address holds what's typed (not exactly it) and who aren't
         * in [group] or invited to it, in the core's order.
         */
        internal fun suggest(contacts: List<Contact>, typed: String, group: GroupItem, busy: Boolean): List<Contact> {
            val t = typed.trim().lowercase()
            if (t.isEmpty() || busy) return emptyList()
            val taken = group.people.map { it.id }.toSet()
            val emails = group.pending.map { it.email.lowercase() }.toSet()
            return contacts.asSequence()
                .filter { c -> c.email.contains(t, ignoreCase = true) && !c.email.equals(t, ignoreCase = true) }
                .filter { c -> c.userId !in taken && c.email.lowercase() !in emails }
                .take(SUGGESTIONS)
                .toList()
        }
    }
}
