package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalConfiguration
import android.content.res.Configuration
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.search.CommandsModel
import com.ensydo.nativeapp.screens.search.CoreCommand
import com.ensydo.nativeapp.screens.search.sendTaskCommand
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.nav.Route

/**
 * Where the activity hands over the keys nothing on screen took (MainActivity.onKeyDown): a
 * focused field types its letters, and a dialog, sheet or menu is a window of its own with its own
 * keys, so neither ever reaches here. [KeyShortcuts] sets [handle] while it's composed.
 */
class KeyRouter {
    var handle: ((Chord) -> Boolean)? = null

    /** True when [e] was a shortcut, done. */
    fun onKeyDown(e: KeyEvent): Boolean {
        val chord = KeyMap.chordOf(e) ?: return false
        return handle?.invoke(chord) == true
    }
}

/** The activity's [KeyRouter]. */
val LocalKeyRouter = staticCompositionLocalOf { KeyRouter() }

/** What the keys need from the app: [AppViewModel]'s, a fake in tests. */
interface KeyApp {
    fun settings()

    /** The last change that still shows its Undo; false: none. */
    fun undo(): Boolean

    /** M: the open card's Move to, or the bulk bar's while tasks are picked. */
    fun move()

    /** One of the open task's commands (the core's, as search's palette sends it). */
    fun task(id: String, command: CoreCommand)

    /** A new task's or note's card, as the + opens it. */
    fun newTask(note: Boolean)

    /** The routine editor for a new routine, going into list [list] (null: none). */
    fun newRoutine(list: String?)

    /** The open card's menu entry [menu] (the web's id, [KeyAct.menu]), as if picked (CardKeys.kt). */
    fun cardMenu(menu: String)
}

/** The app's [KeyApp]. */
private class AppKeys(private val vm: AppViewModel, private val plus: (note: Boolean) -> Unit) : KeyApp {
    override fun settings() = vm.nav.go(Route.Settings)
    override fun undo() = vm.undoLatest()
    override fun move() {
        vm.moveKey.tryEmit(Unit)
    }

    override fun task(id: String, command: CoreCommand) = sendTaskCommand(vm.screens, id, command)
    override fun newTask(note: Boolean) = plus(note)
    override fun newRoutine(list: String?) = vm.routineEditor.open(RoutineEditing.New(list = list))
    override fun cardMenu(menu: String) {
        vm.cardKey.tryEmit(menu)
    }
}

/**
 * The hardware keyboard's shortcuts on the app's screens ([KeyShortcuts]); [newTask] opens a new
 * task's or note's card as the + does. The open task's commands are the core's `commands` screen,
 * watched while a task is open and a keyboard is attached.
 */
@Composable
internal fun KeyShortcuts(vm: AppViewModel, ui: Chrome, newTask: (note: Boolean) -> Unit) {
    val plus by rememberUpdatedState(newTask)
    val app = remember(vm) { AppKeys(vm) { plus(it) } }
    val keyboard = LocalConfiguration.current.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO
    val open = ui.card?.task?.id?.takeIf { keyboard }
    val commands = rememberCoreScreen(vm.screens, open?.let { CommandsModel.key(it) }, "commands", CommandsModel::parse).value
    KeyShortcuts(ui, app, commands?.takeIf { open != null })
}

/**
 * What the hardware keyboard's shortcuts do ([KeyMap]), as the web's WindowShortcuts: each
 * [KeyAct] says whether it can be done now (`can`) and does it (`run`). Only UI state and the
 * events the app's buttons already send: the core decides what they do.
 */
