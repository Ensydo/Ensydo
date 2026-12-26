package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.performScrollTo
import androidx.compose.foundation.ScrollState
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.click
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.awaitNotes
import com.ensydo.nativeapp.notes.sampleLinks
import com.ensydo.nativeapp.testing.composeRule
import com.github.takahirom.roborazzi.captureRoboImage
import java.util.concurrent.CountDownLatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A long task in its card: its title sticks at the top, what scrolls fades out under the bottom row. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CardScrollTest {
    private val compose = composeRule()

    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val note = javaClass.getResource("/notes-sample.md")!!.readText()
    private val core = object : NotesCore {
        private val rows = javaClass.getResource("/notes-sample.json")!!.readText()
        override fun open(markdown: String) = rows
        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }
    private val chips = CardFacts(whenChip = WhenChip(deadline = DateFact("2026-12-17", null, 2, "weekday"), left = 2), priority = 3)
    private val long = "Write the report on the trip, with what each of the three days cost and who paid for which part of it"

    private lateinit var view: View
    private val ticked = mutableListOf<String>()

    private fun show(title: String, facts: CardFacts = CardFacts(), full: Boolean = true, subtasks: List<TaskRow> = emptyList(), body: String = note, notes: NotesCore = core) {
        compose.setContent {
            view = LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(TaskRow("t1", title, done = false, listId = "list"), CardOrigin.None),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        body = body,
                        notesCore = notes,
                        links = sampleLinks,
                        facts = facts,
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        // As a card, a scroll grows it first.
                        startFull = full,
                        subtasks = subtasks,
                        onSubtaskCheck = { t, _ -> ticked += t.id },
                    )
                }
            }
        }
        compose.awaitNotes()
    }

    private val scroller = hasAnyDescendant(hasTestTag("card-title")) and SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollBy)

    private fun scrollBy(dp: Float) {
        compose.onNode(scroller).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, dp * compose.density.density) }
        compose.waitForIdle()
    }

    private fun scrolled() = compose.onNode(scroller).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    private fun titleTop() = compose.onNodeWithTag("card-title").fetchSemanticsNode().positionInRoot.y

    @Test
    fun whatScrollsCoversTheTitleDownToItsFirstLine() {
        assertEquals(100f, titleShown(100f, 30f, 0f))
        assertEquals(60f, titleShown(100f, 30f, 40f))
        assertEquals(30f, titleShown(100f, 30f, 500f))
        // One line: nothing of it goes.
        assertEquals(30f, titleShown(30f, 30f, 500f))
    }

    @Test
    fun whatsWrittenInComesBetweenTheTitleAndTheBottomRow() {
        fun into(offset: Float, size: Float, back: Float = 500f, left: Float = 500f) = scrollInto(offset, size, 240f, 30f, 40f, back, left)
        assertEquals(0f, into(40f, 20f))
        assertEquals(-20f, into(10f, 20f))
        assertEquals(15f, into(195f, 20f))
        // Taller than the room: as it is.
        assertEquals(0f, into(0f, 400f))
        // In view with nothing left to scroll: the card isn't asked to move.
        assertEquals(0f, into(195f, 20f, left = 0f))
        assertEquals(0f, into(10f, 20f, back = 0f))
        // Out of view: at least into it.
        assertEquals(10f, into(230f, 20f, left = 0f))
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun theTitleSticksAndATapWritesInItWhereItIs() {
        show(long)
        val top = titleTop()
        scrollBy(110f)
        assertTrue(scrolled() > 0f)
        assertEquals(top, titleTop(), 1f)
        val at = scrolled()
        compose.onNodeWithTag("card-title").performTouchInput { click(Offset(40f, 20f)) }
        compose.waitForIdle()
        compose.onNodeWithTag("card-title").assertIsFocused()
        assertEquals(at, scrolled(), 0f)
        assertEquals(top, titleTop(), 1f)
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun aTapUnderTheStuckTitlesLineIsNotTheTitles() {
        show(long)
        scrollBy(110f)
        // Where its second line was.
        compose.onNodeWithTag("card-title").performTouchInput { click(Offset(40f, 35f * density)) }
        compose.waitForIdle()
        compose.onNodeWithTag("card-title").assertIsNotFocused()
    }

    /** Nor does what's cut off of it keep TalkBack's finger from what scrolls there (1GSQVFon). */
    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun aFingerUnderTheStuckTitlesLineFindsWhatScrolls() {
        show(long)
        scrollBy(110f)
        val title = compose.onNodeWithTag("card-title").fetchSemanticsNode()
        // Down the strip its second and third lines had: lines of the note, or the room between two (the scroller's).
        val found = (30..60 step 3).map { compose.touched(view, title.positionInRoot + Offset(40f, it * compose.density.density)) }
        val behind = compose.onNode(scroller).fetchSemanticsNode().id
        assertTrue("only $found", found.any { it != null && it != behind && it != title.id })
    }

    /** Writes [text] into the field [tag] a word at a time: where its caret's line is out of sight. */
    private fun writtenOutOfSight(tag: String, text: String): List<String> {
        val field = compose.onNodeWithTag(tag)
        return text.split(" ").mapNotNull { word ->
            field.performTextInput("$word ")
            compose.waitForIdle()
            val results = mutableListOf<TextLayoutResult>()
            field.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
            val layout = results.single()
            val caret = layout.getCursorRect(layout.layoutInput.text.length)
            val top = field.fetchSemanticsNode().positionInRoot.y
            // (The scroller goes on under the chips' line; on a low card they're in it, and it ends at the bottom row.)
            val inIt = compose.onAllNodes(hasTestTag("detail-chips") and hasAnyAncestor(hasScrollAction()), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
            val view = compose.onNode(scroller).fetchSemanticsNode().boundsInRoot
            val end = if (inIt) view.bottom else view.bottom - CARD_REACH.value * compose.density.density
            assertTrue("over the bottom row", view.bottom <= compose.onNodeWithTag("card-band").fetchSemanticsNode().boundsInRoot.top + (if (inIt) 1f else CARD_REACH.value * compose.density.density + 1f))
            val out = top + caret.top < view.top - 1f || top + caret.bottom > end + 1f
            if (out) "$word: ${top + caret.top}..${top + caret.bottom} in ${view.top}..$end, scrolled ${scrolled()}" else null
        }
    }

    // Large type on a small phone, the keyboard up: a line or two show, and one is the caret's (46nos1xj).
    @Test
    @Config(qualifiers = "w360dp-h340dp-xxhdpi")
    fun theLineWrittenInANoteStaysInSight() {
        RuntimeEnvironment.setFontScale(2f)
        val answer = CountDownLatch(1)
        val empty = object : NotesCore {
            override fun open(markdown: String) =
                """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"","spans":[],"links":[]}]}"""

            // The field shows what's typed before the core answers.
            override fun edit(doc: String, caret: String, edit: String): String {
                answer.await()
                error("not answered")
            }
        }
        show("Proofread the footer before it goes out", chips, full = false, body = "", notes = empty)
        compose.onNodeWithTag("notes-row-0").performClick()
        val lost = writtenOutOfSight("notes-row-0", "First line of a note that goes on for several lines to see whether it stays in sight")
        answer.countDown()
        assertEquals(emptyList<String>(), lost)
    }

    @Test
    @Config(qualifiers = "w360dp-h340dp-xxhdpi")
    fun theLineWrittenInALongTitleStaysInSight() {
        RuntimeEnvironment.setFontScale(2f)
        show("Proofread", chips, full = false)
        compose.onNodeWithTag("card-title").performClick()
        assertEquals(emptyList<String>(), writtenOutOfSight("card-title", " the footer of the letter before it goes out to everyone on Friday"))
    }

    /** Half a comment, and the phone turned: it was typed on under the chips, out of sight. */
    // @feature:tasks.open-details
    @Test
    fun whatsWrittenInComesBackInSightWhenTheWindowTurns() {
        var size by mutableStateOf(IntSize(411, 914))
        val room = ScrollState(0)
        compose.setContent {
            val turned = object : WindowInfo {
                override val isWindowFocused = true
                override val containerSize = size
            }
            CompositionLocalProvider(LocalWindowInfo provides turned) {
                Column(Modifier.testTag("room").height(100.dp).verticalScroll(room)) {
                    Box(Modifier.height(200.dp))
                    var value by remember { mutableStateOf(TextFieldValue("Half a comment")) }
                    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
                    BasicTextField(
                        value,
                        { value = it },
                        Modifier.testTag("field").caretInSight(value, VisualTransformation.None) { layout },
                        onTextLayout = { layout = it },
                    )
                }
            }
        }
        compose.onNodeWithTag("field").performScrollTo().performClick()
        // Out of sight, which is when Compose doesn't follow by itself.
        compose.runOnIdle { room.dispatchRawDelta(-1_000f) }
        compose.onNodeWithTag("field").assertIsNotDisplayed()
        compose.runOnIdle { size = IntSize(914, 411) }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onNodeWithTag("field").assertIsDisplayed()
    }

    private fun surface() = compose.onNodeWithTag("card-surface").fetchSemanticsNode().size.height

    // The cursor brought clear of the fade, as TalkBack's scroll, isn't a finger on the card.
    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun onlyAFingerGrowsTheCard() {
        show(long, full = false)
        val rest = surface()
        scrollBy(60f)
        assertEquals(60f * compose.density.density, scrolled(), 2f)
        assertEquals(rest, surface())
        compose.onNode(scroller).performTouchInput { swipeUp(startY = height * 0.8f, endY = height * 0.2f) }
        compose.waitForIdle()
        assertTrue(surface() > rest)
    }

    // A tap on a line that's in view near the bottom row writes there: the card stays, the focus too.
    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun aTapNearTheBottomRowLeavesTheCardAsItIs() {
        show(long, full = false)
        val rest = surface()
        compose.onNode(scroller).performTouchInput { click(Offset(center.x, height - 20f * density)) }
        compose.waitForIdle()
        assertTrue(compose.onAllNodes(isFocused()).fetchSemanticsNodes().isNotEmpty())
        assertEquals(rest, surface())
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun aTitleTallerThanTheRoomScrollsToItsEnd() {
        show(List(8) { long }.joinToString(" "))
        val top = titleTop()
        scrollBy(100f)
        assertEquals(top - 100f * compose.density.density, titleTop(), 2f)
    }

    // Under the stuck title's checkbox, whole as it's written in: nothing behind it takes the tap.
    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun aTapOnTheStuckTitlesEmptySpotWritesInIt() {
        show(long, subtasks = List(20) { TaskRow("s$it", "Step $it", done = false, listId = "list") })
        scrollBy(600f)
        compose.onNodeWithTag("card-title").performTouchInput { click(Offset(40f, 20f)) }
        compose.waitForIdle()
        for (y in listOf(40f, 48f, 56f, 64f)) {
            compose.onNodeWithTag("card-title").performTouchInput { click(Offset(-20f * density, y * density)) }
            compose.waitForIdle()
        }
        assertEquals(emptyList<String>(), ticked)
        compose.onNodeWithTag("card-title").assertIsFocused()
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun stuckLight() {
        show(long, chips)
        scrollBy(50f)
        compose.onRoot().captureRoboImage("screenshots/task-card-scrolled-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-night-xxhdpi")
    fun stuckDark() {
        show(long)
        scrollBy(50f)
        compose.onRoot().captureRoboImage("screenshots/task-card-scrolled-dark.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun theEndIsClear() {
        show(long, chips)
        scrollBy(5000f)
        compose.onRoot().captureRoboImage("screenshots/task-card-scrolled-end-light.png")
    }
}
