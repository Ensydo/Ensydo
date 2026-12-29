package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.ask.Ask
import com.ensydo.nativeapp.ask.AskSheet
import com.ensydo.nativeapp.ask.AskSetupSheet
import com.ensydo.nativeapp.ask.openAskSettings
import com.ensydo.nativeapp.screens.onboarding.LostActions
import com.ensydo.nativeapp.screens.onboarding.LostScreen
import com.ensydo.nativeapp.screens.onboarding.SetAsideDialog
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.plan.LocalPlanBanners
import com.ensydo.nativeapp.plan.PlanBannersView
import com.ensydo.nativeapp.guide.GuideDim
import com.ensydo.nativeapp.guide.GuideFacts
import com.ensydo.nativeapp.guide.GuideCard
import com.ensydo.nativeapp.guide.GuideHost
import com.ensydo.nativeapp.guide.GuideTask
import com.ensydo.nativeapp.guide.OfferHost
import com.ensydo.nativeapp.guide.Offers
import com.ensydo.nativeapp.reminders.ActivityNotices
import com.ensydo.nativeapp.CardFiles
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.platform.LocalAutofillManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.LocalAttachLaunchers
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.ui.account.DeviceLinkActions
import com.ensydo.nativeapp.ui.account.DeviceLinkAskDialog
import com.ensydo.nativeapp.ui.account.DeviceLinkBody
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.links.LinkArrival
import com.ensydo.nativeapp.links.copyLinkEntry
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.listRoute
import com.ensydo.nativeapp.nav.shown
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.CommentFilesState
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.backup.RestoreBackupSheet
import com.ensydo.nativeapp.screens.onboarding.StartActions
import com.ensydo.nativeapp.screens.onboarding.StartWay
import com.ensydo.nativeapp.screens.onboarding.GetStartedViewModel
import com.ensydo.nativeapp.screens.onboarding.StartHost
import com.ensydo.nativeapp.screens.onboarding.startMenuRow
import com.ensydo.nativeapp.screens.onboarding.StartScreen
import com.ensydo.nativeapp.screens.onboarding.StartTick
import com.ensydo.nativeapp.screens.arrange.ArrangeSheet
import com.ensydo.nativeapp.notes.LocalNoteLinks
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.CardViewModel
import com.ensydo.nativeapp.screens.invitations.InvitationSheets
import com.ensydo.nativeapp.screens.invitations.InvitationsViewModel
import com.ensydo.nativeapp.screens.invitations.LocalInvitations
import com.ensydo.nativeapp.screens.invitations.OpenAccepted
import com.ensydo.nativeapp.screens.share.LocalShareRequests
import com.ensydo.nativeapp.screens.share.ShareRequestSheet
import com.ensydo.nativeapp.screens.share.ShareRequestsViewModel
import com.ensydo.nativeapp.ui.dates.WhenEdit
import com.ensydo.nativeapp.ui.account.RecoveryCheckHost
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.dates.WhenSheet
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.tips.TipHost
import com.ensydo.nativeapp.tips.tipTouches
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.screens.settings.feedbackEmail
import com.ensydo.nativeapp.screens.settings.rememberFeedbackDoor
import com.ensydo.nativeapp.screens.search.CoreCommand
import com.ensydo.nativeapp.screens.search.sendTaskCommand
import com.ensydo.nativeapp.screens.search.SearchStore
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarSlotsStore
import com.ensydo.nativeapp.screens.bar.BarViewModel
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.screens.search.SearchEventSheet
import com.ensydo.nativeapp.screens.search.SearchViewModel
import com.ensydo.nativeapp.screens.selection.SelectionViewModel
import com.ensydo.nativeapp.screens.settings.FeedbackSheet
import com.ensydo.nativeapp.screens.members.AssigneesModel
import com.ensydo.nativeapp.screens.selection.BatchEvents
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.filters.FilterEditorSheet
import com.ensydo.nativeapp.screens.routines.RoutineEditorSheet
import com.ensydo.nativeapp.screens.share.ListShareHost
import com.ensydo.nativeapp.screens.share.rememberShareConfirm
import com.ensydo.nativeapp.screens.share.SyncNeededHost
import com.ensydo.nativeapp.screens.share.PeopleDone
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.lucide.Inbox
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.area.areaRoutes
import com.ensydo.nativeapp.screens.bins.binRoutes
import com.ensydo.nativeapp.screens.calendar.calendarRoutes
import com.ensydo.nativeapp.screens.card.cardRoutes
import com.ensydo.nativeapp.screens.history.DRAFT_KEPT_CALL
import com.ensydo.nativeapp.screens.history.DraftsModel
import com.ensydo.nativeapp.NewCard
import com.ensydo.nativeapp.screens.history.TellKeptDrafts
import com.ensydo.nativeapp.screens.history.historyRoutes
import com.ensydo.nativeapp.screens.list.listRoutes
import com.ensydo.nativeapp.screens.reminders.remindersRoutes
import com.ensydo.nativeapp.screens.updates.updatesRoutes
import com.ensydo.nativeapp.screens.routines.routinesRoutes
import com.ensydo.nativeapp.screens.settings.settingsRoutes
import com.ensydo.nativeapp.screens.tags.tagRoutes
import com.ensydo.nativeapp.screens.today.todayRoutes
import com.ensydo.nativeapp.screens.upcoming.upcomingRoutes
import com.ensydo.nativeapp.screens.view.viewRoutes
import com.ensydo.nativeapp.backup.LocalRestoreSyncOffer
import com.ensydo.nativeapp.backup.restoreBanner


@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun EnsydoApp(vm: AppViewModel) {
    val state by vm.states.collectAsState()
    val c = LocalColors.current
    val behind = rememberGlassSource(devOn(DevSwitches.GlassSheets) && blurs())
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .glassSource(behind)
            .semantics { testTagsAsResourceId = true }
            .tipTouches()
            .then(if (state.phase == Phase.Ready) Modifier.testTag("signed-in") else Modifier),
    ) {
        // Invitations to shared lists: the banner on top of the pages and Browse's rows.
        val invitations: InvitationsViewModel = viewModel { InvitationsViewModel(vm.screens, vm::sync) }
        val shareRequests: ShareRequestsViewModel = viewModel { ShareRequestsViewModel(vm.screens) }
        // Starting: the empty chrome, until the keys say whether there is an account.
        if (state.phase != Phase.Starting) CompositionLocalProvider(
            LocalMoveKey provides vm.moveKey,
            LocalWritten provides remember(vm) { vm.screens::written },
            LocalCardKey provides vm.cardKey,
            LocalPageFocus provides rememberPageFocus(),
            LocalAddSubtask provides vm::addSubtask,
            LocalKeepStep provides vm::keepStep,
            LocalCardLines provides vm.cardLines,
            LocalInvitations provides invitations,
            LocalUploads provides vm.files.uploads,
            LocalShareRequests provides shareRequests,
            LocalBarShape provides barShape(),
            LocalAppBehind provides behind,
            com.ensydo.nativeapp.screens.share.LocalServerAddress provides state.session?.server,
        ) { Screens(vm, state) }
        val shares by vm.shareTarget.waiting.collectAsState()
        val unkept by vm.shareTarget.unkept.collectAsState()
        ShareWaiting(shares, ready = state.phase == Phase.Ready, kept = unkept == 0)
    }
}

/** The M key's presses ([AppViewModel.moveKey]): what offers Move to opens it on one. */
val LocalMoveKey = staticCompositionLocalOf<Flow<Unit>> { emptyFlow() }

/** The ground the columns stand on: the header's own shade. */
@Composable
private fun windowGround(): androidx.compose.ui.graphics.Color = rememberSunkTones(PageHead("", emptyList(), LocalColors.current.foreground)).surface

/** Another page opened: the task open beside the page before it closes, saved (not one that came with the new page: a link's, a new note's). */
@Composable
private fun BesideLeaves(ui: Chrome, route: Route) {
    val last = remember { arrayOf(route, ui.card?.nonce) }
    LaunchedEffect(route) {
        val card = ui.card
        if (last[0] != route && ui.cardBeside && card != null && card.nonce == last[1]) ui.dropCard()
        last[0] = route
    }
    LaunchedEffect(ui.card?.nonce) { last[1] = ui.card?.nonce }
}

