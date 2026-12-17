package com.ensydo.nativeapp.screens.routines

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarVisuals
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.NOTE_MS
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.UNDO_MS
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Flame
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.tap
import java.time.DayOfWeek
import kotlinx.coroutines.withTimeoutOrNull
import java.time.format.TextStyle as JTextStyle

/**
 * The Routines page (`HabitsPage.svelte` at phone width, its Table: `HabitTable.svelte`): the
 * groups in the core's order, each routine a row of its name and its last days, as many as fit
 * beside the names (`routines-days.ts` `tableDays`). A tap on a row's name opens its details in a
 * sheet (`HabitLayer.svelte`); a tap on a day checks it in through the core, which may ask first
 * (a sheet over the day: [RoutineDaySheet]) or toast with an Undo once it's written.
 */
// @feature:habits.page
@Composable
fun RoutinesScreen(vm: RoutinesViewModel, details: (id: String) -> RoutineViewModel, ui: Chrome, local: Boolean = false) {
    val state by vm.state.collectAsState()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    var ask by remember { mutableStateOf<DayAsk?>(null) }
    // The page's one toast (a check-in's, a write's or Share's), shown in its one host.
    var toast by remember { mutableStateOf<RoutineToast?>(null) }
    val toasts = remember { SnackbarHostState() }
    ShowRoutineToast(toast, toasts) { toast = null }
    var menu by remember(open) { mutableStateOf(false) }
    var moving by remember(open) { mutableStateOf(false) }
    LaunchedEffect(vm) {
        vm.checkins.collect { end ->
            when (end) {
                is CheckinEnd.Ask -> ask = end.ask
                is CheckinEnd.Toast, is CheckinEnd.Set, CheckinEnd.Failed -> toast = RoutineToast.Checkin(end)
                // A move makes a new routine: its details open that one (`habits.svelte.ts` `moveTo`).
                is CheckinEnd.Moved -> {
                    if (open == end.id) open = end.moved
                    if (end.toast) toast = RoutineToast.Checkin(end)
                }
            }
        }
    }
    // @feature:habits.share @feature:share.routines
    var sharing by rememberSaveable(open) { mutableStateOf(false) }
    // What Share asked about (a key that changed, an address with no account), one dialog at a time: the view model's.
    val asks by vm.asks.collectAsState()
    LaunchedEffect(vm) {
        vm.shares.collect { end ->
            // A move makes a new routine: its details open that one (`habits.svelte.ts` `moveTo`).
            if (end.moved != null && end.id != null && open == end.id) open = end.moved
            end.toast?.let { toast = RoutineToast.Shared(it) }
        }
    }
    // The toast shows over what's on top: a sheet is a window of its own, which would cover it.
    val toastHere: @Composable BoxScope.(bottom: Dp) -> Unit = { bottom ->
        RoutineToastHost(
            toasts,
            bottom,
            onUndo = { t ->
                when (t) {
                    is CheckinEnd.Toast -> vm.checkin(t.id, t.date, Taps.undo(t.undo))
                    is CheckinEnd.Set -> vm.set(t.id, t.undo)
                    is CheckinEnd.Ask, is CheckinEnd.Moved, CheckinEnd.Failed -> {}
                }
                toast = null
            },
            onChange = { t -> ask = DayAsk(t.id, t.date, DaySheet.Change); toast = null },
        )
    }
    Box(Modifier.fillMaxSize()) {
        RoutinesContent(
            state,
            ui,
            rememberLazyListState(),
            onOpen = { open = it },
            onDay = { id, date -> vm.checkin(id, date, Taps.tableDay()) },
            onRestore = { vm.set(it, RoutineSet.Archived(false)) },
        )
        if (open == null) toastHere(88.dp)
    }
    EnsydoSheet(visible = open != null, onDismiss = { open = null }) {
        val id = open ?: return@EnsydoSheet
        val routine = rememberRoutine(id, details)
        Box {
            var month by rememberSaveable(id) { mutableStateOf<String?>(null) }
            RoutineDetails(
                routine,
                onTap = { date, tap -> vm.checkin(id, date, tap) },
                onAdd = { date -> ask = DayAsk(id, date, DaySheet.Add) },
                month = rememberMonth(id, month, vm),
                onMonth = { month = it },
                onMonthDay = { date, tap ->
                    when (tap) {
                        MonthTap.Edit -> ask = DayAsk(id, date, DaySheet.Add)
                        MonthTap.Cycle -> vm.checkin(id, date, Taps.day())
                    }
                },
                onMenu = { menu = true },
                onShare = { sharing = true },
            )
            toastHere(16.dp)
        }
        // @feature:habits.archive-delete
        val m = (routine as? ScreenState.Ready)?.model
        EnsydoSheet(visible = menu && m != null, onDismiss = { menu = false }) {
            if (m == null) return@EnsydoSheet
            RoutineMenu(
                m.routine.name,
                m.archived,
                m.routine.watching,
                onEdit = {
                    menu = false
                    ui.openRoutineEditor(RoutineEditing.Edit(id))
                },
                onMove = {
                    menu = false
                    moving = true
                },
            ) { set ->
                menu = false
                // Archiving and deleting close the details (`habits.svelte.ts` `archive`, `remove`); Restore leaves them open.
                if (set != RoutineSet.Archived(false)) open = null
                vm.set(id, set)
            }
        }
        // @feature:habits.move
        EnsydoSheet(visible = moving, onDismiss = { moving = false }) {
            // The sheet's picks, sent to the core with its key: it says what they do.
            var pick by remember(id) { mutableStateOf<MovePick?>(null) }
            val sheet = rememberMove(id, pick, vm) ?: return@EnsydoSheet
            RoutineMove(sheet, onPick = { pick = it }) { p ->
                moving = false
                pick = null
                vm.move(id, p.list, p.mode)
            }
        }
        // @feature:habits.share @feature:share.routines
        EnsydoSheet(
            visible = sharing,
            onDismiss = {
                sharing = false
                vm.closeShare()
            },
        ) {
            // The sheet's picks, way and In a list's pick: the view model's, so a rotation keeps them.
            LaunchedEffect(id) { vm.openShare(id) }
            val draft = vm.draft.collectAsState().value?.takeIf { it.id == id } ?: ShareDraft(id)
            val picks = draft.picks
            val shown = rememberShare(id, picks, vm::shareSheet) ?: return@EnsydoSheet
            val sheet = shown.model
            // The core's picks for the picks now (an address it found someone for is that person): changes start from them.
            LaunchedEffect(shown) {
                if (shown.current && picks.picks != null && picks.picks != sheet.picks) vm.editShare { it.copy(picks = it.picks.copy(picks = sheet.picks)) }
            }
            val close = {
                sharing = false
                vm.closeShare()
            }
            RoutineShareTabs(
                sheet.name,
                draft.way ?: sheet.opens,
                onWay = { w -> vm.editShare { it.copy(way = w) } },
                people = {
                    RoutineShare(
                        sheet,
                        picks.picks ?: sheet.picks,
                        shown.current,
                        onPicks = { p -> vm.editShare { it.copy(picks = it.picks.copy(picks = p)) } },
                        onMode = { m -> vm.editShare { it.copy(picks = it.picks.copy(mode = m)) } },
                        onShare = { widen ->
                            close()
                            vm.share(id, sheet.picks, sheet.mode, widen, local)
                        },
                        modifier = Modifier.weight(1f, fill = false),
                    )
                },
            ) {
                rememberMove(id, draft.place, vm)?.let { m ->
                    RoutineMove(m, onPick = { p -> vm.editShare { it.copy(place = p) } }, title = false) { p ->
                        close()
                        vm.move(id, p.list, p.mode)
                    }
                }
            }
        }
    }
    asks.firstOrNull()?.let { a ->
        ShareAskDialog(a, onYes = { vm.answer(a, yes = true) }, onNo = { vm.answer(a, yes = false) })
    }
    EnsydoSheet(visible = ask != null, onDismiss = { ask = null }) {
        val a = ask ?: return@EnsydoSheet
        RoutineDaySheet(a.sheet, rememberDay(a, vm), onTap = { vm.checkin(a.id, a.date, it) }, onClose = { ask = null })
    }
}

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
 * [NOTE_MS]), then [onGone]; a new toast takes the last one's place, none takes it away.
 */
