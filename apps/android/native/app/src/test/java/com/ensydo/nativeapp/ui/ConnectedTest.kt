package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val units = listOf("Never", "Day", "Week", "Month", "Year")
private val days = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

@Composable
private fun ChoiceRows(onPick: (String) -> Unit = {}) = EnsydoTheme {
    Column(
        Modifier.width(412.dp).background(LocalColors.current.background).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ConnectedRow(units.map { Connected(it, it == "Week", "unit-$it") }, "units") { onPick(units[it]) }
        ConnectedRow(
            days.mapIndexed { i, d -> Connected(d.take(2), i in setOf(0, 2, 6), "day-$i", d) },
            "days",
            many = true,
        ) { onPick(days[it]) }
        ChoiceChip("pages", true, "chip-on") {}
        ChoiceChip("min", false, "chip-off") {}
        ChoiceChip("1 day", true, "chip-red", red = true) {}
        ChoiceChip("2 days", false, "chip-full", enabled = false) {}
    }
}

/** Connected buttons and the filled chips beside them (4dqBWOL5). */
class ConnectedTest : NotesComposeTest() {
    private val picks = mutableListOf<String>()

    // @feature:tasks.repeat
    @Test
    fun one_of_a_row_is_picked_and_the_picked_one_sends_nothing() {
        rule.setContent { ChoiceRows { picks += it } }
        rule.onNodeWithTag("unit-Week").assertIsSelected().performClick()
        rule.onNodeWithTag("unit-Month").performClick()
        assertEquals(listOf("Month"), picks)
    }

    // @feature:tasks.repeat
    @Test
    fun any_number_of_days_goes_on_and_off_and_says_its_full_name() {
        rule.setContent { ChoiceRows { picks += it } }
        rule.onNodeWithContentDescription("Monday").assertIsOn().performClick()
        rule.onNodeWithContentDescription("Tuesday").assertIsOff().performClick()
        assertEquals(listOf("Monday", "Tuesday"), picks)
    }

    // @feature:tasks.repeat
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun no_word_is_cut_at_large_text() = wordsShowInFull()

    // @feature:tasks.repeat
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 2f)
    fun no_word_is_cut_at_the_largest_text() = wordsShowInFull()

    private fun wordsShowInFull() {
        rule.setContent { ChoiceRows { picks += it } }
        val words = rule.onAllNodes(
            SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult) and (hasAnyAncestor(hasTestTag("units")) or hasAnyAncestor(hasTestTag("days"))),
            useUnmergedTree = true,
        ).fetchSemanticsNodes()
        assertEquals(units.size + days.size, words.size)
        for (n in words) {
            val out = mutableListOf<TextLayoutResult>()
            n.config[SemanticsActions.GetTextLayoutResult].action!!(out)
            val said = out.single()
            assertFalse("${said.layoutInput.text} is cut", said.isLineEllipsized(0))
        }
    }
}

/** Their look: one picked, several picked, and the chips for choices on several lines. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectedScreenshotTest {
    // @feature:habits.goals
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = captureRoboImage("screenshots/connected-light.png") { ChoiceRows() }

    // @feature:habits.goals
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = captureRoboImage("screenshots/connected-dark.png") { ChoiceRows() }

    // @feature:habits.goals
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = captureRoboImage("screenshots/connected-large.png") { ChoiceRows() }
}
