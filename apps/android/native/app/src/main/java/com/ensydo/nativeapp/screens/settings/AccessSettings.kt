package com.ensydo.nativeapp.screens.settings

import android.content.ClipData
import android.content.ClipDescription
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import com.ensydo.nativeapp.ui.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.WordsAndEnd
import com.ensydo.nativeapp.ui.account.deviceLabel
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Bot
import com.ensydo.nativeapp.ui.lucide.KeyRound
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.timeAgo
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.launch

/** What Settings › API keys & agents does ([AccessViewModel]); its own for tests and screenshots. */
interface AccessActions {
    fun addApiKey(name: String)
    fun revokeApiKey(id: String)
    fun addAgent(name: String)
    fun renameAgent(agent: String, name: String)
    fun connect(agent: String)
    fun signOut(agent: String, session: String?)
    fun remove(agent: String)
    fun toggleKeys(agent: String)
    fun addAgentKey(agent: String, name: String)
    fun revokeAgentKey(agent: String, id: String)
    fun stopPairing()
    fun hideKey()
    fun reauth(password: String)
    fun cancelReauth()
}

/** Settings › API keys & agents (the web's AgentsPage.svelte). */
internal val agentsPage: SettingsPage = { a ->
    item(key = "access", contentType = "section") {
        val access = a.access
        if (access != null) {
            access()
        } else {
            val c = LocalColors.current
            Txt(stringResource(R.string.sync_needed_agents_why), Type.row, c.mutedForeground, Modifier.padding(16.dp).testTag("sync-needed-panel"), maxLines = 5)
        }
    }
}

/** A name asked in a sheet: for a new agent, a new key, or an agent's new name. */
private sealed interface NameAsk {
    data object Agent : NameAsk
    data object ApiKey : NameAsk
    data class AgentKey(val agent: String) : NameAsk
    data class Rename(val agent: String, val name: String) : NameAsk
}

/** A change confirmed first: revoking a key, removing an agent. */
private sealed interface Confirm {
    data class Revoke(val agent: String?, val id: String, val name: String) : Confirm
    data class Remove(val agent: String, val name: String) : Confirm
}

/**
 * Settings › API keys & agents (the web's AgentList.svelte and ApiKeyList.svelte): the agents, each
 * with its machines (Sign out), Connect (a one-time code to run on its machine), Keys, Rename and
 * Remove; the open agent's keys; the user's API keys. A new key is shown once, in a sheet only its
 * Done closes, kept out of screenshots, and copied marked sensitive.
 */
// @feature:settings.agents
// @feature:settings.api-keys
// @feature:settings.agent-keys
@Composable
fun AccessSettingsSection(state: AccessState, actions: AccessActions, modifier: Modifier = Modifier) {
    var ask by remember { mutableStateOf<NameAsk?>(null) }
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    val agents = state.agents
    Column(modifier.testTag("settings-access"), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        AgentsGroup(state, actions, onAsk = { ask = it }, onRemove = { confirm = it })
        val open = state.keysFor?.let { id -> agents?.find { it.id == id } }
        if (open != null) {
            KeysGroup(
                AccessPart.AgentKeys,
                state,
                agentName = open.name.ifEmpty { stringResource(R.string.agents_unnamed) },
                onAdd = { ask = NameAsk.AgentKey(open.id) },
                onRevoke = { confirm = Confirm.Revoke(open.id, it.id, it.name.orEmpty()) },
            )
        }
        KeysGroup(
            AccessPart.Keys,
            state,
            agentName = null,
            onAdd = { ask = NameAsk.ApiKey },
            onRevoke = { confirm = Confirm.Revoke(null, it.id, it.name.orEmpty()) },
        )
    }
    NameSheet(ask, state.busy, onDone = { a, name ->
        ask = null
        when (a) {
            NameAsk.Agent -> actions.addAgent(name)
            NameAsk.ApiKey -> actions.addApiKey(name)
            is NameAsk.AgentKey -> actions.addAgentKey(a.agent, name)
            is NameAsk.Rename -> actions.renameAgent(a.agent, name)
        }
    }, onCancel = { ask = null })
    confirm?.let { what ->
        ConfirmDialog(what, onConfirm = {
            confirm = null
            when (what) {
                is Confirm.Revoke -> if (what.agent == null) actions.revokeApiKey(what.id) else actions.revokeAgentKey(what.agent, what.id)
                is Confirm.Remove -> actions.remove(what.agent)
            }
        }, onCancel = { confirm = null })
    }
    val shown = state.shown
    EnsydoSheet(visible = shown != null, onDismiss = actions::hideKey, dismissible = false) {
        SheetForm {
            if (shown != null) {
                val agentName = state.keysFor?.let { id -> agents?.find { it.id == id }?.name }?.ifEmpty { null } ?: stringResource(R.string.agents_unnamed)
                ShownKeyBody(shown.first, shown.second, agentName, actions::hideKey)
            }
        }
    }
    EnsydoSheet(visible = state.reauth, onDismiss = actions::cancelReauth) {
        SheetForm {
            ReauthBody(state, actions)
        }
    }
}

