package com.ensydo.nativeapp.screens.settings

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.rowTap
import com.ensydo.nativeapp.ui.rowHeight
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.SearchField
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.Ok
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.TitleAndValue
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.Bot
import com.ensydo.nativeapp.ui.lucide.BrainCircuit
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.CircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.Code
import com.ensydo.nativeapp.ui.lucide.CreditCard
import com.ensydo.nativeapp.ui.lucide.Download
import com.ensydo.nativeapp.ui.lucide.Info
import com.ensydo.nativeapp.ui.lucide.KeyRound
import com.ensydo.nativeapp.ui.lucide.LayoutTemplate
import com.ensydo.nativeapp.ui.lucide.MessageSquareText
import com.ensydo.nativeapp.ui.lucide.Palette
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.lucide.Shield
import com.ensydo.nativeapp.ui.lucide.SlidersHorizontal
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.UserRound
import com.ensydo.nativeapp.ui.lucide.Users
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How a section is named and drawn (sections.ts' `label`, `desc` and `icon`). */
@Immutable
internal data class SectionLook(@param:StringRes val label: Int, @param:StringRes val desc: Int?, val icon: List<String>)

/**
 * A profile on this device only (local mode): Settings leaves out what needs an account, and
 * Privacy & security is Privacy (sections.ts' `app.local`). Provided by the settings routes.
 */
val LocalNoAccount = staticCompositionLocalOf { false }

/**
 * A section's name, description and icon, by its id (the web's words; `null`: an id this version
 * doesn't know); [noAccount]: as a local profile names it ([LocalNoAccount]).
 */
internal fun sectionLook(id: String, noAccount: Boolean = false): SectionLook? = when (id) {
    "profile" -> SectionLook(R.string.settings_profile, R.string.profile_desc, LucidePaths.UserRound)
    "appearance" -> SectionLook(R.string.settings_appearance, R.string.settings_appearance_desc, LucidePaths.Palette)
    "notifications" -> SectionLook(R.string.settings_notifications, R.string.settings_notifications_desc, LucidePaths.Bell)
    "general" -> SectionLook(R.string.settings_general, R.string.settings_general_desc, LucidePaths.SlidersHorizontal)
    "ai" -> SectionLook(R.string.settings_ai, R.string.ai_meaning, LucidePaths.BrainCircuit)
    "calendars" -> SectionLook(R.string.settings_calendars, R.string.calendars_desc, LucidePaths.CalendarDays)
    "agents" -> SectionLook(R.string.settings_agents, R.string.settings_agents_desc, LucidePaths.Bot)
    "templates" -> SectionLook(R.string.settings_templates, R.string.settings_templates_desc, LucidePaths.LayoutTemplate)
    "tags" -> SectionLook(R.string.settings_tags, R.string.settings_tags_desc, LucidePaths.Tag)
    "data" -> SectionLook(R.string.settings_data, R.string.settings_data_desc, LucidePaths.Archive)
    "import" -> SectionLook(R.string.settings_import, R.string.import_desc, LucidePaths.Download)
    // Only where the server has billing and says this account's plan: SettingsHome's [plan].
    // @feature:billing.plan
    "plan" -> if (noAccount) null else SectionLook(R.string.settings_plan, R.string.plan_desc, LucidePaths.CreditCard)
    // Groups need an account (the web's `!app.local`).
    "groups" -> if (noAccount) null else SectionLook(R.string.settings_groups, R.string.settings_groups_desc, LucidePaths.Users)
    "privacy" -> if (noAccount) SectionLook(R.string.privacy, R.string.privacy_desc, LucidePaths.Shield)
    else SectionLook(R.string.settings_privacy_security, R.string.settings_privacy_security_desc, LucidePaths.Shield)
    "yourfeedback" -> SectionLook(R.string.settings_feedback, R.string.feedback_page_desc, LucidePaths.MessageSquareText)
    "help" -> SectionLook(R.string.help, null, LucidePaths.CircleQuestionMark)
    "about" -> SectionLook(R.string.settings_about, null, LucidePaths.Info)
    // This app's own (SettingsDeveloper.kt): the core doesn't list it.
    "developer" -> SectionLook(R.string.settings_developer, null, LucidePaths.Code)
    else -> null
}

/** A group's name (SETTINGS_GROUPS). */
@StringRes
private fun groupLabel(id: String): Int? = when (id) {
    "app" -> R.string.settings_group_app
    "connections" -> R.string.settings_group_connections
    "data" -> R.string.settings_group_data
    "account" -> R.string.settings_group_account
    "help" -> R.string.settings_group_help
    else -> null
}

/** A search row's label by its message name (the core's `search`: the rows this app has); `null`: a name only a newer core lists. */
@StringRes
private fun searchLabel(name: String): Int? = when (name) {
    "settings_language" -> R.string.settings_language
    "settings_time_format" -> R.string.settings_time_format
    "settings_date_format" -> R.string.settings_date_format
    "settings_week_start" -> R.string.settings_week_start
    "settings_theme" -> R.string.settings_theme
    "settings_background" -> R.string.settings_background
    "settings_density" -> R.string.settings_density
    "settings_text_size" -> R.string.settings_text_size
    "settings_animations" -> R.string.settings_animations
    "settings_counts" -> R.string.settings_counts
    "settings_progress" -> R.string.settings_progress
    "settings_notes_view" -> R.string.settings_notes_view
    "settings_swipe_right" -> R.string.settings_swipe_right
    "settings_swipe_left" -> R.string.settings_swipe_left
    "settings_detail_actions" -> R.string.settings_detail_actions
    "default_reminder" -> R.string.default_reminder
    "nudge_setting" -> R.string.nudge_setting
    "settings_activity" -> R.string.settings_activity
    "settings_backup" -> R.string.settings_backup
    "settings_export" -> R.string.settings_export
    "ai_meaning" -> R.string.ai_meaning
    "local_delete_group" -> R.string.local_delete_group
    "settings_get_apps" -> R.string.settings_get_apps
    else -> null
}

/**
 * Settings (the web's phone layout): the search box, the profile's card on top, then the sections
 * in their groups, as the core lists them; a section opens its page ([onOpen], its id). Typing
 * shows what matches instead: settings and sections; a setting opens its page scrolled to it
 * ([onOpen]'s second argument, its item: SettingsFocus.kt).
 */
@Composable
fun SettingsHome(
    screens: ScreenSource,
    synced: SettingsModel?,
    ui: Chrome,
    values: Map<String, String> = emptyMap(),
    /** Developer is shown on this device: its row comes last. */
    developer: Boolean = false,
    /** Start syncing, on a local profile's card; null without one. */
    onStartSync: (() -> Unit)? = null,
    /** Plan is listed: the server has billing and says this account's plan (the core's `plan`). */
    plan: Boolean = false,
    /** The account's recovery key isn't saved yet: said on top, a tap opens where a new one is made. */
    recoveryUnsaved: Boolean = false,
    /** The user's circle and name, on the profile's card; null: not read yet, or no account. */
    me: CardAssignee? = null,
    onOpen: (String, String?) -> Unit,
) {
    val c = LocalColors.current
    val noAccount = LocalNoAccount.current
    var query by rememberSaveable { mutableStateOf("") }
    val sections = synced?.sections.orEmpty().let { all -> if (plan) all else all.filterNot { it.id == "plan" } }
    // The app's words for what the core searches; the core matches and orders them.
    val labels = buildMap {
        for (entry in synced?.search.orEmpty()) searchLabel(entry.label)?.let { put(entry.label, stringResource(it)) }
    }
    val words = buildMap {
        for (s in sections) {
            val look = sectionLook(s.id, noAccount) ?: continue
            put(s.id, SectionWords(stringResource(look.label), look.desc?.let { stringResource(it) }.orEmpty()))
        }
    }
    val key by produceState<String?>(null, query, labels, words) {
        value = if (query.isBlank()) null else withContext(Dispatchers.Default) { SettingsHits.key(query, labels, words) }
    }
    val found by rememberCoreScreen(screens, key, "settingsSearch", SettingsHits::parse)
    val head = PageHead(stringResource(R.string.settings_title), LucidePaths.Settings, c.foreground)
    SettingsFrame { Page(head, ui, rememberLazyListState(), Modifier.testTag(Route.Settings.tag), more = false) {
        item(key = "search", contentType = "search") {
            // @feature:settings.sections-nav
            SearchField(query, { query = it }, stringResource(R.string.settings_search), "settings-search", Modifier.padding(start = 8.dp, end = 8.dp, bottom = 16.dp))
        }
        if (query.isNotBlank()) {
            // A hit's title is its label in the app's words: back to the message name, then its item.
            val items = labels.entries.associate { (name, text) -> text to settingItem(name) }
            results(query, found) { hit -> onOpen(hit.page, if (hit.setting) items[hit.title] else null) }
        } else {
            // @feature:backup.recovery-key
            if (recoveryUnsaved) {
                item(key = "recovery-unsaved", contentType = "group") {
                    Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
                        SectionRow(
                            LucidePaths.KeyRound,
                            stringResource(R.string.rk_title),
                            null,
                            "settings-recovery-unsaved",
                            under = stringResource(R.string.recovery_unsaved_desc),
                            tint = c.warning,
                        ) { onOpen("privacy", null) }
                    }
                }
            }
            sectionList(sections, values, developer, onStartSync, me) { onOpen(it, null) }
        }
    } }
}

