package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.groups.GroupsDone
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.ConfirmSheet
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.FormError
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.MenuLine
import com.ensydo.nativeapp.ui.SheetGroup
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A group the list is shared with (the core's `LinkedGroup`): its [name] (null: "Unnamed group"), its members' [people] (empty: the user, "you") and the others' first [faces]; whether it only looks at the list ([looks]). */
@Immutable
data class LinkedGroup(val id: String, val name: String?, val people: List<String>, val faces: List<CardAssignee>, val looks: Boolean = false)

/** A group of the user's the list isn't shared with (the core's `AddableGroup`). */
@Immutable
data class AddableGroup(val id: String, val name: String?)

/**
 * The Share sheet's groups (the core's `{"screen":"shareGroups","list":…}`, the web's
 * ShareGroups.svelte): the groups the list is shared with ([linked]), whether the user owns it
 * ([owner]: Remove) and the groups it could be shared with ([addable], for who may invite).
 */
@Immutable
data class ShareGroupsModel(val owner: Boolean = false, val linked: List<LinkedGroup> = emptyList(), val addable: List<AddableGroup> = emptyList()) {
    companion object {
        fun key(list: String): String = JSONObject().put("screen", "shareGroups").put("list", list).toString()

        fun parse(json: JSONObject): ShareGroupsModel = ShareGroupsModel(
            owner = json.optBoolean("owner"),
            linked = objects(json.optJSONArray("linked")).map { g ->
                val id = g.getString("id")
                val people = g.optJSONArray("people")
                LinkedGroup(
                    id = id,
                    name = text(g, "name"),
                    people = List(people?.length() ?: 0) { people!!.optString(it) },
                    faces = objects(g.optJSONArray("faces")).mapIndexed { i, a -> CardAssignee.of("$id-$i", "", false, a) },
                    looks = g.optBoolean("looks"),
                )
            },
            addable = objects(json.optJSONArray("addable")).map { g -> AddableGroup(g.getString("id"), text(g, "name")) },
        )

        private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else List(a.length()) { a.getJSONObject(it) }

        private fun text(o: JSONObject, key: String): String? = if (!o.has(key) || o.isNull(key)) null else o.optString(key).ifEmpty { null }
    }
}

/** The groups part's state: the core's [model]; [busy] while a change is on its way, [failed] when the last one didn't go through ([lookUnsupported]: the server is too old for people who only look); [removing]: the group waiting for the confirm. */
@Immutable
data class ShareGroupsState(val model: ShareGroupsModel = ShareGroupsModel(), val busy: Boolean = false, val failed: Boolean = false, val lookUnsupported: Boolean = false, val removing: LinkedGroup? = null)

/** The Share sheet's groups for [listId]: the core's screen, read off the main thread, and the groups events `share`, `setRole` and `unshare`. */
class ShareGroupsViewModel(private val screens: ScreenSource, private val listId: String) : ViewModel() {
    private val _state = MutableStateFlow(ShareGroupsState())
    val state: StateFlow<ShareGroupsState> = _state.asStateFlow()

    private val changed = MutableStateFlow(0L)
    private val key = ShareGroupsModel.key(listId)
    private val watch = screens.watch(key) { changed.update { it + 1 } }

    /** The group the last [add] was to look for only: shared with it for changing already, it gets the role instead. */
    @Volatile
    private var looking: String? = null

    /** A change ended: the groups' next answer ends [ShareGroupsState.busy]. */
    @Volatile
    private var reloading = false

    init {
        viewModelScope.launch(Dispatchers.Default) {
            changed.collectLatest {
                val model = read()
                if (model != null) _state.update { it.copy(model = model) }
            }
        }
        viewModelScope.launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            screens.groupsDone.collect { json ->
                val d = GroupsDone.parse(json) ?: return@collect
                when {
                    // Through or not, the core asks for the groups again: busy until they're here,
                    // as the web's refreshGroups.
                    d.call in CALLS && d.list == listId && _state.value.busy -> {
                        reloading = true
                        val failure = d.outcome as? GroupsDone.Outcome.Failed
                        val unsupported = failure?.code == LOOK_UNSUPPORTED
                        if (!unsupported) looking = null
                        _state.update { it.copy(failed = failure != null, lookUnsupported = unsupported) }
                    }
                    d.call == "load" && reloading -> {
                        reloading = false
                        _state.update { it.copy(busy = false) }
                        // The server refuses "can look" too when the list is shared with the
                        // group already, for changing: then its role is what was meant.
                        val again = looking ?: return@collect
                        looking = null
                        if (read()?.linked.orEmpty().any { it.id == again && !it.looks }) role(again, looks = true)
                    }
                }
            }
        }
    }

    private fun read(): ShareGroupsModel? = try {
        screens.read(key)?.let(::JSONObject)?.takeIf { it.optString("screen") == "shareGroups" }?.let(ShareGroupsModel::parse)
    } catch (e: JSONException) {
        null
    }

    /** Shares the list with everyone in [group]: to change it, or only to look at it ([looks]). */
    fun add(group: String, looks: Boolean) {
        if (_state.value.busy) return
        looking = group.takeIf { looks }
        send("share", group) { if (looks) put("role", roleOf(true)) }
    }

    /** Says what everyone in [group] may do in the list ([looks]: only look at it). */
    fun role(group: String, looks: Boolean) = send("setRole", group) { put("role", roleOf(looks)) }

    /** Asks before the list stops being shared with [group] (null: the question answered no). */
    fun ask(group: LinkedGroup?) = _state.update { it.copy(removing = group) }

    /** The question answered yes: the list stops being shared with the group. */
    fun confirm() {
        val g = _state.value.removing ?: return
        _state.update { it.copy(removing = null) }
        send("unshare", g.id)
    }

    private fun send(event: String, group: String, more: JSONObject.() -> Unit = {}) {
        if (_state.value.busy) return
        val now = System.currentTimeMillis()
        _state.update { it.copy(busy = true, failed = false, lookUnsupported = false) }
        screens.send { JSONObject().put("feature", "groups").put("event", event).put("now", now).put("group", group).put("list", listId).apply(more) }
    }

    override fun onCleared() {
        watch.close()
    }

    private companion object {
        val CALLS = setOf("share", "setRole", "unshare")
    }
}

