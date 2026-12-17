package com.ensydo.nativeapp.ui

import android.app.Application
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalAutofillManager
import androidx.compose.ui.semantics.contentType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import androidx.compose.runtime.Stable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.WithRouteOwner
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.ui.account.AccountSettingsSection
import com.ensydo.nativeapp.ui.account.EncryptedNote
import com.ensydo.nativeapp.ui.account.PrivacySheet
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.CardScreen
import com.ensydo.nativeapp.screens.CardViewModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.dates.WhenSheet
import com.ensydo.nativeapp.screens.StubScreen
import com.ensydo.nativeapp.screens.settings.NotifyDevice
import com.ensydo.nativeapp.screens.settings.LicensesScreen
import com.ensydo.nativeapp.screens.settings.SettingsHome
import com.ensydo.nativeapp.screens.settings.SettingsLink
import com.ensydo.nativeapp.screens.settings.SettingsScreen
import com.ensydo.nativeapp.screens.area.AreaScreen
import com.ensydo.nativeapp.screens.area.AreaViewModel
import com.ensydo.nativeapp.screens.settings.sectionValues
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.upcoming.UpcomingScreen
import com.ensydo.nativeapp.screens.upcoming.UpcomingViewModel
import com.ensydo.nativeapp.screens.view.ViewPageScreen
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import com.ensydo.nativeapp.screens.view.viewEmpty
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.screens.view.tagEmpty
import com.ensydo.nativeapp.screens.view.tagHead
import com.ensydo.nativeapp.screens.list.ListPageScreen
import com.ensydo.nativeapp.screens.search.SearchStore
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarSlotsStore
import com.ensydo.nativeapp.screens.bar.BarViewModel
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.screens.search.SearchViewModel
import com.ensydo.nativeapp.screens.selection.SelectionViewModel
import com.ensydo.nativeapp.screens.members.AssigneesModel
import com.ensydo.nativeapp.screens.selection.BatchEvents
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.list.ListViewModel
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.today.TodayScreen
import com.ensydo.nativeapp.screens.today.TodayViewModel
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineEditorSheet
import com.ensydo.nativeapp.screens.routines.RoutinesScreen
import com.ensydo.nativeapp.screens.routines.RoutineLayerViewModel
import com.ensydo.nativeapp.screens.routines.RoutinesViewModel
import com.ensydo.nativeapp.screens.calendar.CalendarScreen
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.screens.bins.BinScreen
import com.ensydo.nativeapp.screens.bins.BinViewModel
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.NotebookText
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Trash2
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch


/** What the screens that have no data in the native app yet say. */
const val NOT_YET = "Not in the native app yet"

/** The destinations of the nav bar. Only the Inbox has data so far; the others show [NOT_YET]. */
enum class Place { Inbox, Today, Upcoming, Routines }

/** A card from the page header: ⋮ ([More]), a list's View options ([View]). */
enum class HeaderMenu { More, View }

enum class SheetKind { SignIn, NewList, EditList, Account }

/**
 * The screen's chrome state, shared by the bar, the list, the card and the sheets: which card or
 * sheet shows, where rows are (for the card's ride), and the one-shot row effects.
 */
@Stable
class Chrome {
    var barCard by mutableStateOf<BarCard?>(null)

    /** The bar place whose picker shows ([BarCard.Places]). */
    var slotPicking by mutableStateOf(0)
    var holdMenu by mutableStateOf(false)
    var searchLifted by mutableStateOf(false)
    var sheet by mutableStateOf<SheetKind?>(null)
    var card by mutableStateOf<CardRequest?>(null)

    /** The task whose row is hidden while its card is out (the card stands in for it). */
    var cardTaskId by mutableStateOf<String?>(null)
    var headerMenu by mutableStateOf<HeaderMenu?>(null)

    /** The list page on screen (its ⋮ offers Edit, Archive and Delete), as the core's model has it. */
    var listShown by mutableStateOf<ListModel?>(null)
    /** A board's column in view, its section (`""`: none): the +'s new task goes at its end (the web's phone board). Null: no such column. */
    var boardSection: String? = null
    /** Opens the routine editor's sheet: a new routine, or one to edit. */
    var openRoutineEditor: (RoutineEditing) -> Unit = {}
    /** Opens a new task's card for a day (and an hour) tapped on the calendar. */
    var newTaskAt: (CalendarSpot) -> Unit = {}
    var listDragging by mutableStateOf(false)

    /** A list's page is on screen: whether its list has a description (⋮ says Add or Edit); null: none is. */
    var listDescribed by mutableStateOf<Boolean?>(null)

    /** ⋮'s Add/Edit description was picked: the list's page opens its description and focuses it (a nonce). */
    var describe by mutableStateOf(0L)

    /** Each row's bounds in the root, written as rows are placed. */
    val rowBounds = HashMap<String, Rect>()

    /** A row to flash (task id, nonce): the card just closed into it. */
    var flash by mutableStateOf<Pair<String, Long>?>(null)

    /** A row to check off with its full animation (after its card closed). */
    var checkOff by mutableStateOf<String?>(null)
    val picks = PickRegistry()
    var onPick: (String) -> Unit = {}

    /** A task dragged onto another list through Browse (tasks.move). */
    val listDrop = ListDrop(picks)
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun EnsydoApp(vm: AppViewModel) {
    val state by vm.states.collectAsState()
    val c = LocalColors.current
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .semantics { testTagsAsResourceId = true }
            .then(if (state.phase == Phase.Ready) Modifier.testTag("signed-in") else Modifier),
    ) {
        // Starting: the empty chrome, until the keys say whether there is an account.
        if (state.phase != Phase.Starting) CompositionLocalProvider(LocalMoveKey provides vm.moveKey) { Screens(vm, state) }
    }
}

/** The M key's presses ([AppViewModel.moveKey]): what offers Move to opens it on one. */
val LocalMoveKey = staticCompositionLocalOf<Flow<Unit>> { emptyFlow() }

