package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.RowWhen
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

private val LONG = TaskRow(
    "r", "Renovate the bathroom upstairs before the in-laws come to stay over the holidays", false,
    start = DateFact("2026-12-18", null, 2, "weekday"), progress = Progress(3, 5),
    `when` = RowWhen(false, DateFact("2026-12-18", null, 2, "weekday"), "date", "plain", repeat = false, calendar = true, bell = false),
    who = CardAssignee("ana", "Ana", false, "teal", "A"),
)

/** A list with a parent and its subtasks, [folded] or not, as the core lays it out. */
internal fun foldList(folded: Boolean) = ListModel(
    id = "l",
    name = "Home",
    options = ListOptions("section", "manual", "asc", DoneMode.Off, listOf("section"), listOf("manual")),
    parts = listOf(
        ListPart(
            "none",
            null,
            buildList {
                add(PartRow(TaskRow("p", "Clean up", false, progress = Progress(1, 2)), 0, fold = folded))
                if (!folded) {
                    add(PartRow(TaskRow("k1", "Kitchen", true), 1))
                    add(PartRow(TaskRow("k2", "Garage", false), 1))
                }
                add(PartRow(TaskRow("q", "Pack", false, progress = Progress(2, 3), subtasks = Progress(0, 1)), 0, fold = true))
                add(PartRow(TaskRow("c", "Groceries", false, progress = Progress(1, 4)), 0))
                // A long title with a date and an assignee: it wraps and stops before the arrow.
                add(PartRow(LONG, 0, fold = true))
            },
            3,
        ),
    ),
    doneCount = 0,
)