/** The groups part's view model for [listId] while the sheet shows, cleared with it. */
@Composable
internal fun rememberShareGroups(screens: ScreenSource, listId: String): ShareGroupsViewModel {
    val store = remember(screens, listId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    return viewModel(owner) { ShareGroupsViewModel(screens, listId) }
}

/** The Share sheet's groups for list [listId] (named [name]): [ShareGroupsContent] on its view model. A group added next only looks at it with [looks]. */
// @feature:share.groups
@Composable
fun ShareGroups(screens: ScreenSource, listId: String, name: String, looks: Boolean = false) {
    val vm = rememberShareGroups(screens, listId)
    val state by vm.state.collectAsState()
    ShareGroupsContent(state, onAdd = { vm.add(it, looks) }, onAsk = vm::ask, onRole = vm::role)
    state.removing?.let { g -> ShareGroupRemoveDialog(g, name, onYes = vm::confirm, onNo = { vm.ask(null) }) }
}

/**
 * The Share sheet's groups (ShareGroups.svelte): "Your groups" with an Add button for each group
 * the list could be shared with, then a row "Everyone in {group}" with its people for each group
 * it's shared with; its owner's menu says what they may do and has Remove. Nothing for someone in no group.
 */
// @feature:share.groups
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ShareGroupsContent(state: ShareGroupsState, onAdd: (String) -> Unit, onAsk: (LinkedGroup) -> Unit, modifier: Modifier = Modifier, onRole: (String, Boolean) -> Unit = { _, _ -> }) {
    val c = LocalColors.current
    val m = state.model
    if (m.addable.isEmpty() && m.linked.isEmpty() && !state.failed) return
    SheetGroup(modifier.testTag("share-groups-part")) {
        if (state.failed) FormError(stringResource(if (state.lookUnsupported) R.string.share_look_unsupported else R.string.settings_offline), "share-groups-error")
        if (m.addable.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().testTag("share-groups")) {
                SectionLabel(stringResource(R.string.share_your_groups))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (g in m.addable) {
                        OutlinedButton(onClick = { onAdd(g.id) }, enabled = !state.busy, modifier = Modifier.testTag("share-add-group")) {
                            Ico(LucidePaths.Plus, c.foreground, 16.dp)
                            Spacer(Modifier.width(6.dp))
                            Text(stringResource(R.string.share_add_group, g.name ?: stringResource(R.string.groups_unnamed)))
                        }
                    }
                }
            }
        }
        if (m.linked.isNotEmpty()) {
            Column(Modifier.fillMaxWidth()) {
                for (g in m.linked) GroupRow(g, m.owner, state.busy, onAsk, onRole)
            }
        }
    }
}