@Composable
private fun Screens(vm: AppViewModel, state: UiState) {
    val motion = LocalMotion.current
    val c = LocalColors.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val ui = remember { Chrome() }
    val cards = remember { BarCardState(scope) }
    val stack by vm.nav.stack.collectAsState()
    val route = stack.last()
    // The nav bar's place: the top-level route the stack starts from.
    val place = when (stack.first()) {
        Route.Today -> Place.Today
        Route.Upcoming -> Place.Upcoming
        Route.Routines -> Place.Routines
        else -> Place.Inbox
    }
    val ready = state.phase == Phase.Ready
    val signedOut = state.phase == Phase.SignedOut
    // Signed out: back to the Inbox's page, the one that offers signing in again.
    LaunchedEffect(signedOut) { if (signedOut) vm.nav.go(Route.Inbox) }

    // The tasks selected for a bulk action (a left swipe or a long press): for the screen they were picked on,
    // so another screen, or signing out, lets them go (the web clears `picked` on another view).
    // The view model outlives a rotation, and so does the selection.
    val selection: SelectionViewModel = viewModel { SelectionViewModel(vm.screens) }
    val picked by selection.state.collectAsState()
    LaunchedEffect(route) { selection.onScreen(route) }
    LaunchedEffect(signedOut) { if (signedOut) selection.clear() }
    val toggle = remember(selection) { { id: String -> selection.toggle(id) } }
    val hold = remember(selection) { { id: String -> selection.hold(id) } }
    val rowSelection = remember(picked, toggle, hold) { RowSelection(picked?.picked.orEmpty(), toggle, hold) }
    val rowWrites = remember(vm) { RowWrites(trash = vm::trash, startIn = vm::startIn) }
    // The synced settings (the activity's one, which the theme and the rows follow too).
    val synced: SettingsViewModel = viewModel { SettingsViewModel(vm.screens) }

    LaunchedEffect(ui.barCard) {
        val k = ui.barCard
        if (k != null) cards.open(k) else cards.close()
        if (k != BarCard.Browse) ui.listDrop.closed()
    }
    cards.onClosed = { ui.barCard = null }
    // A task dragged onto Browse's button: after a moment Browse opens, and its lists take the drop.
    // @feature:tasks.move
    ui.listDrop.inbox = { state.inboxId ?: state.session?.userId }
    ui.listDrop.current = { state.spaceId }
    ui.listDrop.onOpen = { ui.barCard = BarCard.Browse }
    ui.listDrop.onClose = { ui.barCard = null }
    ui.listDrop.onMove = { task, list -> vm.moveTask(task, list, null) }
    LaunchedEffect(ui.listDrop.onSlot) {
        if (!ui.listDrop.onSlot) return@LaunchedEffect
        delay(ListDrop.DWELL_MS)
        ui.listDrop.open()
    }
    val autofill = LocalAutofillManager.current
    LaunchedEffect(signedOut) {
        if (signedOut) {
            ui.barCard = null
            ui.card = null
            ui.sheet = SheetKind.SignIn
        } else if (ui.sheet == SheetKind.SignIn) {
            // Signed in: the password manager offers to save the email and password now.
            autofill?.commit()
            ui.sheet = null
        }
    }

    fun openPlace(p: Place) {
        ui.barCard = null
        ui.headerMenu = null
        vm.nav.go(
            when (p) {
                Place.Inbox -> Route.Inbox
                Place.Today -> Route.Today
                Place.Upcoming -> Route.Upcoming
                Place.Routines -> Route.Routines
            },
        )
        // The Inbox is a list of its own, which the core's Browse names; the account's id until then.
        if (p == Place.Inbox) (state.inboxId ?: state.session?.userId)?.let { if (state.spaceId != it) vm.open(it) }
    }

    fun openTask(task: TaskRow) {
        // While tasks are selected, a tap picks (or lets go of) the row, as the web's touch tap.
        if (selection.active) {
            selection.toggle(task.id)
            return
        }
        ui.barCard = null
        val rect = ui.rowBounds[task.id]
        // A row on screen (list page or Today) has bounds; rows leaving the screen remove theirs.
        val onScreen = rect != null && rect.top > 0f
        ui.cardTaskId = if (onScreen) task.id else null
        ui.card = CardRequest(task, if (onScreen) CardOrigin.Row(rect) else CardOrigin.None)
    }

    // Search: the bar's card and the lifted field share one search (what's typed carries over).
    val appContext = LocalContext.current.applicationContext
    // The bar's four places, as this device stores them, and the core's model of them.
    // @feature:views.phone-bar
    val barPlaces: BarViewModel = viewModel { BarViewModel(vm.screens, BarSlotsStore.prefs(appContext)) }
    val bar = barPlaces.state.collectAsState().value ?: BarModel.START
    // Upcoming reached by tapping Today's place again: only then does that place stay lit there.
    var cycledToUpcoming by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(stack.first()) { if (stack.first() != Route.Upcoming) cycledToUpcoming = false }

    fun openList(id: String) {
        ui.barCard = null
        ui.headerMenu = null
        if (vm.states.value.spaceId != id) vm.open(id)
        vm.nav.go(Route.List(id))
    }

    // A place of the bar tapped: what it opens (Today's again on Today: Upcoming).
    fun openSlot(choice: BarChoice) {
        when (val r = barRoute(choice)) {
            null -> {}
            Route.Inbox -> openPlace(Place.Inbox)
            Route.Today -> {
                val again = stack.first() == Route.Today
                cycledToUpcoming = again
                openPlace(if (again) Place.Upcoming else Place.Today)
            }
            Route.Upcoming -> openPlace(Place.Upcoming)
            Route.Routines -> openPlace(Place.Routines)
            is Route.List -> openList(r.id)
            else -> {
                ui.barCard = null
                ui.headerMenu = null
                vm.nav.go(r)
            }
        }
    }
    val search: SearchViewModel = viewModel { SearchViewModel(vm.screens, SearchStore.prefs(appContext)) }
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
        )
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val w = constraints.maxWidth.toFloat()
        val h = constraints.maxHeight.toFloat()
        val px = density.density
        val barBottom = Bar.bottom()
        val plusCenter = Offset(
            w - (Bar.edge.value + Bar.plus.value / 2f) * px,
            h - (barBottom.value + Bar.height.value + Bar.plusLift.value + Bar.plus.value / 2f) * px,
        )

        fun newTask() {
            ui.barCard = null
            ui.cardTaskId = null
            // @feature:board.add-card
            ui.card = CardRequest(null, CardOrigin.Plus(plusCenter), section = ui.boardSection)
        }

        ui.openRoutineEditor = vm.routineEditor::open
        // @feature:calendar.add-task
        ui.newTaskAt = { spot ->
            ui.barCard = null
            ui.cardTaskId = null
            ui.card = CardRequest(null, CardOrigin.None, at = spot)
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

        // One per list: another list opens at its top.
        val listState = remember(place, state.spaceId) { LazyListState() }
        WithRouteOwner(stack, route) {
            CompositionLocalProvider(LocalRowSelection provides rowSelection, LocalListDrop provides ui.listDrop, LocalRowWrites provides rowWrites) {
                Destination(
                    route = route,
                    vm = vm,
                    synced = synced,
                    state = state,
                    ui = ui,
                    listState = listState,
                    onOpenTask = { openTask(it) },
                    onSignIn = { ui.sheet = SheetKind.SignIn },
                )
            }
        }
        BackHandler(enabled = stack.size > 1) { vm.nav.back() }
        // Back lets the selection go first (as it closes a sheet).
        BackHandler(enabled = picked != null) { selection.clear() }

        val bulk = picked
        // The When picker for the selected tasks (the bulk bar's Date), on top while they stay selected.
        var bulkDates by remember { mutableStateOf(false) }
        // The bulk bar's tag sheet and member picker.
        var bulkTags by remember { mutableStateOf(false) }
        var bulkAssign by remember { mutableStateOf(false) }
        // Their one list's people while they're selected: Assign is offered when it's shared.
        val bulkList = bulk?.listId?.takeIf { ready && route !is Route.Card }
        // The sheets close with the selection, so none opens by itself with the next one.
        LaunchedEffect(bulk == null) {
            if (bulk == null) {
                bulkDates = false
                bulkTags = false
                bulkAssign = false
            }
        }
        val membersKey = remember(bulkList) { bulkList?.let(AssigneesModel::key) }
        val people by rememberCoreScreen(vm.screens, membersKey, "members", AssigneesModel::parse)
        if (ready && route !is Route.Card && bulk != null) {
            BulkBar(
                selection = bulk,
                lists = state.browse,
                onClear = selection::clear,
                onDate = { bulkDates = true },
                onDone = selection::complete,
                onMove = selection::move,
                onDelete = selection::trash,
                onPin = selection::pin,
                onPriority = selection::priority,
                onConvert = selection::convert,
                onTags = { bulkTags = true },
                onAssign = if (bulkList != null && people?.takeIf { it.list == bulkList }?.canAssign == true) ({ bulkAssign = true }) else null,
                modifier = Modifier.align(Alignment.BottomCenter),
            )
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
                )
            }
            WhenSheet(
                model = bulk.dates,
                visible = bulkDates,
                first = WhenPage.Main,
                onEdit = selection::editWhen,
                onDismiss = { bulkDates = false },
            )
        } else if (ready && route !is Route.Card) {
            val barTarget = when {
                ui.searchLifted || ui.card != null || ui.sheet != null -> 0f
                ui.listDragging -> 0.4f
                else -> 1f
            }
            val barAlpha by animateFloatAsState(
                barTarget,
                if (ui.searchLifted) snap() else motion.tween(if (ui.card != null) EnsydoTokens.duration.sink else EnsydoTokens.duration.quick, easing = LinearEasing),
                label = "barAlpha",
            )
            val barSink by animateFloatAsState(if (ui.card != null) 1f else 0f, motion.tween(EnsydoTokens.duration.sink, easing = LinearEasing), label = "barSink")
            // The lit place: the card's button, else the place the stack's first route shows
            // (Upcoming: Today's place when it came from there, else an Upcoming place).
            // @feature:views.phone-bar
            val current = when (ui.barCard) {
                BarCard.Browse -> 4
                BarCard.Search -> bar.places.indexOfFirst { it.kind == ChoiceKind.Search }.takeIf { it >= 0 }
                BarCard.Places -> ui.slotPicking
                null -> {
                    val shown = if (stack.first() == Route.Upcoming && cycledToUpcoming) "today" else shownPlace(stack.first(), state.inboxId)
                    // (Today's place, cycled, is drawn as Upcoming but still Today's.)
                    bar.places.indexOfFirst { it.isPlace(shown) }.takeIf { it >= 0 }
                }
            }
            if (barAlpha > 0f) {
                BarLayer(
                    ui = ui,
                    cards = cards,
                    current = current,
                    barAlpha = barAlpha,
                    barSink = barSink,
                    places = drawnPlaces(bar.places, cycledToUpcoming && stack.first() == Route.Upcoming),
                    // The stored place, not the drawn one: Today's, cycled, goes back to Today.
                    onPlace = { i, choice -> openSlot(bar.places.getOrNull(i) ?: choice) },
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
                            // The other kinds of item are tasks for now.
                            k.startsWith("add:") -> newTask()
                        }
                    },
                    browse = {
                        BrowseCard(
                            state = state,
                            ui = ui,
                            cards = cards,
                            place = place,
                            onOpenInbox = { openPlace(Place.Inbox) },
                            calendar = stack.first() == Route.Calendar,
                            onOpenCalendar = {
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(Route.Calendar)
                            },
                            onOpenList = { id -> openList(id) },
                            view = stack.first() as? Route.View,
                            onOpenPlace = ::openPlace,
                            onOpenView = { v ->
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(v)
                            },
                            bin = stack.first() as? Route.Bin,
                            onOpenBin = { bin ->
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(bin)
                            },
                            openArea = (stack.first() as? Route.Area)?.id?.takeIf { route == stack.first() },
                            onOpenArea = { id ->
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(Route.Area(id))
                            },
                        )
                    },
                    search = {
                        SearchCard(
                            search = search,
                            pick = searchPick,
                            onLift = {
                                ui.barCard = null
                                ui.searchLifted = true
                            },
                        )
                    },
                )
            }
            BackHandler(enabled = ui.barCard != null || ui.holdMenu) {
                ui.barCard = null
                ui.holdMenu = false
            }
        }

        HeaderMenuLayer(ui, state, vm)

        if (ui.searchLifted) {
            FloatSearch(search, searchPick, onClose = { ui.searchLifted = false })
        }

        ui.card?.let { req ->
            key(req.nonce) {
                // Its list; a new task's is where quick add puts it: the list on screen, else the Inbox.
                val cardList = req.task?.let { it.listId ?: state.spaceId }
                    ?: if (route == Route.Inbox || route is Route.List) state.spaceId else state.inboxId
                val card = rememberCard(vm, req.task?.id)
                val body = card?.body
                // The When picker over the card, and the page it opened on.
                var whenPage by remember { mutableStateOf<WhenPage?>(null) }
                // The chips' sheets (the web's tag and assignee chips open them): this task's, the
                // core's batch `tag` and `assign` with its id; Assign only where the list allows it.
                var cardTags by remember(req.task?.id) { mutableStateOf(false) }
                var cardAssign by remember(req.task?.id) { mutableStateOf(false) }
                val cardPeopleKey = remember(cardList) { cardList?.let(AssigneesModel::key) }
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
                    )
                }
                TaskCardOverlay(
                    req = req,
                    listName = state.browse?.name(cardList) ?: "Inbox",
                    inInbox = cardList == null || cardList == state.inboxId || cardList == state.session?.userId,
                    rowRect = { id -> ui.rowBounds[id] },
                    onSave = { title -> vm.addTask(title, req.section, req.at) },
                    onRename = { task, title -> vm.setTitle(task.id, title, task.listId) },
                    body = body,
                    notesCore = notesCore,
                    links = links,
                    facts = card?.facts ?: req.task?.let(CardFacts::of) ?: CardFacts(),
                    // The card has closed (its title kept): a task its notes link to opens in the card itself, from the core's task screen (with its list), else as its route.
                    onOpenTask = { id ->
                        val linked = card?.linked?.firstOrNull { it.id == id }
                        if (linked != null) openTask(TaskRow(linked.id, linked.title, linked.done, linked.listId)) else vm.nav.go(Route.Card(id))
                    },
                    onBody = { task, md -> vm.setBody(task.id, md, task.listId) },
                    onDone = { flashId ->
                        ui.card = null
                        ui.cardTaskId = null
                        if (flashId != null) ui.flash = flashId to System.nanoTime()
                    },
                    onCheckOff = { id ->
                        scope.launch {
                            delay(EnsydoTokens.duration.ride.toLong())
                            ui.checkOff = id
                        }
                    },
                    onUncheck = { id -> vm.setDone(id, false) },
                    dates = card?.dates,
                    onWhen = { whenPage = it },
                    // An existing task's place opens Move to (a new one goes where quick add puts it).
                    placeMenu = req.task?.let { task ->
                        state.browse?.let { lists ->
                            { expanded, dismiss, moved ->
                                MoveToMenu(expanded, lists, cardList, dismiss) { listId, section ->
                                    // In its own list only the section changes (or goes): the card stays.
                                    if (listId == cardList) {
                                        vm.moveTask(task.id, listId, section)
                                        dismiss()
                                    } else {
                                        moved { vm.moveTask(task.id, listId, section) }
                                    }
                                }
                            }
                        }
                    },
                    onPin = { task, _ -> vm.togglePin(task.id) },
                    onDelete = { task -> vm.trash(task.id) },
                    onPriority = { task, p -> BatchEvents.priority(vm.screens, listOf(task.id), p) },
                    onConvert = { task, note -> BatchEvents.convert(vm.screens, listOf(task.id), note) },
                    subtasks = card?.subtasks.orEmpty(),
                    subtaskProgress = card?.subtaskProgress,
                    onSubtaskCheck = { sub, done -> vm.setDone(sub.id, done) },
                    checklist = card?.checklist ?: CardChecklist(),
                    onChecklist = { task, tap -> vm.checklist(task.id, tap) },
                    // @feature:attachments.add
                    attachButton = req.task?.let { task ->
                        { CardAttachButton({ uris -> vm.attachments.attach(task.id, uris, System.currentTimeMillis()) }) }
                    },
                    attachments = req.task?.let { task ->
                        { m ->
                            val uploads by vm.files.uploads.collectAsState()
                            val errors = rememberAttachErrors(vm.files.ended, task.id)
                            // @feature:attachments.viewer
                            val opening by vm.viewer.opening.collectAsState()
                            val openingIds = remember(opening) { opening.values.mapTo(HashSet()) { it.id } }
                            CardAttachments(
                                card?.attachments.orEmpty(),
                                FilesHub.of(uploads, task.id),
                                onOpen = { a -> vm.viewer.open(task.id, a) },
                                onRemove = null,
                                modifier = m,
                                errors = errors,
                                opening = openingIds,
                            )
                        }
                    },
                    comments = req.task?.let { task ->
                        { modifier ->
                            val drafts by vm.commentDrafts.collectAsState()
                            val actions = remember(task.id) {
                                CommentActions(
                                    onDraft = { vm.keepCommentDraft(task.id, it) },
                                    onSend = { vm.addComment(task.id, it) },
                                    onEdit = vm::editComment,
                                    onDelete = vm::deleteComment,
                                    onRead = { vm.markCommentsRead(task.id, it) },
                                )
                            }
                            CardCommentsSection(task.id, card?.comments ?: CardComments(), drafts[task.id].orEmpty(), actions, notesCore, modifier)
                        }
                    },
                    // Its own card, in this one's place.
                    onOpenSubtask = { sub ->
                        ui.cardTaskId = null
                        ui.card = CardRequest(sub, CardOrigin.None)
                    },
                    onWontDo = { task, series -> vm.wontDo(task.id, series) },
                    onTags = { cardTags = true },
                    onAssignee = if (cardPeople?.takeIf { it.list == cardList }?.canAssign == true) ({ cardAssign = true }) else null,
                )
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
                    model = card?.dates,
                    visible = whenPage != null,
                    first = whenPage ?: WhenPage.Main,
                    onEdit = { edit -> req.task?.id?.let { vm.editWhen(it, edit) } },
                    onDismiss = { whenPage = null },
                    read = vm::readWhen,
                    other = vm::reminderOther,
                )
            }
        }

        // New list (from Browse) and Edit list (the list's ⋮).
        val editing = ui.listShown.takeIf { ui.sheet == SheetKind.EditList }
        EnsydoSheet(visible = ui.sheet == SheetKind.NewList || editing != null, onDismiss = { ui.sheet = null }) {
            val place = editing?.let { state.browse?.place(it.id) }
            ListEditBody(
                name = editing?.name,
                color = if (editing != null) place?.color else state.browse?.freshColor,
                icon = place?.iconStored,
            ) { name, board, color, icon ->
                ui.sheet = null
                if (editing != null) {
                    vm.editList(editing.id, name, color, icon)
                } else {
                    // Left as it started: the core's fresh colour now (Browse may have come after the sheet opened).
                    vm.createList(name, board, if (color != null) color.value else state.browse?.freshColor, icon?.value)
                }
            }
        }

        // The last bulk action's toast with its Undo, above the bar.
        val undoToast by vm.undoToast.collectAsState()
        if (ready) UndoHost(undoToast, barBottom + Bar.height + 8.dp, onUndo = vm::undo, onGone = vm::undoGone)
        // @feature:account.forgot-password
        // What a password reset ended besides the sessions, once signed in.
        if (ready) RevokedHost(state.revoked, barBottom + Bar.height + 8.dp, onGone = vm::revokedSeen)

        RoutineEditorSheet(vm.routineEditor)

        // An opened attachment: full screen over the card, or handed to another app.
        // @feature:attachments.viewer
        AttachmentViewerHost(vm.viewer, onNoApp = vm.files::noApp)
        // A card that closes (or gives way to another) leaves its opens: they're cancelled, never shown over another task.
        val cardItem = ui.card?.task?.id
        LaunchedEffect(cardItem) { vm.viewer.cardIs(cardItem) }

        // The account menu (Browse's head opens it).
        // @feature:account.menu
        val session = state.session
        EnsydoSheet(visible = ui.sheet == SheetKind.Account && session != null && ready, onDismiss = { ui.sheet = null }) {
            if (session != null) {
                val context = LocalContext.current
                // The theme is this device's, as Settings › Appearance keeps it: one store for both.
                val appearance = remember(context) { AppearanceStore.of(context) }
                val theme = appearance.state.collectAsState().value?.theme ?: ThemeChoice.SYSTEM
                val view = remember(session, state.syncStatus, state.syncError, theme) {
                    AccountView.of(session.email, session.server, state.syncStatus, state.syncError, theme)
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
                            vm.logout()
                        },
                    )
                }
                AccountSheetBody(view, actions)
            }
        }
        // @feature:account.sign-up-invite-only
        // An invitation the app was opened with opens its sign-up.
        LaunchedEffect(state.join?.token) { if (state.join != null) ui.sheet = SheetKind.SignIn }
        if (state.joinSignedIn) JoinSignedInDialog(onDone = vm::joinSignedInSeen)
        // @feature:account.forgot-password
        // A reset link the app was opened with opens its steps.
        LaunchedEffect(state.reset?.token) { if (state.reset != null) ui.sheet = SheetKind.SignIn }
        if (state.resetSignedIn) JoinSignedInDialog(onDone = vm::resetSignedInSeen, text = R.string.reset_signed_in, tag = "reset-signed-in")
        // @feature:account.logout
        state.logoutUnsynced?.let { n -> LogoutDialog(n, onLogout = { vm.logout(force = true) }, onCancel = vm::keepLoggedIn) }

        EnsydoSheet(
            visible = ui.sheet == SheetKind.SignIn,
            onDismiss = {
                // Closed without signing in: nothing for the password manager to save.
                autofill?.cancel()
                ui.sheet = null
                // A forgot form or a reset put aside: the sheet signs in when it opens again.
                vm.leaveForgot()
            },
        ) {
            val password = remember { mutableStateOf("") }
            when {
                // @feature:account.sign-up-invite-only
                state.join?.expired == true -> JoinExpiredBody(
                    onStart = {
                        vm.dropJoin(signIn = false)
                        ui.sheet = null
                    },
                    onLogin = { vm.dropJoin(signIn = true) },
                )
                // @feature:account.forgot-password
                state.reset != null -> ResetBody(
                    state,
                    remember(vm) { ResetActions(onKey = vm::resetWithKey, onSave = vm::resetSave, onStep = vm::resetStep, onRetry = vm::checkResetAgain) },
                )
                state.forgot?.sentTo != null -> ForgotSentBody(state, onAgain = vm::forgotAgain, onBack = vm::leaveForgot)
                state.forgot != null -> ForgotBody(state, onSend = vm::sendForgot, onBack = vm::leaveForgot)
                state.twoStep -> TwoStepBody(state, onSubmit = vm::signInCode, onBack = vm::cancelTwoStep)
                // @feature:account.sign-up
                state.signUpCodeTo != null ->
                    SignUpCodeBody(state, onSubmit = vm::signUpWithCode, onResend = vm::resendSignUpCode, onBack = vm::signUpBack)
                else -> SignInBody(
                    state,
                    onSubmit = { server, email, password -> vm.signIn(server, email, password) },
                    onSignUp = vm::signUp,
                    onMode = { signUp, server -> if (signUp) vm.startSignUp(server) else vm.toSignIn() },
                    onForgot = vm::forgot,
                    passwordState = password,
                )
            }
        }
        // @feature:account.sign-up
        // Only "I saved it" closes it: a back press or a swipe would lose the one copy of the key.
        EnsydoSheet(visible = state.recoveryKey != null, onDismiss = {}, dismissible = false) {
            state.recoveryKey?.let { RecoveryKeyBody(it, onDone = vm::recoveryKeyDone) }
        }
    }
}

