package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.SnackbarData
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarVisuals
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.MessageHost
import com.ensydo.nativeapp.ui.MessagePill
import com.ensydo.nativeapp.ui.NOTE_MS
import com.ensydo.nativeapp.ui.PillButton
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.SheetPages
import com.ensydo.nativeapp.ui.UNDO_MS
import com.ensydo.nativeapp.ui.passed
import com.ensydo.nativeapp.ui.inSight
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.sheetLook
import kotlinx.coroutines.launch

/**
 * What a page with routines on it draws over itself (`HabitLayer.svelte`): a routine's details in
 * a sheet while [open] names one (its ⋯ menu, Move and Share over it), the day sheets a check-in
 * asks with (Add, "Log a slip?", "Who did it?", Change) and the page's one toast for how a write
 * ended, with its Undo. The Routines page's, a list's (its routines above its tasks) and Today's:
 * the same everywhere. Drawn in the page's box: the toast sits beside the + while no
 * sheet is open, else in the details' sheet.
 */
// @feature:habits.page @feature:habits.in-list @feature:habits.today-strip
@Composable
fun BoxScope.RoutineLayer(
    vm: RoutineLayerViewModel,
    ui: Chrome,
    open: String?,
    onOpen: (String?) -> Unit,
    local: Boolean = false,
    /** Outside the Routines page: its ⋯ has All routines, which goes there. */
    all: Boolean = false,
) {
    val openNow by rememberUpdatedState(open)
    var ask by remember { mutableStateOf<DayAsk?>(null) }
    // The page's one toast (a check-in's, a write's or Share's), shown in its one host.
    var toast by remember { mutableStateOf<RoutineToast?>(null) }
    val toasts = remember { SnackbarHostState() }
    val touched = remember { mutableStateOf(false) }
    LaunchedEffect(toast) { touched.value = false }
    ShowRoutineToast(toast, toasts, held = { touched.value }) { toast = null }
    var menu by remember(open) { mutableStateOf(false) }
    var moving by remember(open) { mutableStateOf(false) }
    // @feature:habits.watch
    // Its Category picker (one only watched) and Stop watching's or Leave's question.
    var filing by remember(open) { mutableStateOf(false) }
    var leaving by remember(open) { mutableStateOf(false) }
    // @feature:habits.description
    // Its description being typed in the details (a tap on it, or the ⋯'s Add description).
    var describing by remember(open) { mutableStateOf(false) }
    LaunchedEffect(vm) {
        vm.checkins.collect { end ->
            when (end) {
                is CheckinEnd.Ask -> ask = end.ask
                is CheckinEnd.Toast, is CheckinEnd.Set, is CheckinEnd.CategoryDeleted, CheckinEnd.Failed, CheckinEnd.NotYet, CheckinEnd.LeaveFailed -> toast = RoutineToast.Checkin(end)
                // Left: its details close (`list-actions.svelte.ts` `confirmLeave`).
                is CheckinEnd.Left -> {
                    if (openNow == end.id) onOpen(null)
                    toast = RoutineToast.Checkin(end)
                }
                // (the page opens its name: [RoutinesScreen])
                is CheckinEnd.CategoryAdded -> {}
                // A move makes a new routine: its details open that one (`habits.svelte.ts` `moveTo`).
                is CheckinEnd.Moved -> {
                    if (openNow == end.id) onOpen(end.moved)
                    if (end.toast) toast = RoutineToast.Checkin(end)
                }
            }
        }
    }
    // A hold on a card's or a line's check: today's Add sheet.
    LaunchedEffect(vm) { vm.adds.collect { ask = it } }
    // @feature:habits.share @feature:share.routines
    var sharing by rememberSaveable(open) { mutableStateOf(false) }
    // Another routine opened over it (a reminder tapped): Share's picks go with the one they were for.
    LaunchedEffect(open) { if (vm.draft.value.let { it != null && it.id != open }) vm.closeShare() }
    // What Share asked about (a key that changed, an address with no account), one dialog at a time: the view model's.
    val asks by vm.asks.collectAsState()
    LaunchedEffect(vm) {
        vm.shares.collect { end ->
            // A move makes a new routine: its details open that one (`habits.svelte.ts` `moveTo`).
            if (end.moved != null && end.id != null && openNow == end.id) onOpen(end.moved)
            end.toast?.let { toast = RoutineToast.Shared(it) }
        }
    }
    // The toast shows over what's on top: a sheet is a window of its own, which would cover it.
    val toastHere: @Composable BoxScope.(page: Chrome?) -> Unit = { page ->
        RoutineToastHost(
            toasts,
            page,
            onUndo = { t ->
                when (t) {
                    is CheckinEnd.Toast -> vm.checkin(t.id, t.date, Taps.undo(t.undo))
                    is CheckinEnd.Set -> vm.set(t.id, t.undo)
                    is CheckinEnd.CategoryDeleted -> vm.category(t.undo)
                    is CheckinEnd.Ask, is CheckinEnd.Moved, is CheckinEnd.CategoryAdded, is CheckinEnd.Left, CheckinEnd.Failed, CheckinEnd.NotYet, CheckinEnd.LeaveFailed -> {}
                }
                toast = null
            },
            onChange = { t -> ask = DayAsk(t.id, t.date, DaySheet.Change); toast = null },
            onHold = { touched.value = it },
        )
    }
    if (open == null) toastHere(ui)
    val look = sheetLook()
    // On its way down (a look's) it still shows the routine it had, on the page it was on.
    val shown = rememberHeld(open != null, open)
    EnsydoSheet(
        visible = open != null,
        onDismiss = {
            // Share's picks go with its page.
            if (look != null && sharing) vm.closeShare()
            onOpen(null)
        },
        look = look,
        // @feature:views.sheet-drag
        half = true,
    ) {
        val id = shown ?: return@EnsydoSheet
        val routine = rememberRoutine(id, vm::details)
        val m = (routine as? ScreenState.Ready)?.model
        // Kept while another page is over the details, so they come back as they were.
        var month by rememberSaveable(id) { mutableStateOf<String?>(null) }
        val monthShown = rememberMonth(id, month, vm)
        val untitled = stringResource(R.string.untitled)
        val closeShare = {
            sharing = false
            vm.closeShare()
        }
        val details: @Composable () -> Unit = {
            RoutineDetails(
                routine,
                onTap = { date, tap -> vm.checkin(id, date, tap) },
                onAdd = { date -> ask = DayAsk(id, date, DaySheet.Add) },
                month = monthShown,
                onMonth = { month = it },
                onMonthDay = { date, tap ->
                    when (tap) {
                        MonthTap.Edit -> ask = DayAsk(id, date, DaySheet.Add)
                        MonthTap.Cycle -> vm.checkin(id, date, Taps.day())
                    }
                },
                onMenu = { menu = true },
                // Without an account (a local profile), Share says sharing needs sync (the web's habits.share).
                onShare = { if (local) ui.syncNeeded = m?.routine?.name?.ifEmpty { null } ?: untitled else sharing = true },
                onJoin = { vm.join(id, it) },
                describing = describing,
                onDescribing = { describing = it },
                onDescribe = { vm.describe(id, it) },
            )
        }
        // @feature:habits.archive-delete
        val menuPage: @Composable (RoutineDetailsModel) -> Unit = { m ->
            RoutineMenu(
                m.routine.name,
                m.archived,
                m.routine.watching,
                onEdit = {
                    menu = false
                    ui.openRoutineEditor(RoutineEditing.Edit(id))
                },
                onMove = {
                    // As a page over the menu, back leads to it.
                    if (look == null) menu = false
                    moving = true
                },
                canLeave = m.canLeave,
                onLeave = {
                    menu = false
                    leaving = true
                },
                onFile = {
                    menu = false
                    filing = true
                },
                // @feature:habits.description
                onDescribe = if (m.description.isBlank()) ({
                    menu = false
                    describing = true
                }) else null,
                // All routines (`habits.svelte.ts` `showAll`): the sheet goes first, then the page
                // opens on the cards with its rows shown again.
                onAll = ui.openRoutines?.takeIf { all }?.let { go ->
                    {
                        menu = false
                        ui.showRoutineRows = m.rows
                        onOpen(null)
                        go()
                    }
                },
            ) { set ->
                // Archiving and deleting take the sheet away as it is; it opens on the details again.
                if (look == null || set == RoutineSet.Archived(false)) menu = false
                // Archiving and deleting close the details (`habits.svelte.ts` `archive`, `remove`); Restore leaves them open.
                if (set != RoutineSet.Archived(false)) onOpen(null)
                vm.set(id, set)
            }
        }
        // @feature:habits.watch
        EnsydoSheet(visible = filing && m != null, onDismiss = { filing = false }) {
            SheetForm {
                if (m == null) return@SheetForm
                RoutineFile(m.fileIn, m.category, m.shared) { cat ->
                    filing = false
                    vm.file(id, cat)
                }
            }
        }
        if (leaving && m != null) {
            RoutineLeaveDialog(m.routine.name, m.routine.watching, m.owner, onDismiss = { leaving = false }) {
                leaving = false
                vm.leave(id)
            }
        }
        // @feature:habits.move
        val movePage: @Composable ColumnScope.() -> Unit = move@{
            // The sheet's picks, sent to the core with its key: it says what they do.
            var pick by remember(id) { mutableStateOf<MovePick?>(null) }
            val sheet = rememberMove(id, pick, vm) ?: return@move
            RoutineMove(sheet, onPick = { pick = it }, title = look == null) { p ->
                menu = false
                moving = false
                vm.move(id, p.list, p.mode)
            }
        }
        // @feature:habits.share @feature:share.routines
        val sharePage: @Composable ColumnScope.() -> Unit = share@{
            // The sheet's picks, way and In a list's pick: the view model's, so a rotation keeps them.
            LaunchedEffect(id) { vm.openShare(id) }
            // Closed, the page slides out with the picks it had.
            val live = vm.draft.collectAsState().value?.takeIf { it.id == id }
            val draft = rememberHeld(live != null, live) ?: ShareDraft(id)
            val picks = draft.picks
            val shown = rememberShare(id, picks, vm::shareSheet) ?: return@share
            val sheet = shown.model
            // The core's picks for the picks now (an address it found someone for is that person): changes start from them.
            LaunchedEffect(shown) {
                if (shown.current && picks.picks != null && picks.picks != sheet.picks) vm.editShare { it.copy(picks = it.picks.copy(picks = sheet.picks)) }
            }
            RoutineShareTabs(
                sheet.name,
                draft.way ?: sheet.opens,
                onWay = { w -> vm.editShare { it.copy(way = w) } },
                title = look == null,
                people = {
                    RoutineShare(
                        sheet,
                        picks.picks ?: sheet.picks,
                        shown.current,
                        onPicks = { p -> vm.editShare { it.copy(picks = it.picks.copy(picks = p)) } },
                        onMode = { m -> vm.editShare { it.copy(picks = it.picks.copy(mode = m)) } },
                        onShare = { widen ->
                            closeShare()
                            vm.share(id, sheet.picks, sheet.mode, widen, local)
                        },
                        modifier = Modifier.weight(1f, fill = false),
                    )
                },
            ) {
                rememberMove(id, draft.place, vm)?.let { m ->
                    RoutineMove(m, onPick = { p -> vm.editShare { it.copy(place = p) } }, title = false) { p ->
                        closeShare()
                        vm.move(id, p.list, p.mode)
                    }
                }
            }
        }
        if (look != null) {
            val pages = listOfNotNull(
                RoutinePage.Details,
                RoutinePage.Menu.takeIf { menu && m != null },
                RoutinePage.Move.takeIf { moving },
                RoutinePage.Share.takeIf { sharing },
            )
            val stack = rememberHeld(open != null, pages)
            val back = {
                when (stack.last()) {
                    RoutinePage.Share -> closeShare()
                    RoutinePage.Move -> moving = false
                    RoutinePage.Menu -> menu = false
                    RoutinePage.Details -> {}
                }
            }
            val name = m?.routine?.name?.ifEmpty { null } ?: stringResource(R.string.untitled)
            Box {
                SheetPages(stack, back) { page ->
                    when (page) {
                        RoutinePage.Details -> details()
                        RoutinePage.Menu -> {
                            SheetHead(name, back)
                            if (m != null) menuPage(m)
                        }
                        RoutinePage.Move -> {
                            SheetHead(stringResource(R.string.habit_move), back)
                            movePage()
                        }
                        RoutinePage.Share -> {
                            SheetHead(stringResource(R.string.habit_share_title, name), back)
                            sharePage()
                        }
                    }
                }
                toastHere(null)
            }
            return@EnsydoSheet
        }
        Box {
            details()
            toastHere(null)
        }
        EnsydoSheet(visible = menu && m != null, onDismiss = { menu = false }) { SheetForm { if (m != null) menuPage(m) } }
        EnsydoSheet(visible = moving, onDismiss = { moving = false }) { movePage() }
        EnsydoSheet(visible = sharing, onDismiss = closeShare) { sharePage() }
    }
    asks.firstOrNull()?.let { a ->
        ShareAskDialog(a, onYes = { vm.answer(a, yes = true) }, onNo = { vm.answer(a, yes = false) })
    }
    EnsydoSheet(visible = ask != null, onDismiss = { ask = null }) {
        SheetForm {
            val a = ask ?: return@SheetForm
            RoutineDaySheet(a.sheet, rememberDay(a, vm), onTap = { vm.checkin(a.id, a.date, it) }, onClose = { ask = null })
        }
    }
}

