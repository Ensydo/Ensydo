package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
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
import com.ensydo.nativeapp.screens.settings.AccessDone
import com.ensydo.nativeapp.screens.settings.AccessOutcome
import com.ensydo.nativeapp.screens.settings.AgentRow
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.lucide.Plus
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * The user's agents for list [listId]'s Share sheet: the core's access `agents` (their names kept
 * in the user's space), and adding one with the core's `sharing` `inviteAgent`, which derives its
 * keys from the master key kept here and seals the list's key for them, as the web's `addAgent`.
 * The list's people come again from the core's members screen once it's in.
 */
class ShareAgentsViewModel(private val screens: ScreenSource, private val listId: String) : ViewModel() {
    private val _state = MutableStateFlow(ShareAgentsState())
    val state: StateFlow<ShareAgentsState> = _state.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.accessDone.collect { json ->
                val done = runCatching { AccessDone.parse(JSONObject(json)) }.getOrNull() ?: return@collect
                val o = done.outcome
                if (done.call == "agents" && o is AccessOutcome.Agents) _state.update { it.copy(agents = o.agents) }
            }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.checkins.collect { json ->
                val done = SharingDone.parse(json) ?: return@collect
                _state.update { it.after(done, listId) }
            }
        }
    }

    /** Asks for the user's agents (the web's `agents.load()` when the dialog opens). */
    fun load() {
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "access").put("event", "agents").put("now", now) }
    }

    /** Adds agent [id] to the list; nothing while one is on its way. */
    fun add(id: String) {
        if (_state.value.busy) return
        val now = System.currentTimeMillis()
        _state.update { it.copy(busy = true, failed = false) }
        screens.send { JSONObject().put("feature", "sharing").put("event", "inviteAgent").put("now", now).put("list", listId).put("agent", id) }
    }
}

@Composable
private fun rememberShareAgents(screens: ScreenSource, listId: String): ShareAgentsViewModel {
    val store = remember(screens, listId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    return viewModel(owner) { ShareAgentsViewModel(screens, listId) }
}

/**
 * "Your agents" in list [listId]'s Share sheet (ShareDialog.svelte, YodAdst8): only for someone
 * who may invite ([invite]'s people) and has agents not in the list ([people]); an Add button for
 * each.
 */
// @feature:share.agents
@Composable
fun ShareAgents(screens: ScreenSource, listId: String, invite: ListInviteViewModel, people: SharePeople) {
    val vm = rememberShareAgents(screens, listId)
    // (Not before it's known: someone who only watches is never asked for agents.)
    val canInvite = invite.state.collectAsState().value.people.let { it.known && it.canInvite }
    LaunchedEffect(vm, canInvite) { if (canInvite) vm.load() }
    val s by vm.state.collectAsState()
    ShareAgentsContent(ShareAgentsState.addable(s.agents, people, canInvite), busy = s.busy, failed = s.failed, onAdd = vm::add)
}

/** [ShareAgents] drawn: "Your agents" and an Add button for each of [agents], then why the last one couldn't be added. */
// @feature:share.agents
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ShareAgentsContent(agents: List<AgentRow>, busy: Boolean, failed: Boolean, onAdd: (String) -> Unit, modifier: Modifier = Modifier) {
    if (agents.isEmpty() && !failed) return
    val c = LocalColors.current
    Column(modifier.fillMaxWidth().testTag("share-agents"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (agents.isNotEmpty()) {
            Txt(stringResource(R.string.share_your_agents), Type.label, c.mutedForeground, Modifier.padding(start = 4.dp).semantics { heading() })
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (a in agents) {
                    val name = a.name.ifEmpty { stringResource(R.string.agents_unnamed) }
                    OutlinedButton(onClick = { onAdd(a.id) }, enabled = !busy, modifier = Modifier.testTag("share-agent-add")) {
                        Ico(LucidePaths.Plus, c.foreground, 16.dp)
                        Spacer(Modifier.width(6.dp))
                        Text(stringResource(R.string.share_add_agent, name))
                    }
                }
            }
        }
        if (failed) Txt(stringResource(R.string.settings_offline), Type.body, c.destructive, Modifier.announced().testTag("share-agents-error"), maxLines = 3)
    }
}
