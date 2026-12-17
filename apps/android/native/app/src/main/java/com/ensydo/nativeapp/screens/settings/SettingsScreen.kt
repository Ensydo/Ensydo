package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.DensityChoice
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Monitor
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.lucide.Sun
import com.ensydo.nativeapp.ui.systemAnimates
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * Settings' Sidebar switches (synced, AppearancePage.svelte's Sidebar group), as the core's Browse
 * says them: the counts next to the places and the lists' progress pies.
 */
@Immutable
data class SidebarPrefs(val counts: Boolean, val progress: Boolean) {
    companion object {
        /** The settings record's fields of the two switches. */
        const val COUNTS = "showCounts"
        const val PROGRESS = "showProgress"
    }
}

/**
 * Settings (the web's settings at phone width). So far its Appearance (AppearancePage.svelte):
 * the theme, and this device's layout: density, text size and animations, kept on the device
 * ([AppearanceStore]) and applied at once by the theme; and the synced Sidebar switches
 * ([sidebar], once the core has Browse), which [onSidebar] writes to the settings record.
 */
@Composable
fun SettingsScreen(
    store: AppearanceStore,
    ui: Chrome,
    sidebar: SidebarPrefs? = null,
    onSidebar: (field: String, on: Boolean) -> Unit = { _, _ -> },
    account: (@Composable () -> Unit)? = null,
) {
    val look by store.state.collectAsState()
    SettingsContent(look ?: Appearance(), ui, store::update, sidebar, onSidebar, account)
}

@Composable
fun SettingsContent(
    look: Appearance,
    ui: Chrome,
    onChange: ((Appearance) -> Appearance) -> Unit,
    /** The Sidebar switches as the core has them; null: not shown (the core has no Browse yet). */
    sidebar: SidebarPrefs? = null,
    /** A Sidebar switch flipped: its settings field ([SidebarPrefs.COUNTS], [SidebarPrefs.PROGRESS]) and its new value. */
    onSidebar: (field: String, on: Boolean) -> Unit = { _, _ -> },
    /** Signed in: the Account section (ui/account/AccountSettingsSection), above Appearance as on the web. */
    account: (@Composable () -> Unit)? = null,
) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.settings_title), LucidePaths.Settings, c.foreground)
    Page(head, ui, rememberLazyListState(), Modifier.testTag(Route.Settings.tag)) {
        if (account != null) item(key = "account", contentType = "section") { Box(Modifier.padding(bottom = 24.dp)) { account() } }
        item(key = "appearance", contentType = "heading") {
            Txt(
                stringResource(R.string.settings_appearance),
                Type.section,
                c.foreground,
                Modifier.padding(start = 16.dp, top = 8.dp, bottom = 12.dp).testTag("settings-appearance"),
            )
        }
        item(key = "theme", contentType = "group") {
            Group(stringResource(R.string.settings_theme)) {
                Box(Modifier.padding(12.dp)) {
                    // @feature:settings.theme
                    Choice(
                        ThemeChoice.all,
                        look.theme,
                        "settings-theme",
                        label = { themeLabel(it) },
                        icon = { themeIcon(it) to c.mutedForeground },
                    ) { k -> onChange { a -> a.copy(theme = k) } }
                }
            }
        }
        item(key = "layout", contentType = "group") {
            Group(stringResource(R.string.settings_section_layout), stringResource(R.string.settings_scope_device), Modifier.padding(top = 24.dp)) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Txt(stringResource(R.string.settings_density), Type.row, c.foreground)
                    // @feature:settings.density
                    Choice(
                        DensityChoice.entries.map { it.key },
                        look.density.key,
                        "settings-density",
                        label = { densityLabel(it) },
                    ) { k -> onChange { a -> a.copy(density = DensityChoice.entries.first { it.key == k }) } }
                }
                Rule()
                // @feature:settings.text-size
                SelectRow(
                    stringResource(R.string.settings_text_size),
                    TextSizeChoice.entries.map { it.key },
                    look.textSize.key,
                    "settings-text-size",
                    label = { textSizeLabel(it) },
                ) { k -> onChange { a -> a.copy(textSize = TextSizeChoice.entries.first { it.key == k }) } }
                Rule()
                // @feature:settings.animations
                SelectRow(
                    stringResource(R.string.settings_animations),
                    AnimationsChoice.entries.map { it.key },
                    look.animations.key,
                    "settings-animations",
                    label = { animationsLabel(it) },
                ) { k -> onChange { a -> a.copy(animations = AnimationsChoice.entries.first { it.key == k }) } }
            }
        }
        // Synced, so no scope: the web's Sidebar group (the phone's Browse).
        if (sidebar != null) {
            item(key = "sidebar", contentType = "group") {
                // A flip shows at once; the core's value takes over when it comes back.
                var shown by remember(sidebar) { mutableStateOf(sidebar) }
                Group(stringResource(R.string.settings_section_sidebar), modifier = Modifier.padding(top = 24.dp)) {
                    SwitchRow(stringResource(R.string.settings_counts), shown.counts, "settings-show-counts") {
                        shown = shown.copy(counts = it)
                        onSidebar(SidebarPrefs.COUNTS, it)
                    }
                    Rule()
                    // @feature:lists.progress
                    SwitchRow(stringResource(R.string.settings_progress), shown.progress, "settings-show-progress") {
                        shown = shown.copy(progress = it)
                        onSidebar(SidebarPrefs.PROGRESS, it)
                    }
                }
            }
        }
    }
}