/** The pages of a routine's sheet in a [com.ensydo.nativeapp.ui.SheetLook]. */
private enum class RoutinePage { Details, Menu, Move, Share }

/** The Routines page's toast: a check-in's or a routine write's ([CheckinEnd]), or Share's ([ShareToast]). */
@androidx.compose.runtime.Immutable
sealed interface RoutineToast {
    data class Checkin(val end: CheckinEnd) : RoutineToast

    data class Shared(val toast: ShareToast) : RoutineToast
}

/** A toast in the host, as itself: [RoutineToastHost] draws it. */
private class RoutineToastVisuals(val toast: RoutineToast) : SnackbarVisuals {
    override val message = ""
    override val actionLabel: String? = null
    override val withDismissAction = false
    override val duration = SnackbarDuration.Indefinite
}

/**
 * Shows [toast] in the page's one [host] for its time (one with an Undo [UNDO_MS], Share's a note's
 * [NOTE_MS], not counting while it's [held]) or until it's swiped away, then [onGone]; a new toast takes the last one's place, none takes it away.
 */
@Composable
internal fun ShowRoutineToast(toast: RoutineToast?, host: SnackbarHostState, held: () -> Boolean = { false }, onGone: () -> Unit) {
    val gone by rememberUpdatedState(onGone)
    val access = LocalAccessibilityManager.current
    LaunchedEffect(toast) {
        val t = toast ?: return@LaunchedEffect
        if (t is RoutineToast.Checkin && t.end is CheckinEnd.Ask) return@LaunchedEffect
        val note = t is RoutineToast.Shared
        val usual = if (note) NOTE_MS else UNDO_MS
        // As long as the system's "time to take action" asks for.
        val ms = access?.calculateRecommendedTimeoutMillis(usual, containsIcons = false, containsText = true, containsControls = !note) ?: usual
        val timer = launch {
            passed(ms, held)
            host.currentSnackbarData?.dismiss()
        }
        host.showSnackbar(RoutineToastVisuals(t))
        timer.cancel()
        gone()
    }
}