/** The user as the profile's card shows them: their circle, named by [email] while they have no name. */
internal fun ownFace(profile: OwnProfile?, email: String): CardAssignee {
    val face = (profile ?: OwnProfile()).avatar
    return if (face.name.isEmpty()) face.copy(name = email) else face
}

/** The sections, the profile's card first, then each group's under its name. */
private fun LazyListScope.sectionList(sections: List<SettingsSection>, values: Map<String, String>, developer: Boolean, onStartSync: (() -> Unit)?, me: CardAssignee?, onOpen: (String) -> Unit) {
    val groups = sections.map { it.group }.distinct()
    for (group in groups) {
        item(key = "group-${group ?: "top"}", contentType = "group") {
            val title = group?.let { g -> groupLabel(g)?.let { stringResource(it) } }
            Group(title, modifier = Modifier.padding(bottom = 24.dp).testTag("settings-group-${group ?: "top"}")) {
                for (s in sections) {
                    if (s.group != group) continue
                    val look = sectionLook(s.id, LocalNoAccount.current) ?: continue
                    // A local profile's card says where its tasks are, and has the way to sync them.
                    val local = s.id == "profile" && LocalNoAccount.current
                    val face = me?.takeIf { s.id == "profile" && !local }
                    // @feature:settings.sections-nav
                    SectionRow(
                        look.icon,
                        stringResource(look.label),
                        values[s.id],
                        "settings-section-${s.id}",
                        under = if (local) stringResource(R.string.local_only_here) else face?.name?.ifEmpty { null },
                        // @feature:settings.profile
                        face = face,
                        action = onStartSync?.takeIf { local }?.let { { StartSyncButton(it) } },
                    ) { onOpen(s.id) }
                }
            }
        }
    }
    if (developer) {
        item(key = "group-developer", contentType = "group") {
            Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
                SectionRow(LucidePaths.Code, stringResource(R.string.settings_developer), null, "settings-section-developer") { onOpen("developer") }
            }
        }
    }
}