/** The agents: the code on screen, each agent, and Add an agent. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AgentsGroup(state: AccessState, actions: AccessActions, onAsk: (NameAsk) -> Unit, onRemove: (Confirm) -> Unit) {
    val c = LocalColors.current
    val agents = state.agents
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val error = state.error?.takeIf { it.first == AccessPart.Agents }?.second
        if (error != null) {
            ErrorLine(errorText(AccessPart.Agents, error), "agents-error")
        } else if (state.connected != null) {
            Txt(stringResource(R.string.agents_connected, state.connected), Type.row, c.foreground, Modifier.padding(horizontal = 16.dp).announced().testTag("agent-connected"), maxLines = atLarge(4, usual = 2))
        }
        state.pairing?.let { PairingGroup(it, actions::stopPairing) }
        if (agents == null) {
            if (error == null) Txt(stringResource(R.string.loading), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp).testTag("agents-loading"))
            return@Column
        }
        Group(null, modifier = Modifier.testTag("agents")) {
            if (agents.isEmpty()) {
                Txt(stringResource(R.string.agents_none), Type.row, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("agents-none"))
            }
            agents.forEach { a ->
                val name = a.name.ifEmpty { stringResource(R.string.agents_unnamed) }
                Column(Modifier.fillMaxWidth().testTag("agent").padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Badge(LucidePaths.Bot)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Txt(name, Type.rowMedium, c.foreground, Modifier.testTag("agent-name"), maxLines = atLarge())
                            if (a.sessions.isEmpty()) {
                                Txt(stringResource(R.string.agents_not_connected), Type.xs, c.mutedForeground)
                            } else {
                                // Each 48 tall, one right under the other: a finger's room for its Sign out (NpTdkIHp).
                                Column {
                                    a.sessions.forEach { s ->
                                        val where = deviceLabel(s.name)
                                        val signOut = stringResource(R.string.agents_sign_out)
                                        Row(Modifier.testTag("agent-connection"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Txt(stringResource(R.string.agents_active, where, timeAgo(s.active)), Type.xs, c.mutedForeground, Modifier.weight(1f))
                                            Txt(
                                                signOut,
                                                Type.xs.copy(fontWeight = FontWeights.fontMedium),
                                                if (state.busy) c.mutedForeground else c.foreground,
                                                Modifier.tap(enabled = !state.busy) { actions.signOut(a.id, s.id) }.semantics { contentDescription = "$signOut, $where" }.sizeIn(minWidth = 48.dp, minHeight = 48.dp).wrapContentSize(Alignment.CenterEnd).testTag("agent-connection-sign-out"),
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                    FlowRow(Modifier.padding(start = 48.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        QuietAction(stringResource(R.string.agents_connect), "agent-connect", enabled = !state.busy) { actions.connect(a.id) }
                        QuietAction(stringResource(R.string.agents_keys), "agent-keys", enabled = !state.busy) { actions.toggleKeys(a.id) }
                        QuietAction(stringResource(R.string.agents_rename), "agent-rename", enabled = !state.busy) { onAsk(NameAsk.Rename(a.id, a.name)) }
                        if (a.sessions.size > 1) {
                            QuietAction(stringResource(R.string.agents_sign_out_all), "agent-sign-out-all", enabled = !state.busy) { actions.signOut(a.id, null) }
                        }
                        QuietAction(stringResource(R.string.agents_remove), "agent-remove", enabled = !state.busy, destructive = true) {
                            onRemove(Confirm.Remove(a.id, name))
                        }
                    }
                }
            }
            ActionRow(stringResource(R.string.agents_add), "agent-add", enabled = !state.busy) { onAsk(NameAsk.Agent) }
        }
    }
}

/** "Run this on the agent's machine:" and the command with the code, until it pairs or expires. */
@Composable
private fun PairingGroup(pairing: Pairing, onCancel: () -> Unit) {
    val c = LocalColors.current
    Group(null, modifier = Modifier.testTag("agent-code")) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Txt(stringResource(R.string.agents_code_intro), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
            Secret(pairing.command, "agent-command")
            Txt(stringResource(R.string.agents_code_hint), Type.xs, c.mutedForeground, maxLines = 5)
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                QuietAction(stringResource(R.string.action_cancel), "agent-code-cancel", onClick = onCancel)
            }
        }
    }
}

