package com.ensydo.nativeapp.ui.account

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject

/**
 * One passkey as Settings › Account › Passkeys lists it (the core's `PasskeyRow`, the web's
 * PasskeyList): where it lives ([provider], null for the generic "Passkey"), whether it unlocks
 * too, when it was added and last used (null: just now).
 */
@Immutable
data class PasskeyRow(
    val id: String,
    val provider: String?,
    val unlocks: Boolean,
    val created: Ago?,
    val used: Boolean,
    val usedAgo: Ago?,
) {
    companion object {
        fun parse(json: JSONObject) = PasskeyRow(
            json.getString("id"),
            json.optString("provider").takeUnless { json.isNull("provider") || it.isEmpty() },
            json.optBoolean("unlocks"),
            json.optJSONObject("created")?.let(Ago::parse),
            json.optBoolean("used"),
            json.optJSONObject("usedAgo")?.let(Ago::parse),
        )
    }
}

/** How one of the passkey flows ended (the core's `Outcome`s for them), parsed on the core's thread. */
@Immutable
sealed interface PasskeyEnd {
    /** `passkeys`: the list, in the server's order. */
    data class Listed(val rows: List<PasskeyRow>) : PasskeyEnd

    /** `passkeyAdded`: it was added; it unlocks too, or signs in only (no PRF). */
    data class Added(val unlocks: Boolean) : PasskeyEnd

    /** `passkeyUnlock`: whether it unlocks now (no: its authenticator has no PRF). */
    data class Unlock(val unlocks: Boolean) : PasskeyEnd

    /** `passkeyRemoved`. */
    data object Removed : PasskeyEnd

    /** `resetPasskeyOpened`: a passkey opened the data of a password reset. */
    data object ResetOpened : PasskeyEnd

    /** `resetPasskeyForgotten`: the reset went back, and the master key the passkey opened is gone. */
    data object ResetForgotten : PasskeyEnd

    companion object {
        val OUTCOMES = setOf("passkeys", "passkeyAdded", "passkeyUnlock", "passkeyRemoved", "resetPasskeyOpened", "resetPasskeyForgotten")

        /** [result] (an `Outcome` whose `outcome` is one of [OUTCOMES]) as a [PasskeyEnd]. */
        fun parse(result: JSONObject): PasskeyEnd = when (result.getString("outcome")) {
            "passkeys" -> result.getJSONArray("rows").let { rows -> Listed(List(rows.length()) { PasskeyRow.parse(rows.getJSONObject(it)) }) }
            "passkeyAdded" -> Added(result.optBoolean("unlocks"))
            "passkeyUnlock" -> Unlock(result.optBoolean("unlocks"))
            "passkeyRemoved" -> Removed
            "resetPasskeyForgotten" -> ResetForgotten
            else -> ResetOpened
        }
    }
}

/**
 * One of Settings › Passkeys' core events (`{"feature":"account","event":…}`). A [ceremony] asks
 * for the system's passkey sheet, so it carries `serverHost`: the core asks only for an RP ID
 * that is that host or a domain above it.
 */
enum class PasskeyAction(val event: String, val ceremony: Boolean = false) {
    List("passkeys"),
    Add("addPasskey", ceremony = true),
    EnableUnlock("enablePasskeyUnlock", ceremony = true),
    Remove("removePasskey"),

    /** "Confirm it's you" with the password (two-step's event: it ends as `reauthed`). */
    ReauthPassword("reauthPassword"),

    /** "Confirm it's you" with a passkey: `reauthed` too. */
    ReauthPasskey("reauthPasskey", ceremony = true),
}

/** What the group says after a change: the web's toasts, as a line under the list. */
enum class PasskeyNotice {
    /** Added; it signs in and unlocks. */
    Added,

    /** Added; it signs in only, the password still unlocks (no PRF). */
    AddedSignInOnly,

    /** "Unlock with it too" found no PRF: it still signs in. */
    NoPrf,
}

/**
 * Settings › Account › Passkeys (the web's PasskeyList and its page), as the core answered: the
 * list ([rows], null until it came), what's on the core, and what the last change said.
 */
@Immutable
data class PasskeysState(
    val rows: List<PasskeyRow>? = null,
    /** The list couldn't be loaded (offline). */
    val loadFailed: Boolean = false,
    /** A change is on the core: Add waits for the passkey ("Waiting for your passkey…"). */
    val busy: PasskeyAction? = null,
    /** "Confirm it's you" is open: the server wants a fresh sign-in before adding one. */
    val reauth: Boolean = false,
    /** The passkey whose Remove is being confirmed. */
    val removing: PasskeyRow? = null,
    val notice: PasskeyNotice? = null,
    /** Why the last change failed: the core's code (`cancelled` says nothing). */
    val error: String? = null,
)
