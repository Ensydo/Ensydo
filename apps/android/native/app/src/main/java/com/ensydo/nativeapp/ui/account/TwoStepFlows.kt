package com.ensydo.nativeapp.ui.account

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.AccountNote
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject

/** One of Settings › Two-step sign-in's core events (`{"feature":"account","event":…}`). */
enum class TwoStepAction(val event: String) {
    Info("twoStepInfo"),
    Start("startTwoStep"),
    Confirm("confirmTwoStep"),
    NewCodes("newBackupCodes"),
    TurnOff("turnOffTwoStep"),
    Reauth("reauthPassword"),
}

/** Which of the row's sheets is open. */
enum class TwoStepSheet {
    /** "Confirm it's you": the password, before the change that asked ([TwoStepState.then]). */
    Reauth,

    /** The secret for the authenticator app, and its first code. */
    Setup,

    /** The backup codes, shown once. */
    Codes,

    /** New backup codes, or Turn off. */
    Manage,

    /** "Turn two-factor authentication off?" */
    ConfirmOff,
}

/**
 * Settings › Two-step sign-in (the web's TwoStepSettings and ReauthDialog), as the core answered:
 * whether it's on ([info], null until it said), the sheet that's open and what it shows.
 */
@Immutable
data class TwoStepState(
    val info: TwoStepEnd.Info? = null,
    /** The core couldn't say whether it's on (offline). */
    val loadFailed: Boolean = false,
    val sheet: TwoStepSheet? = null,
    /** The secret while setting up. */
    val setup: TwoStepEnd.Setup? = null,
    /** The backup codes to keep, while [TwoStepSheet.Codes] shows them. */
    val codes: TwoStepEnd.Codes? = null,
    /** The change "Confirm it's you" goes on with. */
    val then: TwoStepAction? = null,
    /** A change (or the re-check) is on the core. */
    val busy: Boolean = false,
    /** Why the last one failed: the core's code, or `reauth_cancelled`. */
    val error: String? = null,
)

/**
 * Runs Settings › Two-step sign-in's flows: each tap sends the core's event through [run] (the
 * app's account flows, one at a time: `started` once it's on the core), and the flow's end comes
 * back to [done]. When the server wants a fresh sign-in first (`reauth_required`), the sheet asks
 * for the password and, confirmed, the change goes again (the web's `withReauth`).
 *
 * Holds no app logic: what's on, the secret, the codes and the failures are the core's; this keeps
 * which sheet is open and what the next tap sends. The code typed for [confirm] waits here (in
 * memory only) while the password is asked.
 */