/** The user's API keys ([agentName] null) or the open agent's: each with Revoke, and New key. */
@Composable
internal fun KeysGroup(part: AccessPart, state: AccessState, agentName: String?, onAdd: () -> Unit, onRevoke: (KeyRow) -> Unit) {
    val c = LocalColors.current
    val keys = if (part == AccessPart.Keys) state.keys else state.agentKeys
    val error = state.error?.takeIf { it.first == part }?.second
    val prefix = if (part == AccessPart.Keys) "api-keys" else "agent-keys"
    Column(Modifier.testTag(prefix), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val title = if (agentName == null) stringResource(R.string.api_keys_title) else stringResource(R.string.agent_keys_title, agentName)
        val desc = if (agentName == null) stringResource(R.string.api_keys_desc) else stringResource(R.string.agent_keys_desc, agentName)
        Txt(title, Type.rowMedium, c.foreground, Modifier.padding(horizontal = 16.dp).semantics { heading() }, maxLines = atLarge())
        Txt(desc, Type.meta, c.mutedForeground, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 6.dp), maxLines = 8)
        if (error != null) ErrorLine(errorText(part, error), "$prefix-error")
        if (keys == null) {
            if (error == null) Txt(stringResource(R.string.loading), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp))
            return@Column
        }
        Group(null) {
            if (keys.isEmpty()) {
                val none = if (agentName == null) R.string.api_keys_none else R.string.agent_keys_none
                Txt(stringResource(none), Type.row, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("$prefix-none"))
            }
            val unnamed = stringResource(if (agentName == null) R.string.api_keys_unnamed else R.string.agent_keys_unnamed)
            keys.forEach { k ->
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("api-key").padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Badge(LucidePaths.KeyRound)
                    WordsAndEnd(12.dp, words = {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Txt(k.name ?: unnamed, Type.rowMedium, c.foreground, maxLines = atLarge())
                            val used = if (k.usedEver) {
                                stringResource(R.string.api_keys_used, timeAgo(k.created), timeAgo(k.used))
                            } else {
                                stringResource(R.string.api_keys_never_used, timeAgo(k.created))
                            }
                            Txt(used, Type.xs, c.mutedForeground, maxLines = atLarge(4, 2))
                        }
                    }) {
                        QuietAction(stringResource(R.string.api_keys_revoke), "api-key-revoke", enabled = !state.busy, destructive = true) {
                            onRevoke(k.copy(name = k.name ?: unnamed))
                        }
                    }
                }
            }
            val add = if (agentName == null) R.string.api_keys_add else R.string.agent_keys_add
            ActionRow(stringResource(add), "$prefix-add", enabled = !state.busy, onClick = onAdd)
        }
    }
}