/** The website, its guide and download page, and the code (the web's `site-links.ts`, `forge.ts` `REPO`). */
private const val SITE = "https://ensydo.com/"
private const val SITE_GUIDE = "${SITE}guide/"
private const val SITE_DOWNLOADS = "${SITE}download/"
private const val SOURCE = "https://github.com/Ensydo/Ensydo"

/**
 * Follows a link of Settings › About or Help: a page in the browser, the app's Play listing (in
 * the Play Store app, else the browser: the Capacitor app's `Installer.storePage`), or the
 * licenses' page.
 */
private fun followLink(context: android.content.Context, link: SettingsLink, nav: com.ensydo.nativeapp.nav.Nav) {
    when (link) {
        SettingsLink.Website -> openInBrowser(context, SITE)
        SettingsLink.Guide -> openInBrowser(context, SITE_GUIDE)
        SettingsLink.Source -> openInBrowser(context, SOURCE)
        SettingsLink.Apps -> openInBrowser(context, SITE_DOWNLOADS)
        SettingsLink.Licenses -> nav.go(Route.Licenses)
        SettingsLink.Rate -> {
            val pkg = context.packageName
            val store = android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("market://details?id=$pkg"))
                .setPackage("com.android.vending")
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(store)
            } catch (_: android.content.ActivityNotFoundException) {
                openInBrowser(context, "https://play.google.com/store/apps/details?id=$pkg")
            }
        }
    }
}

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
 * until the core has them.
 */
