package com.ensydo.nativeapp.ui.account

import com.ensydo.nativeapp.core.AccountNote
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject

/**
 * Runs Settings › Account › Passkeys' flows: each tap sends the core's event through [run] (the
 * app's account flows, one at a time: `started` once it's on the core), and the flow's end comes
 * back to [done]. Adding one when the server wants a fresh sign-in first (`reauth_required`) opens
 * "Confirm it's you" (the web's `withReauth`): the password or a passkey; once the core says
 * `reauthed`, the passkey is added.
 *
 * Holds no app logic: the list, the ceremony, the keys and the failures are the core's; this
 * keeps what's on the core and what the group says.
 */
class PasskeyFlows(
    private val run: (action: PasskeyAction, started: () -> Unit, event: (at: Long) -> JSONObject) -> Unit,
) {
    private val _state = MutableStateFlow(PasskeysState())
    val state: StateFlow<PasskeysState> = _state.asStateFlow()

    /** The change waiting for "Confirm it's you". */
    private var waiting: PasskeyAction? = null

    private fun send(action: PasskeyAction, extra: (JSONObject) -> JSONObject = { it }) =
        run(action, { if (action != PasskeyAction.List) _state.update { it.copy(busy = action, error = null, notice = null) } }) { at ->
            extra(JSONObject().put("feature", "account").put("event", action.event).put("now", at))
        }

    /** The group is shown: lists the passkeys. */
    fun shown() = send(PasskeyAction.List)

    /** "Add a passkey": the core asks for the system's passkey sheet. */
    // @feature:account.passkeys
    fun add() {
        if (_state.value.busy != null) return
        send(PasskeyAction.Add)
    }

    /** "Unlock with it too": the passkey's PRF output seals the master key. */
    // @feature:account.unlock-passkey
    fun enableUnlock(row: PasskeyRow) {
        if (_state.value.busy != null) return
        send(PasskeyAction.EnableUnlock) { it.put("id", row.id) }
    }

    /** Remove: asks first. */
    fun askRemove(row: PasskeyRow) = _state.update { it.copy(removing = row, error = null, notice = null) }

    fun cancelRemove() = _state.update { it.copy(removing = null) }

    fun remove() {
        val row = _state.value.removing ?: return
        if (_state.value.busy != null) return
        _state.update { it.copy(removing = null) }
        send(PasskeyAction.Remove) { it.put("id", row.id) }
    }

    /** "Confirm it's you" with the [password] of the account [email]; it goes to the core and nowhere else. */
    // @feature:account.reauth
    fun reauthPassword(email: String, password: String) {
        if (_state.value.busy != null || password.isEmpty()) return
        send(PasskeyAction.ReauthPassword) { it.put("email", email).put("password", password) }
    }

    /** "Confirm it's you" with a passkey. */
    // @feature:account.reauth
    fun reauthPasskey() {
        if (_state.value.busy != null) return
        send(PasskeyAction.ReauthPasskey)
    }

    /** "Confirm it's you" was closed: the change is dropped, and nothing changed. */
    fun closeReauth() {
        if (_state.value.busy != null) return
        waiting = null
        _state.update { it.copy(reauth = false, error = "reauth_cancelled") }
    }

    /** Signed out: none of it stays. */
    fun reset() {
        waiting = null
        _state.value = PasskeysState()
    }

    /** [action]'s flow ended with [note]. */
    fun done(action: PasskeyAction, note: AccountNote) {
        val end = (note as? AccountNote.Passkeys)?.end
        val failed = if (end == null) (note as? AccountNote.Failed)?.code ?: "failed" else null
        if (action == PasskeyAction.List) {
            _state.update { if (end is PasskeyEnd.Listed) it.copy(rows = end.rows, loadFailed = false) else it.copy(loadFailed = true) }
            return
        }
        val reauthing = action == PasskeyAction.ReauthPassword || action == PasskeyAction.ReauthPasskey
        if (failed == "reauth_required" && !reauthing) {
            waiting = action
            _state.update { it.copy(busy = null, reauth = true, error = null) }
            return
        }
        if (reauthing) {
            // The re-check's own end: two-step's `reauthed`.
            if ((note as? AccountNote.TwoStepSettings)?.end != TwoStepEnd.Reauthed) {
                val code = reauthFailure(action, note)
                _state.update { it.copy(busy = null, error = code) }
                return
            }
            _state.update { it.copy(busy = null, reauth = false, error = null) }
            val again = waiting
            waiting = null
            if (again == PasskeyAction.Add) add()
            return
        }
        if (failed != null) {
            // The user closed the system's sheet: nothing to say.
            _state.update { it.copy(busy = null, error = failed.takeUnless { f -> f == "cancelled" }) }
            // A failed add may still have registered it (the second ask's slot failing keeps it): the list says.
            if (action == PasskeyAction.Add) shown()
            return
        }
        _state.update {
            when (end) {
                is PasskeyEnd.Added -> it.copy(busy = null, notice = if (end.unlocks) PasskeyNotice.Added else PasskeyNotice.AddedSignInOnly)
                is PasskeyEnd.Unlock -> it.copy(busy = null, notice = if (end.unlocks) null else PasskeyNotice.NoPrf)
                else -> it.copy(busy = null)
            }
        }
        shown()
    }

    companion object {
        /**
         * Why "Confirm it's you" failed, in the codes its sheet words; null when the user closed
         * the passkey sheet (nothing to say). A passkey's own failure is the web's
         * `reauth_passkey_failed`.
         */
        fun reauthFailure(action: PasskeyAction, note: AccountNote): String? {
            val code = (note as? AccountNote.Failed)?.code ?: "failed"
            return when {
                code == "cancelled" -> null
                action == PasskeyAction.ReauthPasskey && code !in setOf("unreachable", "too_many_attempts") -> "reauth_passkey_failed"
                else -> code
            }
        }
    }
}