@Composable
private fun GroupRow(g: LinkedGroup, owner: Boolean, busy: Boolean, onAsk: (LinkedGroup) -> Unit, onRole: (String, Boolean) -> Unit) {
    val c = LocalColors.current
    val everyone = stringResource(R.string.share_group_everyone, g.name ?: stringResource(R.string.groups_unnamed))
    val you = stringResource(R.string.share_you)
    val member = roleName(g.looks)
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp).testTag("share-group"), verticalAlignment = Alignment.CenterVertically) {
        // Two of the others' circles, overlapping, in the space of one.
        Box(Modifier.size(36.dp)) {
            g.faces.getOrNull(0)?.let { Box(Modifier.align(Alignment.TopStart).background(c.item, CircleShape).padding(2.dp)) { PersonAvatar(it, 22.dp) } }
            g.faces.getOrNull(1)?.let { Box(Modifier.align(Alignment.BottomEnd).offset(1.dp, 1.dp).background(c.item, CircleShape).padding(2.dp)) { PersonAvatar(it, 22.dp) } }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(everyone, Type.body, c.foreground, maxLines = atLarge())
            Txt(g.people.joinToString(", ") { it.ifEmpty { you } }, Type.xs, c.mutedForeground, maxLines = atLarge())
        }
        if (owner) {
            var menu by remember { mutableStateOf(false) }
            RolePill(member, everyone, !busy, menu, { menu = it }, "share-group-role", "share-group-menu") {
                RoleItems(g.looks) { onRole(g.id, it) }
                // Its people's role changes with the group's.
                Txt(stringResource(R.string.share_group_role_note), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 12.dp, vertical = 6.dp).testTag("share-group-role-note"), maxLines = 3)
                MenuLine()
                val remove = stringResource(R.string.share_group_remove, g.name ?: stringResource(R.string.groups_unnamed))
                EnsydoMenuItem(remove, "share-group-remove", destructive = true, lines = 3) { onAsk(g) }
            }
        } else {
            Txt(member, Type.xs, c.mutedForeground, Modifier.padding(horizontal = 8.dp))
        }
    }
}

/** "Stop sharing “{name}” with {group}?" before the list stops being shared with [group] (the web's AlertDialog). */
@Composable
fun ShareGroupRemoveDialog(group: LinkedGroup, name: String, onYes: () -> Unit, onNo: () -> Unit) {
    val g = group.name ?: stringResource(R.string.groups_unnamed)
    ConfirmSheet(
        tag = "share-group-remove",
        title = stringResource(R.string.share_group_remove_title, name.ifEmpty { stringResource(R.string.untitled) }, g),
        text = stringResource(R.string.share_group_remove_desc, g),
        action = stringResource(R.string.share_remove_confirm),
        onConfirm = onYes,
        onCancel = onNo,
    )
}