@Composable
private fun Screens(vm: AppViewModel, state: UiState) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val density = LocalDensity.current
    val shape = LocalBarShape.current
    val trial = shape.five
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val ui = remember { Chrome().apply { pullHints = vm.pullHints } }
    val cards = remember { BarCardState(scope) }
    val stack by vm.nav.stack.collectAsState()
    val route = stack.last()
    // The view on screen, whatever page is over it: the bar lights its place.
    val shown = stack.shown()
    val place = when (shown) {
        Route.Today -> Place.Today
        Route.Upcoming -> Place.Upcoming
        Route.Routines -> Place.Routines
        else -> Place.Inbox
    }
    val ready = state.phase == Phase.Ready
    val askOn = devOn(DevSwitches.Ask)
    // A start on another view than a list: its first frame is the start's (a list says so itself).
    LaunchedEffect(ready, route) {
        if (ready && route != Route.Inbox && route !is Route.List) {
            withFrameNanos {}
            vm.pagePainted()
        }
    }
    val signedOut = state.phase == Phase.SignedOut
    // Signed out: the start screen (the web's).
    val startScreen = signedOut
    // Signed out: back to the Inbox's page, the one that offers signing in again.
    LaunchedEffect(signedOut) { if (signedOut) vm.nav.start(Route.Inbox) }

    // The tasks selected for a bulk action (a left swipe or a long press): for the screen they were picked on,
    // so another screen, or signing out, lets them go (the web clears `picked` on another view).
    // The view model outlives a rotation, and so does the selection.
    val selection: SelectionViewModel = viewModel { SelectionViewModel(vm.screens, vm::notebooks) }
    val picked by selection.state.collectAsState()
    LaunchedEffect(route) { selection.onScreen(route) }
    LaunchedEffect(signedOut) { if (signedOut) selection.clear() }
    val toggle = remember(selection) { { id: String -> selection.toggle(id) } }
    val hold = remember(selection) { { id: String -> selection.hold(id) } }
    var bulkMore by remember { mutableIntStateOf(0) }
    val rowSelection = remember(picked, toggle, hold) { RowSelection(picked?.picked.orEmpty(), toggle, menu = { bulkMore++ }, hold = hold) }
    // A row swiped to Pick date: its When picker (the web's row date editor).
    var rowWhen by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(route, signedOut) { rowWhen = null }
    // The synced settings (the activity's one, which the theme and the rows follow too).
    val synced: SettingsViewModel = viewModel { SettingsViewModel(vm.screens) }

    LaunchedEffect(ui.barCard) {
        val k = ui.barCard
        if (k != null) cards.open(k) else cards.close()
        if (k != BarCard.Browse) ui.listDrop.closed()
    }
    cards.onClosed = { ui.barCard = null }
    cards.motion = motion
    // A task dragged onto Browse's button: after a moment Browse opens, and its lists take the drop.
    // @feature:tasks.move
    ui.listDrop.inbox = { state.inboxId ?: state.session?.userId }
    ui.listDrop.current = { state.spaceId }
    ui.listDrop.onOpen = { ui.barCard = BarCard.Browse }
    ui.listDrop.onClose = { ui.barCard = null }
    // One of the selected tasks takes them all, as the web's.
    ui.listDrop.onMove = { task, list -> if (!ui.listDrop.alone && task in picked?.picked.orEmpty()) selection.move(list) else vm.moveTask(task, list, null) }
    ui.listDrop.onToday = { task -> vm.dropToday(task) }
    ui.listDrop.onQuick = { task, option ->
        val all = if (ui.listDrop.alone) emptySet() else picked?.picked.orEmpty()
        vm.quickDrop(task, option, all.toList())
        if (QuickDrop.clearsSelection(task, option, all)) selection.clear()
    }
    LaunchedEffect(ui.listDrop.onSlot) {
        if (!ui.listDrop.onSlot) return@LaunchedEffect
        delay(ListDrop.DWELL_MS)
        ui.listDrop.open()
    }
    val autofill = LocalAutofillManager.current
    LaunchedEffect(signedOut, startScreen) {
        if (signedOut) {
            ui.barCard = null
            ui.dropCard()
            // The start screen offers the ways in; its links open the sign-in sheet.
            ui.sheet = if (startScreen) null else SheetKind.SignIn
        } else if (ui.sheet == SheetKind.SignIn) {
            // Signed in: the password manager offers to save the email and password now.
            autofill?.commit()
            ui.sheet = null
        }
    }

    // Send feedback's sheet: the account menu and Settings open it.
    // @feature:feedback.send
    val feedbackDoor = rememberFeedbackDoor()
    val onFeedback = remember(feedbackDoor, vm) { { feedbackDoor.open(vm.feedback.value, vm::feedbackReset) } }
    LaunchedEffect(signedOut) { if (signedOut) feedbackDoor.signedOut(vm::feedbackReset) }

    // The bar's four places, as this device stores them, and the core's model of them.
    // @feature:views.phone-bar
    val appContext = LocalContext.current.applicationContext
    val barPlaces: BarViewModel = viewModel { BarViewModel(vm.screens, BarSlotsStore.prefs(appContext)) }
    val bar = barPlaces.state.collectAsState().value ?: BarModel.START
    val places = if (trial) BarTrial.PLACES else bar.places
    // Upcoming reached by tapping Today's place again: only then does that place stay lit there.
    var cycledToUpcoming by rememberSaveable { mutableStateOf(false) }

    fun show(to: Route) = vm.nav.pick(to, state.inboxId)

    /** [cycled]: Upcoming by Today's place tapped again. */
    fun openPlace(p: Place, cycled: Boolean = false) {
        ui.barCard = null
        ui.headerMenu = null
        // (Upcoming under another view stays as it was opened.)
        if (p == Place.Upcoming) cycledToUpcoming = cycled
        val to = when (p) {
            Place.Inbox -> Route.Inbox
            Place.Today -> Route.Today
            Place.Upcoming -> Route.Upcoming
            Place.Routines -> Route.Routines
        }
        show(to)
        // The Inbox is a list of its own, which the core's Browse names; the account's id until then.
        if (p == Place.Inbox) (state.inboxId ?: state.session?.userId)?.let { if (state.spaceId != it) vm.open(it) }
    }

    /** A row tapped, or swiped to Menu ([more]: the card opens with ⋯ shown, the row's menu here); not [tapped]: a link's. */
    fun openTask(task: TaskRow, more: Boolean = false, tapped: Boolean = !more) {
        // While tasks are selected, a tap picks (or lets go of) the row, as the web's touch tap.
        if (tapped && selection.active) {
            selection.toggle(task.id)
            return
        }
        ui.barCard = null
        // (Open beside the list already: it stays as it is, with what's being written in it.)
        if (ui.cardBeside && !more && ui.card?.task?.id == task.id && ui.card?.hand?.leaving != true) return
        val rect = ui.rowBounds[task.id]
        // A row on screen (list page or Today) has bounds; rows leaving the screen remove theirs.
        val onScreen = rect != null && rect.top > 0f
        ui.cardTaskId = if (onScreen) task.id else null
        ui.card = CardRequest(task, if (onScreen) CardOrigin.Row(rect) else CardOrigin.None, more = more)
    }
    // An activity made anew (another text size or language), or the app after Android ended it, keeps the open card.
    val openCard: OpenCard = viewModel { OpenCard(createSavedStateHandle()) }
    KeepCardOpen(ui, openCard, reopen = !signedOut)
    // A task opened here takes its notification away (updates.shared-notices), after the card's frame.
    val openedTask = ui.openTask?.id
    LaunchedEffect(openedTask) { openedTask?.let { id -> kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { ActivityNotices.cancel(appContext, id) } } }
    // The guide: its task's card opened or closed, and Routines or the calendar looked at.
    // @feature:onboarding.guide
    val guideCard = openedTask ?: (route as? Route.Card)?.taskId
    GuideCard(guideCard)
    LaunchedEffect(route) { if (route == Route.Routines || route == Route.Calendar) Guide.went() }
    val rowWrites = remember(vm) {
        RowWrites(trash = vm::trash, startIn = vm::startIn, pickDate = { rowWhen = it }, menu = { openTask(it, more = true) })
    }

    // What the links in a list's description do: the server's own open here, the others in the browser.
    val browser = LocalContext.current
    val untitledTask = stringResource(R.string.untitled)
    val noteLinks = remember(vm, browser, untitledTask) {
        NoteLinkContext(untitled = untitledTask, openUrl = { openInBrowser(browser, it) }, openApp = { vm.openLink(it) }, aimAt = vm.links::aimAt)
    }

    // Search: the bar's card and the lifted field share one search (what's typed carries over).
    // @feature:onboarding.get-started
    ui.start = viewModel { GetStartedViewModel(appContext as android.app.Application, vm.screens, vm.localNow, vm.syncedOnce, StartHost(vm::startToast, { vm.nav.go(Route.Card(it)) }, vm::takeTour, { vm.nav.go(Route.SettingsPage("import")) }, vm::turnOnBackups, { vm.startSyncing("get-started") }), vm.signOuts, vm.backupsOn) }
    // The place shown goes first among the recent ones (Search slid left offers them).
    // (Only a place the bar can open: a gone list isn't kept.)
    val recentPlace = recentPlace(shown, state.inboxId)?.takeIf { id -> bar.choices.any { it.choice?.isPlace(id) == true } }
    LaunchedEffect(recentPlace) { barPlaces.shown(recentPlace) }
    // (Kept while Upcoming is under another view: back shows it as it was.)
    val upcomingOpen = Route.Upcoming in stack
    LaunchedEffect(upcomingOpen) { if (!upcomingOpen) cycledToUpcoming = false }
    // @feature:share.invitations
    val invitations = LocalInvitations.current
    LaunchedEffect(ready, state.session) { invitations?.active(ready && state.session != null) }

    fun openList(id: String) {
        ui.barCard = null
        ui.headerMenu = null
        if (vm.states.value.spaceId != id) vm.open(id)
        show(Route.List(id))
    }
    // An accepted invitation opens its list (or Routines, for a routine's) once the sync brought it.
    if (invitations != null) OpenAccepted(invitations, state.browse, state.syncStatus == "syncing") { if (it.routines) openPlace(Place.Routines) else openList(it.spaceId) }

    // A place of the bar tapped: what it opens (Today's again on Today: Upcoming); on its own page, what that does then.
    fun openSlot(choice: BarChoice, cycle: Boolean = true) {
        val r = barRoute(choice)
        // (Under a card of the bar's, the tap only brings the page back.)
        val again = ui.placeAgain.takeIf { cycle && ui.barCard == null && stack.last() == (if (r is Route.List) listRoute(r.id, state.inboxId) else r) }
        when (r) {
            null -> {}
            Route.Inbox -> openPlace(Place.Inbox)
            Route.Today -> {
                // (Upcoming has its own place in the trial.)
                val on = cycle && !trial && stack.last() == Route.Today
                openPlace(if (on) Place.Upcoming else Place.Today, cycled = on)
                if (on) return
            }
            Route.Upcoming -> openPlace(Place.Upcoming)
            Route.Routines -> openPlace(Place.Routines)
            is Route.List -> openList(r.id)
            else -> {
                ui.barCard = null
                ui.headerMenu = null
                show(r)
            }
        }
        again?.tap()
    }
    val search: SearchViewModel = viewModel { SearchViewModel(vm.screens, SearchStore.prefs(appContext), com.ensydo.nativeapp.meaning.MeaningHub, createSavedStateHandle()) }
    KeepSearchOpen(ui, search, signedOut)
    // The trial's search, from a page's header and Browse's field: a new one each time, as the bar's Search starts it.
    val startSearch = remember(ui, search) {
        {
            search.clear()
            ui.barCard = null
            ui.searchLifted = true
        }
    }
    // (Not while tasks are selected, as the bar: a result picked then would join the selection.)
    val pageSearch = startSearch.takeIf { trial && ready && picked == null }
    // A phone's list pulled down from its top: the search the bar's Search opens (ui/PullSearch.kt).
    val pullSearch = remember(ui, trial, startSearch) { { if (trial) startSearch() else { ui.barCard = null; ui.searchLifted = true } } }.takeIf { ready && picked == null }
    // (A lambda: a reference to the local function equals the first one, whatever it captured.)
    val openRecent by rememberUpdatedState<(BarChoice) -> Unit> { openSlot(it) }
    val goTo by rememberUpdatedState<(BarChoice) -> Unit> { openSlot(it, cycle = false) }
    val searchPick = remember(vm) {
        SearchPick(
            onOpenTask = { t -> openTask(t) },
            onOpenList = { id -> openList(id) },
            // A tag's view, over the place (the web's search opens `tag:<name>`).
            onOpenTag = { tag ->
                ui.barCard = null
                ui.headerMenu = null
                vm.nav.go(Route.Tag(tag))
            },
            onOpenPlace = { place -> openRecent(place) },
            onGo = { place -> goTo(place) },
            onNewTask = { ui.newTask() },
            onSettings = { vm.nav.go(Route.Settings) },
            onReminders = { vm.nav.go(Route.Reminders) },
            onUpdates = { vm.nav.go(Route.Updates) },
            onCompleted = { vm.nav.go(Route.Completed) },
            onActivity = { vm.nav.go(Route.Activity) },
            onAsk = { ui.askOpen = true },
            onOpenEvent = { key -> search.openEvent(key) },
            // The open card's task: moved to another list it's copied anew, so its card closes first.
            onTask = { cmd ->
                ui.card?.task?.id?.let { id ->
                    if (cmd is CoreCommand.Move) {
                        ui.dropCard()
                    }
                    sendTaskCommand(vm.screens, id, cmd)
                }
            },
        )
    }
    // A task opened (or just added) goes first among the recent ones.
    // @feature:views.jump-to-recent
    LaunchedEffect(ui.openTask?.id) { ui.openTask?.id?.let { search.rememberTask(it) } }
    ui.adds = vm.addEnds
    LaunchedEffect(Unit) { vm.addEnds.added.collect { search.rememberTask(it, added = true) } }

    val syncedNow = LocalSynced.current
    // (Not in the middle of the guide.)
    SideEffect { ui.plusDemo.on = syncedNow.tips && !syncedNow.plusDragKnown && !Guide.running }
    PlusDemoKept(ui.plusDemo, remember { PlusDemoStore.prefs(appContext) })
    PullHintsKept(ui.pullHints, remember { PullHintStore.prefs(appContext) })
    // (The Inbox before the core has named it is only a frame; its page comes in its place.)
    SideEffect { ui.pullHints.page = route.takeIf { peeksPull(it) && !(it == Route.Inbox && state.inboxId == null) } }
    BoxWithConstraints(Modifier.fillMaxSize().endsPlusDemo(ui)) {
        val w = constraints.maxWidth.toFloat()
        val h = constraints.maxHeight.toFloat()
        val px = density.density
        val barBottom = Bar.bottom()
        // @feature:tasks.open-details
        val columns = columnsOf(maxWidth, maxHeight, density.fontScale, taskOpen = ui.openTask != null)
        if (ui.columns != columns.count) ui.columns = columns.count
        BesideLeaves(ui, route)
        // (The list's own column has the page's ground, which its header and sheet are drawn on.)
        if (columns.count > 1) Box(Modifier.fillMaxSize().background(windowGround())) { Box(Modifier.width(columns.list).fillMaxHeight().background(LocalColors.current.background)) }
        val listEnd = with(density) { columns.list.toPx() }
        val plusCenter = Offset(
            listEnd - (Bar.edge(shape).value + Bar.plus.value / 2f) * px,
            h - (barBottom + Bar.plusRise(shape) + Bar.plus / 2).value * px,
        )

        val newNoteWord = stringResource(R.string.new_note)
        val dateFormat = LocalSynced.current.dateFormat
        val locale = LocalConfiguration.current.locales[0]
        fun newTask(note: Boolean = false, text: String = "") {
            // A notebook and the Notes view: the note is made at once and opened (notes.notebook).
            if (bookLayout(shown, ui)) return vm.newNote(ui, scope, newNoteTitle(newNoteWord, dateFormat, locale), if (shown is Route.List) shown.id else state.inboxId)
            ui.barCard = null
            ui.cardTaskId = null
            // @feature:board.add-card
            // The Notes view makes notes alone (notes.view).
            ui.card = CardRequest(null, CardOrigin.Plus(plusCenter), section = ui.boardSection, note = note || shown == Route.View(Route.ViewKind.Notes), text = text)
        }
        // The hardware keyboard's shortcuts (ui/Keys.kt).
        KeyShortcuts(vm, ui, ::newTask)

        ui.openRoutineEditor = vm.routineEditor::open
        ui.openFilterEditor = vm.filterEditor::open
        ui.openRoutines = { vm.nav.go(Route.Routines) }
        ui.newTask = { newTask() }
        ui.newTaskWith = { newTask(text = it); Guide.give(it) }
        // @feature:capture.launcher-shortcuts @feature:capture.quick-add-over-apps
        // The launcher's Add to Inbox and quick add's Open in the app: the new task card for the Inbox.
        val quickAsk by vm.quickAddAsk.collectAsState()
        LaunchedEffect(quickAsk, ready) { quickAsk?.takeIf { ready }?.let { ask -> ui.barCard = null; ui.cardTaskId = null; ui.card = CardRequest(null, CardOrigin.Plus(plusCenter), inbox = true, text = ask.text); vm.quickAddTaken(ask) } }
        // @feature:tasks.add-drag-plus
        ui.plusDropsOn(route)
        // (A spot of the page before isn't this one's.)
        LaunchedEffect(route) { ui.plus.drop = null; ui.place = null; ui.landings = emptyList(); ui.sinking = 0f }
        ui.dragOff = vm::dragOff
        ui.endTour = vm::endTour
        ui.takeTour = vm::takeTour
        ui.restartGuide = vm::restartGuide
        // @feature:calendar.add-task
        ui.newTaskAt = { spot ->
            ui.barCard = null
            ui.cardTaskId = null
            ui.card = CardRequest(null, CardOrigin.None, at = spot)
        }
        // Browse's area ⋯: what its picks send (the core's lists events, off the main thread).
        val areaMenus = remember(vm) {
            AreaMenus(
                AreaActions(
                    edit = { a ->
                        ui.areaEditing = a
                        ui.sheet = SheetKind.EditArea
                    },
                    move = vm::moveArea,
                    archive = { id, withLists -> vm.archiveList(id, true, withLists) },
                    trash = vm::trashList,
                ),
            )
        }
        ui.onPick = { k ->
            when {
                k == "place:inbox" -> openPlace(Place.Inbox)
                // A place's picker: it opens this from now on (the one that held it swaps).
                k.startsWith("slot-pick:") -> {
                    ui.barCard = null
                    barPlaces.pick(ui.slotPicking, k.removePrefix("slot-pick:"))
                }
                k == "add:list" -> {}
            }
        }

        val leave = remember { LeaveGuard() }
        // What the bar and Browse's sheet show when they're glass.
        val pages = rememberGlassSource((devOn(DevSwitches.GlassIslands) || devOn(DevSwitches.GlassSheets)) && blurs())
        // (The pages see their column's width as the screen's.)
        val screen = LocalConfiguration.current
        val pageScreen = if (columns.count == 1) screen else remember(screen, columns.list) { android.content.res.Configuration(screen).apply { screenWidthDp = columns.list.value.toInt() } }
        CompositionLocalProvider(LocalConfiguration provides pageScreen, LocalColumns provides columns) { ListColumn(columns) { Box(Modifier.fillMaxSize().glassSource(pages)) {
            LeaveBack(leave, enabled = ready && stack.size == 1, byEsc = { ui.escaping })
            PageStack(stack, ui, onBack = { vm.nav.back() }, onLeaving = vm.nav::leaving, onLeft = vm.nav::left) { r, pageUi, below ->
                CompositionLocalProvider(
                    LocalRowSelection provides rowSelection, LocalListDrop provides ui.listDrop, LocalRowWrites provides rowWrites, LocalPageSearch provides pageSearch, LocalPullSearch provides pullSearch, LocalPlusHost provides pageUi,
                    LocalNoteLinks provides noteLinks,
                    LocalFirstSync provides FirstSyncView.of(r, state), LocalFirstSyncRetry provides vm::sync,
                    LocalSyncNotice provides state.syncLimit?.takeUnless { state.syncNoticeClosed }?.let { SyncNoticeView(it, onUpdate = vm::updateNow, onClose = vm::closeSyncNotice) },
                    LocalUsageOffer provides if (state.usageOffer) UsageOfferView(vm::answerUsage) else null,
                    LocalRestoreSyncOffer provides restoreBanner(vm.restoreSyncOfferView, state),
                    LocalPlanBanners provides state.plan?.notices?.takeIf { it.isNotEmpty() }?.let { PlanBannersView(it, vm::closePlanNotice, vm::openPlanOffer) },
                ) {
                    Destination(
                        route = r,
                        vm = vm,
                        synced = synced,
                        barPlaces = barPlaces,
                        state = state,
                        ui = pageUi,
                        onOpenTask = { openTask(it) },
                        onSignIn = { ui.sheet = SheetKind.SignIn },
                        onFeedback = onFeedback,
                        below = below,
                    )
                }
            }
        } } }
        // Back lets the selection go first (as it closes a sheet).
        BackHandler(enabled = picked != null) { selection.clear() }

        val bulk = picked
        val plus = FirstSyncView.of(route, state) == null && !ui.barOverPlus && !inSettings(shown)
        // (Under a sheet or Search it's still there: those cover the messages too.)
        val plusHere = plus && ready && !route.fullScreen && bulk == null && !ui.cardStands
        SideEffect { ui.plusHere = plusHere }
        // The When picker for the selected tasks (the bulk bar's Date), on top while they stay selected.
        var bulkDates by remember { mutableStateOf(false) }
        // The bulk bar's tag sheet and member picker.
        var bulkTags by remember { mutableStateOf(false) }
        var bulkAssign by remember { mutableStateOf(false) }
        // Its Move and priority sheets, the task menu's.
        var bulkMove by remember { mutableStateOf(false) }
        var bulkPriority by remember { mutableStateOf(false) }
        // Their one list's people while they're selected: Assign is offered when it's shared.
        val bulkList = bulk?.listId?.takeIf { ready && !route.fullScreen }
        // The sheets close with the selection, so none opens by itself with the next one.
        LaunchedEffect(bulk == null) {
            if (bulk == null) {
                ui.listDrop.bulkTop = null
                bulkDates = false
                bulkTags = false
                bulkAssign = false
                bulkMove = false
                bulkPriority = false
            }
        }
        // The lists' pies in Browse, only while Settings › Sidebar shows them: they count every task.
        // @feature:settings.sidebar-counts
        val listProgress = rememberCoreScreen(vm.screens, if (LocalSynced.current.showProgress) ListProgress.KEY else null, "listProgress", ListProgress::parse)
        // Browse's Routines and Calendar tiles; the next event's start moves on to the one after it.
        val tiles = rememberCoreScreen(vm.screens, if (trial) BrowseTiles.KEY else null, "tiles", BrowseTiles::parse)
        LaunchedEffect(tiles) { tickAtDayEnd(vm.screens, snapshotFlow { tiles.value?.nextChangeAt }) }
        // History's Drafts row in Browse, once this device kept some.
        val keptDrafts = rememberCoreScreen(vm.screens, Route.Drafts.coreKey, "drafts", DraftsModel::kept)
        TellKeptDrafts(keptDrafts.value, vm::draftKept)
        val membersKey = remember(bulkList) { bulkList?.let(AssigneesModel::key) }
        val people by rememberCoreScreen(vm.screens, membersKey, "members", AssigneesModel::parse)
        // Outside the bar's part: a move ends the selection, and the sheet still rides down.
        state.browse?.let { lists ->
            val moving = bulkMove && bulk != null
            val page = movePage(lists, bulk?.listId, null, pinned = false, many = true) { to, _ -> selection.move(to) }
            PageSheet(moving, { bulkMove = false }, body = rememberHeld(moving, page))
        }
        if (ready && !route.fullScreen && bulk != null) {
            ListColumn(columns) { BulkBar(
                selection = bulk,
                onClear = selection::clear,
                onDate = { bulkDates = true },
                onDone = selection::complete,
                onMove = if (state.browse != null) ({ bulkMove = true }) else null,
                onDelete = selection::trash,
                onPin = selection::pin,
                onPriority = { bulkPriority = true },
                onConvert = selection::convert,
                onTags = { bulkTags = true },
                onAssign = if (bulkList != null && people?.takeIf { it.list == bulkList }?.canAssign == true) ({ bulkAssign = true }) else null,
                modifier = Modifier.align(Alignment.BottomCenter).onGloballyPositioned { ui.listDrop.bulkTop = it.boundsInRoot().top },
                moreAsked = bulkMore,
                behind = pages,
            ) }
            TagSheet(
                screens = vm.screens,
                ids = bulk.ids,
                visible = bulkTags,
                onDismiss = { bulkTags = false },
                onPick = selection::tag,
                many = true,
            )
            if (bulkList != null) {
                MemberPicker(
                    screens = vm.screens,
                    list = bulkList,
                    visible = bulkAssign,
                    onDismiss = { bulkAssign = false },
                    onAssign = selection::assign,
                    many = true,
                )
            }
            WhenSheet(
                model = bulk.dates,
                visible = bulkDates,
                first = WhenPage.Main,
                onEdit = selection::editWhen,
                onDismiss = { bulkDates = false },
            )
            PageSheet(
                bulkPriority,
                { bulkPriority = false },
                body = priorityPage(priorityEntries(bulk.priority, selection::priority)),
            )
        } else if (ready && !route.fullScreen) {
            val barTarget = when {
                ui.searchLifted || ui.cardStands || ui.sheet != null -> 0f
                ui.listDragging && !devOn(DevSwitches.IslandsSolid) -> STEPPED_BACK
                else -> 1f
            }
            val barAlpha by animateFloatAsState(
                barTarget,
                if (ui.searchLifted) snap() else motion.tween(if (ui.cardStands) EnsydoTokens.duration.sink else EnsydoTokens.duration.quick, easing = LinearEasing),
                label = "barAlpha",
            )
            val barSink by animateFloatAsState(if (ui.cardStands) 1f else 0f, motion.tween(EnsydoTokens.duration.sink, easing = LinearEasing), label = "barSink")
            // The lit place: the card's button, else the view's on screen
            // (Upcoming: Today's place when it came from there, else an Upcoming place; the new navigation's: [BarTrial.placeOf]).
            // @feature:views.phone-bar
            val lit = if (shown == Route.Upcoming && cycledToUpcoming) "today" else (if (trial) BarTrial.placeOf(shown) else null) ?: shownPlace(shown, state.inboxId)
            // (Today's place, cycled, is drawn as Upcoming but still Today's.)
            val root = places.indexOfFirst { it.isPlace(lit) }.takeIf { it >= 0 }
            // (A page opened on top of the view isn't the place: a tap there goes back to it.)
            val here = root.takeIf { stack.last() == shown }
            val current = when (ui.barCard) {
                BarCard.Browse -> places.size
                BarCard.Search -> places.indexOfFirst { it.kind == ChoiceKind.Search }.takeIf { it >= 0 }
                BarCard.Places -> ui.slotPicking
                null -> root
            }
            if (barAlpha > 0f) ListColumn(columns) {
                BarLayer(
                    ui = ui,
                    cards = cards,
                    behind = pages,
                    current = current,
                    here = here,
                    barAlpha = barAlpha,
                    barSink = barSink,
                    places = drawnPlaces(places, cycledToUpcoming && shown == Route.Upcoming),
                    // The stored place, not the drawn one: Today's, cycled, goes back to Today.
                    onPlace = { i, choice -> openSlot(places.getOrNull(i) ?: choice) },
                    // A strip's place (a place slid right, Search slid left) opens as a place does.
                    peek = if (trial) emptyList() else bar.peek,
                    fixed = trial,
                    plus = plus,
                    syncDot = syncFailed(state.session?.local == true, state.syncStatus, state.syncError),
                    recent = bar.recent,
                    onStrip = { choice -> if (!(choice.value == "today" && shown == Route.Today)) openSlot(choice, cycle = choice.value != "upcoming") },
                    picker = {
                        PlacePicker(bar, ui, now = bar.places.getOrNull(ui.slotPicking)) { value ->
                            ui.barCard = null
                            barPlaces.pick(ui.slotPicking, value)
                        }
                    },
                    onSearchAgain = {
                        ui.barCard = null
                        ui.searchLifted = true
                    },
                    // On Routines the + makes a routine (`Nav.svelte`: habits.create).
                    onNewTask = { if (place == Place.Routines) vm.routineEditor.open(RoutineEditing.New()) else newTask() },
                    onHoldPick = { k ->
                        when {
                            k == "add:routine" -> vm.routineEditor.open(RoutineEditing.New())
                            // @feature:tasks.add-hold-menu
                            k == "add:note" -> newTask(note = true)
                            // (As the list's board adds one: at the list's end, its name to type.)
                            k == "add:section" -> ui.addSection?.invoke()
                            k == "add:ask" -> if (askOn) ui.askOpen = true else ui.askSoon = true
                            k.startsWith("add:") -> newTask()
                        }
                    },
                    browse = {
                        // @feature:views.browse-favourites
                        // (Remembered: Browse's rows are, on what they draw with.)
                        val favourites = remember(bar.favourites, bar.choices, lit, barPlaces) {
                            BrowseFavourites(bar.favourites, bar.choices, lit, open = { goTo(it) }, set = barPlaces::favourite)
                        }
                        BrowseCard(
                            state = state,
                            ui = ui,
                            cards = cards,
                            place = place,
                            onOpenInbox = { openPlace(Place.Inbox) },
                            calendar = shown == Route.Calendar,
                            onOpenCalendar = {
                                ui.barCard = null
                                ui.headerMenu = null
                                show(Route.Calendar)
                            },
                            // The bell: the Updates tool (For you first, its missed reminders on top).
                            reminders = shown == Route.Reminders || shown == Route.Updates,
                            onOpenReminders = {
                                ui.barCard = null
                                ui.headerMenu = null
                                show(Route.Updates)
                            },
                            onOpenSettings = {
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(Route.Settings)
                            },
                            areas = areaMenus,
                            onOpenList = { id -> openList(id) },
                            view = shown as? Route.View,
                            onOpenPlace = { openPlace(it) },
                            onOpenView = { v ->
                                ui.barCard = null
                                ui.headerMenu = null
                                show(v)
                            },
                            openFilter = (shown as? Route.Filter)?.id,
                            progress = listProgress.value,
                            tiles = tiles.value,
                            drafts = keptDrafts.value.isNullOrEmpty().not(),
                            favourites = favourites.takeIf { trial },
                            onOpenFilter = { id ->
                                ui.barCard = null
                                ui.headerMenu = null
                                show(Route.Filter(id))
                            },
                            onOpenSearch = {
                                if (trial) {
                                    startSearch()
                                } else {
                                    ui.barCard = null
                                    ui.searchLifted = true
                                }
                            },
                            bin = shown as? Route.History,
                            onOpenBin = { bin ->
                                ui.barCard = null
                                ui.headerMenu = null
                                show(bin)
                            },
                            openArea = (shown as? Route.Area)?.id,
                            onOpenArea = { id ->
                                ui.barCard = null
                                ui.headerMenu = null
                                show(Route.Area(id))
                            },
                        )
                    },
                    search = {
                        SearchCard(
                            search = search,
                            pick = searchPick,
                            places = bar.recent,
                            onLift = {
                                ui.barCard = null
                                ui.searchLifted = true
                            },
                        )
                    },
                )
            }
            // The open card starts to go back into the bar; the bar itself stays.
            FollowBack(ui.barCard != null || ui.holdMenu, { cards.back(peekProgress(it)) }, { cards.back(null) }, follows = devOn(DevSwitches.PredictiveBack) || cardBackStyle() != null) {
                ui.barCard = null
                ui.holdMenu = false
            }
        }

        // A dragged task's Quick edit, above the bar: drawn over it and the bulk bar (the + too).
        ListColumn(columns) { QuickEdit(ui.listDrop, vm.screens) }
        // And over Browse, the task itself.
        DragCopyLayer(ui.listDrop)

        ListColumn(columns) { HeaderMenuLayer(ui, state, vm) }

        TellCardTask(ui, vm.screens::cardTask)
        // What waits for the open card to have saved and closed (the Undo card's Show).
        var afterCard by remember { mutableStateOf<(() -> Unit)?>(null) }
        LaunchedEffect(ui.card == null, afterCard) { if (ui.card == null) afterCard?.let { afterCard = null; it() } }
        // A link's place (views.url-links) shows, then its task's card over it.
        var linkWaits by remember { mutableStateOf(false) }
        // (The link is the latest thing asked for: what waited for the card before it is dropped.)
        LinkArrival(ui, vm.links, { linkWaits = it; if (it) afterCard = null }) { selection.clear(); openTask(it, tapped = false) }
        DevQuick(ui, vm.nav, route, ready) { afterCard = it }
        val stood = remember { booleanArrayOf(false) }
        for (req in listOfNotNull(ui.under, ui.card)) {
            key(req.nonce) {
                // Its list; a new task's is where quick add puts it: the list on screen, else the Inbox.
                val cardList = req.task?.let { it.listId ?: state.spaceId }
                    ?: if (!req.inbox && (route == Route.Inbox || route is Route.List)) state.spaceId else state.inboxId
                var gone by remember { mutableStateOf(false) }
                // @feature:tasks.move
                // Moved to another list it's another task there: the card goes on with that one.
                val follow = remember { CardFollow(vm, ui, req.nonce) }
                val first = remember { req.task?.id }
                val card = follow.held(rememberCard(vm, req.task?.id, had = req.back && req.task?.id == first) { if (follow.moving) follow.lost = true else gone = true })
                if (follow.lost && !follow.moving) LaunchedEffect(Unit) { gone = true }
                // @feature:attachments.text-search
                req.task?.let { task ->
                    LaunchedEffect(task.id, card?.attachments, card?.comments?.comments) {
                        vm.fileTexts.read(task.id, card?.attachments.orEmpty())
                        card?.comments?.comments?.forEach { vm.fileTexts.read(it.id, it.files) }
                    }
                }
                // A new task's picks (dates, tags, priority, assignee), the core's until ✓ adds them:
                // on the app's scope, so taps still queued when ✓ closes the card are answered first.
                val picks = remember { if (req.task == null) DraftPicks(vm.screens, cardList, vm.addedFrom(req.section, req.at, req.beside, req.pinned, req.inbox), scope, note = req.note) else null }
                DisposableEffect(picks) { onDispose { picks?.close() } }
                // @feature:tasks.add-card-picks
                // Its files, held until it's added; given up, they're kept with it for the next one.
                val stage = remember { if (req.task == null) vm.openDraftFiles() else null }
                val staged = stage?.let { key -> remember(key) { vm.draftFiles.of(key) }.collectAsState(emptyList()).value }.orEmpty()
                LaunchedEffect(staged) { picks?.files(staged) }
                // @feature:attachments.drawing
                // A new drawing, for the task or the one being added; not on a list that's only looked at.
                val drawingName = stringResource(R.string.drawing_name)
                val drawn = rememberUpdatedState(card?.attachments.orEmpty().map { it.name } + staged.map { it.name })
                val draw: (() -> Unit)? = remember(req.task?.id, stage, drawingName, card?.viewOnly) {
                    (req.task?.id ?: stage)?.takeIf { req.task == null || card?.viewOnly == false }?.let { item -> { vm.newDrawing(item, drawingName, drawn.value) } }
                }
                // @feature:tasks.draft-kept
                val kept = remember { if (req.task == null) KeptDraftCard(vm.keptDrafts, cardList, picks, ownStart = req.listen, files = stage?.let { CardFiles(it, vm.draftFiles, vm.attachments) }) else null }
                // @feature:tasks.quick-add-parsing
                // Its title sent it into a notebook: a note's card from now on (the same card).
                LaunchedEffect(picks?.note) { if (picks?.note == true && !req.note && ui.card?.nonce == req.nonce) ui.card = req.copy(note = true) }
                val body = card?.body
                // The When picker over the card, and the page it opened on.
                var whenPage by remember { mutableStateOf<WhenPage?>(null) }
                // The chips' sheets (the web's tag and assignee chips open them): this task's, the
                // core's batch `tag` and `assign` with its id; Assign only where the list allows it.
                var cardTags by remember(req.task?.id) { mutableStateOf(false) }
                var cardAssign by remember(req.task?.id) { mutableStateOf(false) }
                var cardMenuShown by remember { mutableStateOf(false) }
                // (Where it really goes: a group's list or a `~list` in its title, over the page's.)
                val goesTo = picks?.goes ?: cardList
                val cardPeopleKey = remember(goesTo) { goesTo?.let(AssigneesModel::key) }
                val cardPeople by rememberCoreScreen(vm.screens, cardPeopleKey, "members", AssigneesModel::parse)
                val context = LocalContext.current
                val untitled = stringResource(R.string.untitled)
                val server = state.session?.server.orEmpty()
                val notesCore = remember(server) { UniffiNotesCore(server) }
                val links = remember(card?.linked, untitled) {
                    NoteLinkContext(
                        tasks = card?.linked.orEmpty().associateBy { it.code },
                        untitled = untitled,
                        openUrl = { openInBrowser(context, it) },
                        openApp = { vm.openLink(it) },
                        aimAt = vm.links::aimAt,
                    )
                }
                // @feature:attachments.add
                // What's pasted or dropped on the card goes where picked files do.
                // (Back after Android ended the app, it's drawn once the core has named its task.)
                if (!namedAgain(ui, req, card)) { if (gone) LaunchedEffect(Unit) { ui.cardGone(req.nonce) } } else CardPasteArea(req.task?.id ?: stage, { item, uris, done -> vm.attachments.pasted(item, uris, System.currentTimeMillis(), done) }) {
                val room = columns.cardRoom(px, w, beside = req.task != null)
                // (Another task in the same place doesn't come in again.)
                val slides = remember { !stood[0] }
                if (room?.beside == true) DisposableEffect(Unit) { stood[0] = true; onDispose { stood[0] = ui.cardBeside || ui.under != null } }
                TaskCardOverlay(
                    req = req,
                    room = room,
                    slides = slides,
                    backOff = ui.barCard != null || ui.holdMenu || ui.headerMenu != null || picked != null || ui.cardOver,
                    kept = kept,
                    startMore = req.more,
                    shut = afterCard != null || linkWaits || gone,
                    // (A new task's `~list` in its title: where it goes.)
                    listName = state.browse?.name(goesTo) ?: stringResource(R.string.list_inbox),
                    sectionName = card?.section,
                    listGlyph = state.browse?.place(goesTo)?.icon,
                    listColor = state.browse?.place(goesTo)?.color,
                    inInbox = goesTo.let { it == null || it == state.inboxId || it == state.session?.userId },
                    rowRect = { id -> ui.rowBounds[id] },
                    rowGround = { id -> ui.rowGrounds[id] },
                    rowLines = { id -> ui.rowLines[id] ?: 2 },
                    onSave = { title -> vm.addTask(title, req.section, req.at, pinned = req.pinned, inbox = req.inbox) },
                    quickMarks = { text, kept ->
                        picks?.retitle(text, kept)
                        vm.quickMarks(text, kept, picks?.note ?: req.note, picks?.dated == true)
                    },
                    marksBy = picks?.let { it.note to it.dated },
                    mayAdd = { vm.canAdd(req.inbox) },
                    onSaveNew = { title, kept, draft ->
                        if (picks == null) {
                            vm.addTask(title, req.section, req.at, kept, draft, req.note, req.beside, req.pinned, req.inbox, NewCard(stage, cardList))
                        } else {
                            // (In the app's scope: the task is added even if the card goes first.)
                            scope.async {
                                val settled = draft.copy(picks = picks.settled())
                                vm.addTask(title, req.section, req.at, kept, settled, req.note, req.beside, req.pinned, req.inbox, NewCard(stage, cardList))
                                    .also { if (it) (req.origin as? CardOrigin.Spot)?.place?.sent() }
                            }.await()
                        }
                    },
                    // @feature:tasks.add-again
                    onAddAgain = vm.addAgain(ui, req, route == Route.Inbox || route is Route.List, scope, picks, NewCard(stage, cardList)),
                    awaitAdded = { vm.addEnds.next() },
                    onDraftChecklist = vm.screens::draftChecklist,
                    onRename = { task, title -> openCard.renamed(task.id, title); vm.setTitle(task.id, title, task.listId, task.title) },
                    body = body,
                    bodyComing = req.task != null && card == null,
                    notesCore = notesCore,
                    links = links,
                    facts = card?.facts ?: req.task?.let(CardFacts::of) ?: picks?.card?.facts ?: CardFacts(),
                    // The card has closed (its title kept): the task it's under, or one its notes link to, opens in the card itself, from the core's task screen (with its list), else as its route.
                    onOpenTask = { id ->
                        val known = card?.known(id)
                        if (known != null) openTask(known) else vm.nav.go(Route.Card(id))
                    },
                    onBody = { task, md, from -> vm.setBody(task.id, md, task.listId, from) },
                    onDone = { flashId ->
                        ui.cardGone(req.nonce)
                        if (flashId != null) ui.flash = flashId to System.nanoTime()
                    },
                    onCheckOff = { id ->
                        ui.checkOffInRow(id, scope, lifecycle, if (room?.beside == true) 0L else EnsydoTokens.duration.ride.toLong()) { vm.setDone(it, true) }
                    },
                    onUncheck = { id -> vm.setDone(id, false) },
                    dates = card?.dates ?: picks?.card?.dates,
                    onWhen = { whenPage = it },
                    pages = taskPages(
                        vm, req.task, picks, card, if (req.task == null) goesTo else cardList, state.browse,
                        assigns = cardPeople?.takeIf { it.list == goesTo }?.canAssign == true,
                        onMove = { listId, section -> scope.launch { follow.move(listId, section) } },
                    ),
                    onPin = { task, _ -> vm.togglePin(task.id) },
                    onDelete = { task -> vm.trash(task.id) },
                    // @feature:history.trash-note
                    onRestore = { task: TaskRow -> vm.restoreTask(task.id, cardList) }.takeUnless { card?.viewOnly == true },
                    onPriority = { task, p -> BatchEvents.priority(vm.screens, listOf(task.id), p) },
                    onDraftPriority = picks?.let { it::priority },
                    // (A note in a notebook stays one: notes.notebook.)
                    onConvert = { task: TaskRow, note: Boolean -> BatchEvents.convert(vm.screens, listOf(task.id), note) }
                        .takeUnless { req.task?.kind == "note" && ui.listShown?.let { it.notebook && it.id == req.task.listId } == true },
                    onDuplicate = { task -> BatchEvents.duplicate(vm.screens, listOf(task.id)) },
                    // @feature:views.url-links
                    moreEntries = req.task?.let { task -> listOf(copyLinkEntry { vm.copyLink(cardList.orEmpty(), task.id) }) }.orEmpty() +
                        cardActionEntries(vm, req.task, card, canFollow = cardPeople?.takeIf { it.list == cardList }?.canFollow == true, counting = cardMenuShown),
                    onMenuShown = { cardMenuShown = it },
                    onUnnest = { task -> BatchEvents.unnest(vm.screens, listOf(task.id)) },
                    subtasks = card?.subtasks.orEmpty(),
                    subtaskProgress = card?.subtaskProgress,
                    onSubtaskCheck = { sub, done -> vm.setDone(sub.id, done) },
                    checklist = card?.checklist ?: CardChecklist(),
                    onChecklist = { task, tap -> vm.checklist(task.id, tap) },
                    onQuickDay = { d -> WhenEdit.Quick(d.date, d.kind == "evening").let { e -> req.task?.let { vm.editWhen(it.id, e) } ?: picks?.editWhen(e) } },
                    draftFiles = staged.size,
                    onDraw = draw,
                    attachFrom = (req.task?.id ?: stage)?.let { item ->
                        val launchers = LocalAttachLaunchers.current
                        val taking = remember(item, launchers) { launchers?.taking(item) }
                        val sources by vm.attachSources.collectAsState()
                        taking?.let { attachEntries(it, sources) }
                    }.orEmpty(),
                    // @feature:attachments.add
                    attachButton = (req.task?.id ?: stage)?.let { item ->
                        {
                            // @feature:attachments.camera-scan
                            // The activity's launchers: their results come back even when the card is gone (AttachLaunchers).
                            val launchers = LocalAttachLaunchers.current
                            val taking = remember(item, launchers, draw) { launchers?.taking(item, draw) }
                            val sources by vm.attachSources.collectAsState()
                            if (taking != null) CardAttachButton(taking, sources = sources)
                        }
                    },
                    attachments = req.task?.let { task ->
                        { m ->
                            val uploads by vm.files.uploads.collectAsState()
                            val errors = rememberAttachErrors(vm.files.ended, task.id)
                            // @feature:comments.add
                            // The task's and its comments' (an edited picture of one's own comment, as the web's row shows it).
                            val owners = remember(task.id, card?.comments) { CommentFiles.owners(task.id, card?.comments?.comments.orEmpty()) }
                            // A kept file's note names the task by the ID it had then: moved to another list since, it's still this one's.
                            val former = card?.comments?.former.orEmpty()
                            // @feature:attachments.viewer
                            val opening by vm.viewer.opening.collectAsState()
                            val openingIds = remember(opening) { opening.values.mapTo(HashSet()) { it.id } }
                            CardAttachments(
                                card?.attachments.orEmpty(),
                                uploads.filter { it.item in owners },
                                onOpen = { a -> vm.viewer.open(task.id, a, removable = card?.viewOnly != true, among = card?.attachments.orEmpty()) },
                                // @feature:attachments.remove
                                onRemove = { a -> vm.removeAttachment(task.id, a.id) },
                                modifier = m,
                                errors = errors,
                                opening = openingIds,
                                // @feature:attachments.camera-scan
                                kept = vm.files.kept.collectAsState().value.filter { it.item in owners || it.item in former },
                                onRetry = { k -> vm.attachments.retry(k.path, System.currentTimeMillis(), if (k.item in former) task.id else k.item) },
                                onSave = LocalAttachLaunchers.current?.let { l -> l::save },
                                onDiscard = { k -> vm.attachments.discard(k.path) },
                                item = task.id,
                                previews = vm.previews,
                            )
                        }
                    } ?: stage?.let { key ->
                        // @feature:tasks.add-card-picks
                        { m ->
                            CardAttachments(
                                picks?.card?.attachments.orEmpty(),
                                emptyList(),
                                // @feature:attachments.edit-picture
                                onOpen = { a -> vm.openStaged(key, a) },
                                onRemove = { a -> vm.attachments.unstage(key, a.id) },
                                modifier = m,
                                errors = rememberAttachErrors(vm.files.ended, key),
                                item = key,
                                previews = remember(key) { vm.previews.staged { id -> vm.draftFiles.file(key, id) } },
                            )
                        }
                    },
                    comments = req.task?.let { task ->
                        { modifier ->
                            val drafts by vm.commentDrafts.collectAsState()
                            val edits by vm.commentEdits.collectAsState()
                            val aim by vm.links.aim.collectAsState()
                            // @feature:comments.add
                            val picked by vm.commentFiles.pending.collectAsState()
                            val opening by vm.viewer.opening.collectAsState()
                            val launchers = LocalAttachLaunchers.current
                            val sources by vm.attachSources.collectAsState()
                            val actions = remember(task.id, cardList, launchers, sources, card?.viewOnly) {
                                CommentActions(
                                    onDraft = { vm.keepCommentDraft(task.id, it) },
                                    onSend = { vm.addComment(task.id, it) },
                                    onEdit = { comment, body, was -> vm.editComment(task.id, comment, body, was) },
                                    onDelete = { vm.deleteComment(task.id, it) },
                                    onRead = { vm.markCommentsRead(task.id, it) },
                                    onCopyLink = { code -> vm.copyCommentLink(cardList.orEmpty(), task.id, code) },
                                    onAimed = vm.links::aimed,
                                    onEditing = vm::keepCommentEdit,
                                    files = commentFileActions(vm, task.id, launchers, sources, drawingName, editable = card?.viewOnly != true),
                                )
                            }
                            val comments = card?.comments ?: CardComments()
                            FollowCommentFiles(vm.commentFiles, task.id, comments.former)
                            // (What's typed here since the app started, else what the device kept.)
                            CardCommentsSection(
                                task.id, comments, drafts[task.id] ?: comments.draft, actions, notesCore, modifier, aim,
                                files = picked[task.id] ?: CommentFilesState(),
                                opening = remember(opening) { opening.values.mapTo(HashSet()) { it.id } },
                                edits = edits,
                            )
                        }
                    },
                    // Its own card, in this one's place.
                    onOpenSubtask = { sub ->
                        ui.cardTaskId = null
                        ui.card = CardRequest(sub, CardOrigin.None)
                    },
                    onWontDo = { task, series -> vm.wontDo(task.id, series) },
                    onSkip = { task -> vm.skip(task.id) },
                    onTags = { cardTags = true },
                    onAssignee = if (cardPeople?.takeIf { it.list == goesTo }?.canAssign == true) ({ cardAssign = true }) else null,
                )
                }
                // A new task's: its picks (no id yet).
                if (picks != null) {
                    TagSheet(
                        screens = vm.screens,
                        ids = emptyList(),
                        visible = cardTags,
                        onDismiss = { cardTags = false },
                        onPick = picks::tag,
                        draft = picks.card?.facts?.tags.orEmpty(),
                    )
                    if (goesTo != null) {
                        MemberPicker(
                            screens = vm.screens,
                            list = goesTo,
                            visible = cardAssign,
                            onDismiss = { cardAssign = false },
                            onAssign = picks::assign,
                            current = picks.card?.facts?.assignee?.id,
                        )
                    }
                }
                req.task?.let { t ->
                    val ids = listOf(t.id)
                    TagSheet(
                        screens = vm.screens,
                        ids = ids,
                        visible = cardTags,
                        onDismiss = { cardTags = false },
                        onPick = { tag, add -> BatchEvents.tag(vm.screens, ids, tag, add) },
                    )
                    if (cardList != null) {
                        MemberPicker(
                            screens = vm.screens,
                            list = cardList,
                            visible = cardAssign,
                            onDismiss = { cardAssign = false },
                            onAssign = { BatchEvents.assign(vm.screens, ids, it) },
                            current = card?.facts?.assignee?.id,
                        )
                    }
                }
                WhenSheet(
                    model = card?.dates ?: picks?.card?.dates,
                    visible = whenPage != null,
                    first = whenPage ?: WhenPage.Main,
                    onEdit = { edit -> req.task?.id?.let { vm.editWhen(it, edit) } ?: picks?.editWhen(edit) },
                    onDismiss = { whenPage = null },
                    read = vm::readWhen,
                    other = vm::reminderOther,
                )
            }
        }

        // (Over the open card: Ctrl+K there offers its task's commands, feature views.command-palette.)
        if (ui.searchLifted) {
            FloatSearch(search, searchPick, recents = trial, places = bar.recent, screens = vm.screens, task = ui.card?.task?.id, onClose = { ui.searchLifted = false })
        }
        SearchEventSheet(search)

        // New list (from Browse) and Edit list (the list's ⋮).
        val listSheet = ui.sheet == SheetKind.NewList || (ui.sheet == SheetKind.EditList && ui.listShown != null)
        val editing = rememberHeld(listSheet, ui.listShown.takeIf { ui.sheet == SheetKind.EditList })
        EnsydoSheet(visible = listSheet, onDismiss = { ui.sheet = null }) {
            val place = editing?.let { state.browse?.place(it.id) }
            ListEditBody(
                name = editing?.name,
                color = if (editing != null) place?.color else state.browse?.freshColor,
                icon = place?.iconStored,
                templates = state.browse?.templates.orEmpty(),
                areas = newListAreas(state.browse?.areas.orEmpty()),
                startArea = (route as? Route.Area)?.id,
                marked = if (editing != null) place?.marked else null,
            ) { name, kind, color, icon, template, into, mark ->
                // Saved already, and on its way out.
                if (ui.sheet == null) return@ListEditBody
                ui.sheet = null
                if (editing != null) {
                    vm.editList(editing.id, name, color, icon, mark)
                } else {
                    // Left as it started: the core's fresh colour now (Browse may have come after the sheet opened).
                    vm.createList(name.orEmpty(), kind == "board", if (color != null) color.value else state.browse?.freshColor, icon?.value, template, into, notebook = kind == "notebook")
                }
            }
        }

        // New area (from Browse) and Edit area (an area's ⋯), the list's sheet in an area's words.
        // @feature:areas.manage
        val areaSheet = ui.sheet == SheetKind.NewArea || (ui.sheet == SheetKind.EditArea && ui.areaEditing != null)
        val areaEditing = rememberHeld(areaSheet, ui.areaEditing.takeIf { ui.sheet == SheetKind.EditArea })
        EnsydoSheet(visible = areaSheet, onDismiss = { ui.sheet = null }) {
            val personal = stringResource(R.string.area_default)
            ListEditBody(
                name = areaEditing?.let { it.name.orEmpty() },
                color = areaEditing?.color,
                icon = areaEditing?.iconStored,
                area = true,
            ) { name, _, color, icon, _, _, _ ->
                // Saved already, and on its way out.
                if (ui.sheet == null) return@ListEditBody
                ui.sheet = null
                val id = areaEditing?.id
                if (id != null) vm.editList(id, name, color, icon) else vm.createArea(name.orEmpty(), color?.value, icon?.value, personal)
            }
        }

        ArrangeSheet(ui.sheet == SheetKind.Arrange, state.browse, vm) { ui.sheet = null }
        // @feature:share.invitations
        invitations?.let { InvitationSheets(it) }
        // @feature:share.admin-invite
        LocalShareRequests.current?.let { ShareRequestSheet(it, ready && state.session != null) }
        AskSoonSheet(ui.askSoon) { ui.askSoon = false }
        AskSheet(ui.askOpen, onDismiss = { ui.askOpen = false }, onSetup = { openAskSettings(ui, vm.nav) }) { id ->
            ui.askOpen = false
            vm.nav.go(Route.Card(id))
        }
        val askSettings = stack.any { it is Route.SettingsPage && it.id == "ai" }
        LaunchedEffect(askSettings) { if (!askSettings) Ask.leaveSettings() }
        AskSetupSheet(Ask.needsSetup, onDismiss = { Ask.needsSetup = false }) {
            openAskSettings(ui, vm.nav)
        }

        // An area's ⋯ (from its heading in Browse), from Browse's model: one that went closes it.
        // @feature:areas.manage
        val areaOpen = areaMenus.open?.let { id -> state.browse?.areas?.firstOrNull { it.id == id } }
        LaunchedEffect(areaMenus.open != null && areaOpen == null) { if (areaOpen == null) areaMenus.open = null }
        HeldSheet(areaOpen, onDismiss = { areaMenus.open = null }) { area ->
            val untitled = stringResource(R.string.untitled)
            // A local profile's Share… says sharing needs sync (the web's), an account's opens the sheet.
            AreaMenu(area, canShare = state.session != null) {
                if (it == AreaPick.Share && state.localProfile) {
                    areaMenus.open = null
                    ui.syncNeeded = area.name?.ifEmpty { null } ?: untitled
                } else areaMenus.pick(area, it)
            }
        }
        // @feature:areas.archive-delete
        areaMenus.ask?.let { ask -> AreaListsDialog(ask, { areaMenus.answer(it) }, { areaMenus.answer(null) }) }

        // Share… (the list's ⋮): inviting people to it.
        val sharing = ui.listShown.takeIf { ui.sheet == SheetKind.ShareList }
        ListShareHost(sharing?.id, sharing?.name.orEmpty(), vm.screens, state.session?.server, confirm = rememberShareConfirm(vm, state), onPeople = { if (it == PeopleDone.Left) vm.leftList() else vm.sync() }) { ui.sheet = null }
        // An area's Share… (its ⋯ in Browse): its lists go along.
        val areaShared = areaMenus.sharing
        ListShareHost(areaShared?.id, areaShared?.name.orEmpty(), vm.screens, state.session?.server, area = true, confirm = rememberShareConfirm(vm, state), onPeople = { if (it == PeopleDone.Left) vm.leftList() else vm.sync() }) { areaMenus.sharing = null }
        // A Share in a local profile: sharing needs sync, and Start syncing.
        SyncNeededHost(ui.syncNeeded, vm.canStartSyncing, onStart = { vm.startSyncing("share") }) { ui.syncNeeded = null }

        // The guide's dimming, under the undo toast; its bubble is over it.
        if (ready) GuideDim()
        // The last bulk action's toast with its Undo, above the bar.
        val undoToast by vm.undoToast.collectAsState()
        // The app stopped last time: told once, at the top (feedback/Crashes.kt), with Send report.
        CrashReportHost(vm, synced, state.session?.server)
        // What others did in shared lists, or the user on another device (updates.shared-notices).
        ActivityCardHost(vm.activity.others.collectAsState().value, vm.activity.own.collectAsState().value, vm.activity::othersGone, vm.activity::ownGone) { task, list ->
            if (task != null) vm.nav.go(Route.Card(task)) else if (list != null) openList(list)
        }
        if (ready) ListColumn(columns) { UndoHost(
            undoToast, onUndo = vm::undo, onGone = vm::undoGone, covered = { sheetsUp.intValue > 0 },
            // A move is shown where it went, unless that list is the page on screen; its section always is.
            // (Not over a new task's card, whose text it would add or lose.)
            elsewhere = { ui.card.let { card -> card == null || card.task != null } && (it.kind == "taskMade" || it.within != null || listRoute(it.to, state.inboxId) != route) },
            onShow = {
                if (it.kind == GUIDE_DONE_AWAY) {
                    openPlace(Place.Inbox)
                } else if (it.call == DRAFT_KEPT_CALL) {
                    afterCard = { ui.revealDraft = it.task; show(Route.Drafts) }
                } else if (it.to.isEmpty()) {
                    vm.nav.go(Route.Card(it.task))
                } else {
                    // A card open keeps its title and closes first.
                    afterCard = {
                        vm.open(it.to)
                        vm.nav.go(listRoute(it.to, state.inboxId))
                        ui.reveal = it.task
                    }
                }
            },
            onMakeTask = { BatchEvents.unnest(vm.screens, listOf(it.task)) },
            ui = ui,
            // Back's word that another one closes the app.
            above = { LeaveNote(leave, ui) },
        ) }
        // The guide's bubble (guide/GuideHost.kt): at what its step asks for.
        // @feature:onboarding.guide
        val pickingRows = !picked?.picked.isNullOrEmpty()
        val guideReady = ui.start?.ready?.collectAsState()?.value == true
        if (ready) GuideHost(
            vm.screens, guideReady,
            GuideFacts(
                card = guideCard ?: ui.card?.let { if (it.note) "" else null },
                browse = ui.barCard == BarCard.Browse,
                covered = ui.sheet != null || ui.headerMenu != null || ui.holdMenu || sheetsUp.intValue > 0 || pickingRows || inSettings(shown) ||
                    ui.plusDemo.playing || (ui.barCard != null && ui.barCard != BarCard.Browse),
                list = when (shown) { Route.Inbox -> GuideTask.INBOX; is Route.List -> if (shown.id == state.inboxId) GuideTask.INBOX else shown.id; else -> null },
            ),
            barTop = barBottom + Bar.top(shape), kindOf = vm::typedDate,
            onShow = { t ->
                vm.open(t.listId)
                vm.nav.go(listRoute(t.listId, state.inboxId))
                ui.reveal = t.id
            },
            onCloseBrowse = { if (ui.barCard == BarCard.Browse) ui.barCard = null },
        )
        val over = ui.sheet != null || ui.headerMenu != null || ui.barCard != null || ui.holdMenu || sheetsUp.intValue > 0 || pickingRows
        // What it offers in the first week after (guide/Offers.kt).
        if (ready) OfferHost(
            vm.screens, guideReady, busy = over || ui.card != null || inSettings(shown),
            list = { if (ui.keys.board == null) null else if (shown == Route.Inbox) state.inboxId else (shown as? Route.List)?.id }, board = { ui.keys.board == true },
            barTop = barBottom + Bar.top(shape), onCalendar = { show(Route.Calendar) },
            onRoutine = { BatchEvents.toRoutine(vm.screens, it) }, onBoard = { ui.keys.layout?.invoke("board") },
        )
        // The one-time tips' bubble (tips/TipHost.kt), over the rest when the screen is calm.
        if (ready) TipHost(
            Guide.running || ui.card != null || over, inSettings(shown),
            onLeave = { vm.nav.leave(Route.Settings) }, onAll = { vm.nav.go(Route.Settings); vm.nav.go(Route.SettingsPage("help")) }, covered = over,
        )
        // A list's Export: the system's picker asks where its file goes.
        // @feature:lists.export
        // @feature:areas.share-confirm
        vm.areaMove.collectAsState().value?.let { AreaMoveDialog(it) { go, stop -> vm.answerAreaMove(go, stop) } }
        UnshareFailedHost(vm.unshareFailed.collectAsState().value, vm.screens, state.session?.server, vm::unshareFailedSeen)
        val exportAsk by vm.exportAsk.collectAsState()
        ExportSaver(exportAsk, onAsked = vm::exportAsked, onPicked = vm::saveExport)
        // @feature:account.forgot-password
        // What a password reset ended besides the sessions, once signed in.
        if (ready) RevokedHost(state.revoked, barBottom + Bar.height(shape) + 8.dp, onGone = vm::revokedSeen)
        // @feature:backup.recovery-key-check
        if (ready) RecoveryCheckHost(state.recoveryCheck, barBottom + Bar.height(shape) + 8.dp, remember(vm) { vm.recoveryCheckActions() })

        RoutineEditorSheet(vm.routineEditor)
        // @feature:views.saved-filters
        FilterEditorSheet(vm.filterEditor)
        // A swiped row's dates. (The sheet itself is always here, so it can ride down once the task is let go.)
        val whenId = rowWhen
        val dated = whenId?.let { id ->
            // Its task gone: closed, not left hidden and watched.
            rememberCard(vm, id) { rowWhen = null }
        }
        WhenSheet(
            model = dated?.dates,
            visible = whenId != null,
            first = WhenPage.Main,
            onEdit = { edit -> whenId?.let { vm.editWhen(it, edit) } },
            onDismiss = { rowWhen = null },
            read = vm::readWhen,
            other = vm::reminderOther,
        )

        // An opened attachment: full screen over the card, or handed to another app.
        // @feature:attachments.viewer
        AttachmentViewerHost(vm.viewer, onNoApp = vm.files::noApp, onRemove = vm::removeAttachment, onEdited = vm::savePicture, onLeaveDrawing = vm::leaveDrawing)
        // A card that closes (or gives way to another) leaves its opens: they're cancelled, never shown over another task.
        val cardItem = ui.openTask?.id
        LaunchedEffect(cardItem) { vm.viewer.cardIs(cardItem) }

        // The start screen, Get started or the ways with an account (onboarding.start-choice).
        if (startScreen) {
            LaunchedEffect(Unit) { vm.askStartWays(DEFAULT_SERVER) }
            val openWay = remember(vm) {
                { way: StartWay ->
                    if (way == StartWay.Sync) vm.startSignUp(DEFAULT_SERVER) else vm.toSignIn()
                    ui.sheet = SheetKind.SignIn
                }
            }
            // The kept profile's tasks left the store: the way tapped over it opens.
            val left = state.startWay.takeIf { it != StartWay.Join && state.localMoving && !state.localMoveBusy && !state.signingIn }
            LaunchedEffect(left) {
                if (left != null) {
                    vm.startWayShown()
                    openWay(left)
                }
            }
            // The tick draws in on the first showing of a start, never with reduced motion (the web's).
            val playTick = remember { StartTick.claim() } && !LocalMotion.current.reduced
            // @feature:app.lost-key
            val lost = vm.lost.state.collectAsState().value
            if (lost.page) LostScreen(
                lost,
                remember(vm) { LostActions({ openWay(StartWay.LogIn) }, vm::openLost, vm.lost::delete, vm::withoutLost, vm::lostAgain) },
            ) else StartScreen(
                busy = state.signingIn,
                error = state.signInError,
                accounts = !state.keptLocal || state.localMoving || state.keptMove == null,
                ways = state.startWays,
                kept = state.keptLocal,
                playTick = playTick,
                actions = remember(vm) {
                    StartActions(
                        onStart = vm::getStarted,
                        // Over a profile kept here, its tasks leave the store first (the sheet follows).
                        onSync = { if (vm.states.value.keptLocal) vm.startWith(StartWay.Sync) else openWay(StartWay.Sync) },
                        onLogin = { if (vm.states.value.keptLocal) vm.startWith(StartWay.LogIn) else openWay(StartWay.LogIn) },
                        onRestore = { vm.restoreOpen(merge = false) },
                        onOpenAsItIs = vm::openAsItIs,
                        onDeleteKept = vm::deleteKeptMove,
                        onLost = vm.lost::show,
                    )
                },
                keptMove = state.keptMove,
                // Not while Start syncing keeps a profile's tasks aside (a1jkqT0O).
                restore = !state.localMoving,
                lost = lost.stores.isNotEmpty(),
                left = state.leftAccount,
                keptAside = lost.kept,
            )
        }
        // @feature:backup.restore
        RestoreBackupSheet(state.restore, remember(vm) { vm.restoreActions() })

        // After a log-in, the question about the tasks Start syncing kept aside.
        state.localTasks?.let { ask ->
            if (!signedOut) LocalTasksScreen(ask, state.session?.email.orEmpty(), remember(vm) { LocalTasksActions(vm::addLocalTasks, vm::keepLocalTasks, vm::deleteLocalTasks, vm::notNowLocalTasks) })
        }

        // The account menu (Browse's head opens it).
        // @feature:account.menu
        val session = state.session
        HeldSheet(state.session.takeIf { ui.sheet == SheetKind.Account && ready }, onDismiss = { ui.sheet = null }) { session ->
            val context = LocalContext.current
            // The theme is this device's, as Settings › Appearance keeps it: one store for both.
            val appearance = remember(context) { AppearanceStore.of(context) }
            val theme = appearance.state.collectAsState().value?.theme ?: ThemeChoice.SYSTEM
            val waiting = state.localWaiting?.tasks
            val waitingFiles = state.localFilesWaiting
            val unreadable = state.keptMove?.takeIf { !session.local }?.broken
            val synced = lastSynced(state.lastSynced)
            val view = remember(session, state.syncStatus, state.syncError, state.syncLimit, theme, waiting, waitingFiles, unreadable, state.feedbackThreads.unread, state.browse?.me, state.update, synced) {
                AccountView.of(session.email, session.server, state.syncStatus, state.syncError, theme, state.syncLimit)
                    .copy(local = session.local, waiting = waiting, waitingFiles = waitingFiles, unreadable = unreadable, reply = state.feedbackThreads.unread, avatar = state.browse?.me, update = state.update != null, synced = synced)
            }
            val actions = remember(vm, context) {
                AccountActions(
                    onTheme = { t -> appearance.update { it.copy(theme = t) } },
                    onSync = vm::sync,
                    onSettings = {
                        ui.sheet = null
                        vm.nav.go(Route.Settings)
                    },
                    onHelp = { openInBrowser(context, SITE_GUIDE) },
                    onSite = { openInBrowser(context, SITE) },
                    onLogout = {
                        ui.sheet = null
                        vm.askLogout()
                    },
                    onUpdate = { vm.updateNow(context) },
                    onStartSync = {
                        ui.sheet = null
                        vm.startSyncing()
                    },
                    onFeedback = {
                        ui.sheet = null
                        onFeedback()
                    },
                    onReplies = {
                        ui.sheet = null
                        vm.nav.go(Route.Settings)
                        vm.nav.go(Route.SettingsPage("yourfeedback"))
                    },
                )
            }
            AccountSheetBody(view, actions, startMenuRow(ui.start) { ui.sheet = null; openPlace(Place.Inbox) })
        }
        // @feature:feedback.send
        if (session != null && ready) {
            val sending by vm.feedback.collectAsState()
            FeedbackSheet(feedbackDoor, sending, feedbackEmail(session), session.local, session.server, vm.screens::words, vm::sendFeedback, vm::feedbackReset)
        }
        // @feature:account.sign-up-invite-only
        // An invitation the app was opened with opens its sign-up.
        LaunchedEffect(state.join?.token) { if (state.join != null) ui.sheet = SheetKind.SignIn }
        if (state.joinSignedIn) JoinSignedInDialog(onDone = vm::joinSignedInSeen, text = if (state.localProfile) R.string.join_local else R.string.join_signed_in)
        state.linkAsk?.let { ask -> LinkAskDialog(ask, onAnswer = vm::answerLink) }
        // @feature:sync.start
        state.localMoveError?.let { code ->
            // The profile's tasks that can't be added back: their Delete (the word typed) is here too.
            var deleting by rememberSaveable(code) { mutableStateOf(false) }
            if (deleting) {
                LocalTasksDeleteDialog(onDelete = vm::deleteKeptMove, onCancel = { deleting = false })
            } else {
                JoinSignedInDialog(
                    onDone = vm::localMoveErrorSeen,
                    text = localMoveErrorText(code),
                    tag = "local-move-failed",
                    other = if (code == "broken") R.string.local_tasks_delete_phone to { deleting = true } else null,
                )
            }
        }
        state.unsentComments?.let { n -> UnsentCommentsDialog(n, onContinue = vm::startSyncingAnyway, onCancel = vm::unsentCommentsSeen) }
        // @feature:account.forgot-password
        // A reset link the app was opened with opens its steps.
        LaunchedEffect(state.reset?.token) { if (state.reset != null) ui.sheet = SheetKind.SignIn }
        // @feature:account.app-handoff
        LaunchedEffect(state.signInError) { if (state.signInError == "handoff_expired" || state.signInError == "invite_unreachable") ui.sheet = SheetKind.SignIn }
        // Installed from a signed-in browser's Play link.
        LaunchedEffect(state.fromBrowser) { if (vm.offerFromBrowser()) ui.sheet = SheetKind.SignIn }
        // @feature:app.lost-key
        SetAsideDialog(state.signInError == "bound" && signedOut && !state.signingIn, vm::setOthersAside)
        if (state.resetSignedIn) JoinSignedInDialog(onDone = vm::resetSignedInSeen, text = if (state.localProfile) R.string.reset_local else R.string.reset_signed_in, tag = "reset-signed-in")
        // @feature:account.unlock-other-device
        // A device link this phone was opened with: asked about once it's signed in.
        state.deviceLinkAsk?.takeIf { state.phase == Phase.Ready && state.session != null }?.let {
            DeviceLinkAskDialog(it, onApprove = vm::approveLink, onDone = vm::linkAskDone)
        }
        // @feature:account.logout
        if (state.logoutAsk) LogoutAskDialog(onLogout = { vm.logout() }, onCancel = vm::stayLoggedIn)
        state.logoutUnsynced?.let { n -> LogoutDialog(n, onLogout = { vm.logout(force = true) }, onCancel = vm::keepLoggedIn) }

        EnsydoSheet(
            visible = ui.sheet == SheetKind.SignIn,
            // (Until it has ridden down: closing it drops the key it still shows.)
            secure = rememberHeld(ui.sheet == SheetKind.SignIn, state.showsSignInKey),
            onDismiss = {
                // Closed without signing in: nothing for the password manager to save.
                autofill?.cancel()
                ui.sheet = null
                // A forgot form or a reset put aside: the sheet signs in when it opens again.
                vm.leaveForgot()
                vm.dropRecovery()
            },
        ) {
            val password = remember { mutableStateOf("") }
            // (Held: what closes it drops the step it showed.)
            val shown = rememberHeld(ui.sheet == SheetKind.SignIn, state)
            SheetForm {
                when {
                    // @feature:account.sign-up-invite-only
                    shown.join?.expired == true -> JoinExpiredBody(
                        onStart = {
                            vm.dropJoin(signIn = false)
                            ui.sheet = null
                        },
                        onLogin = { vm.dropJoin(signIn = true) },
                        onKeepThisDevice = if (shown.localMoving) vm::keepThisDevice else null,
                    )
                    // @feature:account.forgot-password
                    shown.reset != null -> ResetBody(
                        shown,
                        remember(vm) { ResetActions(onKey = vm::resetWithKey, onSave = vm::resetSave, onStep = vm::resetStep, onRetry = vm::checkResetAgain, onPasskey = vm::resetWithPasskey) },
                    )
                    shown.forgot?.sentTo != null -> ForgotSentBody(shown, onAgain = vm::forgotAgain, onBack = vm::leaveForgot)
                    shown.forgot != null -> ForgotBody(shown, onSend = vm::sendForgot, onBack = vm::leaveForgot)
                    shown.twoStep -> TwoStepBody(shown, onSubmit = vm::signInCode, onBack = vm::cancelTwoStep)
                    // @feature:account.unlock-other-device
                    shown.linkShown != null -> DeviceLinkBody(shown.linkShown, remember(vm) { DeviceLinkActions(onNew = vm::askLink, onBack = vm::dropLink) })
                    // @feature:account.unlock-recovery-key
                    shown.recoverKey != null ->
                        RecoveryUnlockBody(shown, shown.recoverKey, onUnlock = vm::unlockWithRecoveryKey, onBack = vm::dropRecovery, onOtherDevice = vm::askLink)
                    // @feature:account.sign-up
                    shown.signUpCodeTo != null ->
                        SignUpCodeBody(shown, onSubmit = vm::signUpWithCode, onResend = vm::resendSignUpCode, onBack = vm::signUpBack)
                    else -> SignInBody(
                        shown,
                        onSubmit = { server, email, password -> vm.signIn(server, email, password) },
                        onSignUp = vm::signUp,
                        onMode = { signUp, server -> if (signUp) vm.startSignUp(server) else vm.toSignIn() },
                        onForgot = vm::forgot,
                        passwordState = password,
                        onPasskey = vm::signInWithPasskey,
                        onBrowser = vm::signInWithBrowser,
                        onKeepThisDevice = vm::keepThisDevice,
                    )
                }
            }
        }
        // @feature:account.sign-up
        // Only the key typed in again closes it: a back press or a swipe would lose the one copy of the key.
        EnsydoSheet(visible = state.recoveryKey != null, onDismiss = {}, dismissible = false) {
            rememberHeld(state.recoveryKey != null, state.recoveryKey)?.let { RecoveryKeyBody(it, state.session?.email.orEmpty(), onDone = vm::recoveryKeyDone) }
        }
        // Start syncing packs the profile and clears its store: over everything, taking every tap.
        if (state.localMoveBusy || (state.startWay != null && !signedOut)) LocalMovingScreen()
    }
}