/**
 * The page's toasts (one [MessageHost] for the page, drawn over what's on top), beside the [page]'s +
 * or, without a page, at a sheet's bottom: "Done by you" (Undo, Change), "Slip logged"
 * (Undo), the ⋯ menu's ""Read" archived" and ""Read" deleted" (Undo), a category's "Category deleted; its routines stay" (Undo), a Move's ""Read" moved to
 * Home" or ""Read" is only yours again", a write the core refused ("Your last change wasn't
 * saved.", the web's `feedback.warn`), and Share's (who was invited, someone who couldn't be, where it moved).
 */
// @feature:habits.check-in @feature:habits.slips @feature:habits.archive-delete @feature:habits.move @feature:share.routines
@Composable
internal fun BoxScope.RoutineToastHost(
    host: SnackbarHostState,
    page: Chrome?,
    onUndo: (CheckinEnd) -> Unit,
    onHold: (Boolean) -> Unit = {},
    onChange: (CheckinEnd.Toast) -> Unit,
) {
    val pill: @Composable (SnackbarData) -> Unit = { data ->
        when (val t = (data.visuals as? RoutineToastVisuals)?.toast) {
            is RoutineToast.Shared -> MessagePill(shareToastText(t.toast), data::dismiss, Modifier.testTag("routine-share-toast"))
            is RoutineToast.Checkin -> {
                val end = t.end
                MessagePill(toastText(end), data::dismiss, Modifier.testTag("routine-toast")) {
                    if (end is CheckinEnd.Toast && !end.slip) PillButton(stringResource(R.string.routine_card_change)) { onChange(end) }
                    if (end !is CheckinEnd.Failed && end !is CheckinEnd.NotYet && end !is CheckinEnd.LeaveFailed && end !is CheckinEnd.Moved && end !is CheckinEnd.CategoryAdded && end !is CheckinEnd.Left) {
                        PillButton(stringResource(R.string.action_undo), Modifier.testTag("routine-toast-undo")) { onUndo(end) }
                    }
                }
            }
            null -> {}
        }
    }
    if (page != null) MessageHost(host, page, onHold, pill = pill)
    else MessageHost(host, Modifier.align(Alignment.BottomCenter).inSight().navigationBarsPadding().padding(16.dp), onHold, pill)
}

