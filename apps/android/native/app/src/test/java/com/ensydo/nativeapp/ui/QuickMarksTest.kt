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
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import com.ensydo.nativeapp.notes.await
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput

/** A new task's quick add marks on its card (`quickadd-marks.spec.ts`). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class QuickMarksTest {
    private val compose = createComposeRule()

    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val reads = mutableListOf<Pair<String, List<String>>>()
    private var saved: Pair<String, List<String>>? = null

    /** As the core reads them: "friday" is a date unless kept as text. */
    private val read: suspend (String, List<String>) -> List<QuickMark> = { text, kept ->
        reads += text to kept
        val at = text.indexOf("friday")
        if (at < 0 || "friday" in kept) emptyList() else listOf(QuickMark(at, at + 6, deadline = false))
    }

    /** What the marks are read by besides the title (a date picked by hand). */
    private var by by mutableStateOf<Any?>(false)

    private fun show() {
        compose.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    var open by remember { mutableStateOf(true) }
                    if (open) {
                        TaskCardOverlay(
                            req = CardRequest(null, CardOrigin.None),
                            listName = "Inbox",
                            inInbox = true,
                            rowRect = { null },
                            onSave = { saved = it to emptyList() },
                            quickMarks = read,
                            marksBy = by,
                            onSaveNew = { t, kept, _ -> saved = t to kept; true },
                            onRename = { _, _ -> },
                            onDone = { open = false },
                            onCheckOff = {},
                            onUncheck = {},
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun layout(): TextLayoutResult {
        val out = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("new-task-input").fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(out)
        return out.first()
    }

    // @feature:tasks.quick-add-parsing
    @Test
    fun theDateWordsAreReadAsTheTitleIsTypedAndTheTaskIsAdded() {
        show()
        compose.onNodeWithTag("new-task-input").performTextInput("lunch friday")
        compose.waitForIdle()
        assertEquals("lunch friday" to emptyList<String>(), reads.last())
        compose.onNodeWithTag("new-task-input").performImeAction()
        // Added once its notes have caught up (off the main thread, answered on it).
        compose.await { saved != null }
        assertEquals("lunch friday" to emptyList<String>(), saved)
    }

    // @feature:tasks.quick-add-keep-text
    @Test
    fun aTapOnAMarkKeepsItsWordAsText() {
        show()
        compose.onNodeWithTag("new-task-input").performTextInput("lunch friday")
        compose.waitForIdle()
        val box = layout().getBoundingBox(8)
        compose.onNodeWithTag("new-task-input").performTouchInput { click(Offset(box.center.x, box.center.y)) }
        compose.waitForIdle()
        // Read again without it; the card stays open, the title as typed.
        assertEquals("lunch friday" to listOf("friday"), reads.last())
        compose.onNodeWithTag("new-task-input").performImeAction()
        compose.await { saved != null }
        assertEquals("lunch friday" to listOf("friday"), saved)
    }

    // With a date picked by hand the core reads the title anew: its date words are words then.
    // @feature:tasks.quick-add-parsing
    @Test
    fun aDatePickedReadsTheTitleAgain() {
        show()
        compose.onNodeWithTag("new-task-input").performTextInput("lunch friday")
        compose.waitForIdle()
        val before = reads.size
        by = true
        compose.waitForIdle()
        assertEquals(listOf("lunch friday" to emptyList<String>()), reads.drop(before))
    }

    // @feature:tasks.quick-add-keep-text
    @Test
    fun aTapOutsideTheMarksKeepsNothing() {
        show()
        compose.onNodeWithTag("new-task-input").performTextInput("lunch friday")
        compose.waitForIdle()
        val box = layout().getBoundingBox(1)
        compose.onNodeWithTag("new-task-input").performTouchInput { click(Offset(box.center.x, box.center.y)) }
        compose.waitForIdle()
        compose.onNodeWithTag("new-task-input").performImeAction()
        // Added once its notes have caught up (off the main thread, answered on it).
        compose.await { saved != null }
        assertEquals("lunch friday" to emptyList<String>(), saved)
    }

    // @feature:tasks.quick-add-keep-text
    @Test
    fun aWordIsKeptOnceAndItsMarkGoesAtOnce() {
        val keep = QuickKeep { _, _ -> emptyList() }
        keep.keepAsText("Friday")
        keep.keepAsText("friday")
        assertEquals(listOf("friday"), keep.kept.toList())
    }

    @Test
    fun theCoresSpansAreParsed() {
        val json = """{"title":"lunch friday","text":"lunch","spans":[{"start":6,"end":12,"deadline":false},{"start":13,"end":19,"deadline":true}]}"""
        assertEquals(listOf(QuickMark(6, 12, false), QuickMark(13, 19, true)), QuickMark.parse(json))
        assertEquals(emptyList<QuickMark>(), QuickMark.parse("""{"title":"x"}"""))
    }
}
