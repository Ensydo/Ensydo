package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.awaitNotes
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A task's card with no notes says "Add a note" where they'd go, as the web's editor does. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardNotePlaceholderTest {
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

    private val task = TaskRow("t1", "Nothing set", done = false, listId = "inbox")

    // The core's rows of empty notes, and of a written one.
    private val empty = """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"","spans":[],"links":[]}]}"""
    private val written = """{"doc":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Call first"}]}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"Call first","spans":[],"links":[]}]}"""

    private val answer = java.util.concurrent.CountDownLatch(1)

    @org.junit.After
    fun answer() = answer.countDown()

    private fun core(rows: String) = object : NotesCore {
        override fun open(markdown: String) = rows
        // The core takes its time with what's typed: the field shows it before the answer.
        override fun edit(doc: String, caret: String, edit: String): String {
            answer.await()
            error("not answered")
        }
    }

    @androidx.compose.runtime.Composable
    private fun Card(body: String, rows: String, row: TaskRow = task) {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TaskCardOverlay(
                    req = CardRequest(row, CardOrigin.None),
                    listName = "Inbox",
                    inInbox = true,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    body = body,
                    notesCore = core(rows),
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                )
            }
        }
    }

    // @feature:tasks.description
    @Test
    fun emptyNotesSayAddANote() {
        compose.setContent { Card("", empty) }
        compose.awaitNotes()
        compose.onNodeWithTag("note-placeholder").assertExists()
        // TalkBack names the empty field with it; what's typed takes its place.
        compose.onNodeWithTag("notes-row-0").assertContentDescriptionEquals("Add a note")
    }

    // TalkBack says a pane's name as it opens, and again whenever it changes: not at every letter.
    @Test
    fun theCardIsNamedAfterItsTaskAsItOpens() {
        compose.setContent { Card("", empty) }
        compose.awaitNotes()
        val pane = SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Nothing set")
        compose.onNode(pane).assertExists()
        compose.onNodeWithTag("card-title").performTextInput("!")
        compose.waitForIdle()
        compose.onNode(pane).assertExists()
    }

    // @feature:tasks.description
    @Test
    fun typingHidesItAtOnce() {
        compose.setContent { Card("", empty) }
        compose.awaitNotes()
        compose.onNodeWithTag("notes-row-0").performTextInput("C")
        compose.onNodeWithTag("note-placeholder").assertDoesNotExist()
        compose.onNodeWithTag("notes-row-0").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.ContentDescription))
    }

    @Test
    fun aNoteSaysWriteYourNote() {
        compose.setContent { Card("", empty, task.copy(kind = "note")) }
        compose.awaitNotes()
        compose.onNodeWithTag("note-placeholder", useUnmergedTree = true).assertTextEquals("Write your note…")
    }

    // @feature:notes.add
    @Test
    fun aNotesCardHasItsMarkAndNothingToTick() {
        compose.setContent { Card("", empty, task.copy(title = "", kind = "note")) }
        compose.awaitNotes()
        compose.onNodeWithTag("card-note", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("card-check", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText("New note", useUnmergedTree = true).assertExists()
    }

    @Test
    fun noteScreenshot() {
        compose.setContent { Card("Call first", written, task.copy(title = "The door code", kind = "note")) }
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-of-a-note-light.png")
    }

    @Test
    fun writtenNotesDont() {
        compose.setContent { Card("Call first", written) }
        compose.awaitNotes()
        compose.onNodeWithTag("note-placeholder").assertDoesNotExist()
    }

    @Test
    fun screenshot() {
        compose.setContent { Card("", empty) }
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-empty-note-light.png")
    }
}
