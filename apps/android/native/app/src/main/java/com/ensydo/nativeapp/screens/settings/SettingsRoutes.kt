package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.screens.onboarding.LostGroup
import android.app.Application
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.backup.BackupSection
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.groups.GroupScreen
import com.ensydo.nativeapp.screens.groups.GroupsScreen
import com.ensydo.nativeapp.screens.groups.GroupsViewModel
import com.ensydo.nativeapp.screens.invitations.LocalInvitations
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.LanguageStore
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.SITE
import com.ensydo.nativeapp.ui.SITE_DOWNLOADS
import com.ensydo.nativeapp.ui.SITE_GUIDE
import com.ensydo.nativeapp.ui.account.AccountSettingsSection
import com.ensydo.nativeapp.ui.account.DeleteAccountSheet
import com.ensydo.nativeapp.ui.account.SafetyCodeSection
import com.ensydo.nativeapp.ui.account.TwoStepRow
import com.ensydo.nativeapp.ui.account.UnlockOtherGroup
import com.ensydo.nativeapp.ui.account.PasskeysGroup
import com.ensydo.nativeapp.ui.account.ReauthPasskeyButton
import com.ensydo.nativeapp.ui.account.actions
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.account.RecoveryKeyActionsVm
import com.ensydo.nativeapp.ui.openInBrowser
import com.ensydo.shared.Installer