@Composable
private fun rememberCard(vm: AppViewModel, taskId: String?): CardModel? {
    if (taskId == null) return null
    val store = remember(taskId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val card = viewModel(owner) { CardViewModel(vm.screens, Route.Card(taskId)) }
    val s by card.state.collectAsState()
    return (s as? ScreenState.Ready)?.model
}

/**
 * The view model of list [listId]'s page, in a store of its own that's cleared when the list
 * changes (another account's Inbox) or the page leaves, so its watch never outlives it.
 */
@Composable
private fun rememberListViewModel(vm: AppViewModel, listId: String): ListViewModel {
    val context = LocalContext.current
    val store = remember { PrefsListStore(context) }
    val owner = remember(listId) {
        val s = ViewModelStore()
        object : ViewModelStoreOwner { override val viewModelStore = s }
    }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    return viewModel(owner) { ListViewModel(vm.screens, listId, store) }
}

/**
 * The screen for [route] (apps/android/native/AGENTS.md, "How to build a screen"): each branch
 * draws one route, its view model made with `viewModel { … }`, which [WithRouteOwner] scopes to
 * the route's place on the back stack. A screen's worker replaces its [StubScreen] here.
 */
@Composable
private fun Destination(
    route: Route,
    vm: AppViewModel,
    synced: SettingsViewModel,
    state: UiState,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onSignIn: () -> Unit,
) {
    when (route) {
        Route.Inbox, is Route.List -> {
            // The list's id: the route's, or the Inbox's once the core's Browse named it.
            val listId = if (route is Route.List) route.id else state.inboxId
            val head = if (route is Route.List) pageHead(state, Place.Inbox) else PageHead("Inbox", LucidePaths.Inbox, LocalColors.current.info)
            if (state.phase != Phase.Ready) {
                ListScreen(
                    state = state,
                    ui = ui,
                    place = Place.Inbox,
                    listState = listState,
                    onSignIn = onSignIn,
                )
            } else if (listId == null) {
                // The Inbox isn't named yet: the page's frame until it is.
                Page(head, ui, listState, Modifier.testTag(route.tag)) {}
            } else {
                // The page's list is the open one, so adding, the card and ticking follow it.
                LaunchedEffect(listId, state.spaceId) { if (state.spaceId != listId) vm.open(listId) }
                val listVm = rememberListViewModel(vm, listId)
                ListPageScreen(
                    vm = listVm,
                    ui = ui,
                    head = head,
                    tag = route.tag,
                    listState = listState,
                    onOpenTask = onOpenTask,
                    onCheck = { t, done -> vm.setDone(t.id, done) },
                    onPainted = vm::pagePainted,
                    onDrop = { id, slot -> vm.dropTask(id, listId, slot) },
                    onDescribe = { md -> vm.setListDescription(listId, md) },
                    notesCore = remember(state.session?.server) { UniffiNotesCore(state.session?.server.orEmpty()) },
                    // @feature:habits.in-list
                    routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
                    local = state.session == null,
                )
            }
        }
        Route.Today -> TodayScreen(
            // The routines' fold is kept with the lists' folded sections.
            vm = LocalContext.current.let { context -> viewModel { TodayViewModel(vm.screens, PrefsListStore(context)) } },
            // @feature:habits.today-strip
            routines = viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) },
            local = state.session == null,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = { t, done -> vm.setDone(t.id, done) },
        )
        // `local`: the profile has no account (no session): the core refuses a Share, and the page
        // says the change wasn't saved.
        Route.Routines -> RoutinesScreen(viewModel { RoutinesViewModel(vm.screens) }, viewModel { RoutineLayerViewModel(vm.screens, vm.shareAsks) }, ui, local = state.session == null)
        Route.Calendar -> CalendarScreen(viewModel { CalendarViewModel(vm.screens) }, onAdd = { ui.newTaskAt(it) }, onOpen = onOpenTask)
        Route.Upcoming -> UpcomingScreen(
            vm = viewModel { UpcomingViewModel(vm.screens) },
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = { t, done -> vm.setDone(t.id, done) },
        )
        is Route.Tag -> ViewPageScreen(
            vm = viewModel { ViewPageViewModel(vm.screens, requireNotNull(route.coreKey)) },
            head = tagHead(route.name),
            empty = tagEmpty(route.name),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = { t, done -> vm.setDone(t.id, done) },
        )
        // @feature:views.anytime
        // @feature:views.someday
        is Route.View -> ViewPageScreen(
            vm = viewModel { ViewPageViewModel(vm.screens, route.coreKey) },
            head = viewHead(route.kind),
            empty = viewEmpty(route.kind),
            tag = route.tag,
            ui = ui,
            onOpenTask = onOpenTask,
            onCheck = { t, done -> vm.setDone(t.id, done) },
        )
        is Route.Bin -> BinScreen(
            vm = viewModel { BinViewModel(vm.screens, route) },
            route = route,
            ui = ui,
            onOpenList = { id ->
                if (state.spaceId != id) vm.open(id)
                vm.nav.go(Route.List(id))
            },
            onRestore = { id -> vm.restoreList(route, id) },
            onRestoreTask = { id -> vm.restoreTask(id) },
        )
        // @feature:areas.page
        is Route.Area -> AreaScreen(
            vm = viewModel { AreaViewModel(vm.screens, route.id) },
            ui = ui,
            // The list goes on top of the area, so back returns to it.
            onOpenList = { id ->
                if (state.spaceId != id) vm.open(id)
                vm.nav.push(Route.List(id))
            },
            onOpenTask = onOpenTask,
            onCheck = { t, done -> vm.setDone(t.id, done) },
            // Gone while open: the Inbox shows, as after a list's Delete.
            onMissing = {
                state.inboxId?.let { if (state.spaceId != it) vm.open(it) }
                vm.nav.go(Route.Inbox)
            },
        )
        // @feature:settings.sections-nav
        Route.Settings -> {
            val context = LocalContext.current
            val look by AppearanceStore.of(context).state.collectAsState()
            val settings by synced.state.collectAsState()
            val language = LanguageStore.of(context)
            LaunchedEffect(language) { language?.load() }
            val spoken = language?.state?.collectAsState()?.value
            SettingsHome(vm.screens, (settings as? ScreenState.Ready)?.model, ui, sectionValues(look, spoken)) { id -> vm.nav.go(Route.SettingsPage(id)) }
        }
        is Route.SettingsPage -> {
            // One visit to a Settings page: the Account section (Privacy & security) asks the core
            // once (accountSettingsShown).
            DisposableEffect(Unit) { onDispose { vm.accountSettingsLeft() } }
            val context = LocalContext.current
            val app = context.applicationContext as Application
            SettingsScreen(
                route.id,
                AppearanceStore.of(context),
                synced,
                ui,
                LanguageStore.of(context),
                viewModel { NotifyDevice(app) },
                onBack = { vm.nav.back() },
                onLink = { followLink(context, it, vm.nav) },
                // As the web's deleteLocal: the core syncs first; changes still unsent ask again (LogoutDialog).
                // @feature:settings.local-delete
                onDeleteLocal = { vm.logout() },
                // @feature:account.change-password
                // @feature:account.email-confirm
                // @feature:account.logout-others
                // @feature:account.privacy-note
                account = state.session?.let { session ->
                    {
                        AccountSettingsSection(
                            state.accountSettings,
                            session.email,
                            vm::accountSettingsShown,
                            vm::accountFormOpened,
                            vm::sendEmailCode,
                            vm::confirmEmail,
                            vm::changePassword,
                            // @feature:account.logout-others
                            onLogOutDevice = vm::logOutDevice,
                            onLogOutOthers = vm::logOutOtherDevices,
                            onPrivacyOpened = vm::privacyOpened,
                        )
                    }
                },
            )
        }
        // @feature:settings.licenses
        Route.Licenses -> LicensesScreen(onBack = { vm.nav.back() })
        is Route.Card -> CardScreen(viewModel { CardViewModel(vm.screens, route) }, onBack = { vm.nav.back() })
    }
}

