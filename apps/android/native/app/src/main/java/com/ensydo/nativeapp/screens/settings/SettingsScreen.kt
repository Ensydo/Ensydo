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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.atLarge
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.ensydo.nativeapp.BuildConfig
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.reminders.HealthFix
import com.ensydo.nativeapp.reminders.rememberTurnOnNotifications
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import com.ensydo.nativeapp.ui.NotYet
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.LinkTitlesStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DEVELOPER
import com.ensydo.nativeapp.ui.DensityChoice
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LanguageStore
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.rememberDeveloperList
import com.ensydo.nativeapp.ui.TitleAndValue
import com.ensydo.nativeapp.ui.isPlace
import com.ensydo.nativeapp.ui.placeLabel
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Monitor
import com.ensydo.nativeapp.ui.lucide.Moon
import com.ensydo.nativeapp.ui.lucide.Sun
import com.ensydo.nativeapp.ui.pageTokens
import com.ensydo.nativeapp.ui.swipeLabel
import com.ensydo.nativeapp.ui.systemAnimates
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.DarkPages
import com.ensydo.nativeapp.ui.tokens.LightPages
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * A section of Settings ([page], its id; the list is [SettingsHome]), the web's at phone width: its Appearance (AppearancePage.svelte), the
 * theme, and this device's layout: density, text size and animations, kept on the device
 * ([AppearanceStore]) and applied at once by the theme; the synced ones, the core's Settings
 * screen ([SettingsViewModel]): the page colours, the sidebar's counts and the swipes; its
 * Notifications (NotificationsPage.svelte): this device's ([NotifyDevice]) and the synced
 * preferences; its Language ([LanguageStore]) and the synced formats; Your data's
 * Delete everything ([onDeleteLocal]); Help and About. [onBack] goes back to the list, [onLink]
 * follows About's links.
 */
@Composable
fun SettingsScreen(
    page: String,
    store: AppearanceStore,
    synced: SettingsViewModel,
    ui: Chrome,
    language: LanguageStore?,
    device: NotifyDevice,
    onBack: () -> Unit,
    onLink: (SettingsLink) -> Unit,
    onDeleteLocal: () -> Unit = {},
    dev: DevStore? = null,
    /** Developer came (true) or went: the version's five taps. */
    onDevShown: (Boolean) -> Unit = {},
    account: (@Composable () -> Unit)? = null,
    access: (@Composable () -> Unit)? = null,
    templates: (@Composable () -> Unit)? = null,
    imports: (@Composable () -> Unit)? = null,
    tags: TagSettingsActions = noTagActions,
    bar: BarModel? = null,
    onBarPick: (Int, String) -> Unit = { _, _ -> },
    /** Signed in: the reminder emails (Notifications), and turning them on or off. */
    emails: ReminderEmails? = null,
    onEmails: (Boolean) -> Unit = {},
    onProfile: ((ProfileChange) -> Unit)? = null,
    safetyCode: (@Composable () -> Unit)? = null,
    backup: (@Composable () -> Unit)? = null,
    lost: (@Composable () -> Unit)? = null,
    /** Settings › Plan (PlanSettings.kt). */
    plan: (@Composable () -> Unit)? = null,
    /** The item a search result opens the page scrolled to (SettingsFocus.kt). */
    setting: String? = null,
    onExport: () -> Unit = {},
    /** The name's placeholder (Settings › Profile): the email's part before the @. */
    profileHint: String? = null,
    /** Settings › Feedback's card and sheet (FeedbackSection). */
    feedback: (@Composable () -> Unit)? = null,
    /** Titles for links on this phone (Privacy). */
    links: LinkTitlesStore = LinkTitlesStore.of(LocalContext.current),
) {
    val developer = dev?.state?.collectAsState()?.value
    val linkTitles by links.state.collectAsState()
    val look by store.state.collectAsState()
    val settings by synced.state.collectAsState()
    val spoken = language?.state?.collectAsState()?.value
    val notify by device.state.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Again when the app comes back: from the system's settings, or its prompt; and the language,
    // which the system's App languages page may have changed meanwhile.
    LifecycleResumeEffect(device, language) {
        device.refresh()
        language?.load()
        onPauseOrDispose { }
    }
    val turnOn = rememberTurnOnNotifications(device::refresh)
    SettingsContent(
        look ?: Appearance(),
        (settings as? ScreenState.Ready)?.model,
        ui,
        store::update,
        synced::set,
        onSyncAll = synced::setAll,
        language = spoken,
        onLanguage = { language?.set(it) },
        device = notify,
        onDevice = turnOn,
        onTest = device::test,
        onFix = { what ->
            scope.launch {
                val pages = withContext(Dispatchers.IO) { device.fix(what) }
                pages.firstOrNull { runCatching { context.startActivity(it) }.isSuccess }
            }
        },
        onTestLater = device::testLater,
        onQuickAdd = device::quickAdd,
        onWake = device::chooseWake,
        onDetailAction = synced::detailAction,
        linkTitles = linkTitles,
        onLinkTitles = { links.set(it) },
        page = page,
        setting = setting,
        onBack = onBack,
        version = BuildConfig.VERSION_NAME,
        onLink = onLink,
        onResetTips = synced::resetTips,
        onDeleteLocal = onDeleteLocal,
        account = account,
        access = access,
        templates = templates,
        imports = imports,
        tags = tags,
        bar = bar,
        onBarPick = onBarPick,
        emails = emails,
        onEmails = onEmails,
        dev = developer ?: DevState(),
        onDev = { dev?.update(it) },
        onDeveloper = {
            dev?.toggleShown()
            dev?.state?.value?.let { onDevShown(it.shown) }
        },
        onProfile = onProfile,
        safetyCode = safetyCode,
        backup = backup,
        lost = lost,
        plan = plan,
        onExport = onExport,
        profileHint = profileHint,
        feedback = feedback,
        list = if (page == DEVELOPER) rememberDeveloperList(dev) else rememberLazyListState(),
    )
}

