package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.BrowseSmart
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.ui.lucide.BookOpen
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.Sprout
import com.ensydo.nativeapp.ui.lucide.Target
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Browse open as the bottom sheet at half height over the bar, Today current: its head, the views and the lists set apart by space. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BrowseSheetScreenshotTest {
    private fun capture(name: String, state: UiState = SAMPLE) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                val scope = rememberCoroutineScope()
                val half = with(LocalDensity.current) { 560.dp.toPx() }
                val ui = remember { Chrome() }
                val cards = remember {
                    BarCardState(scope).apply {
                        shown = BarCard.Browse
                        e = 1f
                        browseH = half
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
                    browse = { BrowseCard(state, ui, cards, Place.Today, onOpenInbox = {}, onOpenList = {}) },
                    search = {},
                )
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("browse-sheet-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("browse-sheet-dark")

    // With something assigned to me, Assigned to me is a place under the smart views, with its late count.
    // @feature:views.assigned-to-me
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun assigned() = capture(
        "browse-sheet-assigned-light",
        SAMPLE.copy(browse = SAMPLE.browse!!.copy(smart = SAMPLE.browse!!.smart + BrowseSmart("assigned", 2, 0))),
    )

    companion object {
        /** A signed-in account with the Inbox, Today's and Upcoming's numbers and a few lists. */
        val SAMPLE = UiState(
            session = Session("https://app.example.com", "kai@example.com", "u1", "t"),
            browse = BrowseModel(
                inbox = BrowsePlace("inbox", "Inbox", 0, 3),
                smart = listOf(BrowseSmart("today", 1, 5), BrowseSmart("upcoming", 0, 0)),
                areas = listOf(
                    BrowseArea(
                        null,
                        null,
                        false,
                        listOf(
                            BrowsePlace("groceries", "Groceries", 0, 2, color = "green"),
                            BrowsePlace("home", "Home", 0, 0, icon = ListGlyph.Lucide(LucidePaths.Sofa), color = "blue"),
                            BrowsePlace("work", "Work projects", 0, 4, icon = ListGlyph.Lucide(LucidePaths.Target), color = "purple"),
                            BrowsePlace("reading", "Reading", 0, 0, icon = ListGlyph.Lucide(LucidePaths.BookOpen), color = "pink"),
                            BrowsePlace("garden", "Garden", 0, 0, icon = ListGlyph.Lucide(LucidePaths.Sprout), color = "teal"),
                        ),
                    ),
                ),
                headings = false,
            ),
        )
    }
}