@Composable
internal fun ShowRoutineToast(toast: RoutineToast?, host: SnackbarHostState, onGone: () -> Unit) {
    val gone by rememberUpdatedState(onGone)
    LaunchedEffect(toast) {
        val t = toast ?: return@LaunchedEffect
        if (t is RoutineToast.Checkin && t.end is CheckinEnd.Ask) return@LaunchedEffect
        withTimeoutOrNull(if (t is RoutineToast.Shared) NOTE_MS else UNDO_MS) { host.showSnackbar(RoutineToastVisuals(t)) }
        gone()
    }
}

/**
 * The page's toasts (stock M3 `SnackbarHost`, one for the page, drawn over what's on top), [bottom]
 * above the box's bottom (the bar's or the sheet's): "Done by you" (Undo, Change), "Slip logged"
 * (Undo), the ⋯ menu's ""Read" archived" and ""Read" deleted" (Undo), a Move's ""Read" moved to
 * Home" or ""Read" is only yours again", a write the core refused ("Your last change wasn't
 * saved.", the web's `feedback.warn`), and Share's (who was invited, someone who couldn't be, where it moved).
 */
// @feature:habits.check-in @feature:habits.slips @feature:habits.archive-delete @feature:habits.move @feature:share.routines
@Composable
internal fun BoxScope.RoutineToastHost(
    host: SnackbarHostState,
    bottom: Dp,
    onUndo: (CheckinEnd) -> Unit,
    onChange: (CheckinEnd.Toast) -> Unit,
) {
    SnackbarHost(
        host,
        Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(start = 16.dp, end = 16.dp, bottom = bottom),
    ) { data ->
        when (val t = (data.visuals as? RoutineToastVisuals)?.toast) {
            is RoutineToast.Shared -> Snackbar(Modifier.testTag("routine-share-toast")) { Text(shareToastText(t.toast)) }
            is RoutineToast.Checkin -> {
                val end = t.end
                Snackbar(
                    Modifier.testTag("routine-toast"),
                    action = {
                        Row {
                            if (end is CheckinEnd.Toast && !end.slip) TextButton({ onChange(end) }) { Text(stringResource(R.string.routine_card_change)) }
                            if (end !is CheckinEnd.Failed && end !is CheckinEnd.Moved) {
                                TextButton({ onUndo(end) }, Modifier.testTag("routine-toast-undo")) { Text(stringResource(R.string.action_undo)) }
                            }
                        }
                    },
                ) {
                    Text(toastText(end))
                }
            }
            null -> {}
        }
    }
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
    CheckinEnd.Failed -> stringResource(R.string.change_not_saved) + " " + stringResource(R.string.change_not_saved_retry)
    is CheckinEnd.Ask -> ""
}