/**
 * The page: [look] is this device's, [synced] the core's synced settings (null until it has
 * published them: their groups wait for it, showing nothing the core hasn't). A synced change goes
 * to the core ([onSync], a field and its value; [onSyncAll], several in one change) and shows once
 * the core publishes it. [language] is this device's language (`null`: not read yet),
 * [device] its notifications:
 * [onDevice] turns them on or off (Android's prompt or settings), [onTest] sends the test one,
 * [onFix] opens the system's page for a check of On this phone, [onTestLater] sends a test reminder in a minute.
 * [page] is the section shown (its id, sections.ts), [onBack] goes back to the list, [version] is
 * the app's (About), [onLink] follows one of About's links, and [onDeleteLocal] deletes everything
 * on this device (Your data); [tags] renames, removes and colours a tag (Tags).
 */
@Composable
fun SettingsContent(
    look: Appearance,
    synced: SettingsModel?,
    ui: Chrome,
    onChange: ((Appearance) -> Appearance) -> Unit,
    onSync: (String, Any) -> Unit = { _, _ -> },
    onSyncAll: (Map<String, Any>) -> Unit = {},
    language: LanguageChoice? = null,
    onLanguage: (LanguageChoice) -> Unit = {},
    device: DeviceNotify = DeviceNotify(),
    onDevice: () -> Unit = {},
    onTest: () -> Unit = {},
    onFix: (HealthFix) -> Unit = {},
    onTestLater: () -> Unit = {},
    onQuickAdd: (Boolean) -> Unit = {},
    onWake: (String) -> Unit = {},
    page: String = "appearance",
    onBack: () -> Unit = {},
    version: String = "",
    onLink: (SettingsLink) -> Unit = {},
    onResetTips: () -> Unit = {},
    onDeleteLocal: () -> Unit = {},
    /** Settings › Tags' rename, remove and colour (the core's batch events). */
    tags: TagSettingsActions = noTagActions,
    /** The phone bar's places and what each can open (the core's `bar` screen), for Appearance. */
    bar: BarModel? = null,
    /** Place `i` opens `value` from now on (BarViewModel.pick). */
    onBarPick: (Int, String) -> Unit = { _, _ -> },
    /** Settings › Developer: this device's switches, a switch flipped, and it shown or hidden (About's version). */
    dev: DevState = DevState(),
    onDev: ((DevState) -> DevState) -> Unit = {},
    onDeveloper: () -> Unit = {},
    /** Signed in: API keys & agents (AccessSettingsSection). */
    access: (@Composable () -> Unit)? = null,
    /** Signed in: the reminder emails (Notifications); null until the core said, or no account. */
    emails: ReminderEmails? = null,
    onEmails: (Boolean) -> Unit = {},
    /** Signed in: changes the user's profile (Settings › Profile, the core's sharing `updateProfile`). */
    onProfile: ((ProfileChange) -> Unit)? = null,
    /** Settings › Templates (TemplateSettings). */
    templates: (@Composable () -> Unit)? = null,
    /** Settings › Import (ImportSettings). */
    imports: (@Composable () -> Unit)? = null,
    safetyCode: (@Composable () -> Unit)? = null,
    /** Your data's backup and restore (backup/BackupSettings.kt). */
    backup: (@Composable () -> Unit)? = null,
    lost: (@Composable () -> Unit)? = null,
    plan: (@Composable () -> Unit)? = null,
    /** Appearance's buttons in task details: one switched on or off. */
    onDetailAction: (String, Boolean) -> Unit = { _, _ -> },
    /** The item a search result opens the page scrolled to (SettingsFocus.kt). */
    setting: String? = null,
    /** Your data's Export: everything as one JSON file. */
    onExport: () -> Unit = {},
    /** The name's placeholder (Settings › Profile): the email's part before the @. */
    profileHint: String? = null,
    /** Settings › Feedback's card and sheet (FeedbackSection). */
    feedback: (@Composable () -> Unit)? = null,
    /** Privacy's Titles for links on this phone (null until read), and switching it. */
    linkTitles: Boolean? = null,
    onLinkTitles: (Boolean) -> Unit = {},
    list: LazyListState = rememberLazyListState(),
    /** Signed in: the Account (ui/account/AccountSettingsSection), on Privacy & security as on the web. */
    account: (@Composable () -> Unit)? = null,
) {
    // @feature:settings.sections-nav
    ScrollToSetting(list, setting)
    SettingsFrame { Page(sectionHead(page), ui, list, Modifier.testTag(Route.SettingsPage(page).tag), more = false) {
        backToSettings(onBack)
        sectionDesc(page)
        val args = SettingsPageArgs(look, synced, onChange, onSync, onSyncAll, language, onLanguage, device, onDevice, onTest, version, onLink, onResetTips, onDeleteLocal, account, tags, bar, onBarPick, dev, onDev, onDeveloper, onFix, onTestLater, access, emails, onEmails, onProfile, onQuickAdd, templates, safetyCode, onWake, backup, onDetailAction, onExport, profileHint, imports, feedback, ui.takeTour, ui.restartGuide, linkTitles, onLinkTitles, lost, plan)
        // Sections not built in this app yet show NotYet.
        settingsPages[page]?.invoke(this, args) ?: item(key = "not-yet", contentType = "stub") { NotYet() }
    } }
}

