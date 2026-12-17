package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.Chrome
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
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Monitor
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.lucide.Sun
import com.ensydo.nativeapp.ui.pageTokens
import com.ensydo.nativeapp.ui.swipeLabel
import com.ensydo.nativeapp.ui.systemAnimates
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.DarkPages
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.LightPages
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * Settings (the web's settings at phone width). So far its Appearance (AppearancePage.svelte):
 * the theme, and this device's layout: density, text size and animations, kept on the device
 * ([AppearanceStore]) and applied at once by the theme; and the synced ones, the core's Settings
 * screen ([SettingsViewModel]): the page colours, the sidebar's counts and the swipes.
 */
@Composable
fun SettingsScreen(
    store: AppearanceStore,
    synced: SettingsViewModel,
    ui: Chrome,
    account: (@Composable () -> Unit)? = null,
    onCalendars: (() -> Unit)? = null,
) {
    val look by store.state.collectAsState()
    val settings by synced.state.collectAsState()
    SettingsContent(look ?: Appearance(), (settings as? ScreenState.Ready)?.model, ui, store::update, synced::set, onCalendars = onCalendars, account = account)
}

/**
 * The page: [look] is this device's, [synced] the core's synced settings (null until it has
 * published them: their groups wait for it, showing nothing the core hasn't). A synced change goes
 * to the core ([onSync], a field and its value) and shows once the core publishes it.
 */
@Composable
fun SettingsContent(
    look: Appearance,
    synced: SettingsModel?,
    ui: Chrome,
    onChange: ((Appearance) -> Appearance) -> Unit,
    onSync: (String, Any) -> Unit = { _, _ -> },
    /** Opens Settings › Calendars (its row after the synced groups: on the web it's under Connections, after App). */
    onCalendars: (() -> Unit)? = null,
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
        // The page colour in light and in dark, synced. No accent picker: the web hides it
        // (appearance.ts ACCENT_PICKER) and shows the brand colour for everyone, as the tokens do here.
        // @feature:settings.accent
        if (synced != null) {
            item(key = "background", contentType = "group") {
                Group(
                    stringResource(R.string.settings_background),
                    stringResource(R.string.settings_scope_all),
                    Modifier.padding(top = 24.dp).testTag("settings-background"),
                ) {
                    // @feature:settings.theme
                    PageRow(stringResource(R.string.settings_background_light), dark = false, synced.lightBackground) {
                        onSync("lightBackground", it)
                    }
                    Rule()
                    // @feature:settings.theme
                    PageRow(stringResource(R.string.settings_background_dark), dark = true, synced.darkBackground) {
                        onSync("darkBackground", it)
                    }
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
        if (synced != null) {
            item(key = "sidebar", contentType = "group") {
                Group(stringResource(R.string.settings_section_sidebar), modifier = Modifier.padding(top = 24.dp)) {
                    // @feature:settings.sidebar-counts
                    SwitchRow(stringResource(R.string.settings_counts), synced.showCounts, "settings-show-counts") {
                        onSync("showCounts", it)
                    }
                    Rule()
                    // @feature:settings.sidebar-counts
                    SwitchRow(stringResource(R.string.settings_progress), synced.showProgress, "settings-show-progress") {
                        onSync("showProgress", it)
                    }
                }
            }
            // Swipes. Synced, so a computer can set the phone's too.
            item(key = "gestures", contentType = "group") {
                Group(
                    stringResource(R.string.settings_gestures),
                    modifier = Modifier.padding(top = 24.dp, bottom = 24.dp),
                    note = stringResource(R.string.settings_swipe_desc),
                ) {
                    val keys = synced.swipeOptions
                    // @feature:settings.swipe-actions
                    SelectRow(stringResource(R.string.settings_swipe_right), keys, synced.swipeRight, "settings-swipe-right", label = { swipeWords(it) }) {
                        onSync("swipeRight", it)
                    }
                    Rule()
                    // @feature:settings.swipe-actions
                    SelectRow(stringResource(R.string.settings_swipe_left), keys, synced.swipeLeft, "settings-swipe-left", label = { swipeWords(it) }) {
                        onSync("swipeLeft", it)
                    }
                }
            }
        }
        // Calendars last: the web has it in Connections, after App's Appearance and General.
        if (onCalendars != null) {
            item(key = "calendars", contentType = "group") {
                Group(null, modifier = Modifier.padding(top = if (synced == null) 24.dp else 0.dp, bottom = 24.dp)) {
                    // @feature:calendars.manage
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = ControlsTouch.control)
                            .tap(onClick = onCalendars)
                            .testTag("settings-calendars")
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Ico(LucidePaths.CalendarDays, c.mutedForeground, 18.dp)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Txt(stringResource(R.string.settings_calendars), Type.row, c.foreground)
                            Txt(stringResource(R.string.calendars_desc), Type.meta, c.mutedForeground, maxLines = 3)
                        }
                        Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
                    }
                }
            }
        }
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

/**
 * A setting that's on or off (SettingsRow with a Switch): its name and the stock M3 switch; the
 * whole row toggles. `tag` is the row.
 */
@Composable
private fun SwitchRow(title: String, on: Boolean, tag: String, onToggle: (Boolean) -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = ControlsTouch.control)
            .toggleable(on, role = Role.Switch, onValueChange = onToggle)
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
 * A theme's page colours (AppearancePage.svelte's Background rows): its name, and a swatch per
 * colour, the colour itself outlined so white shows on white and black on black, the picked one
 * ticked in that theme's text colour. A name this version doesn't know (a newer app's) shows the
 * default ticked. `settings-background-<name>` each swatch.
 */
@Composable
private fun PageRow(title: String, dark: Boolean, picked: String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val names = (if (dark) DarkPages else LightPages).keys.toList()
    val current = if (picked in names) picked else names.first()
    Row(
        Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(title, Type.row, c.foreground, Modifier.weight(1f))
        Row(Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (name in names) {
                val page = pageTokens(dark, name)
                val label = pageLabel(name)
                val on = name == current
                Box(
                    Modifier
                        .size(ControlsTouch.control)
                        .clip(CircleShape)
                        .background(page.background)
                        .border(1.dp, page.border, CircleShape)
                        .selectable(on, role = Role.RadioButton) { if (!on) onPick(name) }
                        .semantics { contentDescription = label }
                        .testTag("settings-background-$name"),
                    contentAlignment = Alignment.Center,
                ) {
                    if (on) Ico(LucidePaths.Check, page.foreground, 16.dp)
                }
            }
        }
    }
}

@Composable
private fun pageLabel(name: String): String = when (name) {
    "white" -> stringResource(R.string.background_white)
    "paper" -> stringResource(R.string.background_paper)
    "ivory" -> stringResource(R.string.background_ivory)
    "graphite" -> stringResource(R.string.background_graphite)
    "charcoal" -> stringResource(R.string.background_charcoal)
    "ash" -> stringResource(R.string.background_ash)
    else -> name
}

@Composable
private fun swipeWords(key: String) = stringResource(swipeLabel(key))
