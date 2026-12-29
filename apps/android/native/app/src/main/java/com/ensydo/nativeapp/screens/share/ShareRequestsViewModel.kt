package com.ensydo.nativeapp.screens.share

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

/** What the share requests draw: the core's rows and what this device is doing with them. */
@Immutable
data class ShareRequestsState(
    val model: ShareRequestsModel = ShareRequestsModel(),
    /** Closed without an answer, this start: asked again at the next one. */
    val later: Set<String> = emptySet(),
    /** The request being answered: its buttons wait. */
    val answering: String? = null,
    /** The last answer failed. */
    val failed: Boolean = false,
    /** The last Accept was refused: the person or their key isn't the one shown; look again. */
    val keyChanged: Boolean = false,
) {
    /** The sheet's request: the first one not answered nor put off. */
    val asking: ShareRequestRow? get() = model.requests.firstOrNull { !it.accepted && it.requestId !in later }

    /** Those accepted, waiting for the invitation ("Joining …"). */
    val waiting: List<ShareRequestRow> get() = model.requests.filter { it.accepted }
}

/**
 * Share requests (ShareRequests.svelte; servers without user discovery): the core's invitations
 * screen's `requests` while [active] (signed in), answered through the core's sharing events
 * `acceptRequest` (with the security code shown) and `declineRequest`; those to join a group
 * (`groupRequests`) through its groups events of the same names.
 */
class ShareRequestsViewModel(private val screens: ScreenSource) : ViewModel() {
    private val _state = MutableStateFlow(ShareRequestsState())
    val state: StateFlow<ShareRequestsState> = _state.asStateFlow()

    private val changed = MutableStateFlow(0L)
    private var watch: AutoCloseable? = null

    @Volatile private var shown = false

    init {
        viewModelScope.launch(Dispatchers.Default) {
            changed.collectLatest {
                val json = if (!shown) null else screens.read(KEY)
                val model = try {
                    json?.let(::JSONObject)?.takeIf { it.optString("screen") == "invitations" }?.let(ShareRequestsModel::parse)
                } catch (e: JSONException) {
                    null
                }
                _state.update { it.copy(model = model ?: ShareRequestsModel()) }
            }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.checkins.collect(::ended)
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.groupsDone.collect(::ended)
        }
    }

    private fun ended(json: String) {
        val done = ShareRequestDone.parse(json) ?: return
        if (shown) _state.update { it.copy(answering = null, failed = !done.ok && !done.keyChanged, keyChanged = done.keyChanged) }
    }

    /** Signed in with an account: the requests are shown; else none, and nothing of the last account's stays. */
    fun active(on: Boolean) {
        if (on == (watch != null)) return
        shown = on
        if (on) {
            watch = screens.watch(KEY) { changed.update { it + 1 } }
        } else {
            watch?.close()
            watch = null
            _state.value = ShareRequestsState()
        }
        changed.update { it + 1 }
    }

    fun accept(row: ShareRequestRow) {
        if (_state.value.answering != null || row.fingerprint.isEmpty()) return
        send(row, true)
    }

    fun decline(row: ShareRequestRow) {
        if (_state.value.answering != null) return
        send(row, false)
    }

    /** The sheet closed without an answer: asked again at the next start. */
    fun later(row: ShareRequestRow) = _state.update { if (it.answering != null) it else it.copy(later = it.later + row.requestId, failed = false, keyChanged = false) }

    private fun send(row: ShareRequestRow, yes: Boolean) {
        val now = System.currentTimeMillis()
        _state.update { it.copy(answering = row.requestId, failed = false, keyChanged = false) }
        screens.send {
            JSONObject().put("feature", if (row.toGroup) "groups" else "sharing")
                .put("event", if (yes) "acceptRequest" else "declineRequest").put("now", now)
                .put(if (row.toGroup) "request" else "requestId", row.requestId)
                // What's trusted and noted is what was shown: the core refuses anything else.
                .apply {
                    if (yes) {
                        put("expectedFingerprint", row.fingerprint).put("from", row.fromId).put(if (row.toGroup) "group" else "spaceId", row.spaceId)
                            .put("keyChanged", row.keyChanged)
                        row.email?.let { put("email", it) }
                    }
                }
        }
    }

    override fun onCleared() {
        watch?.close()
    }

    companion object {
        /** The core's invitations screen, which carries the requests. */
        val KEY: String = JSONObject().put("screen", "invitations").toString()
    }
}