// @feature:keys.global
@Composable
internal fun KeyShortcuts(ui: Chrome, app: KeyApp, commands: CommandsModel? = null) {
    val router = LocalKeyRouter.current
    val back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    // @feature:keys.shortcuts-dialog
    var overview by remember { mutableStateOf(false) }

    val targets = ui.keys

    val open = ui.card?.task

    // @feature:keys.complete-date-priority
    // The open task's command a key sends: the core's, as the palette lists it (none for a note).
    fun commandOf(act: KeyAct): CoreCommand? = commands?.commands?.firstOrNull { c ->
        when (act) {
            KeyAct.Complete -> c is CoreCommand.Complete
            KeyAct.WontDo -> c is CoreCommand.WontDo
            KeyAct.Today -> c is CoreCommand.Date && c.day == "today"
            KeyAct.Tomorrow -> c is CoreCommand.Date && c.day == "tomorrow"
            KeyAct.Duplicate -> c is CoreCommand.Duplicate
            KeyAct.Priority0 -> c is CoreCommand.Priority && c.level == 0
            KeyAct.Priority1 -> c is CoreCommand.Priority && c.level == 1
            KeyAct.Priority2 -> c is CoreCommand.Priority && c.level == 2
            KeyAct.Priority3 -> c is CoreCommand.Priority && c.level == 3
            else -> false
        }
    }

    fun can(act: KeyAct): Boolean = when (act) {
        KeyAct.Search, KeyAct.Palette, KeyAct.Settings, KeyAct.Undo, KeyAct.Close, KeyAct.Help, KeyAct.Move -> true
        // @feature:keys.new-task @feature:keys.new-note-habit-section
        KeyAct.NewTask, KeyAct.NewNote, KeyAct.NewInInbox, KeyAct.NewRoutine -> true
        // (Where + held offers Section: a list by its sections.)
        KeyAct.NewSection -> ui.addSection != null
        KeyAct.Complete, KeyAct.WontDo, KeyAct.Today, KeyAct.Tomorrow, KeyAct.Duplicate,
        KeyAct.Priority0, KeyAct.Priority1, KeyAct.Priority2, KeyAct.Priority3,
        -> open != null && commandOf(act) != null
        // @feature:keys.layout
        KeyAct.Filter -> ui.pageFilter != null
        KeyAct.ListLayout, KeyAct.BoardLayout -> targets.layout != null
        // @feature:keys.calendar
        KeyAct.CalDay, KeyAct.CalWeek, KeyAct.CalMonth, KeyAct.CalDays, KeyAct.CalSchedule,
        KeyAct.CalPlan, KeyAct.CalEarlier, KeyAct.CalLater, KeyAct.CalLayers, KeyAct.CalAdd,
        -> targets.calendar?.can(act) == true
        // @feature:keys.task-menu-keys
        else -> act.menu != null && open != null
    }

    fun run(act: KeyAct): Boolean {
        when (act) {
            // @feature:keys.search-palette
            // Search with its commands (`>` for only those), over the card too.
            KeyAct.Search, KeyAct.Palette -> {
                ui.barCard = null
                ui.searchLifted = true
            }
            KeyAct.Settings -> {
                ui.barCard = null
                ui.searchLifted = false
                app.settings()
            }
            // None to undo: the key goes on.
            KeyAct.Undo -> return app.undo()
            // Esc closes what's open (the open card, search, a page over another), as Back does;
            // with nothing open it does nothing (it doesn't leave the app, as Back would). A new
            // task's card goes without adding what's written, which is kept for the next one, as
            // on the web (Back keeps it too, as the web's phone Back does; ✓ adds it).
            KeyAct.Close -> if (ui.card?.let { it.task == null } == true && !ui.searchLifted) {
                app.cardMenu(CARD_DROP)
            } else if (back?.hasEnabledCallbacks() == true) {
                ui.escaping = true
                try {
                    back.onBackPressed()
                } finally {
                    ui.escaping = false
                }
            }
            KeyAct.Help -> overview = true
            KeyAct.Move -> app.move()
            // T and N: below the open task (its top task's, for a subtask), where + could be
            // dropped there; in a list (not a board) at its top, the end of its tasks without a
            // section (the web's `openCardAtTop`); else as the + does. (The web's hovered row is
            // the open task here.)
            KeyAct.NewTask, KeyAct.NewNote -> {
                // (On a list only looked at, as the + there: into the Inbox.)
                val list = ui.listShown?.takeUnless { it.lookOnly }
                // A notebook makes notes alone; at its top, at once, as its + (notes.notebook).
                val note = act == KeyAct.NewNote || list?.notebook == true
                val below = open?.let { it.parent ?: it.id }
                if (below != null && ui.plusDrops) {
                    ui.barCard = null
                    ui.cardTaskId = null
                    ui.card = cardAt(PlusSpot.Next(Beside(below, before = false)), note, ui.plusGroups)
                } else if (open == null && list != null && !list.board && !list.notebook) {
                    ui.barCard = null
                    ui.cardTaskId = null
                    ui.card = CardRequest(null, CardOrigin.None, section = "", note = note)
                } else {
                    app.newTask(note)
                }
            }
            // A new task for the Inbox, wherever this is (the + dropped on the Inbox).
            KeyAct.NewInInbox -> {
                ui.barCard = null
                ui.cardTaskId = null
                ui.card = CardRequest(null, CardOrigin.None, inbox = true)
            }
            // Into the list shown when it can have routines (not the Inbox or an archived one).
            KeyAct.NewRoutine -> app.newRoutine(ui.listShown?.takeIf { !it.inbox && !it.archived && !it.lookOnly }?.id)
            KeyAct.NewSection -> ui.addSection?.invoke()
            KeyAct.Complete, KeyAct.WontDo, KeyAct.Today, KeyAct.Tomorrow, KeyAct.Duplicate,
            KeyAct.Priority0, KeyAct.Priority1, KeyAct.Priority2, KeyAct.Priority3,
            -> {
                val id = open?.takeUnless { it.lookOnly }?.id ?: return false
                val command = commandOf(act) ?: return false
                app.task(id, command)
            }
            KeyAct.Filter -> ui.pageFilter?.invoke()
            KeyAct.ListLayout -> targets.layout?.invoke("list")
            KeyAct.BoardLayout -> targets.layout?.invoke("board")
            KeyAct.CalDay, KeyAct.CalWeek, KeyAct.CalMonth, KeyAct.CalDays, KeyAct.CalSchedule,
            KeyAct.CalPlan, KeyAct.CalEarlier, KeyAct.CalLater, KeyAct.CalLayers, KeyAct.CalAdd,
            -> targets.calendar?.run(act)
            else -> app.cardMenu(act.menu ?: return false)
        }
        return true
    }

    val handle by rememberUpdatedState { chord: Chord ->
        val act = KeyMap.resolve(chord, taskOpen = ui.card?.task != null, calendar = targets.calendar != null, can = ::can)
        act != null && run(act)
    }
    DisposableEffect(router) {
        val mine: (Chord) -> Boolean = { handle(it) }
        router.handle = mine
        onDispose { if (router.handle === mine) router.handle = null }
    }
    ShortcutsSheet(overview, onDismiss = { overview = false })
}