/**
 * What matches ([found], the core's last answer): each setting under its section's name, then the
 * sections; or that nothing does, once the core has answered for this [query].
 */
private fun LazyListScope.results(query: String, found: SettingsHits?, onOpen: (SettingsHit) -> Unit) {
    val hits = found?.hits.orEmpty()
    item(key = "results", contentType = "group") {
        val c = LocalColors.current
        if (hits.isEmpty()) {
            if (found?.query != query) return@item
            Txt(
                stringResource(R.string.settings_search_none, query.trim()),
                Type.body,
                c.mutedForeground,
                Modifier.padding(horizontal = 24.dp).announced().testTag("settings-search-none"),
                maxLines = 3,
            )
        } else {
            Group(null, modifier = Modifier.padding(bottom = 24.dp).testTag("settings-results")) {
                hits.forEachIndexed { i, hit ->
                    val look = sectionLook(hit.page, LocalNoAccount.current)
                    val where = if (hit.setting) look?.let { stringResource(it.label) } else null
                    // @feature:settings.sections-nav
                    SectionRow(look?.icon ?: LucidePaths.Settings, hit.title, where, "settings-hit-$i") { onOpen(hit) }
                }
            }
        }
    }
}

/** A row that opens a page: its icon, name, what's set in it, and a chevron. */
@Composable
internal fun SectionRow(
    icon: List<String>,
    label: String,
    value: String?,
    tag: String,
    /** A quiet line under the label. */
    under: String? = null,
    /** A button of its own, before the chevron. */
    action: (@Composable () -> Unit)? = null,
    /** The icon's colour; the quiet one by default. */
    tint: Color? = null,
    /** Whose it is: their circle, in the icon's place. */
    face: CardAssignee? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = rowHeight(under != null || face != null))
            .rowTap(onClick = onClick)
            .testTag(tag)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (face != null) {
            // Grows with its letters; its name is said, not they.
            Box(Modifier.testTag("settings-face").clearAndSetSemantics { }) { PersonAvatar(face, with(LocalDensity.current) { 44.sp.toDp() }, Type.rowSemibold) }
        } else {
            Ico(icon, tint ?: c.mutedForeground, 18.dp)
        }
        TitleAndValue(Modifier.weight(1f), gap = 12.dp, title = {
            Column {
                Txt(label, Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                if (under != null) Txt(under, Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
            }
        }) {
            if (!value.isNullOrEmpty()) Txt(value, Type.row, c.mutedForeground)
        }
        action?.invoke()
        Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
    }
}