/** A new key, once: the command (or the key and the login command), Copy, and Done. */
@Composable
internal fun ShownKeyBody(part: AccessPart, key: ShownKey, agentName: String, onDone: () -> Unit) {
    val c = LocalColors.current
    SheetTitle(stringResource(if (part == AccessPart.Keys) R.string.api_keys_title else R.string.agent_keys_title, agentName))
    Column(Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("api-key-shown"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(if (key.login == null) R.string.api_keys_shown_once else R.string.agent_keys_shown_once), Type.body, c.mutedForeground, maxLines = 5)
        Secret(key.text, "api-key-secret")
        if (key.login != null) {
            Txt(stringResource(R.string.agent_keys_login), Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
            Secret(key.login, "api-key-login", sensitive = false)
        }
        val secret = if (key.login == null) stringResource(R.string.api_keys_secret) else stringResource(R.string.agent_keys_secret, agentName)
        Txt(secret, Type.xs, c.mutedForeground, maxLines = 3)
    }
    PrimaryButton(stringResource(R.string.api_keys_done), "api-key-done", onClick = onDone)
    Spacer(Modifier.height(8.dp))
}

/** "Confirm it's you": the password, for the change that waits on a fresh sign-in. */
@Composable
internal fun ReauthBody(state: AccessState, actions: AccessActions) {
    val c = LocalColors.current
    // Not saved: a password mustn't land in the activity's saved state on disk.
    var password by remember { mutableStateOf("") }
    SheetTitle(stringResource(R.string.reauth_title))
    Txt(stringResource(R.string.reauth_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
    val submit = { if (password.isNotEmpty() && !state.reauthBusy) actions.reauth(password) }
    SheetField(
        stringResource(R.string.settings_password_current),
        password,
        { password = it },
        "reauth-password",
        kind = ContentType.Password,
        keyboard = KeyboardType.Password,
        ime = ImeAction.Done,
        secret = true,
        onDone = submit,
    )
    state.reauthError?.let { code ->
        val text = when (code) {
            "invalid_credentials" -> stringResource(R.string.reauth_wrong_password)
            "too_many_attempts" -> stringResource(R.string.login_too_many)
            else -> stringResource(R.string.settings_offline)
        }
        ErrorLine(text, "reauth-error")
    }
    PrimaryButton(stringResource(R.string.reauth_confirm), "reauth-confirm", enabled = password.isNotEmpty() && !state.reauthBusy, onClick = submit)
    Spacer(Modifier.height(8.dp))
}

/** The name sheet: a new agent's or key's name, or an agent's new one. */
@Composable
private fun NameSheet(ask: NameAsk?, busy: Boolean, onDone: (NameAsk, String) -> Unit, onCancel: () -> Unit) {
    EnsydoSheet(visible = ask != null, onDismiss = onCancel) {
        SheetForm {
            if (ask == null) return@SheetForm
            val c = LocalColors.current
            var name by rememberSaveable(ask) { mutableStateOf((ask as? NameAsk.Rename)?.name.orEmpty()) }
            val (title, label, placeholder, action) = when (ask) {
                NameAsk.Agent -> listOf(R.string.agents_add, R.string.agents_name, R.string.agents_name_placeholder, R.string.agents_add_short)
                NameAsk.ApiKey -> listOf(R.string.api_keys_add, R.string.api_keys_name, R.string.api_keys_name_placeholder, R.string.api_keys_create)
                is NameAsk.AgentKey -> listOf(R.string.agent_keys_add, R.string.api_keys_name, R.string.agent_keys_name_placeholder, R.string.api_keys_create)
                is NameAsk.Rename -> listOf(R.string.agents_rename, R.string.agents_name, R.string.agents_name_placeholder, R.string.action_save)
            }
            val ok = name.isNotBlank() && !busy
            val submit = { if (ok) onDone(ask, name.take(100)) }
            SheetTitle(stringResource(title))
            SheetField(
                stringResource(label),
                name,
                { name = it.take(100) },
                "access-name",
                ime = ImeAction.Done,
                onDone = submit,
                placeholder = stringResource(placeholder),
            )
            if (ask is NameAsk.Rename) {
                Txt(stringResource(R.string.agents_rename_hint), Type.xs, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 3)
            }
            PrimaryButton(stringResource(action), "access-name-submit", enabled = ok, onClick = submit)
            Spacer(Modifier.height(8.dp))
        }
    }
}

/** "Revoke Backup?" / "Remove Claude?": the web's AlertDialog, in a Material dialog. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun ConfirmDialog(what: Confirm, onConfirm: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    val (title, desc, action) = when (what) {
        is Confirm.Revoke -> Triple(stringResource(R.string.api_keys_revoke_title, what.name), stringResource(R.string.api_keys_revoke_desc), stringResource(R.string.api_keys_revoke))
        is Confirm.Remove -> Triple(stringResource(R.string.agents_remove_title, what.name), stringResource(R.string.agents_remove_desc), stringResource(R.string.agents_remove))
    }
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("access-confirm"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(title) },
        text = { Text(desc) },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("access-confirm-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("access-confirm-yes")) {
                Text(action, color = c.destructive)
            }
        },
    )
}

/**
 * A secret on screen (a key, a command with a key or code): selectable, with Copy, which marks it
 * sensitive so the keyboard's clipboard hides it ([sensitive] false: the login command, no secret).
 */
@Composable
private fun Secret(text: String, tag: String, sensitive: Boolean = true) {
    val c = LocalColors.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember(text) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            kotlinx.coroutines.delay(2000)
            copied = false
        }
    }
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        SelectionContainer(Modifier.weight(1f)) {
            Txt(
                text,
                Type.xs.copy(fontFamily = FontFamily.Monospace),
                c.foreground,
                Modifier.fillMaxWidth().background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)).padding(10.dp).testTag(tag),
                maxLines = 6,
            )
        }
        QuietAction(stringResource(if (copied) R.string.action_copied else R.string.action_copy), "$tag-copy") {
            val clip = ClipData.newPlainText("", text).apply {
                if (sensitive && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                }
            }
            scope.launch {
                clipboard.setClipEntry(ClipEntry(clip))
                copied = true
            }
        }
    }
}

