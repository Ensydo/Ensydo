package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.ColorChoice
import com.ensydo.nativeapp.ui.ColorPick
import com.ensydo.nativeapp.ui.ColorPicker
import com.ensydo.nativeapp.ui.ColorSwatches
import com.ensydo.nativeapp.ui.CoreColorPicker
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.tap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** What Settings → Tags does: the core's batch `renameTag`, `removeTag` (both with Undo) and `colorTag`. */
class TagSettingsActions(
    val onRename: (from: String, to: String) -> Unit,
    val onRemove: (tag: String) -> Unit,
    /** A palette name or a custom colour; null: automatic. */
    val onColor: (tag: String, color: String?) -> Unit,
)

/** No tag actions (previews and tests that don't touch Tags). */
internal val noTagActions = TagSettingsActions({ _, _ -> }, {}, { _, _ -> })

/** Settings › Tags (the web's TagSettings.svelte): every tag, to rename, recolour or remove. */
internal val tagsPage: SettingsPage = { a ->
    // Nothing until the core's settings arrive (as the other pages), not a false "no tags".
    a.synced?.let { synced -> item(key = "tags", contentType = "section") { TagSettingsSection(synced.tags, a.tags) } }
}

/**
 * Settings → Tags (the web's TagSettings.svelte), one group: every tag with its colour and how many
 * open tasks carry it; a tap opens it in place to rename it, pick its colour (at once) or remove it
 * from every task.
 */
// @feature:tags.settings
@Composable
fun TagSettingsSection(tags: List<TagSetting>, actions: TagSettingsActions, modifier: Modifier = Modifier, colors: ColorPicker = CoreColorPicker) {
    val c = LocalColors.current
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    // Colour picks outlive the open row (collapsing it doesn't drop a pick's onColor), one at a
    // time, in order, each on the colour the one before left.
    val scope = rememberCoroutineScope()
    val picks = remember { Mutex() }
    Column(modifier.testTag("settings-tags")) {
        if (tags.isEmpty()) {
            Txt(stringResource(R.string.settings_tags_empty), Type.row, c.mutedForeground, Modifier.padding(16.dp).testTag("tags-empty"), maxLines = 3)
        } else {
            // No title: the page's heading names it, and its description is the page's (as the web's).
            Group(null) {
                tags.forEach { t ->
                    key(t.tag) {
                        TagSettingRow(
                            t,
                            open == t.tag,
                            { open = if (open == t.tag) null else t.tag },
                            { open = null },
                            actions,
                            colors,
                            scope,
                            picks,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun TagSettingRow(
    t: TagSetting,
    expanded: Boolean,
    onToggle: () -> Unit,
    onClose: () -> Unit,
    actions: TagSettingsActions,
    colors: ColorPicker,
    scope: CoroutineScope,
    picks: Mutex,
) {
    val c = LocalColors.current
    val state = stringResource(if (expanded) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
    Column(Modifier.fillMaxWidth().testTag("settings-tag-row")) {
        Row(
            Modifier.fillMaxWidth().tap(onClick = onToggle).semantics { stateDescription = state }.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // The tag's colour as a small dot, as on the web (TagSettings.svelte).
            Box(Modifier.size(10.dp).background(c.tint(t.color), CircleShape).testTag("settings-tag-dot"))
            Txt(t.tag, Type.row, c.foreground, Modifier.weight(1f), maxLines = atLarge())
            Txt(t.open.toString(), Type.meta, c.mutedForeground)
            Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp, modifier = Modifier.rotate(if (expanded) 90f else 0f))
        }
        if (expanded) TagEditor(t, onClose, actions, colors, scope, picks)
    }
}

/** An open tag: its name to rename it, its colour (applied as it's picked), and Remove from all tasks. */
@Composable
private fun TagEditor(t: TagSetting, onClose: () -> Unit, actions: TagSettingsActions, colors: ColorPicker, scope: CoroutineScope, picks: Mutex) {
    val c = LocalColors.current
    var name by rememberSaveable(t.tag) { mutableStateOf(t.tag) }
    val stored = if (t.picked) t.color else null
    var choice by remember(t.tag) { mutableStateOf<ColorChoice?>(null) }
    // Picks asked for and not yet answered: while there are any, the stored colour is older than
    // what's being picked, so it doesn't reset the swatches, and its answer is dropped.
    var pending by remember(t.tag) { mutableIntStateOf(0) }
    LaunchedEffect(t.tag, stored) {
        if (pending > 0 || (choice != null && choice?.color == stored)) return@LaunchedEffect
        val next = colors.pick(stored, null)
        if (pending == 0) choice = next
    }
    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        BasicTextField(
            value = name,
            // The web's maxlength.
            onValueChange = { name = it.take(64) },
            singleLine = true,
            textStyle = Type.input.copy(color = c.foreground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            modifier = Modifier.fillMaxWidth().testTag("settings-tag-name"),
            decorationBox = { field ->
                // (The label is part of the field: TalkBack says it with the name.)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Txt(stringResource(R.string.tag_name), Type.row, c.foreground)
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                            .padding(horizontal = 12.dp, vertical = 11.dp),
                    ) { field() }
                }
            },
        )
        val panel = choice?.panel
        if (panel != null) {
            ColorSwatches(panel) { pick ->
                pending++
                scope.launch {
                    try {
                        picks.withLock {
                            val next = colors.pick(choice?.color ?: stored, pick)
                            choice = next
                            actions.onColor(t.tag, next.color)
                        }
                    } finally {
                        pending--
                    }
                }
            }
        }
        Txt(stringResource(R.string.settings_tags_rename_note), Type.meta, c.mutedForeground, maxLines = 4)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton({
                onClose()
                actions.onRemove(t.tag)
            }, Modifier.testTag("settings-tag-remove")) { Text(stringResource(R.string.delete_tag), color = c.destructive) }
            // The core cleans the name and ignores a rename that changes nothing.
            TextButton({
                onClose()
                actions.onRename(t.tag, name)
            }, Modifier.testTag("settings-tag-save"), enabled = name.isNotBlank()) { Text(stringResource(R.string.action_save)) }
        }
    }
}