/** A day's sheet: its view model while it's open, cleared with it (so the core stops building the day). */
@Composable
private fun rememberDay(a: DayAsk, vm: RoutinesViewModel): ScreenState<RoutineDayModel> {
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
private fun rememberMove(id: String, pick: MovePick?, vm: RoutinesViewModel): RoutineMoveModel? {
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
private fun rememberMonth(id: String, month: String?, vm: RoutinesViewModel): ScreenState<RoutineMonthModel> {
    val store = remember(id, month) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val m = viewModel(owner) { vm.month(id, month) }
    val s by m.state.collectAsState()
    return s
}

/** A routine's details while its sheet shows: its own view model store, cleared with the sheet (so the core stops building it). */
@Composable
private fun rememberRoutine(id: String, make: (id: String) -> RoutineViewModel): ScreenState<RoutineDetailsModel> {
    val store = remember(id) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val vm = viewModel(owner) { make(id) }
    val s by vm.state.collectAsState()
    return s
}

/** The page for a state: stateless, for previews and the screenshot test. */
@Composable
fun RoutinesContent(
    state: ScreenState<RoutinesModel>,
    ui: Chrome,
    listState: LazyListState,
    onDay: (id: String, date: String) -> Unit = { _, _ -> },
    onRestore: (id: String) -> Unit = {},
    onOpen: (String) -> Unit,
) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.view_habits), LucidePaths.Repeat, c.foreground)
    Page(head, ui, listState, Modifier.testTag(Route.Routines.tag)) {
        item(key = "subtitle", contentType = "subtitle") {
            Txt(
                stringResource(R.string.habits_subtitle),
                Type.xs,
                c.mutedForeground,
                Modifier.padding(start = 56.dp, end = 16.dp).offset(y = (-8).dp),
            )
        }
        when (state) {
            ScreenState.Loading, ScreenState.Missing, ScreenState.Failed -> Unit
            is ScreenState.Ready -> routines(state.model, c, onOpen, onDay, onRestore)
        }
    }
}

/** Room for a routine's name, then a day's column (28 dp and its gap): `tableDays`' 11 rem and 2 rem. */
private val NAME_ROOM = 176.dp
private val COLUMN = 32.dp

/** The days that fit beside the names in [width]: 5 to 14. */
internal fun daysThatFit(width: Dp): Int = ((width - NAME_ROOM) / COLUMN).toInt().coerceIn(5, 14)