/** Settings › Appearance. */
internal val appearancePage: SettingsPage = { a ->
    appearance(a.look, a.synced, a.onChange, a.onSync)
    bottomBar(a.bar, a.onBarPick)
    detailActions(a.synced, a.onDetailAction)
}

/**
 * Settings › Appearance (AppearancePage.svelte): the theme, the page colours (synced), this
 * device's layout, the sidebar and the swipes (synced). The synced groups wait for the core.
 */
private fun LazyListScope.appearance(
    look: Appearance,
    synced: SettingsModel?,
    onChange: ((Appearance) -> Appearance) -> Unit,
    onSync: (String, Any) -> Unit,
) {
    item(key = "theme", contentType = "group") {
        val c = LocalColors.current
        Group(stringResource(R.string.settings_theme)) {
            Box(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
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
                // @feature:settings.theme
                PageRow(stringResource(R.string.settings_background_dark), dark = true, synced.darkBackground) {
                    onSync("darkBackground", it)
                }
            }
        }
    }
    item(key = "layout", contentType = "group") {
        val c = LocalColors.current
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
            // @feature:settings.text-size
            SelectRow(
                stringResource(R.string.settings_text_size),
                TextSizeChoice.entries.map { it.key },
                look.textSize.key,
                "settings-text-size",
                label = { textSizeLabel(it) },
            ) { k -> onChange { a -> a.copy(textSize = TextSizeChoice.entries.first { it.key == k }) } }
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
                // @feature:settings.sidebar-counts
                SwitchRow(stringResource(R.string.settings_progress), synced.showProgress, "settings-show-progress") {
                    onSync("showProgress", it)
                }
                // @feature:settings.notes-view
                // The Notes view among the smart views, on this device (the web's ensydo:notes-view).
                SwitchRow(stringResource(R.string.settings_notes_view), look.notesView, "settings-notes-view") { on ->
                    onChange { it.copy(notesView = on) }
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
                // @feature:settings.swipe-actions
                SelectRow(stringResource(R.string.settings_swipe_left), keys, synced.swipeLeft, "settings-swipe-left", label = { swipeWords(it) }) {
                    onSync("swipeLeft", it)
                }
            }
        }
    }
}

