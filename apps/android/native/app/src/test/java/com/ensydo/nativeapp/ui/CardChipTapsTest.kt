package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.foundation.layout.width
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.testing.composeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The card's tag and assignee chips open their sheets (the web's chips do), Assign only where it's allowed. */
@RunWith(RobolectricTestRunner::class)
class CardChipTapsTest {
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

    private val facts = CardFacts(tags = listOf("home"), assignee = CardAssignee("u2", "Sam", false, "blue", "S"))
    private val calls = mutableListOf<String>()

    // @feature:tags.add
    @Test
    fun theTagsChipOpensTheTagSheet() {
        compose.setContent { EnsydoTheme { CardChips(facts, onTags = { calls += "tags" }) } }
        compose.onNodeWithTag("detail-tags").performClick()
        assertEquals(listOf("tags"), calls)
    }

    /** One chip for each tag, not one for all of them: a colour each (8bD84R6A). */
    // @feature:tags.add
    @Test
    fun everyTagHasItsChip() {
        compose.setContent { EnsydoTheme { CardChips(CardFacts(tags = listOf("home", "trip")), onTags = { calls += "tags" }) } }
        val chips = compose.onAllNodesWithTag("detail-tags")
        chips.assertCountEquals(2)
        for ((i, tag) in listOf("home", "trip").withIndex()) chips[i].assertContentDescriptionEquals("Tags: $tag").performClick()
        assertEquals(listOf("tags", "tags"), calls)
    }

    // @feature:tasks.assign
    @Test
    fun theAssigneeChipOpensTheMemberPicker() {
        compose.setContent { EnsydoTheme { CardChips(facts, onAssignee = { calls += "assign" }) } }
        compose.onNodeWithTag("detail-assignee").performClick()
        assertEquals(listOf("assign"), calls)
    }

    @Test
    fun withoutAssignTheChipOnlyShows() {
        compose.setContent { EnsydoTheme { CardChips(facts, onTags = {}) } }
        compose.onNodeWithTag("detail-assignee").assertHasNoClickAction()
        compose.onNodeWithTag("detail-tags").assertHasClickAction()
    }

    @Test
    fun aDeadlinesHourglassStaysWithItsWords() {
        val facts = CardFacts(
            whenChip = com.ensydo.nativeapp.WhenChip(
                start = com.ensydo.nativeapp.DateFact("2026-12-12", "09:00", -3, "date"),
                deadline = com.ensydo.nativeapp.DateFact("2027-02-01", null, 48, "dateWithYear"),
            ),
        )
        // At every width the words are on the hourglass's line, beside it.
        var width by androidx.compose.runtime.mutableStateOf(150)
        compose.setContent { EnsydoTheme { CardChips(facts, androidx.compose.ui.Modifier.width(width.dp)) } }
        for (w in 150..330 step 6) {
            compose.runOnIdle { width = w }
            val glyph = compose.onNodeWithTag("when-glyph-deadline", useUnmergedTree = true).getUnclippedBoundsInRoot()
            val words = compose.onNodeWithTag("when-words-deadline", useUnmergedTree = true).getUnclippedBoundsInRoot()
            assertEquals("at $w", (glyph.right + 6.dp).value, words.left.value, 1f)
        }
    }

    // @feature:tasks.move
    @Test
    fun theBandSaysTheListAndItsSection() {
        compose.setContent {
            EnsydoTheme {
                TaskCardOverlay(
                    req = CardRequest(TaskRow("t1", "Send the invoice", done = false, listId = "l1"), CardOrigin.None),
                    listName = "Home", inInbox = false, sectionName = "Garden", rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                    onDone = {}, onCheckOff = { calls += "check" }, onUncheck = {}, pages = CardPages(move = { {} }),
                )
            }
        }
        compose.onNodeWithTag("card-section", useUnmergedTree = true).assertTextEquals("Garden")
        compose.onNodeWithTag("card-place-more", useUnmergedTree = true).assertExists()
        // TalkBack: the title's box is a checkbox with a name and a state.
        compose.onNodeWithTag("card-check").assertIsOff().assertContentDescriptionEquals("Mark as done")
    }

    private fun card(facts: CardFacts, assign: Boolean, look: String? = "F") {
        compose.setContent {
            Looked(look) {
                TaskCardOverlay(
                    req = CardRequest(TaskRow("t1", "Send the invoice", done = false, listId = "l1"), CardOrigin.None),
                    listName = "Home",
                    inInbox = false,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    facts = facts,
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                    onTags = { calls += "tags" },
                    onAssignee = if (assign) ({ calls += "assign" }) else null,
                )
            }
        }
        compose.waitForIdle()
    }

    private fun pick(tag: String) {
        compose.onNodeWithTag(tag, useUnmergedTree = true).performClick()
        compose.waitForIdle()
    }

    // With nobody assigned and no tags there's no chip: ⋯ offers Assign and Add tag (the web's footer buttons).
    // @feature:tasks.assign
    @Test
    fun anUnassignedUntaggedTaskOffersAssignAndAddTagInTheMenu() {
        card(CardFacts(), assign = true)
        pick("detail-more")
        pick("menu-assign")
        pick("detail-more")
        pick("menu-tags")
        assertEquals(listOf("assign", "tags"), calls)
    }

    @Test
    fun theMenuLeavesThemToTheChipsAndAssignToWhoMay() {
        card(facts, assign = true, look = null)
        pick("detail-more")
        compose.onNodeWithTag("menu-assign", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag("menu-tags", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun theDesktopOrderAlwaysHasThem() {
        card(facts, assign = true)
        pick("detail-more")
        pick("menu-assign")
        pick("detail-more")
        pick("menu-tags")
        assertEquals(listOf("assign", "tags"), calls)
    }

    @Test
    fun noAssignWithoutTheRight() {
        card(CardFacts(), assign = false)
        pick("detail-more")
        compose.onNodeWithTag("menu-assign", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag("menu-tags", useUnmergedTree = true).assertExists()
    }
}
