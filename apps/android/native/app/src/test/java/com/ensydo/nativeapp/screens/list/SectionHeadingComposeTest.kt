package com.ensydo.nativeapp.screens.list

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A section's heading (3KkysFsI): the hairline's bottom on the name's baseline
 * (in the name's lower part, under its middle), and the count in the section's ⋯ instead.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SectionHeadingComposeTest : NotesComposeTest() {
    // @feature:sections.manage
    @Test
    fun theHeadingsLineSitsOnTheNamesBaseline() {
        rule.setContent { EnsydoTheme { PartHeadingRow(PartHead.Section("s", "Later"), folded = false, onTap = null) } }
        rule.onNodeWithText("Later").assertIsDisplayed()
        val name = rule.onNodeWithTag("heading-name", useUnmergedTree = true).getBoundsInRoot()
        val line = rule.onNodeWithTag("heading-line", useUnmergedTree = true).getBoundsInRoot()
        val middle = (name.top + name.bottom) / 2
        assertTrue("the line's bottom is under the name's middle: $line vs $name", line.bottom > middle + 2.dp)
        assertTrue("and above the name's bottom (the baseline, not the box): $line vs $name", line.bottom < name.bottom)
    }

    // @feature:sections.manage
    @Test
    fun theSectionsMenuSaysHowManyOpenTasksItHas() {
        rule.setContent { EnsydoTheme { SectionMenu("Later", count = 3, first = false, last = false) {} } }
        rule.onNodeWithTag("section-count").assertIsDisplayed()
        rule.onNodeWithText("3 tasks").assertIsDisplayed()
    }

    /** A section's name: the list's colour (as the web's colorHeading), none for an unknown one; the Inbox's only for Today's by-list groups. */
    @Test
    fun aSectionsNameTakesTheListsColour() {
        rule.setContent {
            EnsydoTheme {
                val c = LocalColors.current
                assertEquals(c.tint("violet"), sectionTone("violet"))
                assertNull(sectionTone("nonsense"))
                assertNull(sectionTone(null))
                assertEquals(c.info, sectionTone(null, inbox = true))
            }
        }
        rule.waitForIdle()
    }
}
