package com.ensydo.nativeapp.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalAutofillManager
import androidx.compose.ui.semantics.contentType
import androidx.compose.foundation.text.KeyboardActions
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
import androidx.compose.runtime.rememberUpdatedState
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
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.ExportAsk
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.nav.WithRouteOwner
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.arrange.ArrangeSheet
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.ui.account.EncryptedNote
import com.ensydo.nativeapp.ui.account.PrivacySheet
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.CardViewModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.dates.WhenSheet
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.screens.list.ListModel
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
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineEditorSheet
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.lucide.Archive
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.FileDown
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.NotebookText
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Trash2
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.area.areaRoutes
import com.ensydo.nativeapp.screens.bins.binRoutes
import com.ensydo.nativeapp.screens.calendar.calendarRoutes
import com.ensydo.nativeapp.screens.card.cardRoutes
import com.ensydo.nativeapp.screens.list.listRoutes
import com.ensydo.nativeapp.screens.reminders.remindersRoutes
import com.ensydo.nativeapp.screens.routines.routinesRoutes
import com.ensydo.nativeapp.screens.settings.settingsRoutes
import com.ensydo.nativeapp.screens.tags.tagRoutes
import com.ensydo.nativeapp.screens.today.todayRoutes
import com.ensydo.nativeapp.screens.upcoming.upcomingRoutes
import com.ensydo.nativeapp.screens.view.viewRoutes


/** What the screens that have no data in the native app yet say. */
const val NOT_YET = "Not in the native app yet"

/** The destinations of the nav bar. Only the Inbox has data so far; the others show [NOT_YET]. */
enum class Place { Inbox, Today, Upcoming, Routines }

/** A card from the page header: ⋮ ([More]), a list's View options ([View]). */
enum class HeaderMenu { More, View }