private fun LazyListScope.routines(
    model: RoutinesModel,
    c: EnsydoColors,
    onOpen: (String) -> Unit,
    onDay: (String, String) -> Unit,
    onRestore: (String) -> Unit,
) {
    if (!model.any) {
        item(key = "empty") { EmptyState(stringResource(R.string.view_habits), stringResource(R.string.habits_empty)) }
        return
    }
    if (model.allHidden) {
        item(key = "hidden") { EmptyState(stringResource(R.string.habits_all_hidden), "") }
        return
    }
    item(key = "days", contentType = "days") { DaysHeader(model.days, c) }
    for (g in model.groups) {
        val heading = heading(g.head, model.headed)
        if (heading) item(key = "group:" + g.key, contentType = "group") { GroupHeading(g, c) }
        items(g.routines, key = { g.key + "/" + it.id }, contentType = { "routine" }) { r ->
            RoutineRow(r, c, Modifier.padding(horizontal = 8.dp, vertical = 1.dp), onDay = { onDay(r.id, it) }) { onOpen(r.id) }
        }
    }
    if (model.archived.isNotEmpty()) {
        item(key = "archived", contentType = "group") { Archived(model.archived, c, onOpen, onRestore) }
    }
}

/** A category always has its heading; the other groups once [headed]; the routines without a category none. */
private fun heading(head: GroupHead, headed: Boolean) = when (head) {
    GroupHead.None -> false
    is GroupHead.Category -> true
    else -> headed
}

/** A weekday's narrow name (0 = Sunday), in the app's language. */
@Composable
internal fun weekdayLetter(weekday: Int): String =
    DayOfWeek.of(if (weekday == 0) 7 else weekday).getDisplayName(JTextStyle.NARROW, LocalConfiguration.current.locales[0])

/** The table's days: the weekday's letter over the day of the month, today's in the text's colour. */
@Composable
private fun DaysHeader(days: List<DayHead>, c: EnsydoColors) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
        val shown = days.takeLast(daysThatFit(maxWidth))
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End)) {
            for (d in shown) {
                Column(Modifier.width(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Txt(weekdayLetter(d.weekday), RoutineType.micro, c.mutedForeground)
                    Txt(
                        d.day.toString(),
                        if (d.today) RoutineType.microSemibold else RoutineType.micro,
                        if (d.today) c.foreground else c.mutedForeground,
                    )
                }
            }
        }
    }
}

/** A group's heading (`SectionHeader`): its name, how many, and a line to the edge. */
@Composable
private fun GroupHeading(g: RoutineGroup, c: EnsydoColors) {
    val name = when (val h = g.head) {
        is GroupHead.Category -> h.name.ifEmpty { stringResource(R.string.untitled) }
        is GroupHead.List -> h.name
        GroupHead.Shared -> stringResource(R.string.routines_shared_with_me)
        GroupHead.Mine -> stringResource(R.string.habit_only_me)
        GroupHead.People -> stringResource(R.string.routines_shared_with_people)
        GroupHead.None -> ""
    }
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 40.dp, bottom = 8.dp).testTag("routine-group"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(name, RoutineType.heading, c.foreground)
        Spacer(Modifier.width(6.dp))
        Txt(g.routines.size.toString(), Type.xs, c.mutedForeground)
        Spacer(Modifier.width(12.dp))
        Box(Modifier.weight(1f).height(1.dp).background(c.border))
    }
}

/** A routine's row: its icon, name and streak (a tap opens its details), then its days (a tap checks one in; not a routine the user only watches). */
// @feature:habits.past-days
@Composable
internal fun RoutineRow(r: Routine, c: EnsydoColors, modifier: Modifier = Modifier, onDay: (date: String) -> Unit = {}, onOpen: () -> Unit) {
    val ink = c.routineInk(r.color)
    // Light pages wash the row with the routine's colour (kit.css); dark ones leave it plain.
    val wash = if (c.dark) Color.Transparent else ink.ink.copy(alpha = 0.05f)
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val shown = r.recent.takeLast(daysThatFit(maxWidth))
        Row(
            Modifier
                .fillMaxWidth()
                .background(wash, RoundedCornerShape(EnsydoTokens.radius.row))
                .padding(vertical = 2.dp)
                .testTag("routine"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                Modifier
                    .weight(1f)
                    .height(36.dp)
                    .tap { onOpen() }
                    .padding(horizontal = 8.dp)
                    .testTag("routine-name"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                RoutineIcon(r.icon, ink.icon, 18.dp)
                Txt(r.name.ifEmpty { stringResource(R.string.untitled) }, Type.body, c.foreground, Modifier.weight(1f, fill = false))
                val streak = r.streak?.toInt() ?: 0
                if (r.kind == "build" && streak > 0) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Ico(LucidePaths.Flame, c.warning, 12.dp)
                        Spacer(Modifier.width(2.dp))
                        Txt(streak.toString(), Type.xs, c.mutedForeground)
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                shown.forEachIndexed { i, d ->
                    val tap = if (r.watching) Modifier else Modifier.tap { onDay(d.date) }
                    DayMark(d, i == shown.lastIndex, r.kind, ink, c, 28.dp, DayShape, tap.testTag("routine-day"))
                }
            }
        }
    }
}