/** The calendar's keys ([KeyWhere.Calendar]): what it can do now, and doing it. */
interface CalendarKeys {
    fun can(act: KeyAct): Boolean
    fun run(act: KeyAct)
}

/**
 * What the page on screen offers the keys: it sets them while it's composed ([LayoutKeys],
 * [CalendarKeysOn]). A page below another has a [Chrome] of its own, so only the top one's count.
 */
@Stable
class KeyTargets {
    /** The page shows as a list or a board (its View options' Layout): `list` or `board`. */
    var layout by mutableStateOf<((String) -> Unit)?>(null)
    /** Whether it shows as a board now; null: not a list, or not known yet (guide/Offers.kt). */
    var board by mutableStateOf<Boolean?>(null)
    var calendar by mutableStateOf<CalendarKeys?>(null)
}

/** L and B on this page: [onLayout] with `list` or `board`, as its View options' Layout. [board]: a list's, whether it's a board now. */
// @feature:keys.layout
@Composable
fun LayoutKeys(ui: Chrome, board: Boolean? = null, onLayout: (String) -> Unit) {
    val latest by rememberUpdatedState(onLayout)
    DisposableEffect(ui) {
        val mine: (String) -> Unit = { latest(it) }
        ui.keys.layout = mine
        onDispose {
            if (ui.keys.layout === mine) {
                ui.keys.layout = null
                ui.keys.board = null
            }
        }
    }
    SideEffect { ui.keys.board = board }
}

/** The calendar's keys while it's on screen ([keys] null: a preview, none). */
// @feature:keys.calendar
@Composable
fun CalendarKeysOn(keys: KeyTargets?, calendar: CalendarKeys) {
    val latest by rememberUpdatedState(calendar)
    DisposableEffect(keys) {
        val mine = object : CalendarKeys {
            override fun can(act: KeyAct) = latest.can(act)
            override fun run(act: KeyAct) = latest.run(act)
        }
        keys?.calendar = mine
        onDispose { if (keys?.calendar === mine) keys.calendar = null }
    }
}
