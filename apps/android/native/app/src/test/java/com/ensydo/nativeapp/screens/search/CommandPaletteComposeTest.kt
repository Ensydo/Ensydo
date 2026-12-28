package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollToKey
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.SearchPick
import com.ensydo.nativeapp.ui.devOn
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Search's commands (the web's command palette), the core's: typed, the few that match (by their
 * words too); after `>`, all of them; with a task's card open, its actions; a tap runs one.
 */
class CommandPaletteComposeTest : NotesComposeTest() {
    // What the core answers while nothing it has matches.
    private val nothing = SearchModel(query = "", tasks = emptyList(), hiddenTasks = 0, lists = emptyList(), tags = emptyList(), hiddenTags = 0, recent = true)
    private val ran = mutableListOf<String>()
    private val sent = mutableListOf<String>()
    private var ids = emptyList<String>()

    // (The core's matcher in Kotlin: every word's letters in order in the label, or in one of the words as written, any case.)
    private val match = TextMatch { query, title, words ->
        query.lowercase().split(' ').filter { it.isNotEmpty() }.all { w ->
            var at = 0
            words.any { it.lowercase().contains(w) } ||
                w.all { ch -> title.lowercase().indexOf(ch, at).let { i -> if (i < 0) false else { at = i + 1; true } } }
        }
    }

    // The core's commands screen as it answers it (screens/commands.rs), with task "a" open or none.
    private fun json(task: Boolean): JSONObject {
        val taskOnes = """
            {"kind":"complete","done":false,"words":["cmd_complete"]},
            {"kind":"wontDo","words":["cmd_wontdo"]},
            {"kind":"date","day":"today","start":{"days":0}},
            {"kind":"date","day":"tomorrow","start":{"days":1}},
            {"kind":"date","day":"nextWeek","start":{"days":4}},
            {"kind":"date","day":"none","start":null},
            {"kind":"duplicate","words":["cmd_copy"]},
            {"kind":"priority","level":0},{"kind":"priority","level":1},{"kind":"priority","level":2},{"kind":"priority","level":3},
            {"kind":"move","listId":"l2","name":"Errands","words":["cmd_move"]},
        """.takeIf { task }.orEmpty()
        return JSONObject(
            """{"screen":"commands","commands":[$taskOnes
            {"kind":"newTask"},{"kind":"go","place":"inbox","listId":"inbox"},{"kind":"go","place":"today"},
            {"kind":"go","place":"upcoming"},{"kind":"go","place":"habits"},{"kind":"go","place":"calendar"},
            {"kind":"go","place":"updates"},{"kind":"go","place":"reminders"},{"kind":"go","place":"activity"},
            {"kind":"go","place":"completed"},{"kind":"settings"}]}""",
        )
    }

