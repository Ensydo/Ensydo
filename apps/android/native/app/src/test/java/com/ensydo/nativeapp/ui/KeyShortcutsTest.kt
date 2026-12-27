package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.search.CommandsModel
import com.ensydo.nativeapp.screens.search.CoreCommand
import com.ensydo.nativeapp.testing.androidComposeRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/**
 * The hardware keyboard's shortcuts in the app's window (ui/KeyShortcuts.kt): a key goes to what
 * has the focus first, as MainActivity hands it on (the window, then [KeyRouter]), so a field being
 * typed in keeps its letters.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KeyShortcutsTest {
    private val compose = androidComposeRule<ComponentActivity>()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val router = KeyRouter()
    private val ui = Chrome()
    private val calls = mutableListOf<String>()
    private var undoable = true
    private var closed = 0

    private val app = object : KeyApp {
        override fun settings() {
            calls += "settings"
        }

        override fun undo(): Boolean = undoable.also { if (it) calls += "undo" }

        override fun move() {
            calls += "move"
        }

        override fun task(id: String, command: CoreCommand) {
            calls += "$id: $command"
        }

        override fun newTask(note: Boolean) {
            calls += if (note) "new note" else "new task"
        }

        override fun newRoutine(list: String?) {
            calls += "new routine in $list"
        }

        override fun cardMenu(menu: String) {
            calls += "menu $menu"
        }
    }

    /** The core's commands for an open task (as the `commands` screen lists them). */
    private val commands = CommandsModel(
        listOf(
            CoreCommand.Complete(done = false, words = emptyList()),
            CoreCommand.WontDo(emptyList()),
            CoreCommand.Date("today", "{\"date\":\"2026-12-23\"}"),
            CoreCommand.Date("tomorrow", "{\"date\":\"2026-12-24\"}"),
            CoreCommand.Duplicate(emptyList()),
            CoreCommand.Priority(3), CoreCommand.Priority(2), CoreCommand.Priority(1), CoreCommand.Priority(0),
        ),
    )
    private val task = TaskRow("t1", "Send the invoice", done = false, listId = "l1")

    private val layouts = mutableListOf<String>()
    private val calendar = object : CalendarKeys {
        override fun can(act: KeyAct) = act != KeyAct.CalSchedule
        override fun run(act: KeyAct) {
            calls += act.name
        }
    }

    private val leave = LeaveGuard()

    private fun show(backOpen: Boolean = false, layout: Boolean = false, onCalendar: Boolean = false, cmds: CommandsModel? = null) = compose.setContent {
        CompositionLocalProvider(LocalKeyRouter provides router) {
            EnsydoTheme {
                var text by remember { mutableStateOf("") }
                BasicTextField(text, { text = it }, Modifier.testTag("field"))
                LeaveBack(leave, enabled = true, byEsc = { ui.escaping })
                BackHandler(enabled = backOpen) { closed++ }
                if (layout) LayoutKeys(ui) { layouts += it }
                if (onCalendar) CalendarKeysOn(ui.keys, calendar)
                KeyShortcuts(ui, app, cmds)
            }
        }
    }

    /** A key as the activity gets it: the window's views first, then (not taken) its onKeyDown. */
    private fun press(code: Int, meta: Int = 0): Boolean {
        var done = false
        compose.runOnUiThread {
            val down = KeyEvent(0, 0, KeyEvent.ACTION_DOWN, code, 0, meta)
            val up = KeyEvent(0, 0, KeyEvent.ACTION_UP, code, 0, meta)
            val window = compose.activity.window
            done = window.superDispatchKeyEvent(down) || router.onKeyDown(down)
            window.superDispatchKeyEvent(up)
        }
        compose.waitForIdle()
        return done
    }

    // @feature:keys.search-palette
    @Test
    fun slashAndCtrlKLiftSearch() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_SLASH))
        assertTrue(ui.searchLifted)
        ui.searchLifted = false
        assertTrue(press(KeyEvent.KEYCODE_K, KeyEvent.META_CTRL_ON))
        assertTrue(ui.searchLifted)
    }

    // @feature:keys.global
    @Test
    fun ctrlCommaSettingsAndCtrlZUndo() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_COMMA, KeyEvent.META_CTRL_ON))
        assertTrue(press(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON))
        assertEquals(listOf("settings", "undo"), calls)
        // Nothing to undo: Ctrl+Z goes on.
        undoable = false
        assertFalse(press(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON))
    }

    // @feature:keys.global
    @Test
    fun escClosesWhatsOpenAndNothingElse() {
        show(backOpen = true)
        assertTrue(press(KeyEvent.KEYCODE_ESCAPE))
        assertEquals(1, closed)
    }

    // @feature:keys.global
    @Test
    fun escWithNothingOpenDoesntLeave() {
        show()
        // Taken (so it isn't the system's Back, which would leave the app), and nothing happens.
        assertTrue(press(KeyEvent.KEYCODE_ESCAPE))
        assertFalse(compose.activity.isFinishing)
        // Nor does it ask to be pressed again to close the app, which it never does.
        assertFalse(leave.asked)
    }

    // @feature:keys.global
    @Test
    fun escThrowsANewTasksCardAwayAsOnTheWeb() {
        ui.card = CardRequest(null, CardOrigin.None)
        show(backOpen = true)
        // Typing its title: Esc still throws it away (Back would add it).
        compose.onNodeWithTag("field").performClick()
        compose.waitForIdle()
        assertTrue(press(KeyEvent.KEYCODE_ESCAPE))
        assertEquals(listOf("menu $CARD_DROP"), calls)
        assertEquals(0, closed)
        // Search over it: Esc closes the search first, as Back does.
        ui.searchLifted = true
        assertTrue(press(KeyEvent.KEYCODE_ESCAPE))
        assertEquals(1, closed)
    }

    // @feature:keys.shortcuts-dialog
    @Test
    fun questionMarkShowsTheOverview() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON))
        compose.onNodeWithTag("shortcuts").assertExists()
        compose.onNodeWithText("Keyboard shortcuts").assertIsDisplayed()
        // Each row is read out as its words and its keys.
        compose.onNodeWithContentDescription("Open Settings: Ctrl ,").assertExists()
    }

    // @feature:keys.global @feature:keys.search-palette
    @Test
    fun aFieldBeingTypedInKeepsItsKeys() {
        show()
        compose.onNodeWithTag("field").performClick()
        compose.waitForIdle()
        // `/`, `?` and m are typed, not shortcuts.
        assertTrue(press(KeyEvent.KEYCODE_SLASH))
        assertTrue(press(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON))
        assertTrue(press(KeyEvent.KEYCODE_M))
        assertFalse(ui.searchLifted)
        assertEquals(emptyList<String>(), calls)
        compose.onNodeWithText("/?m").assertExists()
        compose.onNodeWithTag("shortcuts").assertDoesNotExist()
    }

    // @feature:keys.layout
    @Test
    fun lAndBChooseThePagesLayoutAndFItsFilter() {
        var filtered = 0
        ui.pageFilter = { filtered++ }
        show(layout = true)
        assertTrue(press(KeyEvent.KEYCODE_B))
        assertTrue(press(KeyEvent.KEYCODE_L))
        assertTrue(press(KeyEvent.KEYCODE_F))
        assertEquals(listOf("board", "list"), layouts)
        assertEquals(1, filtered)
    }

    // @feature:keys.layout
    @Test
    fun noLayoutNoFilterTheKeysGoOn() {
        show()
        assertFalse(press(KeyEvent.KEYCODE_L))
        assertFalse(press(KeyEvent.KEYCODE_F))
    }

    // @feature:keys.calendar
    @Test
    fun theCalendarsKeysWhileItShows() {
        show(onCalendar = true)
        assertTrue(press(KeyEvent.KEYCODE_W))
        assertTrue(press(KeyEvent.KEYCODE_3))
        assertTrue(press(KeyEvent.KEYCODE_P))
        assertTrue(press(KeyEvent.KEYCODE_J))
        // A view its host's switch doesn't offer: not taken.
        assertFalse(press(KeyEvent.KEYCODE_A))
        assertEquals(listOf("CalWeek", "CalMonth", "CalPlan", "CalLater"), calls)
    }

    // @feature:keys.complete-date-priority
    @Test
    fun theOpenTasksKeysSendItsCommands() {
        ui.card = CardRequest(task, CardOrigin.None)
        show(cmds = commands)
        for ((code, meta) in listOf(
            KeyEvent.KEYCODE_C to 0, KeyEvent.KEYCODE_S to 0, KeyEvent.KEYCODE_S to KeyEvent.META_SHIFT_ON,
            KeyEvent.KEYCODE_3 to 0, KeyEvent.KEYCODE_0 to 0, KeyEvent.KEYCODE_D to 0, KeyEvent.KEYCODE_C to KeyEvent.META_SHIFT_ON,
        )) assertTrue(press(code, meta))
        assertEquals(
            listOf(
                "t1: ${commands.commands[0]}", "t1: ${commands.commands[2]}", "t1: ${commands.commands[3]}",
                "t1: ${commands.commands[5]}", "t1: ${commands.commands[8]}", "t1: ${commands.commands[4]}", "t1: ${commands.commands[1]}",
            ),
            calls,
        )
    }

    // @feature:keys.complete-date-priority
    @Test
    fun noCommandsNoKeys() {
        // A note (the core lists no commands for one), or none read yet: the keys go on.
        ui.card = CardRequest(task.copy(kind = "note"), CardOrigin.None)
        show(cmds = CommandsModel(emptyList()))
        assertFalse(press(KeyEvent.KEYCODE_C))
        assertFalse(press(KeyEvent.KEYCODE_2))
        assertEquals(emptyList<String>(), calls)
    }

    // @feature:keys.new-task
    @Test
    fun tOpensANewTaskBelowTheOpenOne() {
        ui.plusDrops = true
        ui.card = CardRequest(task, CardOrigin.None)
        show()
        assertTrue(press(KeyEvent.KEYCODE_T))
        assertEquals(null, ui.card?.task)
        assertEquals(Beside("t1", before = false), ui.card?.beside)
    }

    // @feature:keys.new-task @feature:keys.new-note-habit-section
    @Test
    fun tAndNWithNothingOpenAsThePlusDoes() {
        show()
        assertTrue(press(KeyEvent.KEYCODE_T))
        assertTrue(press(KeyEvent.KEYCODE_N))
        assertEquals(listOf("new task", "new note"), calls)
    }

    // @feature:keys.new-task @feature:keys.new-note-habit-section
    @Test
    fun tWithNothingOpenInAListGoesToItsTop() {
        val list = ListModel("l1", "Errands", ListOptions("section", "manual", "asc", DoneMode.Off, emptyList(), emptyList()), emptyList(), doneCount = 0)
        ui.listShown = list
        show()
        // At the end of its tasks without a section (the core's place, section none), as on the web.
        assertTrue(press(KeyEvent.KEYCODE_T))
        assertEquals(CardRequest(null, CardOrigin.None, ui.card!!.nonce, section = ""), ui.card)
        ui.card = null
        assertTrue(press(KeyEvent.KEYCODE_N))
        assertEquals("" to true, ui.card?.section to ui.card?.note)
        // A board: as the + does (its column in view).
        ui.card = null
        ui.listShown = list.copy(board = true)
        assertTrue(press(KeyEvent.KEYCODE_T))
        assertEquals(listOf("new task"), calls)
    }

    // @feature:notes.notebook
    @Test
    fun tInANotebookMakesANoteAsItsPlusDoes() {
        ui.listShown = ListModel("l1", "Ideas", ListOptions("none", "changed", "asc", DoneMode.Off, emptyList(), emptyList()), emptyList(), doneCount = 0, notebook = true)
        show()
        assertTrue(press(KeyEvent.KEYCODE_T))
        assertEquals(listOf("new note"), calls)
    }

    // @feature:keys.new-note-habit-section
    @Test
    fun iHAndS() {
        var sections = 0
        ui.addSection = { sections++ }
        show()
        assertTrue(press(KeyEvent.KEYCODE_I))
        assertTrue(ui.card?.inbox == true)
        ui.card = null
        assertTrue(press(KeyEvent.KEYCODE_H))
        assertTrue(press(KeyEvent.KEYCODE_S))
        assertEquals(listOf("new routine in null"), calls)
        assertEquals(1, sections)
    }

    // @feature:keys.new-note-habit-section
    @Test
    fun sWithATaskOpenIsTodayNotASection() {
        var sections = 0
        ui.addSection = { sections++ }
        ui.card = CardRequest(task, CardOrigin.None)
        show(cmds = commands)
        assertTrue(press(KeyEvent.KEYCODE_S))
        assertEquals(0, sections)
        assertEquals(listOf("t1: ${commands.commands[2]}"), calls)
    }

    // @feature:keys.complete-date-priority @feature:keys.new-task
    @Test
    fun aFieldKeepsTheTaskKeysToo() {
        ui.card = CardRequest(task, CardOrigin.None)
        show(cmds = commands)
        compose.onNodeWithTag("field").performClick()
        compose.waitForIdle()
        for (code in listOf(KeyEvent.KEYCODE_C, KeyEvent.KEYCODE_T, KeyEvent.KEYCODE_S, KeyEvent.KEYCODE_2)) assertTrue(press(code))
        compose.onNodeWithText("cts2").assertExists()
        assertEquals(emptyList<String>(), calls)
        assertEquals(task, ui.card?.task)
    }

    // @feature:keys.task-menu-keys
    @Test
    fun theOpenTasksMenuKeysPickItsEntries() {
        ui.card = CardRequest(task, CardOrigin.None)
        show(cmds = commands)
        val shift = KeyEvent.META_SHIFT_ON
        for ((code, meta) in listOf(
            KeyEvent.KEYCODE_A to 0, KeyEvent.KEYCODE_U to shift, KeyEvent.KEYCODE_A to shift,
            KeyEvent.KEYCODE_X to 0, KeyEvent.KEYCODE_POUND to 0, KeyEvent.KEYCODE_R to 0, KeyEvent.KEYCODE_U to 0,
            KeyEvent.KEYCODE_E to 0, KeyEvent.KEYCODE_W to 0, KeyEvent.KEYCODE_W to shift, KeyEvent.KEYCODE_AT to 0,
            KeyEvent.KEYCODE_P to 0, KeyEvent.KEYCODE_L to shift, KeyEvent.KEYCODE_F to shift, KeyEvent.KEYCODE_N to shift,
            KeyEvent.KEYCODE_FORWARD_DEL to 0,
        )) assertTrue("$code $meta", press(code, meta))
        assertEquals(
            listOf("subtask", "draw", "activity", "checklist", "tag", "comment", "attach", "evening", "when", "deadline", "assignee", "pin", "link", "follow", "convert", "delete").map { "menu $it" },
            calls,
        )
    }

    // @feature:keys.task-menu-keys
    @Test
    fun menuKeysWithNoTaskOpenOrInAFieldGoOn() {
        show()
        // (Backspace never deletes; with nothing open, Delete and these letters do nothing here.)
        for (code in listOf(KeyEvent.KEYCODE_FORWARD_DEL, KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_X, KeyEvent.KEYCODE_P)) assertFalse(press(code))
        assertEquals(emptyList<String>(), calls)
        ui.card = CardRequest(task, CardOrigin.None)
        compose.onNodeWithTag("field").performClick()
        compose.waitForIdle()
        for (code in listOf(KeyEvent.KEYCODE_X, KeyEvent.KEYCODE_P, KeyEvent.KEYCODE_E)) assertTrue(press(code))
        compose.onNodeWithText("xpe").assertExists()
        assertEquals(emptyList<String>(), calls)
    }
}
