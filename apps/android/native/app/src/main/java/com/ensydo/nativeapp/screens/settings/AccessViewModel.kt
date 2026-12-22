package com.ensydo.nativeapp.screens.settings

import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.Instant

/** A key on screen until Done: it can't be had again. */
@Immutable
class ShownKey(
    /** For the user's key the login command, for an agent's the key itself. */
    val text: String,
    /** An agent's: the command each machine runs, the key from its secrets; null for the user's. */
    val login: String?,
) {
    override fun toString() = "ShownKey(..)"
}

/** The code on screen for one agent: waits until the agent pairs or it expires. */
@Immutable
class Pairing(val agent: String, val command: String, val expiresAt: String, val sessions: Int) {
    override fun toString() = "Pairing($agent)"
}

/** Where a failure shows: the agents' list, the user's keys, or the open agent's keys. */
enum class AccessPart { Agents, Keys, AgentKeys }

/** What Settings › API keys & agents shows (AgentList.svelte's and ApiKeyList.svelte's state). */
@Immutable
data class AccessState(
    val agents: List<AgentRow>? = null,
    val keys: List<KeyRow>? = null,
    /** The agent whose keys are open below the list, and its keys (null until loaded). */
    val keysFor: String? = null,
    val agentKeys: List<KeyRow>? = null,
    val busy: Boolean = false,
    /** A failure's code, and where it shows. */
    val error: Pair<AccessPart, String>? = null,
    /** A new key, in the part it was made in. */
    val shown: Pair<AccessPart, ShownKey>? = null,
    val pairing: Pairing? = null,
    /** The agent that just paired with the code on screen (its name). */
    val connected: String? = null,
    /** The fresh sign-in is asked (ReauthDialog): a new key, agent or code waits for it. */
    val reauth: Boolean = false,
    val reauthBusy: Boolean = false,
    val reauthError: String? = null,
)

/**
 * Settings › API keys & agents over the core's access events (`features/access.rs`): each change
 * is a core event, its end ([ScreenSource.accessDone]) updates [state]. Adding a key, an agent or
 * a code that the server refuses without a fresh sign-in (`reauth_required`) asks for the
 * password ([AccessState.reauth]) and runs once more, as the web's `withReauth`.
 */
