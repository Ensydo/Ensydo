package com.ensydo.nativeapp.ui

import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.core.BrowseFilter
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.annotation.Config

/** Browse's favourite places (N9Q2ikU0): picked by holding a list, opened, changed and taken out. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BrowseFavouritesTest : NotesComposeTest() {
    private var stored by mutableStateOf(emptyList<String>())
    private lateinit var backs: OnBackPressedDispatcher
    private val did = mutableListOf<String>()

    private val choices = listOf("today" to false, "garden" to true, "trip" to true, "work" to true).map { (v, can) -> BarRow(choice(v), null, "lists", 0, can) }

    /** The sample with a saved filter. */
    private val sample = BrowseSheetScreenshotTest.SAMPLE.let { it.copy(browse = it.browse!!.copy(filters = listOf(BrowseFilter("f1", "This week")))) }

    private fun choice(v: String) = BarChoice(v, ChoiceKind.List, v)

    private fun show(on: Boolean = true) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalBarShape provides BarShape.Five) {
                backs = LocalOnBackPressedDispatcherOwner.current!!.onBackPressedDispatcher
                val scope = rememberCoroutineScope()
                val cards = remember { BarCardState(scope).apply { browseH = 2400f } }
                BrowseCard(
                    sample, remember { Chrome() }, cards, Place.Inbox, onOpenInbox = {}, onOpenList = {},
                    favourites = if (!on) null else BrowseFavourites(
                        stored.map(::choice), choices, current = "work", open = { did += "open ${it.value}" },
                        set = { was, value -> stored = BarModel.withFavourite(stored, was, value) },
                    ),
                )
            }
        }
    }

    private fun hold(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performTouchInput { longClick() }

    // @feature:views.browse-favourites
    @Test
    fun holdingAListAddsItAndTakesItOut() {
        show()
        hold("list:garden")
        rule.onNodeWithTag("favourite-add").performClick()
        hold("list:work")
        rule.onNodeWithTag("favourite-add").performClick()
        assertEquals(listOf("garden", "work"), stored)
        rule.onNodeWithTag("favourite:work").assertIsSelected()
        rule.onNodeWithTag("favourite:garden").performClick()
        assertEquals(listOf("open garden"), did)
        hold("list:garden")
        rule.onNodeWithTag("favourite-remove").performClick()
        assertEquals(listOf("work"), stored)
    }

    // @feature:views.browse-favourites
    @Test
    fun holdingASavedFilterAddsIt() {
        show()
        hold("filter:f1")
        rule.onNodeWithTag("favourite-add").performClick()
        assertEquals(listOf("filter:f1"), stored)
        hold("filter:f1")
        rule.onNodeWithTag("favourite-remove").performClick()
        assertEquals(emptyList<String>(), stored)
    }

    // @feature:views.browse-favourites
    @Test
    fun holdingAFavouriteChangesItOrTakesItOut() {
        stored = listOf("garden", "work")
        show()
        hold("favourite:garden")
        rule.onNodeWithTag("favourite-change").performClick()
        // The places stand in for the lists, only those that can be a favourite.
        rule.onNodeWithTag("list:garden").assertDoesNotExist()
        rule.onNodeWithTag("slot-pick:today").assertDoesNotExist()
        rule.onNodeWithTag("slot-pick:garden").assertIsSelected()
        rule.onNodeWithTag("slot-pick:trip").performClick()
        assertEquals(listOf("trip", "work"), stored)

        // One that's a favourite already swaps with it.
        hold("favourite:trip")
        rule.onNodeWithTag("favourite-change").performClick()
        rule.onNodeWithTag("slot-pick:work").performClick()
        assertEquals(listOf("work", "trip"), stored)

        hold("favourite:trip")
        rule.onNodeWithTag("favourite-remove").performClick()
        assertEquals(listOf("work"), stored)
    }

    /** Back leaves the picker for Browse's lists, nothing changed. */
    // @feature:views.browse-favourites
    @Test
    fun backLeavesThePicker() {
        stored = listOf("garden")
        show()
        for (back in listOf({ rule.onNodeWithTag("page-back").performClick(); Unit }, { rule.runOnUiThread { backs.onBackPressed() } })) {
            hold("favourite:garden")
            rule.onNodeWithTag("favourite-change").performClick()
            rule.onNodeWithTag("favourite-picker").assertExists()
            back()
            rule.onNodeWithTag("favourite-picker").assertDoesNotExist()
            rule.onNodeWithTag("list:garden").assertExists()
        }
        assertEquals(listOf("garden"), stored)
    }

    // @feature:views.browse-favourites
    @Test
    fun fiveAreTheMost() {
        stored = listOf("a", "b", "c", "d", "e")
        show()
        hold("list:garden")
        rule.onNodeWithTag("favourite-add").assertIsNotEnabled()
    }

    /** Add is there from the start; it opens every place with its star, and the row shows what's picked (XZb9lxV5). */
    // @feature:views.browse-favourites
    @Test
    fun addOpensTheStars() {
        show()
        rule.onNodeWithText("Add favourites").performClick()
        rule.onNodeWithTag("list:garden").assertDoesNotExist()
        rule.onNodeWithTag("star:today").assertDoesNotExist()
        rule.onNodeWithTag("star:garden").assertIsOff().performClick().assertIsOn()
        rule.onNodeWithTag("star:work").performClick()
        rule.onNodeWithText("2 of 5").assertExists()
        rule.onNodeWithTag("star:garden").performClick().assertIsOff()
        assertEquals(listOf("work"), stored)
        rule.runOnUiThread { backs.onBackPressed() }
        rule.onNodeWithTag("list:garden").assertExists()
        rule.onNodeWithTag("favourite:work").assertExists()
        // The last cell adds more; no pencil yet.
        rule.onNodeWithTag("favourites-edit").assertDoesNotExist()
        rule.onNodeWithTag("favourites-add").performClick()
        rule.onNodeWithTag("star:work").assertIsOn()
    }

    /** All five: a pencil in Add's place; a sixth star changes nothing and says why, until one is taken out. */
    // @feature:views.browse-favourites
    @Test
    fun aSixthStarSaysFiveIsTheMost() {
        stored = listOf("a", "b", "c", "d", "work")
        show()
        rule.onNodeWithTag("favourites-add").assertDoesNotExist()
        rule.onNodeWithTag("favourites-edit").performClick()
        rule.onNodeWithTag("star:garden").performClick().assertIsOff()
        rule.onNodeWithTag("favourites-most").assertIsDisplayed()
        assertEquals(5, stored.size)
        rule.onNodeWithTag("star:work").performClick()
        rule.waitUntil { rule.onAllNodesWithTag("favourites-most").fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithTag("star:garden").performClick().assertIsOn()
        assertEquals(listOf("a", "b", "c", "d", "garden"), stored)
    }

    /** Two quick stars before the core has answered: still five at most; one hidden now (archived) takes no place. */
    // @feature:views.browse-favourites
    @Test
    fun neverMoreThanFiveAreStored() {
        val four = listOf("a", "b", "c", "d")
        val five = BarModel.withFavourite(four, null, "e")
        assertEquals(five, BarModel.withFavourite(five, null, "f"))
        assertEquals(five + "f", BarModel.withFavourite(five, null, "f", hidden = setOf("a")))
    }

    /** TalkBack offers the hold by name; without the new navigation a list has none. */
    // @feature:views.browse-favourites
    @Test
    fun talkBackHasTheHold() {
        show()
        assertNotNull(rule.onNodeWithTag("list:garden").fetchSemanticsNode().config.getOrNull(SemanticsActions.OnLongClick)?.label)
    }

    @Test
    fun withoutTheNewNavigationAListHasNoHold() {
        show(on = false)
        assertNull(rule.onNodeWithTag("list:garden").fetchSemanticsNode().config.getOrNull(SemanticsActions.OnLongClick))
    }
}