/** What a toast says. */
@Composable
private fun toastText(t: CheckinEnd): String = when (t) {
    is CheckinEnd.Toast -> stringResource(if (t.slip) R.string.routine_card_slip_logged else R.string.routine_card_done_by_you)
    is CheckinEnd.Set -> {
        val name = t.name.ifEmpty { stringResource(R.string.untitled) }
        stringResource(if (t.set is RoutineSet.Deleted) R.string.toast_habit_deleted else R.string.toast_habit_archived, name)
    }
    is CheckinEnd.Moved -> {
        val name = t.name.ifEmpty { stringResource(R.string.untitled) }
        val list = t.listName
        if (list == null) stringResource(R.string.toast_habit_moved_me, name)
        else stringResource(R.string.toast_habit_moved, name, list.ifEmpty { stringResource(R.string.untitled) })
    }
    is CheckinEnd.CategoryDeleted -> stringResource(R.string.toast_habit_category_deleted)
    is CheckinEnd.Left -> {
        val name = t.name.ifEmpty { stringResource(R.string.untitled) }
        stringResource(if (t.watched) R.string.routine_unwatched else R.string.share_left_name, name)
    }
    CheckinEnd.Failed -> stringResource(R.string.change_not_saved) + " " + stringResource(R.string.change_not_saved_retry)
    CheckinEnd.NotYet -> stringResource(R.string.routine_not_saved_yet)
    CheckinEnd.LeaveFailed -> stringResource(R.string.settings_offline)
    is CheckinEnd.Ask, is CheckinEnd.CategoryAdded -> ""
}