/** The server an account is made on unless another is typed (the sign-in sheet's first address). */
internal const val DEFAULT_SERVER = "https://app.ensydo.com"

/** The website and its guide (the web's `site-links.ts`). */
internal const val SITE = "https://ensydo.com/"
internal const val SITE_GUIDE = "${SITE}guide/"
internal const val SITE_DOWNLOADS = "${SITE}download/"

/** An address in the system's browser (a link in a task's notes). */
internal fun openInBrowser(context: android.content.Context, url: String) {
    try {
        context.startActivity(
            android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    } catch (_: android.content.ActivityNotFoundException) {
        // No browser to open it: nothing happens.
    }
}

/**
 * The task whose card is open, from the core's task screen (watched while the card is on screen:
 * its own view model store, cleared with the card): its notes and the tasks they link to; null
 * until the core has them. [onGone]: it was there ([had]: before Android ended the app) and isn't any more ([WhenGone]).
 */
@Composable
private fun rememberCard(vm: AppViewModel, taskId: String?, had: Boolean = false, onGone: () -> Unit): CardModel? {
    if (taskId == null) return null
    val store = remember(taskId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val card = viewModel(owner) { CardViewModel(vm.screens, Route.Card(taskId)) }
    val s by card.state.collectAsState()
    key(taskId) { WhenGone(s, had, onGone) }
    return (s as? ScreenState.Ready)?.model
}

/** Says when what [state] showed is gone (a task deleted for good, or with its list, on another device). Not while it isn't there yet, unless the core [had] it: a new task's card may open before the core has it. */
@Composable
internal fun WhenGone(state: ScreenState<*>, had: Boolean = false, onGone: () -> Unit) {
    var shown by remember { mutableStateOf(had) }
    val now by rememberUpdatedState(onGone)
    LaunchedEffect(state is ScreenState.Ready, state == ScreenState.Missing) {
        if (state is ScreenState.Ready) shown = true else if (shown && state == ScreenState.Missing) now()
    }
}

/**
 * The screen for [route] (apps/android/native/AGENTS.md, "How to build a screen"): each feature
 * registers its routes' screens in its `<Feature>Routes.kt` ([RouteScope]), one line here each, in
 * alphabetical order; their view models are made with `viewModel { … }`, which [WithRouteOwners]
 * scopes to the route's place on the back stack.
 */
@Composable
private fun Destination(
    route: Route,
    vm: AppViewModel,
    synced: SettingsViewModel,
    barPlaces: BarViewModel,
    state: UiState,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onSignIn: () -> Unit,
    onFeedback: () -> Unit,
    below: Boolean = false,
) {
    // Remembered, with the state read through [current], so the screens' lambdas stay the same
    // while sync changes the state, and the screens skip as they did in a `when`.
    val current = rememberUpdatedState(state)
    remember(route, vm, synced, barPlaces, ui, onOpenTask, onSignIn, onFeedback, below) {
        RouteScope(route, vm, synced, barPlaces, current, ui, onOpenTask, onSignIn, onFeedback, below)
    }.apply {
        areaRoutes()
        binRoutes()
        calendarRoutes()
        cardRoutes()
        historyRoutes()
        listRoutes()
        remindersRoutes()
        updatesRoutes()
        routinesRoutes()
        settingsRoutes()
        tagRoutes()
        todayRoutes()
        upcomingRoutes()
        viewRoutes()
    }.Screen()
}

/** A screen with its own bar (the task card): the nav pill and the bulk bar stay away. */
internal val Route.fullScreen: Boolean get() = this is Route.Card

/** Settings and its pages: no + there (the web's Settings is a sheet over the page, which covers it). */
private fun inSettings(route: Route) = route == Route.Settings || route is Route.SettingsPage || route == Route.Calendars || route == Route.Licenses ||
    route == Route.Groups || route is Route.Group