/** A setting that's on or off (SettingsRow.svelte with a Switch): its name and a stock switch; a tap anywhere flips it. */
@Composable
private fun SwitchRow(title: String, on: Boolean, tag: String, onChange: (Boolean) -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = ControlsTouch.control)
            .toggleable(on, interactionSource = null, indication = null, role = Role.Switch, onValueChange = onChange)
            .testTag(tag)
            .padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(title, Type.row, c.foreground, Modifier.weight(1f))
        Switch(checked = on, onCheckedChange = null)
    }
}

/**
 * A setting with more choices than fit in the row (SettingsSelect.svelte): its name, what's
 * picked and a chevron; a tap opens the choices (stock M3 dialog of radio buttons), and picking
 * one applies it and closes. `tag` is the row, `tag-dialog` the dialog, `tag-<option>` each choice.
 */
@Composable
private fun SelectRow(
    title: String,
    options: List<String>,
    on: String,
    tag: String,
    label: @Composable (String) -> String,
    onPick: (String) -> Unit,
) {
    val c = LocalColors.current
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = ControlsTouch.control)
            .tap(role = Role.DropdownList) { open = true }
            .testTag(tag)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Txt(title, Type.row, c.foreground, Modifier.weight(1f))
        Txt(label(on), Type.row, c.mutedForeground, Modifier.testTag("$tag-value"))
        Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            modifier = Modifier.testTag("$tag-dialog"),
            title = { Txt(title, Type.sheetTitle, c.foreground) },
            text = {
                Column(Modifier.selectableGroup()) {
                    for (o in options) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = ControlsTouch.control)
                                .clip(RoundedCornerShape(Radii.radiusMd))
                                .selectable(o == on, role = Role.RadioButton) {
                                    open = false
                                    if (o != on) onPick(o)
                                }
                                .testTag("$tag-$o"),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            RadioButton(
                                selected = o == on,
                                onClick = null,
                                colors = RadioButtonDefaults.colors(selectedColor = c.primary, unselectedColor = c.mutedForeground),
                            )
                            Txt(label(o), Type.row, c.foreground)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { open = false }, modifier = Modifier.testTag("$tag-cancel")) {
                    Txt(stringResource(R.string.action_cancel), Type.rowMedium, c.primaryText)
                }
            },
        )
    }
}

@Composable
private fun themeLabel(key: String) = stringResource(
    when (key) {
        ThemeChoice.LIGHT -> R.string.theme_light
        ThemeChoice.DARK -> R.string.theme_dark
        else -> R.string.theme_system
    },
)

private fun themeIcon(key: String) = when (key) {
    ThemeChoice.LIGHT -> LucidePaths.Sun
    ThemeChoice.DARK -> LucidePaths.Moon
    else -> LucidePaths.Monitor
}

@Composable
private fun densityLabel(key: String) = stringResource(
    when (key) {
        "compact" -> R.string.density_compact
        "roomy" -> R.string.density_roomy
        else -> R.string.density_normal
    },
)

@Composable
private fun textSizeLabel(key: String) = stringResource(
    when (key) {
        "xsmall" -> R.string.text_xsmall
        "small" -> R.string.text_small
        "large" -> R.string.text_large
        "xlarge" -> R.string.text_xlarge
        else -> R.string.text_normal
    },
)

/** Automatic says what the system asks for in brackets, as the web's. */
@Composable
private fun animationsLabel(key: String): String = if (key == AnimationsChoice.Off.key) {
    stringResource(R.string.animations_off)
} else {
    val now = stringResource(if (systemAnimates()) R.string.animations_on else R.string.animations_off)
    "${stringResource(R.string.format_auto)} ($now)"
}