// @feature:settings.agents
// @feature:settings.api-keys
// @feature:settings.agent-keys
class AccessViewModel(
    private val screens: ScreenSource,
    /** The server's address, for the login commands (`ensydo login <server> …`). */
    private val server: String,
    /** The account's address: the agent pins it, and the fresh sign-in derives with it. */
    private val email: String?,
) : ViewModel(), AccessActions {
    private val _state = MutableStateFlow(AccessState())
    val state: StateFlow<AccessState> = _state.asStateFlow()

    /** What runs again once the fresh sign-in went through. */
    private var waiting: (() -> Unit)? = null
    private var poll: Job? = null

    init {
        viewModelScope.launch {
            screens.accessDone.collect { json ->
                val done = withContext(Dispatchers.Default) {
                    runCatching { AccessDone.parse(JSONObject(json)) }.getOrNull()
                } ?: return@collect
                ended(done)
            }
        }
        loadAgents()
        loadKeys()
    }

    private fun send(event: String, vararg fields: Pair<String, Any?>) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "access").put("event", event).put("now", now).also { e ->
                for ((k, v) in fields) if (v != null) e.put(k, v)
            }
        }
    }

    private fun loadAgents() = send("agents")

    private fun loadKeys() = send("apiKeys")

    private fun loadAgentKeys(agent: String) = send("agentKeys", "agent" to agent)

    /** A change that may need the fresh sign-in: busy until it ends. */
    private fun change(run: () -> Unit) {
        _state.update { it.copy(busy = true, error = null) }
        waiting = run
        run()
    }

    override fun addApiKey(name: String) = change { send("addApiKey", "name" to name.trim()) }

    override fun revokeApiKey(id: String) = change { send("revokeApiKey", "id" to id) }

    override fun addAgent(name: String) = change { send("addAgent", "name" to name.trim()) }

    override fun renameAgent(agent: String, name: String) = change { send("renameAgent", "agent" to agent, "name" to name.trim()) }

    override fun connect(agent: String) {
        _state.update { it.copy(connected = null) }
        change { send("connectAgent", "agent" to agent, "email" to email) }
    }

    override fun signOut(agent: String, session: String?) = change { send("signOutAgent", "agent" to agent, "session" to session) }

    override fun remove(agent: String) = change { send("removeAgent", "agent" to agent) }

    /** Keys: opens the agent's keys below the list, or closes them. */
    override fun toggleKeys(agent: String) {
        val open = _state.value.keysFor != agent
        _state.update { it.copy(keysFor = if (open) agent else null, agentKeys = null, shown = it.shown?.takeIf { s -> s.first != AccessPart.AgentKeys }) }
        if (open) loadAgentKeys(agent)
    }

    override fun addAgentKey(agent: String, name: String) = change { send("addAgentKey", "agent" to agent, "name" to name.trim(), "email" to email) }

    override fun revokeAgentKey(agent: String, id: String) = change { send("revokeAgentKey", "agent" to agent, "id" to id) }

    /** Cancel under the code: it's closed (on the server too). */
    override fun stopPairing() {
        val p = _state.value.pairing ?: return
        poll?.cancel()
        _state.update { it.copy(pairing = null) }
        send("cancelPairing", "agent" to p.agent)
    }

    /** Done under a new key: it's gone from the screen. */
    override fun hideKey() = _state.update { it.copy(shown = null) }

    /** The password for the fresh sign-in; the password goes to the core and nowhere else. */
    override fun reauth(password: String) {
        val email = email ?: return
        _state.update { it.copy(reauthBusy = true, reauthError = null) }
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "access").put("event", "reauth").put("now", now).put("email", email).put("password", password)
        }
    }

    /** The fresh sign-in was closed: nothing was changed. */
    override fun cancelReauth() {
        waiting = null
        val part = _state.value.error?.first ?: AccessPart.Agents
        _state.update { it.copy(reauth = false, reauthBusy = false, reauthError = null, busy = false, error = part to "reauth_cancelled") }
    }

    private fun ended(done: AccessDone) {
        val o = done.outcome
        if (o is AccessOutcome.Failed) Log.w(TAG, "${done.call}: ${o.code}")
        val part = when (done.call) {
            "apiKeys", "addApiKey", "revokeApiKey" -> AccessPart.Keys
            "agentKeys", "addAgentKey", "revokeAgentKey" -> AccessPart.AgentKeys
            else -> AccessPart.Agents
        }
        when (done.call) {
            "reauth" -> return reauthed(o)
            "agents" -> return agentsListed(o)
            "apiKeys" -> return _state.update {
                if (o is AccessOutcome.Keys) it.copy(keys = o.keys) else it.copy(error = AccessPart.Keys to "load")
            }
            "agentKeys" -> return _state.update {
                when {
                    it.keysFor != done.agent -> it
                    o is AccessOutcome.Keys -> it.copy(agentKeys = o.keys)
                    else -> it.copy(error = AccessPart.AgentKeys to "load")
                }
            }
            "cancelPairing" -> return loadAgents()
        }
        // A change ended.
        if (o is AccessOutcome.Failed && o.code == "reauth_required" && waiting != null) {
            _state.update { it.copy(reauth = true, reauthBusy = false, reauthError = null, error = part to o.code) }
            return
        }
        waiting = null
        _state.update { it.copy(busy = false, error = (o as? AccessOutcome.Failed)?.let { f -> part to f.code }) }
        when (o) {
            is AccessOutcome.KeyAdded -> _state.update {
                val shown = if (part == AccessPart.Keys) {
                    ShownKey("ensydo login $server --key ${o.key}", null)
                } else {
                    ShownKey(o.key, "ensydo login $server --key -")
                }
                it.copy(shown = part to shown)
            }
            // A new agent is connected next, as on the web.
            is AccessOutcome.AgentAdded -> connect(o.id)
            is AccessOutcome.Paired -> {
                val agent = done.agent ?: return
                val sessions = _state.value.agents?.find { it.id == agent }?.sessions?.size ?: 0
                _state.update { it.copy(pairing = Pairing(agent, "ensydo login $server --agent ${o.code}", o.expiresAt, sessions)) }
                watchPairing()
            }
            else -> Unit
        }
        when (part) {
            AccessPart.Keys -> loadKeys()
            AccessPart.AgentKeys -> done.agent?.let(::loadAgentKeys)
            AccessPart.Agents -> loadAgents()
        }
        if (done.call == "removeAgent" && o is AccessOutcome.Done && _state.value.keysFor == done.agent) {
            _state.update { it.copy(keysFor = null, agentKeys = null) }
        }
    }

    private fun reauthed(o: AccessOutcome) {
        if (o is AccessOutcome.Reauthed) {
            _state.update { it.copy(reauth = false, reauthBusy = false, reauthError = null, error = null) }
            // Runs once more; a second refusal isn't asked again.
            val again = waiting
            waiting = null
            again?.invoke()
            return
        }
        val code = (o as? AccessOutcome.Failed)?.code ?: "failed"
        _state.update { it.copy(reauthBusy = false, reauthError = code) }
    }

    private fun agentsListed(o: AccessOutcome) {
        if (o !is AccessOutcome.Agents) {
            _state.update { it.copy(error = AccessPart.Agents to "load") }
            return
        }
        _state.update { s ->
            val p = s.pairing
            val a = p?.let { o.agents.find { x -> x.id == it.agent } }
            // Paired: the agent has a new session and no open code.
            if (p != null && a != null && a.sessions.size > p.sessions && a.pairingExpiresAt == null) {
                poll?.cancel()
                s.copy(agents = o.agents, pairing = null, connected = a.name)
            } else {
                s.copy(agents = o.agents)
            }
        }
    }

    /** While a code is shown: is the agent there yet? Every 3 s, until it pairs or the code expires. */
    private fun watchPairing() {
        poll?.cancel()
        poll = viewModelScope.launch {
            while (true) {
                delay(3000)
                val p = _state.value.pairing ?: return@launch
                val expires = runCatching { Instant.parse(p.expiresAt).toEpochMilli() }.getOrDefault(Long.MAX_VALUE)
                if (expires < System.currentTimeMillis()) {
                    _state.update { it.copy(pairing = null, error = AccessPart.Agents to "code_expired") }
                    return@launch
                }
                loadAgents()
            }
        }
    }

    private companion object {
        const val TAG = "EnsydoAccess"
    }
}