/** The ⋮ card: pops from the header's right edge ([HeaderCard]). */
@Composable
private fun HeaderMenuLayer(ui: Chrome, state: UiState, vm: AppViewModel) {
    val c = LocalColors.current
    HeaderCard(open = ui.headerMenu == HeaderMenu.More, onDismiss = { ui.headerMenu = null }) {
        ui.listDescribed?.let { described ->
            MenuRow(
                LucidePaths.NotebookText,
                stringResource(if (described) R.string.list_notes_edit else R.string.list_notes_add),
                tag = "list-notes",
            ) {
                ui.headerMenu = null
                ui.describe = System.nanoTime()
            }
        }
        // A copy right below it, the Inbox's too (not of an archived list, as on the web).
        // @feature:lists.duplicate
        val copied = ui.listShown?.takeIf { !it.archived && state.spaceId == it.id }
        if (copied != null) {
            val original = when {
                copied.inbox -> stringResource(R.string.list_inbox)
                else -> copied.name.ifEmpty { stringResource(R.string.untitled) }
            }
            val copyName = stringResource(R.string.list_copy_name, original)
            MenuRow(LucidePaths.Copy, stringResource(R.string.duplicate), tag = "list-duplicate") {
                ui.headerMenu = null
                vm.duplicateList(copied.id, copyName)
            }
        }
        // The list's own entries (the web's list ⋯ menu), on a list but the Inbox.
        // @feature:lists.menu
        val list = ui.listShown?.takeIf { !it.inbox && state.spaceId == it.id }
        if (list != null) {
            MenuRow(LucidePaths.Pencil, stringResource(R.string.list_edit), tag = "list-menu-edit") {
                ui.headerMenu = null
                ui.sheet = SheetKind.EditList
            }
            MenuRow(
                LucidePaths.Archive,
                stringResource(if (list.archived) R.string.unarchive_list else R.string.archive_list),
                tag = "list-menu-archive",
            ) {
                ui.headerMenu = null
                vm.archiveList(list.id, !list.archived)
            }
            MenuRow(LucidePaths.Trash2, stringResource(R.string.action_delete), tag = "list-menu-delete", ink = c.destructive) {
                ui.headerMenu = null
                vm.trashList(list.id)
            }
        }
        MenuRow(
            LucidePaths.RefreshCw,
            "Sync now",
            tag = "sync-now",
            sub = if (state.syncStatus == "error") "Couldn't sync" else null,
            subTag = "sync-status",
        ) { vm.sync() }
    }
}