class TwoStepFlows(
    private val run: (action: TwoStepAction, started: () -> Unit, event: (at: Long) -> JSONObject) -> Unit,
) {
    private val _state = MutableStateFlow(TwoStepState())
    val state: StateFlow<TwoStepState> = _state.asStateFlow()

    /** The first code, sent again after a re-check. */
    private var code: String? = null

    /** Asked whether it's on this Settings visit ([shown]); [leave] forgets it. */
    private var asked = false

    /** Closed while a change was on the core: its end opens nothing (but the backup codes, shown once). */
    private var abandoned = false

    private fun send(action: TwoStepAction, extra: (JSONObject) -> JSONObject = { it }) =
        run(action, { if (action != TwoStepAction.Info) _state.update { it.copy(busy = true, error = null) } }) { at ->
            extra(JSONObject().put("feature", "account").put("event", action.event).put("now", at))
        }

    /** The row is shown: asks whether it's on, once per Settings visit (as `accountSettingsShown`). */
    fun shown() {
        if (asked) return
        asked = true
        refresh()
    }

    private fun refresh() = send(TwoStepAction.Info)

    /** Set up: the core asks the server for a new secret. */
    fun setUp() {
        if (_state.value.busy) return
        send(TwoStepAction.Start)
    }

    /** Turn on with the authenticator's first [code]. */
    fun confirm(code: String) {
        if (_state.value.busy || code.isEmpty()) return
        this.code = code
        sendConfirm()
    }

    private fun sendConfirm() {
        val c = code ?: return
        send(TwoStepAction.Confirm) { it.put("code", c) }
    }

    fun manage() = _state.update { it.copy(sheet = TwoStepSheet.Manage, error = null) }

    fun newCodes() {
        if (_state.value.busy) return
        send(TwoStepAction.NewCodes)
    }

    fun askTurnOff() = _state.update { it.copy(sheet = TwoStepSheet.ConfirmOff, error = null) }

    fun turnOff() {
        if (_state.value.busy) return
        send(TwoStepAction.TurnOff)
    }

    /** "Confirm it's you" with the [password] of the account [email]; it goes to the core and nowhere else. */
    // @feature:account.reauth
    fun reauth(email: String, password: String) {
        if (_state.value.busy || password.isEmpty()) return
        send(TwoStepAction.Reauth) { it.put("email", email).put("password", password) }
    }

    /** Another way of proving it's the user (a passkey) is on the core: the sheet's buttons wait for it. */
    // @feature:account.reauth
    fun reauthStarted() = _state.update { it.copy(busy = true, error = null) }

    /** That other way ended saying nothing (the passkey sheet was closed): the sheet's buttons work again. */
    fun reauthStopped() = _state.update { it.copy(busy = false) }

    /**
     * Another way of proving it's the user ended well (a passkey's re-check, which ends as the
     * core's `reauthed` too): the change that asked goes again.
     */
    // @feature:account.reauth
    fun reauthed() {
        if (_state.value.sheet == TwoStepSheet.Reauth) again()
    }

    /**
     * A sheet was closed (Cancel, "I've kept them", swiped away, Settings left): nothing of it
     * stays, the secret and the codes included. A change still on the core then opens nothing
     * when it ends, and no change waits for a re-check.
     */
    fun close() {
        code = null
        if (_state.value.busy) abandoned = true
        _state.update {
            // Closing "Confirm it's you" says nothing changed (the web's `reauth_cancelled`).
            val cancelled = if (it.sheet == TwoStepSheet.Reauth) "reauth_cancelled" else null
            it.copy(sheet = null, setup = null, codes = null, then = null, error = cancelled)
        }
    }

    /** Settings was left: the sheet closes, and the next visit asks again whether it's on. */
    fun leave() {
        close()
        asked = false
        _state.update { it.copy(error = null) }
    }

    /** Signed out: none of it stays. */
    fun reset() {
        code = null
        asked = false
        abandoned = false
        _state.value = TwoStepState()
    }

    private fun again() {
        when (_state.value.then) {
            TwoStepAction.Start -> send(TwoStepAction.Start)
            TwoStepAction.Confirm -> sendConfirm()
            TwoStepAction.NewCodes -> send(TwoStepAction.NewCodes)
            TwoStepAction.TurnOff -> send(TwoStepAction.TurnOff)
            else -> _state.update { it.copy(sheet = null, then = null) }
        }
    }

    /** [action]'s flow ended with [note]. */
    fun done(action: TwoStepAction, note: AccountNote) {
        val end = (note as? AccountNote.TwoStepSettings)?.end
        val failed = if (end == null) (note as? AccountNote.Failed)?.code ?: "failed" else null
        if (action == TwoStepAction.Info) {
            _state.update { if (end is TwoStepEnd.Info) it.copy(info = end, loadFailed = false) else it.copy(loadFailed = true) }
            return
        }
        if (abandoned) {
            abandoned = false
            code = null
            _state.update { it.copy(busy = false, then = null) }
            // The codes are shown only once: closed or not, they show.
            if (end is TwoStepEnd.Codes) _state.update { it.copy(sheet = TwoStepSheet.Codes, codes = end) }
            if (end is TwoStepEnd.Codes || end == TwoStepEnd.Off) refresh()
            return
        }
        if (failed == "reauth_required" && action != TwoStepAction.Reauth) {
            _state.update { it.copy(busy = false, sheet = TwoStepSheet.Reauth, then = action, error = null) }
            return
        }
        if (failed != null) {
            if (action == TwoStepAction.Confirm) code = null
            // A failure after the re-check shows where the change was asked: the secret's sheet for
            // its code, else the row. Only a wrong password keeps the change waiting.
            _state.update {
                val sheet = when {
                    action == TwoStepAction.Reauth -> it.sheet
                    action == TwoStepAction.Confirm && it.setup != null -> TwoStepSheet.Setup
                    it.sheet == TwoStepSheet.Reauth -> null
                    else -> it.sheet
                }
                it.copy(busy = false, error = failed, sheet = sheet, then = if (action == TwoStepAction.Reauth) it.then else null)
            }
            return
        }
        when (end) {
            TwoStepEnd.Reauthed -> {
                _state.update { it.copy(busy = false) }
                again()
            }
            is TwoStepEnd.Setup -> _state.update { it.copy(busy = false, sheet = TwoStepSheet.Setup, setup = end, then = null) }
            is TwoStepEnd.Codes -> {
                code = null
                _state.update { it.copy(busy = false, sheet = TwoStepSheet.Codes, codes = end, setup = null, then = null) }
                refresh()
            }
            TwoStepEnd.Off -> {
                _state.update { it.copy(busy = false, sheet = null, then = null) }
                refresh()
            }
            else -> _state.update { it.copy(busy = false, then = null) }
        }
    }
}