/** The square icon before a row (as the devices'). */
@Composable
private fun Badge(paths: List<String>) {
    val c = LocalColors.current
    Box(Modifier.size(36.dp).clip(RoundedCornerShape(Radii.radiusLg)).background(c.muted), contentAlignment = Alignment.Center) {
        Ico(paths, c.mutedForeground, 18.dp)
    }
}

/** A group's last row that adds (SettingsAction.svelte). */
@Composable
private fun ActionRow(text: String, tag: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    Txt(
        text,
        Type.row,
        if (enabled) c.primary else c.mutedForeground,
        Modifier.fillMaxWidth().tap(enabled = enabled, onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp).testTag(tag),
    )
}

@Composable
private fun ErrorLine(text: String, tag: String) {
    Txt(text, Type.meta, LocalColors.current.destructive, Modifier.padding(horizontal = 16.dp).announced().testTag(tag), maxLines = 3)
}

/** A failure's words (AgentList's and ApiKeyList's `run`). */
@Composable
private fun errorText(part: AccessPart, code: String): String = when (code) {
    "load" -> stringResource(
        when (part) {
            AccessPart.Agents -> R.string.agents_load_failed
            AccessPart.Keys -> R.string.api_keys_load_failed
            AccessPart.AgentKeys -> R.string.agent_keys_load_failed
        },
    )
    "reauth_cancelled", "reauth_required" -> stringResource(R.string.reauth_cancelled)
    "code_expired" -> stringResource(R.string.agents_code_expired)
    "too_many_agents" -> stringResource(R.string.agents_too_many)
    "too_many_api_keys" -> stringResource(if (part == AccessPart.AgentKeys) R.string.agent_keys_too_many else R.string.api_keys_too_many)
    else -> stringResource(R.string.settings_offline)
}

/** The page over its [AccessViewModel]. */
@Composable
internal fun AccessSettings(vm: AccessViewModel) {
    val state by vm.state.collectAsState()
    AccessSettingsSection(state, vm)
}
