package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.Progress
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
            },
            3,
        ),
    ),
    doneCount = 0,
)

/**
 * Folding a task's subtasks (the web's `subtask-count`, `ensydo:folded-subtasks`): the count of a
 * task with subtasks is a button that folds them; it's kept on the device, for every list, and
 * goes in the list's key, where the core leaves the subtasks out.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SubtaskFoldTest : NotesComposeTest() {
    // @feature:tasks.subtask-fold
    @Test
    fun aTapOnTheCountFoldsTheSubtasksAndDoesntOpenTheTask() {
        val toggled = CopyOnWriteArrayList<String>()
        val opened = CopyOnWriteArrayList<String>()
        rule.setContent {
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
        // Only a task with subtasks: Groceries' count is a checklist's.
        val counts = rule.onAllNodesWithTagCount("subtask-count")
        assertEquals(2, counts)
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("Subtasks: 1 of 2 done. Show or hide them")))
            .assert(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsActions.Collapse))
            .performClick()
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf("2 of 3 done (subtasks and checklist). Show or hide the subtasks")))
            .assert(SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsActions.Expand))
            .performClick()
        rule.waitForIdle()
        assertEquals(listOf("p", "q"), toggled)
        // A finger's tap just above or below the small count is still the count's (48 dp to the finger).
        rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.TestTag, "subtask-count"))[0].performTouchInput {
            assertTrue("the count is smaller than a finger: ${height}px", height < 40.dp.toPx())
            val off = height / 2 + 8.dp.toPx()
            click(center + Offset(0f, -off))
            click(center + Offset(0f, off))
        }
        rule.waitForIdle()
        assertEquals(listOf("p", "q", "p", "p"), toggled)
        assertTrue("the count's tap isn't the row's: $opened", opened.isEmpty())
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagCount(tag: String) =
        onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.TestTag, tag)).fetchSemanticsNodes().size

    private class Mem(var folded: List<String> = emptyList(), val slowFirst: Boolean = false) : ListStore {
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
            writes.incrementAndGet()
            this.folded = if (folded) this.folded + id else this.folded - id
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
        assertEquals(listOf("a", "p"), store.folded)
        vm.toggleSubtasks("a")
        wait { screens.watched.lastOrNull()?.takeIf { foldedIn(it) == listOf("p") } }
        assertEquals(listOf("p"), store.folded)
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