enum class SheetKind { SignIn, NewList, EditList, NewArea, EditArea, Account, Arrange }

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

    /** The area Edit area's sheet is for (its ⋯ in Browse), as Browse has it. */
    var areaEditing by mutableStateOf<BrowseArea?>(null)
    /** A board's column in view, its section (`""`: none): the +'s new task goes at its end (the web's phone board). Null: no such column. */
    var boardSection: String? = null
    /** A routine whose details the Routines page opens as it shows (a reminder's row was tapped); it clears it. */
    var openRoutine by mutableStateOf<String?>(null)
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

    /** The list page's sections, for Browse slid left; null: no list's sections on screen. */
    var barSections by mutableStateOf<BarSections?>(null)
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
    // A task dragged onto Browse's button: after a moment Browse opens, and its lists take the drop.
    // @feature:tasks.move
    ui.listDrop.inbox = { state.inboxId ?: state.session?.userId }
    ui.listDrop.current = { state.spaceId }
    ui.listDrop.onOpen = { ui.barCard = BarCard.Browse }
    ui.listDrop.onClose = { ui.barCard = null }
    ui.listDrop.onMove = { task, list -> vm.moveTask(task, list, null) }
    ui.listDrop.onToday = { task -> vm.dropToday(task) }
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

    /** A row tapped, or swiped to Menu ([more]: the card opens with ⋯ shown, the row's menu here). */
    fun openTask(task: TaskRow, more: Boolean = false) {
        // While tasks are selected, a tap picks (or lets go of) the row, as the web's touch tap.
        if (!more && selection.active) {
            selection.toggle(task.id)
            return
        }
        ui.barCard = null
        val rect = ui.rowBounds[task.id]
        // A row on screen (list page or Today) has bounds; rows leaving the screen remove theirs.
        val onScreen = rect != null && rect.top > 0f
        ui.cardTaskId = if (onScreen) task.id else null
        ui.card = CardRequest(task, if (onScreen) CardOrigin.Row(rect) else CardOrigin.None, more = more)
    }
    val rowWrites = remember(vm) {
        RowWrites(trash = vm::trash, startIn = vm::startIn, pickDate = { rowWhen = it }, menu = { openTask(it, more = true) })
    }

    // Search: the bar's card and the lifted field share one search (what's typed carries over).
    val appContext = LocalContext.current.applicationContext
    // The bar's four places, as this device stores them, and the core's model of them.
    // @feature:views.phone-bar
    val barPlaces: BarViewModel = viewModel { BarViewModel(vm.screens, BarSlotsStore.prefs(appContext)) }
    val bar = barPlaces.state.collectAsState().value ?: BarModel.START
    // The place shown goes first among the recent ones (Search slid left offers them).
    // (Only a place the bar can open: a gone list isn't kept.)
    val recentPlace = recentPlace(stack.first(), state.inboxId)?.takeIf { id -> bar.choices.any { it.choice?.isPlace(id) == true } }
    LaunchedEffect(recentPlace) { barPlaces.shown(recentPlace) }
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

        // One per list: another list opens at its top.
        val listState = remember(place, state.spaceId) { LazyListState() }
        WithRouteOwner(stack, route) {
            CompositionLocalProvider(LocalRowSelection provides rowSelection, LocalListDrop provides ui.listDrop, LocalRowWrites provides rowWrites) {
                Destination(
                    route = route,
                    vm = vm,
                    synced = synced,
                    barPlaces = barPlaces,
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
        val bulkList = bulk?.listId?.takeIf { ready && !route.fullScreen }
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
        if (ready && !route.fullScreen && bulk != null) {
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
        } else if (ready && !route.fullScreen) {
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
                    // A strip's place (a place slid right, Search slid left) opens as a place does.
                    peek = bar.peek,
                    recent = bar.recent,
                    onStrip = { choice -> if (!(choice.value == "today" && stack.first() == Route.Today)) openSlot(choice) },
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
                            reminders = stack.first() == Route.Reminders,
                            onOpenReminders = {
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(Route.Reminders)
                            },
                            areas = areaMenus,
                            onOpenList = { id -> openList(id) },
                            view = stack.first() as? Route.View,
                            onOpenPlace = ::openPlace,
                            onOpenView = { v ->
                                ui.barCard = null
                                ui.headerMenu = null
                                vm.nav.go(v)
                            },
                            onOpenSearch = {
                                ui.barCard = null
                                ui.searchLifted = true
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

        // The task the card shows: the core keeps it in the smart views until it closes (dZMelzwY).
        LaunchedEffect(ui.card?.task?.id) { vm.screens.cardTask(ui.card?.task?.id) }
        ui.card?.let { req ->
            key(req.nonce) {
                // Its list; a new task's is where quick add puts it: the list on screen, else the Inbox.
                val cardList = req.task?.let { it.listId ?: state.spaceId }
                    ?: if (route == Route.Inbox || route is Route.List) state.spaceId else state.inboxId
                val card = rememberCard(vm, req.task?.id)
                // A new task's picks (dates, tags, priority, assignee), the core's until ✓ adds them:
                // on the app's scope, so taps still queued when ✓ closes the card are answered first.
                val picks = remember { if (req.task == null) DraftPicks(vm.screens, cardList, vm.addedFrom(req.section, req.at), scope) else null }
                DisposableEffect(picks) { onDispose { picks?.close() } }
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
                    startMore = req.more,
                    listName = state.browse?.name(cardList) ?: "Inbox",
                    inInbox = cardList == null || cardList == state.inboxId || cardList == state.session?.userId,
                    rowRect = { id -> ui.rowBounds[id] },
                    onSave = { title -> vm.addTask(title, req.section, req.at) },
                    quickMarks = { text, kept ->
                        picks?.retitle(text, kept)
                        vm.quickMarks(text, kept)
                    },
                    onSaveNew = { title, kept, draft ->
                        if (picks == null) {
                            vm.addTask(title, req.section, req.at, kept, draft)
                        } else {
                            scope.launch { vm.addTask(title, req.section, req.at, kept, draft.copy(picks = picks.settled())) }
                        }
                    },
                    awaitAdded = { vm.addEnds.next() },
                    onRename = { task, title -> vm.setTitle(task.id, title, task.listId) },
                    body = body,
                    notesCore = notesCore,
                    links = links,
                    facts = card?.facts ?: req.task?.let(CardFacts::of) ?: picks?.card?.facts ?: CardFacts(),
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
                    dates = card?.dates ?: picks?.card?.dates,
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
                    onDraftPriority = picks?.let { it::priority },
                    onConvert = { task, note -> BatchEvents.convert(vm.screens, listOf(task.id), note) },
                    onDuplicate = { task -> BatchEvents.duplicate(vm.screens, listOf(task.id)) },
                    onUnnest = { task -> BatchEvents.unnest(vm.screens, listOf(task.id)) },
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
                    if (cardList != null) {
                        MemberPicker(
                            screens = vm.screens,
                            list = cardList,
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

        // New area (from Browse) and Edit area (an area's ⋯), the list's sheet in an area's words.
        // @feature:areas.manage
        val areaEditing = ui.areaEditing.takeIf { ui.sheet == SheetKind.EditArea }
        EnsydoSheet(visible = ui.sheet == SheetKind.NewArea || areaEditing != null, onDismiss = { ui.sheet = null }) {
            val personal = stringResource(R.string.area_default)
            ListEditBody(
                name = areaEditing?.let { it.name.orEmpty() },
                color = areaEditing?.color,
                icon = areaEditing?.iconStored,
                area = true,
            ) { name, _, color, icon ->
                ui.sheet = null
                val id = areaEditing?.id
                if (id != null) vm.editList(id, name, color, icon) else vm.createArea(name, color?.value, icon?.value, personal)
            }
        }

        ArrangeSheet(ui.sheet == SheetKind.Arrange, state.browse, vm) { ui.sheet = null }

        // An area's ⋯ (from its heading in Browse), from Browse's model: one that went closes it.
        // @feature:areas.manage
        val areaOpen = areaMenus.open?.let { id -> state.browse?.areas?.firstOrNull { it.id == id } }
        LaunchedEffect(areaMenus.open != null && areaOpen == null) { if (areaOpen == null) areaMenus.open = null }
        EnsydoSheet(visible = areaOpen != null, onDismiss = { areaMenus.open = null }) {
            if (areaOpen != null) AreaMenu(areaOpen) { areaMenus.pick(areaOpen, it) }
        }
        // @feature:areas.archive-delete
        areaMenus.ask?.let { ask -> AreaListsDialog(ask, { areaMenus.answer(it) }, { areaMenus.answer(null) }) }

        // The last bulk action's toast with its Undo, above the bar.
        val undoToast by vm.undoToast.collectAsState()
        if (ready) UndoHost(undoToast, barBottom + Bar.height + 8.dp, onUndo = vm::undo, onGone = vm::undoGone)
        // A list's Export: the system's picker asks where its file goes.
        // @feature:lists.export
        val exportAsk by vm.exportAsk.collectAsState()
        ExportSaver(exportAsk, onAsked = vm::exportAsked, onPicked = vm::saveExport)
        // @feature:account.forgot-password
        // What a password reset ended besides the sessions, once signed in.
        if (ready) RevokedHost(state.revoked, barBottom + Bar.height + 8.dp, onGone = vm::revokedSeen)

        RoutineEditorSheet(vm.routineEditor)
        rowWhen?.let { id ->
            // Its task gone (deleted, or moved under a new id) once shown: closed, not left hidden and watched.
            val dated = rememberCard(vm, id)
            var shown by remember(id) { mutableStateOf(false) }
            LaunchedEffect(dated == null) { if (dated != null) shown = true else if (shown) rowWhen = null }
            WhenSheet(
                model = dated?.dates,
                visible = true,
                first = WhenPage.Main,
                onEdit = { edit -> vm.editWhen(id, edit) },
                onDismiss = { rowWhen = null },
                read = vm::readWhen,
                other = vm::reminderOther,
            )
        }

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
                val view = remember(session, state.syncStatus, state.syncError, state.syncLimit, theme) {
                    AccountView.of(session.email, session.server, state.syncStatus, state.syncError, theme, state.syncLimit)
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

/** The website and its guide (the web's `site-links.ts`). */
internal const val SITE = "https://ensydo.com/"
internal const val SITE_GUIDE = "${SITE}guide/"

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
 * The screen for [route] (apps/android/native/AGENTS.md, "How to build a screen"): each feature
 * registers its routes' screens in its `<Feature>Routes.kt` ([RouteScope]), one line here each, in
 * alphabetical order; their view models are made with `viewModel { … }`, which [WithRouteOwner]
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
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onSignIn: () -> Unit,
) {
    // Remembered, with the state read through [current], so the screens' lambdas stay the same
    // while sync changes the state, and the screens skip as they did in a `when`.
    val current = rememberUpdatedState(state)
    remember(route, vm, synced, barPlaces, ui, listState, onOpenTask, onSignIn) {
        RouteScope(route, vm, synced, barPlaces, current, ui, listState, onOpenTask, onSignIn)
    }.apply {
        areaRoutes()
        binRoutes()
        calendarRoutes()
        cardRoutes()
        listRoutes()
        remindersRoutes()
        routinesRoutes()
        settingsRoutes()
        tagRoutes()
        todayRoutes()
        upcomingRoutes()
        viewRoutes()
    }.Screen()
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
        // Export as JSON or CSV, any list's, the Inbox's and an archived one's too (the web's Copies ▸ Export).
        // @feature:lists.export
        val exported = ui.listShown?.takeIf { state.spaceId == it.id }
        if (exported != null) {
            ExportRows { kind ->
                ui.headerMenu = null
                vm.exportList(exported.id, kind)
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
            // Move to area (the web's list ⋯ submenu), archived lists too: the core's choices, the
            // areas a move needs no question for.
            // @feature:areas.move-list
            if (list.moveTargets.isNotEmpty()) {
                var moving by remember { mutableStateOf(false) }
                Box {
                    MenuRow(LucidePaths.FolderInput, stringResource(R.string.area_move_to), tag = "list-menu-area") { moving = true }
                    MoveToAreaMenu(moving, list.moveTargets, onDismiss = { moving = false }) { area ->
                        moving = false
                        ui.headerMenu = null
                        vm.moveToArea(list.id, area)
                    }
                }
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
            stringResource(R.string.sync_now),
            tag = "sync-now",
            sub = if (state.syncStatus == "error") stringResource(R.string.account_error_head) else null,
            subTag = "sync-status",
        ) { vm.sync() }
    }
}

/** The ⋮ card's Export as JSON and as CSV (the web's `list-export-json`, `list-export-csv`): [onExport] gets `json` or `csv`. */
// @feature:lists.export
@Composable
internal fun ExportRows(onExport: (kind: String) -> Unit) {
    MenuRow(LucidePaths.FileDown, stringResource(R.string.export_json_as), tag = "list-export-json") { onExport("json") }
    MenuRow(LucidePaths.FileDown, stringResource(R.string.export_csv_as), tag = "list-export-csv") { onExport("csv") }
}

/**
 * Opens the system's Save picker for a list's export ([ask], once: [onAsked]) with the core's file
 * name; where the user put it goes to [onPicked] (null: cancelled).
 */
// @feature:lists.export
@Composable
internal fun ExportSaver(ask: ExportAsk?, onAsked: (ExportAsk) -> Unit, onPicked: (android.net.Uri?) -> Unit) {
    val json = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { onPicked(it) }
    val csv = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { onPicked(it) }
    LaunchedEffect(ask) {
        val a = ask?.takeUnless { it.asked } ?: return@LaunchedEffect
        onAsked(a)
        // No app to save documents with (a stripped-down device): nothing to save to.
        try {
            (if (a.kind == "csv") csv else json).launch(a.name)
        } catch (_: android.content.ActivityNotFoundException) {
            onPicked(null)
        }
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
    /** Capital letters on the keyboard (a word typed to confirm). */
    capitals: Boolean = false,
    modifier: Modifier = Modifier,
    /** The keyboard's Done; null: the default (the keyboard closes). */
    onDone: (() -> Unit)? = null,
    /** Its side margin: 0 in a sheet whose page already has one (the routine editor). */
    inset: Dp = 16.dp,
    /** Shown greyed while it's empty. */
    placeholder: String? = null,
) {
    val c = LocalColors.current
    Column(modifier.padding(horizontal = inset, vertical = 5.dp)) {
        Txt(label, Type.label, c.mutedForeground, Modifier.padding(start = 4.dp, bottom = 4.dp))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = Type.input.copy(color = c.foreground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(
                keyboardType = keyboard,
                imeAction = ime,
                capitalization = if (capitals) KeyboardCapitalization.Characters else KeyboardCapitalization.None,
            ),
            keyboardActions = if (onDone == null) KeyboardActions.Default else KeyboardActions(onDone = { onDone() }),
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            modifier = Modifier
                .fillMaxWidth()
                .testTag(tag)
                .semantics { if (kind != null) contentType = kind }
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                .padding(horizontal = 12.dp, vertical = 11.dp),
            decorationBox = { field ->
                Box {
                    if (placeholder != null && value.isEmpty()) Txt(placeholder, Type.input, c.mutedForeground, maxLines = 1)
                    field()
                }
            },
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

/** A screen with its own bar (the task card, Settings' pages): the nav pill and the bulk bar stay away. */
private val Route.fullScreen: Boolean get() = this is Route.Card || this == Route.Calendars
