package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.reminders.HealthFix
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.LanguageChoice

/** What a Settings page draws with: [SettingsContent]'s arguments. */
class SettingsPageArgs(
    val look: Appearance,
    val synced: SettingsModel?,
    val onChange: ((Appearance) -> Appearance) -> Unit,
    val onSync: (String, Any) -> Unit,
    val onSyncAll: (Map<String, Any>) -> Unit,
    val language: LanguageChoice?,
    val onLanguage: (LanguageChoice) -> Unit,
    val device: DeviceNotify,
    val onDevice: () -> Unit,
    val onTest: () -> Unit,
    val version: String,
    val onLink: (SettingsLink) -> Unit,
    val onResetTips: () -> Unit,
    val onDeleteLocal: () -> Unit,
    val account: (@Composable () -> Unit)?,
    val tags: TagSettingsActions,
    val dev: DevState = DevState(),
    val onDev: ((DevState) -> DevState) -> Unit = {},
    val onDeveloper: () -> Unit = {},
    /** On this phone: a check's Fix, and the test reminder in a minute. */
    val onFix: (HealthFix) -> Unit = {},
    val onTestLater: () -> Unit = {},
    /** Signed in: API keys & agents; null: no account here (AccessSettings.kt). */
    val access: (@Composable () -> Unit)? = null,
    /** Signed in: the reminder emails (Notifications), and turning them on or off. */
    val emails: ReminderEmails? = null,
    val onEmails: (Boolean) -> Unit = {},
    /** Changes the user's profile (Settings › Profile); null: no account to keep it in. */
    val onProfile: ((ProfileChange) -> Unit)? = null,
    /** The quick-add notification switched on or off. */
    val onQuickAdd: (Boolean) -> Unit = {},
    /** Settings › Templates (TemplateSettings.kt); null: none here (a preview). */
    val templates: (@Composable () -> Unit)? = null,
    /** Signed in: the user's safety code (Settings › Profile); null: no account here. */
    val safetyCode: (@Composable () -> Unit)? = null,
    /** On this phone: how updates from other devices arrive, picked ("auto", "off", a distributor). */
    val onWake: (String) -> Unit = {},
    /** Your data's backup (backup/BackupSettings.kt); null: none here (a preview). */
    val backup: (@Composable () -> Unit)? = null,
    /** Settings › Appearance: a detail action switched on or off. */
    val onDetailAction: (String, Boolean) -> Unit = { _, _ -> },
    /** Your data's Export: everything as one JSON file (the core's `exportAll`). */
    val onExport: () -> Unit = {},
    /** The name's placeholder (Settings › Profile, the web's): the email's part before the @. */
    val profileHint: String? = null,
    /** Settings › Import (ImportSettings.kt); null: none here (a preview). */
    val imports: (@Composable () -> Unit)? = null,
    /** Settings › Feedback: Send feedback's card and sheet (SettingsFeedback.kt); null: none here (a preview). */
    val feedback: (@Composable () -> Unit)? = null,
    /** Help's Take the tour. */
    val onTour: () -> Unit = {},
    /** Help's First steps. */
    val onGuide: () -> Unit = {},
    /** Settings › Privacy: Titles for links on this phone (null until read), and switching it. */
    val linkTitles: Boolean? = null,
    val onLinkTitles: (Boolean) -> Unit = {},
    /** Your data: the tasks this phone has lost the key to (onboarding/LostScreen.kt `LostGroup`). */
    val lost: (@Composable () -> Unit)? = null,
    /** Settings › Plan (PlanSettings.kt); null: none here (no billing, a preview). */
    val plan: (@Composable () -> Unit)? = null,
    /** Privacy: the app's lock on this phone (lock/LockSettings.kt); null: none here (a preview). */
    val appLock: (@Composable () -> Unit)? = null,
)

/** A Settings page's rows, added to the page's list. */
typealias SettingsPage = LazyListScope.(SettingsPageArgs) -> Unit

/**
 * Settings' pages by the core's section id (sections.ts), each defined in its own file; a
 * section missing here isn't built in this app yet and shows NotYet.
 */
val settingsPages: Map<String, SettingsPage> = mapOf(
    "about" to aboutPage,
    "agents" to agentsPage,
    "ai" to aiPage,
    "appearance" to appearancePage,
    "data" to dataPage,
    "developer" to developerPage,
    "general" to generalPage,
    "help" to helpPage,
    "import" to importPage,
    "notifications" to notificationsPage,
    "plan" to planPage,
    "privacy" to privacyPage,
    "profile" to profilePage,
    "tags" to tagsPage,
    "templates" to templatesPage,
    "yourfeedback" to feedbackPage,
)
