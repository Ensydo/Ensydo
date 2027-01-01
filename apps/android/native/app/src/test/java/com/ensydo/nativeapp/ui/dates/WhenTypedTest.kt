package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.testing.setContentStillCaret
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.awaitCancellation
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A date typed in words in the When picker (`DueEditor.svelte`'s typed field): the core's reading
 * (`crates/ensydo-core/src/screens/when_text.rs`) said under the field in the quick starts' place,
 * and Done or a tap on it sending the text as the core's `typed` edit.
 */
// @feature:tasks.date-picker-type
class WhenTypedTest : NotesComposeTest() {
    /** The core's reading of "every fri 3pm {next fri}" on Thursday 2015-12-17. */
    private val readingJson = """{"someday":false,"start":{"date":"2015-12-18","time":"15:00","days":1,"word":"tomorrow"},
      "evening":false,"repeat":{"unit":"week","freq":"weekly","interval":1,"workdays":false,"days":[5],"monthDay":18,"last":false,
      "fromDone":false,"end":"never","until":null,"untilDay":null,"ownDays":[5],"left":null,"paused":false,"nextLine":"dates"},
      "deadline":{"date":"2015-12-25","time":null,"days":8,"word":"date"},"left":null}"""

    private val somedayJson = """{"someday":true,"start":null,"evening":false,"repeat":null,"deadline":null,"left":null}"""

    private val sent = mutableListOf<WhenEdit>()
    private var closed = false

    private fun show() {
        val model = WhenModel.parse(JSONObject(emptyCard))
        val reading = WhenReading.parse(readingJson)
        rule.setContentStillCaret {
            EnsydoTheme {
                WhenContent(
                    model,
                    WhenPage.Main,
                    { sent += it },
                    { closed = true },
                    Modifier.background(LocalColors.current.popover),
                    read = { text ->
                        when {
                            text.endsWith("slow") -> awaitCancellation()
                            text.startsWith("every fri") -> reading
                            // The core reads "some" as Someday (when_text.rs).
                            text == "some" -> WhenReading.parse(somedayJson)
                            else -> null
                        }
                    },
                )
            }
        }
    }

    @Test
    fun readsTheCoresReading() {
        val r = WhenReading.parse(readingJson)!!
        assertEquals(DateFact("2015-12-18", "15:00", 1, "tomorrow"), r.start)
        assertEquals("weekly", r.repeat?.freq)
        assertEquals(DateFact("2015-12-25", null, 8, "date"), r.deadline)
        assertEquals(false, r.someday)
        assertNull(r.left)
        assertNull(WhenReading.parse("null"))
        assertEquals(true, WhenReading.parse("""{"someday":true,"start":null,"evening":false,"repeat":null,"deadline":null,"left":null}""")?.someday)
    }

    @Test
    fun textThatIsNotAllDateSetsNothing() {
        show()
        rule.onNodeWithTag("when-type").performTextInput("fri 3pm please")
        rule.onNodeWithTag("when-typed-none").assertIsDisplayed()
        rule.onNodeWithTag("pick-today").assertDoesNotExist()
        rule.onNodeWithTag("when-type").performImeAction()
        assertEquals(emptyList<WhenEdit>(), sent)
        assertEquals(false, closed)
        // Cleared, the quick starts come back.
        rule.onNodeWithTag("when-type").performTextReplacement("")
        rule.onNodeWithTag("pick-today").assertIsDisplayed()
    }

    @Test
    fun theFieldItsReadingAndTheRowBelowLineUp() {
        show()
        rule.onNodeWithTag("when-type").performTextInput("every fri 3pm {next fri}")
        val boxes = listOf("when-type", "when-typed", "when-more").map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot }
        assertEquals(1, boxes.distinctBy { it.left to it.right }.size)
        fun text(tag: String) = rule.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text) and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
            .fetchSemanticsNode().boundsInRoot.left
        assertEquals(text("when-more"), text("when-typed"))
    }

    @Test
    fun doneSetsWhatTheTextReadsAndClosesIt() {
        show()
        rule.onNodeWithTag("when-type").performTextInput("every fri 3pm {next fri}")
        rule.onNodeWithTag("when-typed").assertTextContains("Tomorrow", substring = true)
        rule.onNodeWithTag("when-type").performImeAction()
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("every fri 3pm {next fri}")), sent)
        assertEquals(true, closed)
    }

    // @feature:tasks.someday
    @Test
    fun typedSomeParksItInSomeday() {
        show()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.onNodeWithTag("when-typed").assertTextContains("Someday", substring = true)
        rule.onNodeWithTag("when-type").performImeAction()
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")), sent)
        assertEquals(true, closed)
    }

    @Test
    fun aTapOnTheReadingSetsItAndClosesIt() {
        show()
        rule.onNodeWithTag("when-type").performTextInput("every fri 3pm {next fri}")
        rule.onNodeWithTag("when-typed").performClick()
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("every fri 3pm {next fri}")), sent)
        assertEquals(true, closed)
    }

    @Test
    fun aReadingOfOlderTextIsNeitherShownNorSet() {
        show()
        rule.onNodeWithTag("when-type").performTextInput("every fri 3pm {next fri}")
        rule.onNodeWithTag("when-typed").assertIsDisplayed()
        // Typed on: until the new text is read, the old reading neither shows nor sets.
        rule.onNodeWithTag("when-type").performTextInput(" slow")
        rule.onNodeWithTag("when-typed").assertDoesNotExist()
        rule.onNodeWithTag("when-typed-none").assertDoesNotExist()
        rule.onNodeWithTag("when-type").performImeAction()
        assertEquals(emptyList<WhenEdit>(), sent)
        assertEquals(false, closed)
    }

    private fun capture(name: String, text: String) {
        show()
        if (text.isNotEmpty()) rule.onNodeWithTag("when-type").performTextInput(text)
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun fieldLight() = capture("when-typed-field-light", text = "")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun readingLight() = capture("when-typed-light", text = "every fri 3pm {next fri}")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun readingDark() = capture("when-typed-dark", text = "every fri 3pm {next fri}")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun noneLight() = capture("when-typed-none-light", text = "asdf")
}
