package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.BrowseSmart
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.BookOpen
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.Sprout
import com.ensydo.nativeapp.ui.lucide.Target
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

private fun list(id: String, name: String, icon: List<String>, color: String, late: Int = 0, today: Int = 0) =
    BrowsePlace(id, name, late, today, icon = ListGlyph.Lucide(icon), color = color)

private fun area(id: String, name: String, icon: List<String>, color: String, vararg lists: BrowsePlace) =
    BrowseArea(id, name, false, lists.toList(), color = color, mine = true, icon = ListGlyph.Lucide(icon))

private val LIVED_IN = UiState(
    session = Session("https://app.example.com", "kai@example.com", "u1", "t"),
    browse = BrowseModel(
        inbox = BrowsePlace("inbox", "Inbox", 0, 3),
        smart = listOf(BrowseSmart("today", 1, 5), BrowseSmart("upcoming", 0, 0)),
        areas = listOf(
            area(
                "home", "Home", LucidePaths.Sofa, "teal",
                list("shop", "Weekly shop", LucidePaths.ListChecks, "green", today = 2),
                list("house", "Household", LucidePaths.Sofa, "blue"),
                list("garden", "Garden", LucidePaths.Sprout, "teal", late = 1),
            ),
            area(
                "work", "Work", LucidePaths.Target, "indigo",
                list("web", "Website relaunch", LucidePaths.Target, "purple", today = 4),
                list("hiring", "Hiring", LucidePaths.ListChecks, "teal"),
                list("plan", "Q1 planning", LucidePaths.BookOpen, "pink"),
            ),
            area(
                "free", "Free time", LucidePaths.BookOpen, "pink",
                list("reading", "Reading", LucidePaths.BookOpen, "red"),
                list("lisbon", "Lisbon in December", LucidePaths.Target, "amber"),
            ),
        ),
        headings = true,
    ),
)

/** Areas and their lists in Browse: a list steps in, its icon under its area's name (6mdGTUh4). */
class AreaTreeTest : NotesComposeTest() {
    @Composable
    private fun Browse() = EnsydoTheme {
        Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
            val scope = rememberCoroutineScope()
            val full = with(LocalDensity.current) { 860.dp.toPx() }
            val ui = remember { Chrome() }
            val cards = remember {
                BarCardState(scope).apply {
                    shown = BarCard.Browse
                    e = 1f
                    browseH = full
                }
            }
            BarLayer(
                ui = ui,
                cards = cards,
                current = 4,
                barAlpha = 1f,
                barSink = 0f,
                onPlace = {},
                onNewTask = {},
                onHoldPick = {},
                browse = { BrowseCard(LIVED_IN, ui, cards, Place.Today, onOpenInbox = {}, onOpenList = {}) },
            )
        }
    }

    /** Where a name starts in Browse (the bar beside it has places of the same name). */
    private fun left(text: String) = rule.onNode(hasText(text) and hasAnyAncestor(hasTestTag("browse")), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.left

    // @feature:areas.manage
    @Test
    fun aListsIconStartsUnderItsAreasName() {
        rule.setContent { Browse() }
        val step = with(rule.density) { BrowseEdge.STEP.toPx() }
        // The areas' names on the views' names' edge, the lists' one icon and gap further in.
        assertEquals(left("Upcoming"), left("Home"), 0.5f)
        assertEquals(left("Home") + step, left("Household"), 0.5f)
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = captureRoboImage("screenshots/browse-areas-light.png") { Browse() }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = captureRoboImage("screenshots/browse-areas-dark.png") { Browse() }
}
