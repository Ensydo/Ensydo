package com.ensydo.nativeapp.screens.invitations

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/** What the invitations draw: the core's model and what this device is doing with it. */
@Immutable
data class InvitationsState(
    val model: InvitationsModel = InvitationsModel(),
    /** The invitation being answered: its buttons wait. */
    val answering: String? = null,
    /** The invitation whose Accept asked for a name first (the name sheet shows). */
    val naming: InvitationRow? = null,
    /** Several invitations: their sheet shows. */
    val sheet: Boolean = false,
    /** The last answer failed (InvitationBanner.svelte's warning). */
    val failed: Boolean = false,
    /** Who invites to the group, or their key, isn't what was shown any more: look again. */
    val keyChanged: Boolean = false,
)

/** Where an accepted invitation goes: the Routines page, or the list. */
@Immutable
data class Opened(val spaceId: String, val routines: Boolean)

/**
 * The invitations to shared lists (the web's InvitationBanner and sidebar Invitations): the
 * core's invitations screen while [active] (signed in: the core asks the server then), and the
 * answers through the core's sharing events (`accept` with the fingerprint shown, `decline`,
 * and `updateProfile` for the name asked first). An accepted list asks for a sync ([onSync]) and
 * waits in [opened] until it's opened ([OpenAccepted], once it's here) and [openedDone] says so.
 * A group's go through the core's groups events (`acceptInvitation`, `declineInvitation`): the
 * core syncs, and its lists just come, as there's no single one to open.
 * [onWaiting] hears which lists' and groups' wait whenever that may have changed (for the
 * notification while the app is out of view), off the main thread.
 */
class InvitationsViewModel(
    private val screens: ScreenSource,
    private val onWaiting: (Set<String>) -> Unit = {},
    private val onSync: () -> Unit,
) : ViewModel() {
    private val _state = MutableStateFlow(InvitationsState())
    val state: StateFlow<InvitationsState> = _state.asStateFlow()

    private val _opened = MutableStateFlow<Opened?>(null)
    val opened: StateFlow<Opened?> = _opened.asStateFlow()

    private val changed = MutableStateFlow(0L)
    private var watch: AutoCloseable? = null

    /** Shown: set before watching, as the watch may tell a change before it returns. */
    @Volatile private var shown = false

    /** The invitation accepted last, for where it opens. */
    private var accepting: InvitationRow? = null

    init {
        viewModelScope.launch(Dispatchers.Default) {
            changed.collectLatest {
                val json = if (!shown) null else screens.read(InvitationsModel.KEY)
                val model = try {
                    json?.let(::JSONObject)?.takeIf { it.optString("screen") == "invitations" }?.let { j ->
                        InvitationsModel.waiting(j)?.let(onWaiting)
                        InvitationsModel.parse(j)
                    }
                } catch (e: JSONException) {
                    null
                }
                _state.update { s ->
                    val m = model ?: InvitationsModel()
                    s.copy(model = m, sheet = s.sheet && m.invitations.size > 1)
                }
            }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.checkins.collect { json -> InvitationDone.parse(json)?.let(::after) }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.groupsDone.collect { json -> InvitationDone.parse(json)?.let(::after) }
        }
    }

    /**
     * Signed in with an account: the invitations are asked for and shown; else none, and nothing
     * of the last account's stays (its name sheet, an answer on its way, a list waiting to open).
     */
    fun active(on: Boolean) {
        if (on == (watch != null)) return
        shown = on
        if (on) {
            watch = screens.watch(InvitationsModel.KEY) { changed.update { it + 1 } }
        } else {
            watch?.close()
            watch = null
            accepting = null
            _opened.value = null
            _state.value = InvitationsState()
        }
        changed.update { it + 1 }
    }

    /** Accept tapped: asks for a name first while the profile has none. */
    fun accept(row: InvitationRow) {
        val s = _state.value
        if (s.answering != null || !row.canAccept) return
        if (s.model.askName) {
            _state.update { it.copy(naming = row) }
            return
        }
        send(row, true)
    }

    fun decline(row: InvitationRow) {
        if (_state.value.answering != null) return
        send(row, false)
    }

    /** The name sheet's Save: the name goes into the profile, then the invitation is accepted. */
    fun saveName(name: String) {
        val row = _state.value.naming ?: return
        if (name.isBlank()) return
        val now = System.currentTimeMillis()
        _state.update { it.copy(answering = row.shareId) }
        screens.send {
            JSONObject().put("feature", "sharing").put("event", "updateProfile").put("now", now)
                .put("changes", JSONObject().put("name", name))
        }
    }

    /** The name sheet's Accept without a name. */
    fun skipName() {
        val row = _state.value.naming ?: return
        _state.update { it.copy(naming = null) }
        send(row, true)
    }

    fun closeName() = _state.update { if (it.answering != null) it else it.copy(naming = null) }

    fun showAll(on: Boolean) = _state.update { it.copy(sheet = on && it.model.invitations.size > 1) }

    fun dismissFailed() = _state.update { it.copy(failed = false, keyChanged = false) }

    /** The accepted list was opened (or left): [opened] is cleared. */
    fun openedDone() {
        _opened.value = null
    }

    private fun send(row: InvitationRow, yes: Boolean) {
        val now = System.currentTimeMillis()
        if (yes) accepting = row
        _state.update { it.copy(answering = row.shareId, failed = false, keyChanged = false) }
        if (row.kind == InviteKind.Group) {
            sendGroup(row, yes, now)
            return
        }
        screens.send {
            JSONObject().put("feature", "sharing").put("event", if (yes) "accept" else "decline").put("now", now)
                .put("shareId", row.shareId)
                // The keys joined are the ones shown: the core refuses others (key_changed).
                .apply { if (yes && row.fingerprint.isNotEmpty()) put("expectedFingerprint", row.fingerprint) }
                // And the list joined is the one shown (else share_gone).
                .apply { if (yes && row.spaceId.isNotEmpty()) put("spaceId", row.spaceId) }
        }
    }

    // @feature:share.groups
    private fun sendGroup(row: InvitationRow, yes: Boolean, now: Long) = screens.send {
        JSONObject().put("feature", "groups").put("event", if (yes) "acceptInvitation" else "declineInvitation").put("now", now)
            .put("invite", row.shareId)
            // The group and the keys joined are the ones shown; a changed key only with its warning.
            .apply {
                if (yes) put("group", row.spaceId).put("expectedFingerprint", row.fingerprint).put("keyChanged", row.keyChanged)
            }
    }

    private fun after(done: InvitationDone) {
        // Signed out meanwhile: the answer was the last account's.
        if (!shown) return
        when (done) {
            is InvitationDone.Profile -> {
                // Named (or not, offline): the invitation is accepted either way, as the web lets it be.
                val row = _state.value.naming ?: return
                _state.update { it.copy(naming = null, answering = null) }
                send(row, true)
            }
            is InvitationDone.Joined -> {
                val row = accepting?.takeIf { it.shareId == done.shareId }
                accepting = null
                _state.update { it.copy(answering = null, sheet = false) }
                _opened.value = Opened(done.spaceId, row?.opensRoutines == true)
                viewModelScope.launch(Dispatchers.Main) { onSync() }
            }
            is InvitationDone.Answered -> _state.update { it.copy(answering = null) }
            is InvitationDone.Failed -> _state.update { it.copy(answering = null, failed = !done.keyChanged, keyChanged = done.keyChanged) }
        }
    }

    override fun onCleared() {
        watch?.close()
    }
}