@Composable
internal fun MenuRow(
    icon: List<String>,
    label: String,
    tag: String,
    sub: String? = null,
    subTag: String? = null,
    ink: Color? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(if (sub != null) 56.dp else 44.dp).testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, ink ?: c.foreground, 18.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Txt(label, Type.row, ink ?: c.foreground)
                if (sub != null) {
                    Txt(sub, Type.xs, c.mutedForeground, if (subTag != null) Modifier.testTag(subTag) else Modifier)
                }
            }
        }
    }
}

@Composable
internal fun SheetTitle(text: String) {
    Txt(
        text,
        Type.sheetTitle,
        LocalColors.current.foreground,
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 2.dp, bottom = 8.dp),
        align = TextAlign.Center,
    )
}

@Composable
internal fun SheetField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    tag: String,
    /** What it holds, for the system's autofill (a password manager): it fills and saves it. */
    kind: ContentType? = null,
    keyboard: KeyboardType = KeyboardType.Text,
    ime: ImeAction = ImeAction.Next,
    secret: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    Column(modifier.padding(horizontal = 16.dp, vertical = 5.dp)) {
        Txt(label, Type.label, c.mutedForeground, Modifier.padding(start = 4.dp, bottom = 4.dp))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = Type.input.copy(color = c.foreground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(keyboardType = keyboard, imeAction = ime),
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            modifier = Modifier
                .fillMaxWidth()
                .testTag(tag)
                .semantics { if (kind != null) contentType = kind }
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                .padding(horizontal = 12.dp, vertical = 11.dp),
        )
    }
}