/**
 * Settings › Appearance › Bottom bar (BottomBarSettings.svelte): what the phone bar's four places
 * open, on this device; picking what another place holds swaps the two (the core's `with_slot`).
 * The places and their choices are the core's `bar` screen; nothing until it's there.
 */
// @feature:settings.bottom-bar
private fun LazyListScope.bottomBar(bar: BarModel?, onPick: (Int, String) -> Unit) {
    if (bar == null || bar.places.isEmpty() || bar.choices.isEmpty()) return
    item(key = "bottom-bar", contentType = "group") {
        val options = remember(bar.choices) { bar.choices.mapNotNull { it.choice } }
        Group(
            stringResource(R.string.settings_bottom_bar),
            scope = stringResource(R.string.settings_scope_device),
            modifier = Modifier.padding(bottom = 24.dp).testTag("settings-bottom-bar"),
            note = stringResource(R.string.settings_bottom_bar_desc),
        ) {
            bar.places.forEachIndexed { i, place ->
                SelectRow(
                    stringResource(R.string.settings_bar_slot, i + 1),
                    options,
                    options.firstOrNull { it.isPlace(place.value) } ?: place,
                    "bar-slot-$i",
                    label = { placeLabel(it) },
                    key = { it.value },
                ) { onPick(i, it.value) }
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
internal fun <T> SelectRow(
    title: String,
    options: List<T>,
    on: T,
    tag: String,
    label: @Composable (T) -> String,
    key: (T) -> String = { it.toString() },
    desc: String? = null,
    onPick: (T) -> Unit,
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
        TitleAndValue(Modifier.weight(1f), gap = 6.dp, title = { Titled(title, desc) }) {
            Txt(label(on), Type.row, c.mutedForeground, Modifier.testTag("$tag-value"), maxLines = atLarge())
        }
        Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            modifier = Modifier.testTag("$tag-dialog"),
            title = { Txt(title, Type.sheetTitle, c.foreground, maxLines = atLarge(Int.MAX_VALUE)) },
            text = {
                // A long list (the overdue digest's) scrolls inside the dialog.
                Column(Modifier.selectableGroup().verticalScroll(rememberScrollState())) {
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
                                .testTag("$tag-${key(o)}"),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            RadioButton(
                                selected = o == on,
                                onClick = null,
                                colors = RadioButtonDefaults.colors(selectedColor = c.primary, unselectedColor = c.mutedForeground),
                            )
                            Txt(label(o), Type.row, c.foreground, maxLines = atLarge(Int.MAX_VALUE))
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
internal fun themeLabel(key: String) = stringResource(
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

/** A row's name, and what it does under it ([desc], SettingsRow's `desc`). */
@Composable
private fun Titled(title: String, desc: String?, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Txt(title, Type.row, c.foreground, maxLines = Int.MAX_VALUE)
        if (desc != null) Txt(desc, Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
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
        Txt(title, Type.row, c.foreground, Modifier.weight(1f), maxLines = atLarge())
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
                        .semantics { contentDescription = "$title: $label" }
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