/** Sync on a local profile's card (the web's xs button there): the same as the account sheet's Start syncing. */
// @feature:sync.start
@Composable
private fun StartSyncButton(onClick: () -> Unit) {
    val c = LocalColors.current
    val name = stringResource(R.string.settings_sync)
    PressBox(
        onClick = onClick,
        modifier = Modifier.heightIn(min = ControlsTouch.controlXs).semantics { contentDescription = name }.testTag("settings-start-sync"),
        shape = RoundedCornerShape(Radii.radiusControl),
        fill = c.primary,
        pressed = Ok.mix(Color.Black, c.primary, 0.1f),
    ) {
        Txt(
            stringResource(R.string.settings_sync_short),
            Type.xs.copy(fontWeight = FontWeights.fontMedium),
            c.onPrimary,
            Modifier.padding(horizontal = 10.dp).clearAndSetSemantics {},
        )
    }
}

/**
 * What's set in a section, beside it in the list (sections.ts `value`): a theme or a language
 * chosen (nothing for the system's), whether [notifications] come on this phone (nothing until
 * that's read), a [reply] to the user's feedback not seen yet.
 */
@Composable
fun sectionValues(look: Appearance?, language: LanguageChoice?, reply: Boolean = false, notifications: Boolean? = null): Map<String, String> = buildMap {
    val theme = look?.theme ?: ThemeChoice.SYSTEM
    if (theme != ThemeChoice.SYSTEM) put("appearance", themeLabel(theme))
    if (notifications != null) put("notifications", stringResource(if (notifications) R.string.settings_value_on else R.string.settings_value_off))
    if (language != null && language != LanguageChoice.System) put("general", languageLabel(language))
    // @feature:feedback.thread
    if (reply) put("yourfeedback", stringResource(R.string.feedback_new_reply))
}

/** Back to the sections (SettingsBack.svelte): the first row of a section's page; [label] names where it goes. */
internal fun LazyListScope.backToSettings(onBack: () -> Unit, @StringRes label: Int = R.string.settings_title) {
    item(key = "back", contentType = "back") {
        val c = LocalColors.current
        Box(Modifier.padding(start = 4.dp, bottom = 8.dp)) {
            Row(
                Modifier
                    .clip(RoundedCornerShape(24.dp))
                    .heightIn(min = 48.dp)
                    .rowTap(onClick = onBack)
                    .testTag("settings-back")
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Ico(LucidePaths.ChevronLeft, c.foreground, 18.dp)
                Txt(stringResource(label), Type.rowMedium, c.foreground)
            }
        }
    }
}

/** A section's page head: its name and icon. */
@Composable
internal fun sectionHead(id: String): PageHead {
    val look = sectionLook(id, LocalNoAccount.current)
    return PageHead(look?.let { stringResource(it.label) } ?: id, look?.icon ?: LucidePaths.Settings, LocalColors.current.foreground)
}

/** A section's description under its head (sections.ts `desc`), where it has one. */
internal fun LazyListScope.sectionDesc(id: String) {
    if (sectionLook(id)?.desc == null) return
    item(key = "desc", contentType = "desc") {
        val desc = sectionLook(id, LocalNoAccount.current)?.desc ?: return@item
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            Txt(stringResource(desc), Type.meta, LocalColors.current.mutedForeground, Modifier.testTag("settings-desc"), maxLines = 6)
        }
    }
}
