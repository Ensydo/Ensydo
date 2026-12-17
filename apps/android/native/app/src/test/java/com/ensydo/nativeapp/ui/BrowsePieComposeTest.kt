package com.ensydo.nativeapp.ui

import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Browse's lists show the core's progress pies, one per list that has one, and its counts as given. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BrowsePieComposeTest : NotesComposeTest() {
    private fun show(browse: BrowseModel) = rule.setContent {
        EnsydoTheme {
            val scope = rememberCoroutineScope()
            val cards = remember { BarCardState(scope).apply { browseH = 3000f } }
            BrowseCard(UiState(browse = browse), remember { Chrome() }, cards, Place.Inbox, onOpenInbox = {}, onOpenList = {})
        }
    }

    private fun pieIn(list: String) = rule.onAllNodes(hasTestTag("list-progress") and hasAnyAncestor(hasTestTag("list:$list")), useUnmergedTree = true)
        .fetchSemanticsNodes()

    // @feature:lists.progress
    @Test
    fun eachListWithProgressShowsItsPieSayingHowMuchIsDone() {
        show(
            BrowseModel(
                inbox = BrowsePlace("in", "Inbox", 0, 0),
                areas = listOf(
                    BrowseArea(
                        null,
                        null,
                        false,
                        listOf(
                            BrowsePlace("half", "Half", 1, 0, progress = pie(500)),
                            BrowsePlace("third", "Third", 0, 0, progress = pie(333)),
                            BrowsePlace("done", "Done", 0, 0, progress = pie(1000)),
                            BrowsePlace("none", "None", 0, 0, progress = pie(0)),
                        ),
                    ),
                ),
                headings = false,
                showProgress = true,
            ),
        )
        await { count("list:half") > 0 }
        assertEquals(4, rule.onAllNodesWithTag("list-progress", useUnmergedTree = true).fetchSemanticsNodes().size)
        val said = { list: String -> pieIn(list).single().config[SemanticsProperties.ContentDescription].single() }
        assertEquals("50% done", said("half"))
        assertEquals("33% done", said("third"))
        assertEquals("100% done", said("done"))
        assertEquals("0% done", said("none"))
    }

    // @feature:lists.progress
    @Test
    fun noPiesWhenTheCoreGivesNone() {
        show(
            BrowseModel(
                inbox = BrowsePlace("in", "Inbox", 0, 0),
                areas = listOf(BrowseArea(null, null, false, listOf(BrowsePlace("a", "A", 0, 0)))),
                headings = false,
            ),
        )
        await { count("list:a") > 0 }
        assertEquals(0, rule.onAllNodesWithTag("list-progress", useUnmergedTree = true).fetchSemanticsNodes().size)
    }
}

/** A pie as the core gives it for share [thousandths]/1000. */
private fun pie(thousandths: Int) = ListProgress(thousandths, (thousandths + 5) / 10, thousandths >= 1000)