/** The settings routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.settingsRoutes() {
    // @feature:settings.sections-nav
    on<Route.Settings> { NoInvitations {
        val context = LocalContext.current
        val look by AppearanceStore.of(context).state.collectAsState()
        val settings by synced.state.collectAsState()
        val language = LanguageStore.of(context)
        LaunchedEffect(language) { language.load() }
        val spoken = language.state.collectAsState().value
        // Read again when the app comes back: from Android's settings, where they're turned on and off.
        val app = context.applicationContext as Application
        val device = viewModel { NotifyDevice(app) }
        LifecycleResumeEffect(device) {
            device.refresh()
            onPauseOrDispose { }
        }
        val notify by device.state.collectAsState()
        // A local profile's Settings name and show no account (LocalNoAccount).
        CompositionLocalProvider(LocalNoAccount provides state.localProfile) {
            SettingsHome(
                vm.screens,
                (settings as? ScreenState.Ready)?.model,
                ui,
                sectionValues(look, spoken, state.feedbackThreads.unread, notify.allowed),
                LocalDev.current.shown,
                // @feature:sync.start
                onStartSync = { vm.startSyncing() },
                // @feature:billing.plan
                plan = state.plan?.page != null,
                // @feature:backup.recovery-key
                recoveryUnsaved = vm.recoveryUnsaved.of(state.session),
                me = (settings as? ScreenState.Ready)?.model?.let { ownFace(it.profile, state.session?.email.orEmpty()) },
            ) { id, setting ->
                vm.nav.go(sectionRoute(id, setting))
            }
        }
    } }
    on<Route.SettingsPage> { route -> NoInvitations { InSettings(this@settingsRoutes) {
        // One visit to a Settings page: the Account section (Privacy & security) asks the core
        // once (accountSettingsShown).
        // Two-step's sheet closes with it: its secret and backup codes don't outlive the page.
        // Notifications: whether reminders can be emailed, again when the app comes back (the
        // address may have been confirmed meanwhile).
        // @feature:reminders.email
        LifecycleResumeEffect(route.id) {
            if (route.id == "notifications") vm.reminderEmailsShown()
            onPauseOrDispose { }
        }
        DisposableEffect(Unit) {
            onDispose {
                vm.accountSettingsLeft()
                vm.twoStepSettings.leave()
            }
        }
        val context = LocalContext.current
        val app = context.applicationContext as Application
        // A local profile has no account: no Sign-in, devices or password, no API keys or agents.
        val signedIn = state.session?.takeUnless { it.local }
        SettingsScreen(
            route.id,
            AppearanceStore.of(context),
            synced,
            ui,
            LanguageStore.of(context),
            viewModel { NotifyDevice(app) },
            dev = DevStore.of(context),
            // The version's five taps say what they did.
            onDevShown = vm::devToast,
            onBack = { vm.nav.back() },
            onLink = { followLink(context, it, vm.nav) },
            setting = route.setting,
            // A local profile's goes at once (the web's deleteLocal); signed in, the core syncs first
            // and changes still unsent ask again (LogoutDialog).
            // @feature:settings.local-delete
            onDeleteLocal = vm::deleteEverything,
            // @feature:tags.settings
            tags = remember(vm) { TagSettingsActions(vm::renameTag, vm::removeTag, vm::colorTag) },
            // @feature:settings.bottom-bar
            // The bar's own (App.kt's, through RouteScope): a pick here moves the bar at once.
            bar = barPlaces.state.collectAsState().value,
            onBarPick = barPlaces::pick,
            // @feature:reminders.email
            emails = state.accountSettings.reminderEmails.takeIf { signedIn != null },
            onEmails = vm::setReminderEmails,
            // @feature:settings.agents
            access = signedIn?.let { session ->
                { AccessSettings(viewModel(key = "access-${session.email}") { AccessViewModel(vm.screens, session.server, session.email) }) }
            },
            // @feature:account.profile
            onProfile = state.session?.let {
                { change ->
                    val now = System.currentTimeMillis()
                    vm.screens.send { change.event(now) }
                }
            },
            // @feature:settings.templates
            templates = {
                TemplateSettings(viewModel { TemplatesViewModel(vm.screens) }, vm.templateActions)
            },
            // @feature:settings.profile
            profileHint = signedIn?.email?.substringBefore('@'),
            // @feature:import.text
            // @feature:import.todoist
            imports = {
                ImportSettings(viewModel { ImportViewModel(vm.screens, vm.imports) })
            },
            // @feature:feedback.send
            feedback = {
                FeedbackSection(onFeedback)
                // @feature:feedback.thread
                YourFeedback(state.feedbackThreads.threads, remember(vm) { FeedbackThreadActions(vm::feedbackLook, vm::feedbackAnswer, vm::feedbackSeen) })
            },
            // @feature:account.safety-code
            safetyCode = signedIn?.let { { SafetyCodeSection(state.accountSettings.safetyCode, vm::safetyCodeOpened) } },
            // @feature:backup.export-json
            onExport = vm::exportAll,
            // @feature:backup.local-setup
            // @feature:backup.download
            // @feature:backup.restore
            backup = {
                BackupSection(state.backup, state.accountSettings.recovery, state.session?.local == true, remember(vm) { vm.backupActions() })
            },
            // @feature:billing.plan
            plan = state.plan?.page?.let { page ->
                {
                    LaunchedEffect(Unit) { vm.planRead() }
                    DisposableEffect(Unit) { onDispose { vm.planLeft() } }
                    PlanSettings(PlanSettingsView(page, state.trialStarting, state.trialFailed, vm::startTrial))
                }
            },
            // @feature:app.lost-key
            lost = {
                LaunchedEffect(Unit) { vm.lost.look() }
                LostGroup(vm.lost.state.collectAsState().value, vm.lost::delete)
            },
            // @feature:account.change-password
            // @feature:account.email-confirm
            // @feature:account.logout-others
            // @feature:account.privacy-note
            // @feature:account.delete
            account = signedIn?.let { session ->
                {
                    AccountSettingsSection(
                        state.accountSettings,
                        session.email,
                        vm::accountSettingsShown,
                        vm::accountFormOpened,
                        vm::sendEmailCode,
                        vm::confirmEmail,
                        vm::changePassword,
                        // @feature:account.change-email
                        onChangeEmail = vm::changeEmail,
                        onOtherEmail = vm::otherEmail,
                        // @feature:account.logout-others
                        onLogOutDevice = vm::logOutDevice,
                        onLogOutOthers = vm::logOutOtherDevices,
                        onPrivacyOpened = vm::privacyOpened,
                        // @feature:backup.recovery-key-new
                        recovery = remember(vm) { RecoveryKeyActionsVm(vm::newRecoveryKey, vm::saveRecoveryKey, vm::recoveryKeyClosed) },
                        recoveryUnsaved = vm.recoveryUnsaved.of(session),
                        // @feature:settings.diagnostics
                        privacy = {
                            val model = (synced.state.collectAsState().value as? ScreenState.Ready)?.model
                            PrivacySwitches(
                                state.accountSettings.telemetry,
                                state.accountSettings.telemetryError,
                                vm::setTelemetry,
                                model,
                                synced::set,
                                usage = state.accountSettings.usage,
                                onUsage = vm::answerUsage,
                            )
                        },
                        // @feature:account.delete
                        deleteSheet = { close ->
                            DeleteAccountSheet(vm.screens, state.accountSettings, vm::deleteAccount, onCancel = close)
                        },
                        // @feature:account.two-step
                        // @feature:account.reauth
                        twoStep = {
                            val twoStep by vm.twoStepSettings.state.collectAsState()
                            TwoStepRow(twoStep, remember(vm, session.email) { vm.twoStepSettings.actions(session.email) { busy -> ReauthPasskeyButton(busy, vm::twoStepReauthPasskey) } })
                        },
                        // @feature:account.passkeys
                        passkeys = { modifier ->
                            val passkeys by vm.passkeySettings.state.collectAsState()
                            PasskeysGroup(passkeys, remember(vm, session.email) { vm.passkeySettings.actions(session.email) }, modifier)
                        },
                        // @feature:account.unlock-other-device
                        unlockOther = { modifier ->
                            val sources by vm.attachSources.collectAsState()
                            UnlockOtherGroup(sources.camera, vm::takeDeviceLink, modifier)
                        },
                    )
                }
            },
        )
    } } }
    // @feature:settings.licenses
    on<Route.Licenses> { LicensesScreen(onBack = { vm.nav.back() }) }
    // @feature:calendars.manage
    on<Route.Calendars> { InSettings(this@settingsRoutes) {
        CalendarsScreen(
            viewModel { CalendarsViewModel(vm.screens) },
            ui,
            onBack = { vm.nav.back() },
            onRemove = vm::removeCalendar,
            // @feature:calendar.plan-hours
            onPlanHours = { synced.set("planHours", PlanHours.toJson(it)) },
        )
    } }
    // @feature:groups.manage
    on<Route.Groups> { InSettings(this@settingsRoutes) {
        GroupsScreen(viewModel { GroupsViewModel(vm.screens) }, ui, onBack = { vm.nav.back() }, onOpen = { vm.nav.go(Route.Group(it)) })
    } }
    // @feature:groups.manage
    on<Route.Group> { route -> InSettings(this@settingsRoutes) {
        GroupScreen(
            viewModel(key = "group-${route.id}") { GroupsViewModel(vm.screens) },
            route.id,
            ui,
            server = state.session?.server,
            onBack = { vm.nav.back() },
        )
    } }
}

/** A section's page: Calendars and Groups have their own (CalendarsScreen, GroupsScreen), the others are the core's sections, scrolled to a found [setting]. */
private fun sectionRoute(id: String, setting: String?): Route = when (id) {
    "calendars" -> Route.Calendars
    "groups" -> Route.Groups
    else -> Route.SettingsPage(id, setting)
}

