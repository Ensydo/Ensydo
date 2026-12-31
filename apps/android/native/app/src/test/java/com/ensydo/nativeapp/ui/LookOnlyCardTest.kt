package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CheckLine
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.lucide.Link2
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The card of a task in a list the user may only look at: all of it to read, nothing on it that changes something (the web's readonly TaskDetail). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class LookOnlyCardTest {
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

    private val heard = mutableListOf<String>()

    private val core = object : NotesCore {
        override fun open(markdown: String) =
            """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"$markdown","spans":[],"links":[]}]}"""

        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }

    @Composable
    private fun Card() = EnsydoTheme {
        Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
            TaskCardOverlay(
                req = CardRequest(TaskRow("t1", "Book the ferry", done = false, listId = "l1", lookOnly = true), CardOrigin.None),
                looks = true,
                listName = "Summer trip",
                inInbox = false,
                rowRect = { null },
                onSave = { heard += "saved" },
                onRename = { _, t -> heard += "renamed $t" },
                body = "The night one, with a cabin.",
                notesCore = core,
                onDone = {},
                onCheckOff = { heard += "ticked $it" },
                onUncheck = { heard += "unticked $it" },
                onDelete = { heard += "deleted" },
                onChecklist = { _, tap -> heard += "$tap" },
                onSubtaskCheck = { t, _ -> heard += "ticked ${t.id}" },
                checklist = CardChecklist(listOf(CheckLine("c1", "Passports", false)), listOf(CheckLine("c2", "Compare prices", true)), true, Progress(1, 2), true),
                subtasks = listOf(TaskRow("t2", "Ask Ana for the dates", done = false, listId = "l1", lookOnly = true)),
                subtaskProgress = Progress(0, 1),
                moreEntries = listOf(CardMenuEntry("copy-link", "Copy link", LucidePaths.Link2) { heard += "copied" }),
            )
        }
    }

    private fun show() {
        compose.setContent { Card() }
        compose.waitForIdle()
    }

    // @feature:share.look-only
    @Test
    fun showsAllOfItAndSaysItsOnlyToLookAt() {
        show()
        for (text in listOf("Book the ferry", "The night one, with a cabin.", "Passports", "Compare prices", "Ask Ana for the dates")) {
            compose.onNodeWithText(text, useUnmergedTree = true).assertIsDisplayed()
        }
        compose.onNodeWithTag("card-look-only", useUnmergedTree = true).assertIsDisplayed()
        // Nothing to type into.
        compose.onAllNodes(SemanticsMatcher("editable") { it.config.getOrNull(SemanticsActions.SetText) != null }).assertCountEquals(0)
        // No box that ticks.
        compose.onAllNodes(SemanticsMatcher("a box to tick") { it.config.getOrNull(SemanticsProperties.ToggleableState) != null && it.config.getOrNull(SemanticsActions.OnClick) != null })
            .assertCountEquals(0)
        assertEquals(emptyList<String>(), heard)
    }

    // @feature:share.look-only
    @Test
    fun itsMenuHasOnlyWhatChangesNothing() {
        show()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        val copy = compose.onNode(hasTestTag("menu-copy-link") and inSight, useUnmergedTree = true)
        copy.assertIsDisplayed()
        for (gone in listOf("Done", "Pin", "Move", "Delete task", "Checklist", "Add comment")) compose.onAllNodesWithText(gone).assertCountEquals(0)
        copy.performClick()
        compose.waitForIdle()
        assertEquals(listOf("copied"), heard)
    }

    private fun capture(name: String) {
        show()
        captureScreenRoboImage("screenshots/$name.png")
    }

    // @feature:share.look-only
    @Test
    fun light() = capture("card-look-only-light")

    // @feature:share.look-only
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("card-look-only-dark")
}
