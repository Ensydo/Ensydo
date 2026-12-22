package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.account.DeviceName
import org.json.JSONObject

/** One API key (the user's or an agent's) as the core lists it (`features/access.rs` `KeyRow`). */
@Immutable
data class KeyRow(
    val id: String,
    /** Its name; null when it doesn't open here, or has none ("API key", "Key"). */
    val name: String?,
    /** When it was made; null for just now. */
    val created: Ago?,
    /** It was used to log in. */
    val usedEver: Boolean,
    /** When it was last used; null for just now (or never: [usedEver]). */
    val used: Ago?,
) {
    companion object {
        fun parse(json: JSONObject) = KeyRow(
            json.getString("id"),
            json.text("name"),
            json.optJSONObject("created")?.let(Ago::parse),
            json.optBoolean("usedEver"),
            json.optJSONObject("used")?.let(Ago::parse),
        )
    }
}

/** One machine an agent is signed in on. */
@Immutable
data class AgentSession(val id: String, val name: DeviceName, val active: Ago?)

/** One agent as the core lists it (`AgentRow`). */
@Immutable
data class AgentRow(
    val id: String,
    /** What the user called it; empty: "Agent". */
    val name: String,
    val sessions: List<AgentSession>,
    /** An open code waits until then (ISO); null: none. */
    val pairingExpiresAt: String?,
) {
    companion object {
        fun parse(json: JSONObject): AgentRow {
            val sessions = json.optJSONArray("sessions")
            return AgentRow(
                json.getString("id"),
                json.optString("name"),
                List(sessions?.length() ?: 0) { i ->
                    val s = sessions!!.getJSONObject(i)
                    AgentSession(s.getString("id"), DeviceName.parse(s.getJSONObject("name")), s.optJSONObject("active")?.let(Ago::parse))
                },
                json.text("pairingExpiresAt"),
            )
        }
    }
}

/** How an access flow ended (`AccessOp::Done`), parsed off the main thread. */
@Immutable
data class AccessDone(val call: String, val agent: String?, val outcome: AccessOutcome) {
    companion object {
        /** `{"op":"done","call":{…},"result":{…}}`; null for anything else. */
        fun parse(json: JSONObject): AccessDone? {
            if (json.optString("op") != "done") return null
            val call = json.getJSONObject("call")
            return AccessDone(call.getString("call"), call.text("agent"), AccessOutcome.parse(json.getJSONObject("result")))
        }
    }
}

@Immutable
sealed interface AccessOutcome {
    data class Keys(val keys: List<KeyRow>) : AccessOutcome

    /** A new key: shown once. Its [toString] leaves the key out. */
    class KeyAdded(val id: String, val key: String) : AccessOutcome {
        override fun toString() = "KeyAdded($id)"
    }

    data class Agents(val agents: List<AgentRow>) : AccessOutcome

    data class AgentAdded(val id: String) : AccessOutcome

    /** A one-time code for the agent and when it expires (ISO). Its [toString] leaves the code out. */
    class Paired(val code: String, val expiresAt: String) : AccessOutcome {
        override fun toString() = "Paired($expiresAt)"
    }

    data object Done : AccessOutcome

    data object Reauthed : AccessOutcome

    data class Failed(val code: String) : AccessOutcome

    companion object {
        fun parse(json: JSONObject): AccessOutcome = when (json.optString("outcome")) {
            "keys" -> json.getJSONArray("keys").let { a -> Keys(List(a.length()) { KeyRow.parse(a.getJSONObject(it)) }) }
            "keyAdded" -> KeyAdded(json.getString("id"), json.getString("key"))
            "agents" -> json.getJSONArray("agents").let { a -> Agents(List(a.length()) { AgentRow.parse(a.getJSONObject(it)) }) }
            "agentAdded" -> AgentAdded(json.getString("id"))
            "paired" -> Paired(json.getString("code"), json.getString("expiresAt"))
            "done" -> Done
            "reauthed" -> Reauthed
            else -> Failed(json.optString("code", "failed"))
        }
    }
}

private fun JSONObject.text(key: String) = if (isNull(key)) null else optString(key).ifEmpty { null }
