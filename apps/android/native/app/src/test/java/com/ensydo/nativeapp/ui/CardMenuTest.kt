package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The task card's ⋯ (the band's last action before ✓) and its sheet: what's in it, in what order, and what a tap does. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardMenuTest {
    private val compose = createComposeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private var task = TaskRow("t1", "Send the invoice", done = false, listId = "inbox")
    private val calls = mutableListOf<String>()

    private fun show(startMore: Boolean = false, pinned: Boolean = false, priority: Int = 0, actions: Boolean = false) {
        compose.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    var open by remember { mutableStateOf(true) }
                    if (open) {
                        TaskCardOverlay(
                            req = CardRequest(task, CardOrigin.None),
                            listName = "Inbox",
                            inInbox = true,
                            rowRect = { null },
                            onSave = {},
                            onRename = { _, _ -> },
                            facts = CardFacts(pinned = pinned, priority = priority),
                            onDone = { flash ->
                                calls += "closed:$flash"
                                open = false
                            },
                            onCheckOff = { calls += "done:$it" },
                            onUncheck = { calls += "undone:$it" },
                            onPin = { t, on -> calls += "pin:${t.id}:$on" },
                            onDelete = { calls += "delete:${it.id}" },
                            onPriority = if (actions) { t, p -> calls += "priority:${t.id}:$p" } else null,
                            onConvert = if (actions) { t, note -> calls += "convert:${t.id}:$note" } else null,
                            onDuplicate = if (actions) { t -> calls += "duplicate:${t.id}" } else null,
                            onUnnest = if (actions) { t -> calls += "unnest:${t.id}" } else null,
                            // Another feature's entry, as the lists worker's Move to.
                            moreEntries = listOf(CardMenuEntry("move", "Move to…", LucidePaths.FolderInput) { calls += "move" }),
                            startMore = startMore,
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    /** The sheet's heading and entries, top to bottom. */
    private fun tags(): List<String> {
        val tag = androidx.compose.ui.semantics.SemanticsProperties.TestTag
        return compose.onAllNodes(androidx.compose.ui.test.SemanticsMatcher("tagged") { tag in it.config }, useUnmergedTree = true)
            .fetchSemanticsNodes()
            .map { it.config[tag] }
            .filter { it == "more-menu" || it.startsWith("menu-") }
    }

    // @feature:tasks.context-menu
    @Test
    fun theSheetListsTheCardsEntriesAndAnotherFeatures() {
        show()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        assertEquals(listOf("more-menu", "menu-done", "menu-pin", "menu-move", "menu-delete"), tags())
    }

    // @feature:tasks.unnest
    @Test
    fun aSubtasksMoreMakesItANormalTaskAndTheCardStays() {
        task = task.copy(parent = "p1")
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-unnest", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("unnest:t1"), calls)
        compose.onNodeWithTag("card-title").assertExists()
    }

    // @feature:tasks.unnest
    @Test
    fun aTopLevelTaskHasNoMakeItATask() {
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        assertTrue("menu-unnest" !in tags())
    }

    // @feature:tasks.pin
    @Test
    fun pinPinsAndTheCardStays() {
        show()
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-pin", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("pin:t1:true"), calls)
        compose.onNodeWithTag("card-title").assertExists()
    }

    // @feature:tasks.delete
    @Test
    fun deleteClosesTheCardFirst() {
        show()
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-delete", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        // Closed first, fading (no row to flash: it goes), then deleted.
        assertEquals(listOf("closed:null", "delete:t1"), calls)
        compose.onNodeWithTag("card-title").assertDoesNotExist()
    }

    // @feature:tasks.complete
    @Test
    fun doneClosesTheCardAndTicksItOff() {
        show()
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-done", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("closed:null", "done:t1"), calls)
    }

    // @feature:tasks.priority
    @Test
    fun withNoPriorityMoreOffersThePickerAndTheCardStays() {
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-priority", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("priority-menu", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("menu-priority-3", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("priority:t1:3"), calls)
        compose.onNodeWithTag("card-title").assertExists()
    }

    // @feature:tasks.priority
    @Test
    fun aSetPrioritysChipOpensThePickerAndCanClearIt() {
        show(priority = 2, actions = true)
        compose.onNodeWithTag("detail-priority").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-priority-0", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("priority:t1:0"), calls)
        // Set: the chip picks it, so ⋯ doesn't offer it twice.
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-priority", useUnmergedTree = true).assertDoesNotExist()
    }

    // @feature:tasks.convert-note
    @Test
    fun anOpenTaskTurnsIntoANote() {
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-to-note", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("convert:t1:true"), calls)
    }

    // @feature:tasks.convert-note
    @Test
    fun aNoteTurnsBackIntoATask() {
        task = task.copy(kind = "note")
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-to-task", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("convert:t1:false"), calls)
    }

    // @feature:tasks.duplicate
    @Test
    fun duplicateClosesTheCardOntoTheOriginalAndCopiesIt() {
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-duplicate", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        // Closed first (no row here to ride back to), then copied: the copy shows right below it.
        assertEquals(listOf("closed:null", "duplicate:t1"), calls)
    }

    // @feature:tasks.convert-note
    @Test
    fun aDoneTaskOffersNoTurnInto() {
        task = task.copy(done = true)
        show(actions = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-to-note", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun aDoneTaskOffersNotDone() {
        task = task.copy(done = true)
        show()
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-done", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("closed:null", "undone:t1"), calls)
    }

    @Test
    fun aPinnedTaskOffersUnpin() {
        show(pinned = true)
        compose.onNodeWithTag("detail-more").performClick()
        compose.onNodeWithTag("menu-pin", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals(listOf("pin:t1:false"), calls)
    }

    @Test
    fun screenshot() {
        show(startMore = true)
        captureScreenRoboImage("screenshots/task-card-more-light.png")
    }
}
