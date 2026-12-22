package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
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
import org.junit.Assert.assertTrue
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

/** The looks to pick from for areas and their lists in Browse ([TreeLook]), and today's when none is picked. */
class TreeLookTest : NotesComposeTest() {
    @Composable
    private fun Browse(option: String?) = EnsydoTheme {
        CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.ListTree, option)) {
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
                    onPlace = { _, _ -> },
                    onSearchAgain = {},
                    onNewTask = {},
                    onHoldPick = {},
                    browse = { BrowseCard(LIVED_IN, ui, cards, Place.Today, onOpenInbox = {}, onOpenList = {}) },
                    search = {},
                )
            }
        }
    }

    private fun left(text: String) = rule.onNodeWithText(text, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.left

    private fun step(option: String?): Float {
        rule.setContent { Browse(option) }
        return left("Household") - left("Upcoming")
    }

    @Test
    fun offTheListsAreFlushAsNow() {
        assertEquals(0f, step(null), 0.5f)
        rule.onAllNodesWithTag("area-surface", useUnmergedTree = true).fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
    }

    @Test
    fun dStepsTheListsIn() = assertTrue(step("D") > 10f)

    @Test
    fun bGivesEachAreaItsSurface() {
        assertEquals(0f, step("B"), 0.5f)
        assertEquals(3, rule.onAllNodesWithTag("area-surface", useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithTag("area:work", useUnmergedTree = true).assertExists()
    }

    private fun shoot(theme: String) {
        for (o in listOf("A", "B", "C", "D")) captureRoboImage("screenshots/list-tree-${o.lowercase()}-$theme.png") { Browse(o) }
    }

    // Goes with the switch, once a look is picked.
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = shoot("light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = shoot("dark")
}