/** A day's sheet: its view model while it's open, cleared with it (so the core stops building the day). */
@Composable
private fun rememberDay(a: DayAsk, vm: RoutineLayerViewModel): ScreenState<RoutineDayModel> {
    val store = remember(a.id, a.date) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val day = viewModel(owner) { vm.day(a.id, a.date) }
    val s by day.state.collectAsState()
    return s
}

/**
 * The Move sheet for [pick] while it shows: its view model cleared with it (so the core stops
 * building it). While the core works out a new pick's sheet, the last one stays.
 */
@Composable
private fun rememberMove(id: String, pick: MovePick?, vm: RoutineLayerViewModel): RoutineMoveModel? {
    val store = remember(id, pick) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val m = viewModel(owner) { vm.moveSheet(id, pick) }
    val s by m.state.collectAsState()
    val ready = (s as? ScreenState.Ready)?.model
    var last by remember(id) { mutableStateOf<RoutineMoveModel?>(null) }
    LaunchedEffect(ready) { if (ready != null) last = ready }
    return ready ?: last
}

/** A routine's month while its details show: [month] (null: today's), its view model cleared with it. */
@Composable
private fun rememberMonth(id: String, month: String?, vm: RoutineLayerViewModel): ScreenState<RoutineMonthModel> {
    val store = remember(id, month) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val m = viewModel(owner) { vm.month(id, month) }
    val s by m.state.collectAsState()
    return s
}

/** A routine's details while its sheet shows: its own view model store, cleared with the sheet (so the core stops building it). */
@Composable
internal fun rememberRoutine(id: String, make: (id: String) -> RoutineViewModel): ScreenState<RoutineDetailsModel> {
    val store = remember(id) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val vm = viewModel(owner) { make(id) }
    val s by vm.state.collectAsState()
    return s
}

