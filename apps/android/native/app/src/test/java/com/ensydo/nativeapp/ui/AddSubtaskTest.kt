package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.geometry.Offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.awaitNotes
import com.ensydo.nativeapp.testing.composeRule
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

/**
 * "Add a subtask" on a task's card, as the web's (nYfbIAnv): the field under the subtasks, Enter
 * sends it to the core and keeps the field for the next one, and the ⋯ sheet's Subtask opens it
 * on a task without any.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class AddSubtaskTest {
    private val compose = composeRule()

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

    private val task = TaskRow("t1", "Plan the trip", done = false, listId = "l1")
    private val subs = listOf(
        TaskRow("s1", "Book the flights", done = false, listId = "l1"),
        TaskRow("s2", "Renew the passport", done = true, listId = "l1"),
    )
    /** The card's subtasks, as the core's next answer brings them. */
    private var rows by mutableStateOf(subs)
    private val sent = mutableListOf<String>()
    private lateinit var root: android.view.View
    private lateinit var focus: androidx.compose.ui.focus.FocusManager

    private val notes = """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"","spans":[],"links":[]}]}"""
    private val core = object : NotesCore {
        override fun open(markdown: String) = notes
        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }

    private fun show(card: TaskRow = task, subtasks: List<TaskRow> = subs, look: String? = null) {
        rows = subtasks
        compose.setContent { Card(card, look) }
    }

    @Composable
    private fun Card(card: TaskRow, look: String?) {
        Looked(look) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                root = LocalView.current
                focus = LocalFocusManager.current
                // As App.kt provides it.
                CompositionLocalProvider(LocalAddSubtask provides { parent, text -> sent += "$parent:$text" }) {
                TaskCardOverlay(
                    req = CardRequest(card, CardOrigin.None),
                    listName = "Travel",
                    inInbox = false,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    body = "",
                    notesCore = core,
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                    subtasks = rows,
                    subtaskProgress = if (rows.isEmpty()) null else Progress(1, rows.size),
                )
                }
            }
        }
    }

    // @feature:tasks.subtasks
    @Test
    fun enterAddsOneAndTheFieldStaysForTheNext() {
        show()
        compose.waitForIdle()
        val field = compose.onNodeWithTag("subtask-add")
        field.performClick()
        field.performTextInput("Pack")
        field.performImeAction()
        field.performTextInput("Water the plants")
        field.performImeAction()
        // Blank: nothing goes.
        field.performImeAction()
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack", "t1:Water the plants"), sent)
        field.assertIsFocused()
        assertEquals("", field.fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
    }

    // Android ends the app once it's left, the field still in focus (8nq2R9Xq): on a task without subtasks
    // the field is open again with the line in it, not added as well.
    // @feature:tasks.subtasks
    @Test
    fun aSubtaskNotAddedYetIsThereAfterTheAppWasEnded() {
        val owner = object : LifecycleOwner {
            override val lifecycle = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
        }
        rows = emptyList()
        val restore = StateRestorationTester(compose)
        val lines = memoryLines()
        restore.setContent { CompositionLocalProvider(LocalLifecycleOwner provides owner, LocalCardLines provides lines) { Card(task, null) } }
        compose.waitForIdle()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNode(hasTestTag("menu-subtask") and inSight, useUnmergedTree = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").performClick()
        compose.onNodeWithTag("subtask-add").performTextInput("Pack the ba")
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        restore.emulateSavedInstanceStateRestore()
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        compose.awaitNotes()
        assertEquals("Pack the ba", compose.onNodeWithTag("subtask-add").fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        assertEquals(emptyList<String>(), sent)
    }

    // A key right after Enter, before the screen has drawn the empty field: it's the next one's, and
    // the one just sent isn't added a second time as the field is left.
    // @feature:tasks.subtasks
    @Test
    fun aKeyRightAfterEnterDoesNotAddItTwice() {
        show()
        compose.waitForIdle()
        val field = compose.onNodeWithTag("subtask-add")
        field.performClick()
        field.performTextInput("Pack")
        compose.waitForIdle()
        enterThen(field, Key.Backspace)
        compose.runOnUiThread { focus.clearFocus() }
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack"), sent)
        field.performClick()
        field.performTextInput("Water")
        compose.waitForIdle()
        enterThen(field, Key.X)
        compose.runOnUiThread { focus.clearFocus() }
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack", "t1:Water", "t1:x"), sent)
    }

    // Many of them, the card at its tallest: each new row pushes the field down, and it stays over the bottom row.
    // @feature:tasks.subtasks
    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun theFieldStaysInSightAsRowsComeAboveIt() {
        show(subtasks = List(12) { TaskRow("s$it", "Step $it", done = false, listId = "l1") })
        compose.awaitNotes()
        val field = compose.onNodeWithTag("subtask-add")
        fun hidden() = field.fetchSemanticsNode().let { it.positionInRoot.y + it.size.height } -
            compose.onNodeWithTag("card-band").fetchSemanticsNode().positionInRoot.y
        field.performTextInput("Pack")
        compose.waitForIdle()
        assertTrue("under the bottom row by ${hidden()} before", hidden() <= 0f)
        repeat(3) {
            field.performImeAction()
            rows = rows + TaskRow("new$it", "New $it", done = false, listId = "l1")
            compose.waitForIdle()
            assertTrue("under the bottom row by ${hidden()} after ${it + 1}", hidden() <= 0f)
            field.assertIsFocused()
            field.performTextInput("Next")
            compose.waitForIdle()
        }
    }

    // TalkBack reads what the field is for.
    // @feature:tasks.subtasks
    @Test
    fun theFieldSaysWhatItIsFor() {
        show()
        compose.waitForIdle()
        val said = compose.onNodeWithTag("subtask-add").fetchSemanticsNode().config[SemanticsProperties.ContentDescription]
        assertEquals(listOf("Add a subtask"), said)
    }

    // Typed and left without Enter (the card's ✓): kept, as the web adds it on blur.
    // @feature:tasks.subtasks
    @Test
    fun theCardsCheckKeepsOneStillBeingTyped() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").performClick()
        compose.onNodeWithTag("subtask-add").performTextInput("Pack")
        compose.onNodeWithTag("new-task-save").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack"), sent)
    }

    // @feature:tasks.subtasks
    @Test
    fun theMoreSheetsSubtaskOpensTheFieldOnATaskWithoutAny() = moreSheetsSubtaskOpensTheField(null)

    // The all-at-once menu's Subtask tile (Settings › Developer) is the same entry, once.
    // @feature:tasks.subtasks
    @Test
    fun theAllAtOnceMenusSubtaskTileOpensTheField() = moreSheetsSubtaskOpensTheField("D")

    private fun moreSheetsSubtaskOpensTheField(look: String?) {
        show(subtasks = emptyList(), look = look)
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").assertDoesNotExist()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        assertEquals(1, compose.onAllNodesWithTag("menu-subtask", useUnmergedTree = true).fetchSemanticsNodes().size)
        compose.onNode(hasTestTag("menu-subtask") and inSight, useUnmergedTree = true).performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTagCount("subtask-add") == 1 }
        compose.waitForIdle()
        val field = compose.onNodeWithTag("subtask-add")
        field.assertIsFocused()
        field.performTextInput("Book the flights")
        field.performImeAction()
        compose.waitForIdle()
        assertEquals(listOf("t1:Book the flights"), sent)
    }

    // Opened and left empty on a task without subtasks: it closes again.
    // @feature:tasks.subtasks
    @Test
    fun leftEmptyOnATaskWithoutAnyItCloses() {
        show(subtasks = emptyList())
        compose.waitForIdle()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNode(hasTestTag("menu-subtask") and inSight, useUnmergedTree = true).performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTagCount("subtask-add") == 1 }
        compose.waitForIdle()
        compose.onNodeWithTag("new-task-save").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").assertDoesNotExist()
        assertEquals(emptyList<String>(), sent)
    }

    // Typed and left on a task without subtasks yet: it's added and the field stays, so the section
    // doesn't go and come back with the new subtask.
    // @feature:tasks.subtasks
    @Test
    fun leftWithOneTypedTheFieldStays() {
        show(subtasks = emptyList())
        compose.waitForIdle()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNode(hasTestTag("menu-subtask") and inSight, useUnmergedTree = true).performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithTagCount("subtask-add") == 1 }
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").performTextInput("Pack")
        compose.runOnUiThread { focus.clearFocus() }
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack"), sent)
        compose.onNodeWithTag("subtask-add").assertExists()
    }

    // A note has no subtasks (the web's `!note`): no field, and ⋯ offers no Subtask.
    // @feature:tasks.subtasks
    @Test
    fun aNoteHasNoFieldAndNoSubtaskEntry() {
        show(card = task.copy(kind = "note"), subtasks = emptyList())
        compose.waitForIdle()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-subtask", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag("subtask-add").assertDoesNotExist()
    }

    // Typed and left by Back: kept, as the web adds it when the details close.
    // @feature:tasks.subtasks
    @Test
    fun backKeepsOneStillBeingTyped() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").performClick()
        compose.onNodeWithTag("subtask-add").performTextInput("Pack")
        compose.runOnUiThread { (root.context as androidx.activity.ComponentActivity).onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack"), sent)
    }

    // Typed and left by a tap on the veil over the page: kept too.
    // @feature:tasks.subtasks
    @Test
    fun theVeilKeepsOneStillBeingTyped() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("subtask-add").performClick()
        compose.onNodeWithTag("subtask-add").performTextInput("Pack")
        compose.onRoot().performTouchInput { click(Offset(centerX, 40f)) }
        compose.waitForIdle()
        assertEquals(listOf("t1:Pack"), sent)
    }

    // What the view model sends: the core's `add` `subtask` event (tests/add.rs reads the same).
    @Test
    fun theEventIsTheCoresSubtaskEvent() {
        assertEquals(
            """{"feature":"add","event":"subtask","now":5,"parent":"t1","text":"Pack"}""",
            subtaskEvent("t1", "Pack", 5).toString(),
        )
        assertEquals(
            """{"feature":"add","event":"subtask","now":5,"parent":"t1","text":"Pack","asWritten":true}""",
            subtaskEvent("t1", "Pack", 5, asWritten = true).toString(),
        )
    }

    @Test
    fun screenshotLight() {
        show()
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-add-subtask-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-add-subtask-dark.png")
    }
}

private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagCount(tag: String) =
    onAllNodes(androidx.compose.ui.test.hasTestTag(tag)).fetchSemanticsNodes().size

/** Enter and then [key] on a keyboard with keys, both before the next frame. */
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
internal fun enterThen(field: SemanticsNodeInteraction, key: Key) = field.performKeyInput {
    keyDown(Key.Enter)
    keyUp(Key.Enter)
    keyDown(key)
    keyUp(key)
}
