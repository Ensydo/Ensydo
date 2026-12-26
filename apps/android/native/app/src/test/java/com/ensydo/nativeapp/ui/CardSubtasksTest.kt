package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.AnnotatedString
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.CardParent
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.awaitNotes
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.lucide.List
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

/** A task's card lists its subtasks as the web's does: a heading with the count, boxes that tick, titles that open. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardSubtasksTest {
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
        TaskRow("s2", "", done = true, listId = "l1"),
    )
    private val heard = mutableListOf<String>()

    private val notes = """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"","spans":[],"links":[]}]}"""
    private val core = object : NotesCore {
        override fun open(markdown: String) = notes
        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }

    private var red: Color? = null
    private var root: android.view.View? = null

    private fun show(
        listGlyph: ListGlyph? = null,
        listColor: String? = null,
        facts: CardFacts = CardFacts(),
        origin: CardOrigin = CardOrigin.None,
    ) = compose.setContent {
        EnsydoTheme {
            root = androidx.compose.ui.platform.LocalView.current
            red = LocalColors.current.tint("red")
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TaskCardOverlay(
                    req = CardRequest(task, origin),
                    listName = "Travel",
                    inInbox = false,
                    listGlyph = listGlyph,
                    listColor = listColor,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    body = "",
                    notesCore = core,
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                    subtasks = subs,
                    subtaskProgress = Progress(1, 2),
                    onSubtaskCheck = { sub, done -> heard += "check:${sub.id}:$done" },
                    onOpenSubtask = { heard += "open:${it.id}" },
                    onOpenTask = { heard += "task:$it" },
                    facts = facts,
                )
            }
        }
    }

    // @feature:tasks.subtasks
    @Test
    fun theHeadingSaysHowManyAreDoneAndWhere() {
        show()
        compose.waitForIdle()
        val text = compose.onNodeWithTag("subtasks-heading").fetchSemanticsNode().config[SemanticsProperties.Text]
        assertEquals(listOf(AnnotatedString("Subtasks 1/2  tasks of their own, also in Travel")), text.map { AnnotatedString(it.text) })
        compose.onNodeWithTag("subtask-s2").assertExists()
    }

    // @feature:tasks.move
    /** A plain list icon stood there whatever the list's own (nlnZkKbs). */
    @Test
    fun thePlaceAtTheFootHasTheListsOwnIcon() {
        show(ListGlyph.Emoji("🧳"))
        compose.awaitNotes()
        compose.onNodeWithText("🧳", useUnmergedTree = true).assertExists()
    }

    // @feature:tasks.move
    @Test
    fun theListsIconIsInTheListsColour() {
        show(ListGlyph.Lucide(LucidePaths.List), "red")
        compose.awaitNotes()
        val root = root!!.rootView
        val shot = android.graphics.Bitmap.createBitmap(root.width, root.height, android.graphics.Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(android.graphics.Canvas(shot)) }
        val pixels = IntArray(shot.width * shot.height).also { shot.getPixels(it, 0, shot.width, 0, 0, shot.width, shot.height) }
        assertTrue(pixels.any { it == red!!.toArgb() })
    }

    // A subtask's card names the task it's under, above its title; a tap opens that one, through the close.
    // @feature:tasks.subtasks
    @Test
    fun theParentAboveTheTitleOpens() {
        show(facts = CardFacts(parent = CardParent("p", "Summer")))
        compose.waitForIdle()
        compose.onNodeWithText("Summer").assertExists()
        val parent = compose.onNodeWithTag("parent-task").getUnclippedBoundsInRoot()
        val title = compose.onNodeWithTag("card-check").getUnclippedBoundsInRoot()
        assert(parent.bottom <= title.top) { "$parent $title" }
        compose.onNodeWithTag("parent-task").performClick()
        compose.waitForIdle()
        assertEquals(listOf("task:p"), heard)
    }

    // The card's title line still rests on its row's, with the parent's line above it.
    // @feature:tasks.subtasks
    @Test
    fun theTitleStaysOnItsRowsLineUnderAParent() {
        val px = compose.density.density
        show(facts = CardFacts(parent = CardParent("p", "Summer")), origin = CardOrigin.Row(Rect(8f * px, 400f * px, 404f * px, 444f * px)))
        compose.waitForIdle()
        val box = compose.onNodeWithTag("card-check").getUnclippedBoundsInRoot()
        assertEquals(422f, (box.top.value + box.bottom.value) / 2f, 1f)
    }

    // @feature:tasks.subtasks
    @Test
    fun aBoxTicksItAndATitleOpensIt() {
        show()
        // What's under the notes takes taps only once they're drawn.
        compose.awaitNotes()
        compose.onNodeWithTag("subtask-check-s1").performClick()
        compose.onNodeWithTag("subtask-check-s2").performClick()
        compose.onNodeWithTag("subtask-s1").performClick()
        // It opens once this card has closed (and saved what was typed in it).
        compose.waitForIdle()
        assertEquals(listOf("check:s1:true", "check:s2:false", "open:s1"), heard)
    }

    // @feature:tasks.subtasks
    @Test
    fun theCoresCardGivesItsSubtasksAndHowManyAreDone() {
        val json = org.json.JSONObject(
            """{"row":{"id":"t1","title":"Plan the trip","done":false},"body":"",
               "subtasks":[{"id":"s1","title":"Book the flights","done":false,"listId":"l1"},{"id":"s2","title":"","done":true,"listId":"l1"}],
               "subtaskProgress":{"done":1,"total":2}}""".trimIndent(),
        )
        val card = CardModel.parse(json)
        assertEquals(listOf("s1" to false, "s2" to true), card.subtasks.map { it.id to it.done })
        assertEquals(Progress(1, 2), card.subtaskProgress)
        assertEquals(null, CardModel.parse(org.json.JSONObject("""{"row":{"id":"t1","title":"","done":false},"body":""}""")).subtaskProgress)
    }

    @Test
    fun screenshotLight() {
        show()
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-subtasks-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-subtasks-dark.png")
    }

    /** At large text a subtask's box stood above its title's middle (4dqBWOL5). */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun theBoxStandsLevelWithALargeTitle() {
        show()
        compose.awaitNotes()
        val box = compose.onNodeWithTag("subtask-check-s1").getUnclippedBoundsInRoot()
        val title = compose.onNodeWithText("Book the flights", useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertEquals(((title.top + title.bottom) / 2).value, ((box.top + box.bottom) / 2).value, 1f)
    }
}