@Composable
internal fun PrimaryButton(text: String, tag: String, enabled: Boolean = true, destructive: Boolean = false, onClick: () -> Unit) {
    val c = LocalColors.current
    val fill = if (destructive) c.destructive else c.primary
    PressBox(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .fillMaxWidth()
            .height(48.dp)
            .testTag(tag)
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = fill,
        pressed = Ok.mix(Color.Black, fill, 0.12f),
    ) {
        Txt(text, Type.rowSemibold, c.onPrimary)
    }
}

/** What a sign-in's failure code means, in words (the code stays for anything unexpected). */
internal fun signInMessage(code: String): String = when (code) {
    "invalid_credentials", "wrong_password" -> "The email or password is wrong."
    "wrong_code" -> "That code isn't right. Try again."
    "expired" -> "This sign-in expired. Sign in again."
    "too_many_attempts" -> "Too many tries. Sign in again."
    "unreachable" -> "Can't reach the server. Check its address and your connection."
    "locked" -> "This device was signed out. Sign in again."
    else -> "Couldn't sign in ($code)."
}

@Composable
internal fun SignInError(code: String?, signUp: Boolean = false) {
    code ?: return
    Txt(signUpMessage(code, signUp) ?: signInMessage(code), Type.xs, LocalColors.current.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("signin-error"), maxLines = 2)
}

