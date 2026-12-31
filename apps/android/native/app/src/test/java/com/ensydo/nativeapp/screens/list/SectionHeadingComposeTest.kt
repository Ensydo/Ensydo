package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Type
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A section's heading (UDPRrLfh): its icons and height go with its name's size, and the count is
 * in the section's ⋯ (3KkysFsI).
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SectionHeadingComposeTest : NotesComposeTest() {
    /** Its icons go with the name's size, a phone's large text included, and nothing of it is cut. */
    // @feature:sections.manage
    @Test
    fun theHeadingsIconsAndHeightGrowWithTheText() {
        val icon = mutableListOf<Dp>()
        val mark = mutableListOf<Dp>()
        val text = mutableListOf<Dp>()
        rule.setContent {
            EnsydoTheme {
                Column {
                    for (scale in listOf(1f, 1.5f)) {
                        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                            icon += headingIcon()
                            mark += headingMark()
                            text += with(LocalDensity.current) { Type.listSection.fontSize.toDp() }
                            PartHeadingRow(PartHead.Section("s", "Later"), folded = true, onTap = {}, modifier = Modifier.testTag("head-$scale"))
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
        assertEquals(18.dp, icon[0])
        assertEquals(14.dp, mark[0])
        // (Android grows large text less than small: the icon follows the name's own size.)
        assertTrue("the text grew: $text", text[1] > text[0] * 1.2f)
        assertEquals(icon[0] / text[0], icon[1] / text[1], 0.04f)
        assertTrue("the marks grow too: $mark", mark[1] > mark[0] * 1.2f)
        val names = rule.onAllNodesWithTag("heading-name", useUnmergedTree = true)
        for ((i, scale) in listOf(1f, 1.5f).withIndex()) {
            val head = rule.onNodeWithTag("head-$scale").getBoundsInRoot()
            val name = names[i].getBoundsInRoot()
            assertTrue("the name fits its heading at $scale: $name in $head", name.top >= head.top && name.bottom <= head.bottom)
        }
    }

    /** A long name is cut, not the ⋯ after it. */
    // @feature:sections.manage
    @Test
    fun aLongNameLeavesRoomForTheMenu() {
        val long = "Everything we still have to sort out before the big move next summer"
        rule.setContent {
            EnsydoTheme { PartHeadingRow(PartHead.Section("s", long), folded = true, onTap = {}, end = { SectionMenuButton("s") {} }) }
        }
        val name = rule.onNodeWithTag("heading-name", useUnmergedTree = true).getBoundsInRoot()
        val menu = rule.onNodeWithTag("section-menu-s", useUnmergedTree = true).getBoundsInRoot()
        assertEquals(36.dp, menu.right - menu.left)
        // (the fold arrow stands between them)
        assertTrue("the name ends before the arrow and the menu: $name, $menu", name.right + 14.dp <= menu.left)
    }

    // @feature:sections.manage
    @Test
    fun theSectionsMenuSaysHowManyOpenTasksItHas() {
        rule.setContent { EnsydoTheme { Column { SectionMenu("Later", count = 3, first = false, last = false) {} } } }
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
                assertEquals(c.inbox, sectionTone(null, inbox = true))
            }
        }
        rule.waitForIdle()
    }

    /** Completed with won't-do tasks says how many of each, and its chips pick one kind. */
    // @feature:tasks.wont-do
    @Test
    fun completedCountsWontDoApartAndItsChipsPickAKind() {
        var kind by mutableStateOf(DoneKind.All)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalPickDoneKind provides { kind = it }) { CompletedHeading(DoneSplit(4, 2, kind), onTap = {}) }
            }
        }
        rule.onNodeWithText("4 · 2 won’t do", useUnmergedTree = true).assertIsDisplayed()
        rule.onNodeWithTag("completed-kind-all").assertIsSelected()
        rule.onNodeWithTag("completed-kind-wontdo").performClick()
        rule.waitForIdle()
        assertEquals(DoneKind.WontDo, kind)
        rule.onNodeWithTag("completed-kind-wontdo").assertIsSelected()
        rule.onNodeWithTag("completed-kind-all").assertIsNotSelected()
    }

    /** Without won't-do tasks, and on the title that stays under the header, there are no chips. */
    // @feature:tasks.wont-do
    @Test
    fun completedHasChipsOnlyWhereTheyPickSomething() {
        rule.setContent {
            EnsydoTheme {
                Column {
                    CompletedHeading(null, onTap = {})
                    CompletedHeading(DoneSplit(4, 2, DoneKind.All), onTap = {}, chips = false)
                }
            }
        }
        rule.onAllNodesWithTag("completed-kinds").assertCountEquals(0)
        rule.onNodeWithText("4 · 2 won’t do", useUnmergedTree = true).assertIsDisplayed()
    }
}