/**
 * Folding a task's subtasks (the web's `subtask-count`, `ensydo:folded-subtasks`): a task with
 * subtasks has an arrow at its row's end that folds them, and its count does too; it's kept on the
 * device, for every list, and goes in the list's key, where the core leaves the subtasks out.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SubtaskFoldTest : NotesComposeTest() {
    private fun show(toggled: MutableList<String>, opened: MutableList<String>) = rule.setContent {
        EnsydoTheme {
            val c = LocalColors.current
            CompositionLocalProvider(LocalFoldSubtasks provides { id: String -> toggled.add(id) }) {
                Box(Modifier.fillMaxSize().background(c.background)) {
                    ListContent(
                        ScreenState.Ready(foldList(folded = false)), emptySet(), Chrome(), PageHead("Home", LucidePaths.List, c.foreground), "route-list",
                        rememberLazyListState(), { opened.add(it.id) }, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
            }
        }
    }

    private fun tagged(tag: String) = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.TestTag, tag))

    // @feature:tasks.subtask-fold
    @Test
    fun aTapOnTheArrowFoldsTheSubtasksAndDoesntOpenTheTask() {
        val toggled = CopyOnWriteArrayList<String>()
        val opened = CopyOnWriteArrayList<String>()
        show(toggled, opened)
        // Only a task with subtasks: Groceries' count is a checklist's, and it has no arrow.
        assertEquals(3, rule.onAllNodesWithTagCount("subtask-fold"))
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("Subtasks: 1 of 2 done. Show or hide them")))
            .assert(SemanticsMatcher.keyIsDefined(SemanticsActions.Collapse))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.TestTag, "subtask-fold"))
            .performClick()
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("2 of 3 done (subtasks and checklist). Show or hide the subtasks")))
            .assert(SemanticsMatcher.keyIsDefined(SemanticsActions.Expand))
            .performClick()
        rule.waitForIdle()
        assertEquals(listOf("p", "q"), toggled)
        // A finger's tap just above, below or beside the small arrow is still the arrow's (48 dp to the finger).
        tagged("subtask-fold")[0].performTouchInput {
            assertTrue("the arrow is smaller than a finger: ${width}x${height}px", height < 40.dp.toPx() && width < 40.dp.toPx())
            val off = height / 2 + 8.dp.toPx()
            click(center + Offset(0f, -off))
            click(center + Offset(0f, off))
            click(center + Offset(-(width / 2 + 8.dp.toPx()), 0f))
        }
        rule.waitForIdle()
        assertEquals(listOf("p", "q", "p", "p", "p"), toggled)
        assertTrue("the arrow's tap isn't the row's: $opened", opened.isEmpty())
    }

    // The count folds them too, as on the web; TalkBack has the arrow for it.
    // @feature:tasks.subtask-fold
    @Test
    fun aTapOnTheCountFoldsThemToo() {
        val toggled = CopyOnWriteArrayList<String>()
        val opened = CopyOnWriteArrayList<String>()
        show(toggled, opened)
        assertEquals(3, rule.onAllNodesWithTagCount("subtask-count"))
        tagged("subtask-count")[0]
            .assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.HideFromAccessibility))
            .performClick()
        // A finger's tap just above or below the small count is still the count's.
        tagged("subtask-count")[1].performTouchInput {
            assertTrue("the count is smaller than a finger: ${height}px", height < 40.dp.toPx())
            val off = height / 2 + 8.dp.toPx()
            click(center + Offset(0f, -off))
            click(center + Offset(0f, off))
        }
        rule.waitForIdle()
        assertEquals(listOf("p", "q", "q"), toggled)
        assertTrue("the count's tap isn't the row's: $opened", opened.isEmpty())
    }

    // Every arrow at the row's end, in one column; the long title wraps before it, and rows without
    // one keep their width.
    // @feature:tasks.subtask-fold
    @Test
    fun theArrowsStandInOneColumnAtTheRowsEnd() {
        show(CopyOnWriteArrayList(), CopyOnWriteArrayList())
        val arrows = tagged("subtask-fold").fetchSemanticsNodes().map { it.boundsInRoot }
        assertEquals(3, arrows.size)
        arrows.forEach { assertEquals(arrows[0].right, it.right, 0.5f) }
        for (id in listOf("p", "q", "r")) {
            val row = rule.onNodeWithTag("task-$id").fetchSemanticsNode().boundsInRoot
            val arrow = arrows.single { it.top >= row.top && it.bottom <= row.bottom }
            // At the end, less than the row's own room away from it.
            assertTrue("$id's arrow isn't at its row's end: $arrow in $row", row.right - arrow.right < 24.dp.value * rule.density.density)
        }
        // Its details (the assignee last) stop before the arrow.
        val face = rule.onNodeWithTag("row-assignee", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("the long row's details run under its arrow: $face", face.right <= arrows.minOf { it.left })
        rule.onNodeWithTag("task-r").fetchSemanticsNode().let { r ->
            val title = rule.onNodeWithText(LONG.title, substring = true, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertTrue("the long title runs under its arrow: $title", title.right <= arrows.minOf { it.left })
            assertTrue("the long title doesn't wrap: $title in ${r.boundsInRoot}", title.height > 30.dp.value * rule.density.density)
        }
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagCount(tag: String) =
        onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.TestTag, tag)).fetchSemanticsNodes().size

    private class Mem(@Volatile var folded: List<String> = emptyList(), val slowFirst: Boolean = false) : ListStore {
        val writes = java.util.concurrent.atomic.AtomicInteger()
        override fun look(listId: String) = ListLook()
        override fun saveLook(listId: String, look: ListLook) = Unit
        override fun defaultView(): ViewConfig? = null
        override val defaultViews = MutableSharedFlow<ViewConfig>(replay = 1)
        override fun saveDefaultView(view: ViewConfig) = Unit
        override fun folded() = emptySet<String>()
        override fun saveFolded(keys: Set<String>) = Unit
        override fun foldedSubtasks() = folded
        override val foldedSubtaskChanges = MutableSharedFlow<List<String>>(replay = 1, onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST)
        override fun setSubtasksFolded(id: String, folded: Boolean) {
            if (slowFirst && writes.get() == 0) Thread.sleep(100)
            this.folded = if (folded) this.folded + id else this.folded - id
            writes.incrementAndGet()
            foldedSubtaskChanges.tryEmit(this.folded)
        }
    }

    /** The core's screens: a list's, and the cards of tasks with [parents]. */
    private class Keys(val parents: Map<String, String> = emptyMap()) : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable {}
        }
        override fun read(key: String): String = JSONObject(key).takeIf { it.optString("screen") == "task" }?.let { k ->
            JSONObject().put("id", k.getString("id")).apply { parents[k.getString("id")]?.let { put("parent", it) } }.toString()
        } ?:
            """{"screen":"list","id":"l","name":"Home","options":{"group":"section","sort":"manual","dir":"asc","doneMode":"off",""" +
                """"groupings":[],"sortings":[]},"sections":[],"rows":[],"groups":[],"done":[],"doneSubtasks":0,"parts":[]}"""
        override fun send(event: () -> JSONObject) = Unit
    }

    private fun <T> wait(check: () -> T?): T = runBlocking {
        withTimeoutOrNull(5_000) {
            var v = check()
            while (v == null) { kotlinx.coroutines.delay(10); v = check() }
            v
        } ?: throw AssertionError("never came: ${Throwable().stackTrace.firstOrNull { it.className.endsWith("SubtaskFoldTest") && !it.methodName.startsWith("wait") }}")
    }

    private fun foldedIn(key: String) = JSONObject(key).optJSONObject("look")?.optJSONArray("foldedSubtasks")?.let { a -> List(a.length()) { a.getString(it) } }

    // Folded on one list, kept for every list on the device and sent in the key; never in the list's own look.
    // @feature:tasks.subtask-fold
    @Test
    fun foldingIsKeptOnTheDeviceAndGoesInTheKey() {
        val store = Mem(listOf("a"))
        val screens = Keys()
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        wait { screens.watched.lastOrNull()?.takeIf { foldedIn(it) == listOf("a") } }
        vm.toggleSubtasks("p")
        wait { screens.watched.lastOrNull()?.takeIf { foldedIn(it) == listOf("a", "p") } }
        // (The key has it at once, the device a moment later: it's saved beside.)
        wait { store.folded.takeIf { it == listOf("a", "p") } }
        vm.toggleSubtasks("a")
        wait { screens.watched.lastOrNull()?.takeIf { foldedIn(it) == listOf("p") } }
        wait { store.folded.takeIf { it == listOf("p") } }
        // Another list's page folding hears of it too.
        store.setSubtasksFolded("x", true)
        wait { screens.watched.lastOrNull()?.takeIf { foldedIn(it) == listOf("p", "x") } }
        assertTrue(ListLook(foldedSubtasks = listOf("p")).toJson(keep = true).length() == 0)
    }

    // A fold then an unfold right after it are saved in that order: the last tap's is what stays.
    // @feature:tasks.subtask-fold
    @Test
    fun quickTapsAreSavedInTheirOrder() {
        val store = Mem(slowFirst = true)
        val vm = ListViewModel(Keys(), "l", store, Dispatchers.Default)
        wait { vm.look.value }
        vm.toggleSubtasks("p")
        vm.toggleSubtasks("p")
        wait { store.writes.get().takeIf { it == 2 } }
        assertEquals(emptyList<String>(), store.folded)
    }

    // "Show in list" for a subtask under folded tasks unfolds them first (`navigation.svelte.ts` `unfoldFor`).
    // @feature:tasks.subtask-fold
    @Test
    fun showingASubtaskUnfoldsItsParents() {
        val store = Mem(listOf("p", "k1", "x"))
        val screens = Keys(mapOf("k2" to "k1", "k1" to "p"))
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        wait { vm.look.value?.takeIf { it.foldedSubtasks.isNotEmpty() } }
        vm.unfoldFor("q")
        vm.unfoldFor("k2")
        // (Its cards are watched while read: the list's key is the last that isn't one.)
        wait { store.folded.takeIf { it == listOf("x") } }
        wait { screens.watched.lastOrNull { JSONObject(it).optString("screen") != "task" }?.takeIf { foldedIn(it) == listOf("x") } }
        assertEquals(listOf("x"), store.folded)
    }

    // As the web keeps `ensydo:folded-subtasks`: a JSON array of task ids.
    // @feature:tasks.subtask-fold
    @Test
    fun theDeviceKeepsThemAsAJsonArray() {
        val app = ApplicationProvider.getApplicationContext<android.content.Context>()
        val store = PrefsListStore(app)
        store.setSubtasksFolded("p", true)
        store.setSubtasksFolded("q", true)
        store.setSubtasksFolded("p", false)
        store.setSubtasksFolded("q", true)
        val kept = app.getSharedPreferences("list-looks", android.content.Context.MODE_PRIVATE).getString("folded-subtasks", null)
        assertEquals(JSONArray(listOf("q")).toString(), kept)
        assertEquals(listOf("q"), PrefsListStore(app).foldedSubtasks())
        assertEquals(listOf("q"), PrefsListStore(app).deviceLook("l").foldedSubtasks)
    }
}