/** The second step: the code from the authenticator app, or a backup code. */
@Composable
internal fun ColumnScope.TwoStepBody(state: UiState, onSubmit: (String) -> Unit, onBack: () -> Unit) {
    var code by remember { mutableStateOf("") }
    SheetTitle("Two-step sign-in")
    Txt(
        "Enter the code from your authenticator app, or a backup code.",
        Type.body,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        maxLines = 3,
    )
    // Not autofilled: the authenticator's code, not an SMS one (the web's autocomplete="off").
    SheetField("Code", code, { code = it.trim() }, "signin-code", keyboard = KeyboardType.Ascii, ime = ImeAction.Done)
    SignInError(state.signInError)
    PrimaryButton(
        if (state.signingIn) "Signing in…" else "Continue",
        "signin-code-submit",
        enabled = !state.signingIn && code.isNotBlank(),
    ) { onSubmit(code) }
    Txt(
        "Back",
        Type.row,
        LocalColors.current.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = onBack).testTag("signin-code-back"),
    )
    Spacer(Modifier.height(8.dp))
}

/** The sign-in's email: the login's username, which is an email address (the web's LoginScreen: autocomplete="username"). */
internal val EmailKind = ContentType.Username + ContentType.EmailAddress

@Composable
internal fun ColumnScope.SignInBody(
    state: UiState,
    onSignUp: (String, String, String) -> Unit = { _, _, _ -> },
    /** To "Create account" (true, with the server to ask) or back to signing in. */
    onMode: (Boolean, String) -> Unit = { _, _ -> },
    /** "Forgot password?", with the server to ask and the address typed. */
    onForgot: (String, String) -> Unit = { _, _ -> },
    /** The typed password, held by the sheet so the code step's Back finds it again (never saved state). */
    passwordState: MutableState<String> = remember { mutableStateOf("") },
    onSubmit: (String, String, String) -> Unit,
) {
    var server by rememberSaveable { mutableStateOf("https://app.ensydo.com") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by passwordState
    val up = state.signingUp
    // @feature:account.sign-up-invite-only
    // An invitation names the server, and the address it went to.
    val join = state.join
    LaunchedEffect(join?.server) { join?.server?.let { server = it } }
    LaunchedEffect(join?.email) { join?.email?.takeIf { it.isNotEmpty() && email.isEmpty() }?.let { email = it } }
    val joining = up && join != null
    if (up && join != null) {
        JoinHeader(join)
    } else {
        SheetTitle(if (up) stringResource(R.string.login_title_signup) else "Sign in")
        SheetField("Server", server, { server = it.trim() }, "signin-server", keyboard = KeyboardType.Uri)
    }
    SheetField("Email", email, { email = it.trim() }, "signin-email", EmailKind, KeyboardType.Email)
    SheetField(
        "Password",
        password,
        { password = it },
        "signin-password",
        if (up) ContentType.NewPassword else ContentType.Password,
        KeyboardType.Password,
        ImeAction.Done,
        secret = true,
    )
    if (!up) {
        // @feature:account.forgot-password
        // Always there: with mail the reset link, without it who can reset it (the web's LoginScreen).
        if (state.forgotAdmin) {
            Txt(
                stringResource(R.string.login_forgot_admin),
                Type.xs,
                LocalColors.current.mutedForeground,
                Modifier.padding(horizontal = 20.dp, vertical = 2.dp).testTag("forgot-admin"),
                maxLines = 3,
            )
        }
        Txt(
            stringResource(R.string.login_forgot),
            Type.row,
            LocalColors.current.mutedForeground,
            Modifier.align(Alignment.End).padding(horizontal = 20.dp, vertical = 4.dp).tap(enabled = !state.signingIn) { onForgot(server, email) }.testTag("login-forgot"),
        )
    }
    if (up) {
        Txt(
            stringResource(R.string.login_password_hint),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.padding(horizontal = 20.dp, vertical = 2.dp).testTag("signup-password-hint"),
            maxLines = 3,
        )
    }
    SignInError(state.signInError, signUp = up)
    val ready = !state.signingIn && server.isNotBlank() && email.isNotBlank() && password.isNotEmpty()
    // @feature:account.privacy-note
    // The privacy note, from under Create account or the sign-in's Privacy link.
    var privacy by rememberSaveable { mutableStateOf(false) }
    // No server asked yet: the note stays general.
    PrivacySheet(privacy, info = null, onDismiss = { privacy = false })
    if (up) {
        PrimaryButton(stringResource(R.string.login_create_account), "signup-submit", enabled = ready) {
            onSignUp(server, email, password)
        }
        // @feature:account.privacy-note
        EncryptedNote(onPrivacy = { privacy = true })
    } else {
        PrimaryButton(if (state.signingIn) "Signing in…" else "Sign in", "signin-submit", enabled = ready) {
            onSubmit(server, email, password)
        }
    }
    // @feature:account.sign-up
    Txt(
        stringResource(if (joining) R.string.join_have_account else if (up) R.string.login_to_login else R.string.login_to_signup),
        Type.row,
        LocalColors.current.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = { onMode(!up, server) }).testTag("signin-mode"),
    )
    // @feature:account.privacy-note
    if (!up) {
        Txt(
            stringResource(R.string.privacy),
            Type.xs,
            LocalColors.current.mutedForeground,
            Modifier.align(Alignment.CenterHorizontally).tap(onClick = { privacy = true }).padding(horizontal = 8.dp, vertical = 4.dp).testTag("login-privacy"),
        )
    }
    Spacer(Modifier.height(8.dp))
}