    private fun show(task: Boolean = false, dev: DevState = DevState()) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalTextMatch provides match, LocalDev provides dev) {
                FloatSearchContent(
                    "",
                    nothing,
                    emptyList(),
                    SearchPick(
                        {}, {},
                        onGo = { ran += "go ${it.value}" },
                        onNewTask = { ran += "new task" },
                        onSettings = { ran += "settings" },
                        onReminders = { ran += "reminders" },
                        onUpdates = { ran += "updates" },
                        onCompleted = { ran += "completed" },
                        onActivity = { ran += "activity" },
                        onAsk = { ran += "ask" },
                        onTask = { ran += "task $it" },
                    ),
                    onType = { sent += it },
                    onPick = { "" },
                    onUnpick = {},
                    onRemember = {},
                    onClose = {},
                    animate = false,
                    commands = CommandsModel.parse(json(task)),
                )
            }
        }
    }

    private fun shown(id: String) = rule.await { rule.onAllNodes(hasTestTag("search-command-$id")).fetchSemanticsNodes().isNotEmpty() }

    // @feature:views.command-palette
    @Test
    fun aCommandTypedGoesThere() {
        show()
        rule.onNodeWithTag("search-input").performTextInput("go tod")
        shown("go-today")
        // Only what matches.
        rule.onNodeWithTag("search-command-settings").assertDoesNotExist()
        rule.onNode(hasTestTag("search-command-go-today") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("go today"), ran)
    }

    // @feature:views.command-palette
    @Test
    fun aLeadingAngleListsEveryGoToTheWebHas() {
        show()
        rule.onNodeWithTag("search-input").performTextInput(">")
        shown("new-task")
        // (Nothing for the core to search.)
        assertEquals(listOf(""), sent)
        // Every one, scrolled to in the results' list: each Go to the web has.
        val list = rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("search-results")))
        listOf("inbox", "today", "upcoming", "habits", "calendar", "updates", "reminders", "activity", "completed").forEach { list.performScrollToKey("command:go-$it") }
        list.performScrollToKey("command:go-reminders")
        rule.onNode(hasTestTag("search-command-go-reminders") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("reminders"), ran)
    }

    // @feature:views.command-palette
    @Test
    fun goToUpdatesOpensUpdates() {
        show()
        rule.onNodeWithTag("search-input").performTextInput(">")
        shown("new-task")
        val list = rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("search-results")))
        list.performScrollToKey("command:go-updates")
        rule.onNode(hasTestTag("search-command-go-updates") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("updates"), ran)
    }

    // @feature:views.command-palette
    // @feature:history.activity
    @Test
    fun goToActivityOpensIt() {
        show()
        rule.onNodeWithTag("search-input").performTextInput(">activ")
        shown("go-activity")
        rule.onNode(hasTestTag("search-command-go-activity") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("activity"), ran)
    }

    // @feature:views.command-palette
    // @feature:ask.ask
    @Test
    fun askIsACommandOnlyWhileItIsOn() {
        val dev = mutableStateOf(DevState())
        rule.setContent { CompositionLocalProvider(LocalDev provides dev.value) { ids = paletteCommands(CommandsModel.parse(json(false)), devOn(DevSwitches.Ask)).map { it.id } } }
        rule.waitForIdle()
        assertFalse("ask" in ids)
        dev.value = DevState().with(DevSwitches.Ask, true)
        rule.waitForIdle()
        assertTrue("ask" in ids)
    }

    // @feature:views.command-palette
    // @feature:ask.ask
    @Test
    fun askFoundByItsOtherNameOpensIt() {
        show(dev = DevState().with(DevSwitches.Ask, true))
        rule.onNodeWithTag("search-input").performTextInput("ki")
        shown("ask")
        rule.onNode(hasTestTag("search-command-ask") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("ask"), ran)
    }

    // @feature:views.command-palette
    @Test
    fun goToCompletedOpensIt() {
        show()
        rule.onNodeWithTag("search-input").performTextInput(">compl")
        shown("go-completed")
        rule.onNode(hasTestTag("search-command-go-completed") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("completed"), ran)
    }

    // @feature:views.command-palette
    @Test
    fun whatMatchesNoCommandShowsNone() {
        show()
        rule.onNodeWithTag("search-input").performTextInput("new")
        shown("new-task")
        rule.onNodeWithTag("search-input").performTextReplacement("qqqzz")
        rule.await { rule.onAllNodes(hasTestTag("search-command-new-task")).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithTag("search-results").assertDoesNotExist()
    }

    // With a task's card open, nothing typed lists its actions (not Move to, found by typing); a
    // tap runs the core's command for it.
    // @feature:views.command-palette
    @Test
    fun anOpenTasksActionsShowWithNothingTyped() {
        show(task = true)
        shown("complete")
        rule.onNodeWithTag("search-command-move-l2").assertDoesNotExist()
        rule.onNodeWithTag("search-command-settings").assertDoesNotExist()
        val list = rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("search-results")))
        list.performScrollToKey("command:priority-3")
        rule.onNode(hasTestTag("search-command-priority-3") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("task ${CoreCommand.Priority(3)}"), ran)
    }

    // A command is found by its more words too ("copy" finds Duplicate), and Move to by typing.
    // @feature:views.command-palette
    @Test
    fun aCommandIsFoundByItsWords() {
        show(task = true)
        rule.onNodeWithTag("search-input").performTextInput("copy")
        shown("duplicate")
        rule.onNodeWithTag("search-input").performTextReplacement("errands")
        shown("move-l2")
        rule.onNode(hasTestTag("search-command-move-l2") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf("task ${CoreCommand.Move("l2", "Errands", listOf("cmd_move"))}"), ran)
    }

    // What a task command sends: the core's batch event on that task.
    @Test
    fun aTaskCommandSendsTheBatchsEvent() {
        val events = CopyOnWriteArrayList<JSONObject>()
        val core = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                events.add(event())
            }
        }
        val model = CommandsModel.parse(json(task = true))
        for (c in model.commands.take(12)) sendTaskCommand(core, "a", c)
        val shown = events.map { e ->
            e.getString("event") + " " + e.getJSONArray("ids").getString(0) + listOf("start", "priority", "listId", "series")
                .filter { e.has(it) }.joinToString("") { " $it=" + e.get(it) }
        }
        assertEquals(
            listOf(
                "complete a",
                "wontDo a series=false",
                "date a start={\"days\":0}",
                "date a start={\"days\":1}",
                "date a start={\"days\":4}",
                "date a start=null",
                "duplicate a",
                "priority a priority=0",
                "priority a priority=1",
                "priority a priority=2",
                "priority a priority=3",
                "move a listId=l2",
            ),
            shown,
        )
        assertEquals(setOf("batch"), events.map { it.getString("feature") }.toSet())
        // The app's own commands send nothing.
        sendTaskCommand(core, "a", CoreCommand.Settings)
        assertEquals(12, events.size)
    }
}