/**
 * The archived routines, folded at the bottom: a tap unfolds them. A row opens the routine's
 * details; "Take out of the archive" restores it (`HabitsPage.svelte`'s archived rows).
 */
// @feature:habits.archive-delete
@Composable
internal fun Archived(rows: List<ArchivedRoutine>, c: EnsydoColors, onOpen: (String) -> Unit, onRestore: (String) -> Unit) {
    var unfolded by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = 24.dp)) {
        Row(
            Modifier.fillMaxWidth().height(36.dp).tap { unfolded = !unfolded }.padding(horizontal = 16.dp).testTag("routines-archived"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(if (unfolded) LucidePaths.ChevronDown else LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
            Spacer(Modifier.width(6.dp))
            Txt(stringResource(R.string.habit_archived), Type.rowMedium, c.mutedForeground)
            Spacer(Modifier.width(6.dp))
            Txt(rows.size.toString(), Type.xs, c.mutedForeground)
        }
        if (unfolded) {
            for (a in rows) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(
                        Modifier
                            .weight(1f)
                            .height(36.dp)
                            .tap { onOpen(a.id) }
                            .padding(horizontal = 8.dp)
                            .testTag("routine-archived"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        RoutineIcon(a.icon, c.routineInk(a.color).icon, 18.dp)
                        Txt(a.name.ifEmpty { stringResource(R.string.untitled) }, Type.body, c.mutedForeground, Modifier.weight(1f, fill = false))
                    }
                    TextButton({ onRestore(a.id) }, Modifier.testTag("routine-restore")) { Text(stringResource(R.string.habit_unarchive)) }
                }
            }
        }
    }
}

/** The 14 days ending 2026-12-16, oldest first, with [states] at their end. */
internal fun sampleDays(vararg states: String): List<RoutineDay> {
    val all = (3..16).map { "2026-12-%02d".format(it) }
    val pad = List(all.size - states.size) { "missed" } + states
    return all.zip(pad) { d, s -> RoutineDay(d, s, pie = if (s == "partial") 216 else null) }
}

private fun sampleRoutine(id: String, name: String, kind: String, color: String?, streak: Double?, vararg states: String) = Routine(
    id = id, name = name, icon = null, color = color, kind = kind, watching = false, done = false, progress = null,
    streak = streak, best = streak, streakUnit = "day", total = 12.0, onTime = null, rate = null, dueIn = null, turn = null,
    recent = sampleDays(*states), often = OftenSays.Daily,
)

/** A page with a routine of each kind, a category and an archived one, for previews and the screenshot test. */
internal val sampleRoutines = RoutinesModel(
    groups = listOf(
        RoutineGroup(
            "",
            GroupHead.None,
            listOf(
                sampleRoutine("s", "Snacks", "avoid", null, 8.0, "kept", "kept", "kept", "kept", "kept", "kept"),
                sampleRoutine("w", "Water the plants", "chore", null, null, "none", "none", "none", "none", "none", "open"),
            ),
        ),
        RoutineGroup(
            "health",
            GroupHead.Category("Health", null),
            listOf(
                sampleRoutine("r", "Read", "build", null, 3.0, "done", "missed", "done", "done", "done", "open"),
                sampleRoutine("m", "Morning run", "build", null, null, "none", "none", "done", "none", "done", "open"),
            ),
        ),
    ),
    headed = false,
    allHidden = false,
    archived = listOf(ArchivedRoutine("o", "Floss", null, null)),
    any = true,
    // 2026-12-03 is a Thursday (4).
    days = (3..16).map { DayHead("2026-12-%02d".format(it), (it + 1) % 7, it, it == 16) },
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun RoutinesPreview() {
    EnsydoTheme {
        RoutinesContent(ScreenState.Ready(sampleRoutines), remember { Chrome() }, rememberLazyListState()) {}
    }
}