/** A page inside Settings has Settings' search in its header, too. What's found there takes this page's place, so back goes to Settings from it as from every page. */
@Composable
internal fun InSettings(at: RouteScope, content: @Composable () -> Unit) {
    val settings by at.synced.state.collectAsState()
    val model = (settings as? ScreenState.Ready)?.model
    val plan = at.state.plan?.page != null
    // (One until what it searches changes: a new one draws the whole page again.)
    val search = remember(at.vm, model, plan) { SettingsSearch(at.vm.screens, model, plan) { id, setting -> at.vm.nav.swap(sectionRoute(id, setting)) } }
    CompositionLocalProvider(LocalSettingsSearch provides search, LocalNoAccount provides at.state.localProfile, content = content)
}

/** Settings' pages draw no invitations' banner: the web shows it over the lists, not in Settings. */
@Composable
private fun NoInvitations(content: @Composable () -> Unit) = CompositionLocalProvider(LocalInvitations provides null, content = content)

/** The code (the web's `forge.ts` `REPO`). */
private const val SOURCE = "https://github.com/Ensydo/Ensydo"

/**
 * Follows a link of Settings › About or Help: a page in the browser, the app's Play listing (in
 * the Play Store app, else the browser: `Installer.storePage`), or the
 * licenses' page.
 */
private fun followLink(context: android.content.Context, link: SettingsLink, nav: Nav) {
    when (link) {
        SettingsLink.Website -> openInBrowser(context, SITE)
        SettingsLink.Guide -> openInBrowser(context, SITE_GUIDE)
        SettingsLink.Source -> openInBrowser(context, SOURCE)
        SettingsLink.Apps -> openInBrowser(context, SITE_DOWNLOADS)
        SettingsLink.Licenses -> nav.go(Route.Licenses)
        SettingsLink.Rate -> {
            for (page in Installer.storePage(context.packageName)) {
                try {
                    return context.startActivity(page)
                } catch (_: android.content.ActivityNotFoundException) {
                    // No Play Store app: the browser's page next.
                }
            }
        }
    }
}
