package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.feedback.FeedbackThreads
import com.ensydo.nativeapp.screens.settings.feedbackSample
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.BrowseSmart
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.core.NextEvent
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.ui.lucide.BookOpen
import com.ensydo.nativeapp.ui.lucide.List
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
    private fun capture(name: String, state: UiState = SAMPLE, progress: ListProgress? = null, tiles: BrowseTiles? = null, favourites: BrowseFavourites? = null) = captureRoboImage("screenshots/$name.png") { BrowseSheetSample(state, progress, tiles, favourites) }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("browse-sheet-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("browse-sheet-dark")

    // @feature:feedback.thread
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun replyToFeedback() = capture("browse-reply", SAMPLE.copy(feedbackThreads = FeedbackThreads(feedbackSample)))

    // The account button by the profile's name, and a long one: an ellipsis, the bell and the cog in their places.
    // @feature:account.profile
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun accountName() = capture("browse-account-name-light", named("Kai Berger"))

    // @feature:account.profile
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun accountNameLong() = capture("browse-account-name-long-dark", named(LONG_NAME))

    private fun named(name: String) = SAMPLE.copy(browse = SAMPLE.browse!!.copy(me = CardAssignee("me", "", true, "teal", "KB"), meName = name))

    // With something assigned to me, Assigned to me is a place under the smart views, with its late count.
    // @feature:views.assigned-to-me
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun assigned() = capture(
        "browse-sheet-assigned-light",
        SAMPLE.copy(browse = SAMPLE.browse!!.copy(smart = SAMPLE.browse!!.smart + BrowseSmart("assigned", 2, 0))),
    )

    // A list someone shared with me alone: under "Shared with you", after my areas (the core's `shared` group).
    // @feature:views.shared-with-you
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sharedWithYou() = capture(
        "browse-shared-with-you-light",
        SAMPLE.copy(
            browse = SAMPLE.browse!!.copy(
                areas = listOf(
                    BrowseArea(
                        "home",
                        "Home",
                        false,
                        SAMPLE.browse!!.areas[0].lists.take(1),
                        mine = true,
                        icon = ListGlyph.Lucide(LucidePaths.Sofa),
                        color = "blue",
                    ),
                    BrowseArea(null, null, true, listOf(BrowsePlace("club", "Book club", 0, 1, icon = ListGlyph.Lucide(LucidePaths.BookOpen), color = "pink"))),
                ),
                headings = true,
            ),
        ),
    )

    /** With the lists' pies (Settings › Sidebar): none done, some, over half and all. */
    // @feature:settings.sidebar-counts
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun progressLight() = capture("browse-progress-light", progress = PROGRESS)

    // @feature:settings.sidebar-counts
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun progressDark() = capture("browse-progress-dark", progress = PROGRESS)

    /** The tiles (j8hF0ROI): with routines and an event, without any, and at large text. */
    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun tilesLight() = capture("browse-tiles-light", tiles = TILES)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun tilesDark() = capture("browse-tiles-dark", tiles = TILES)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun tilesFirst() = capture("browse-tiles-first", tiles = BrowseTiles(0, 0, 0, calendars = true))

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun tilesLarge() = capture("browse-tiles-large", tiles = TILES)

    /** Browse's favourites, four and all five of them, and at large text, three across. */
    // @feature:views.browse-favourites
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun favouritesLight() = capture("browse-favourites-light", tiles = TILES, favourites = BrowseFavourites(FAVOURITES.take(4), PLACES))

    // @feature:views.browse-favourites
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun favouritesDark() = capture("browse-favourites-dark", tiles = TILES, favourites = BrowseFavourites(FAVOURITES, PLACES))

    // @feature:views.browse-favourites
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun favouritesLarge() = capture("browse-favourites-large", tiles = TILES, favourites = BrowseFavourites(FAVOURITES, PLACES))

    /** No favourite yet, and the stars: some picked, light; all five, dark. */
    // @feature:views.browse-favourites
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun favouritesNoneLight() = capture("browse-favourites-none-light", tiles = TILES, favourites = BrowseFavourites(emptyList(), PLACES))

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun favouritesNoneDark() = capture("browse-favourites-none-dark", tiles = TILES, favourites = BrowseFavourites(emptyList(), PLACES))

    companion object {
        val FAVOURITES = listOf(
            BarChoice("groceries", ChoiceKind.List, "Groceries", ListGlyph.Lucide(LucidePaths.List), "green"),
            BarChoice("work", ChoiceKind.List, "Work projects", ListGlyph.Lucide(LucidePaths.Target), "purple"),
            BarChoice("house", ChoiceKind.Area, "House", ListGlyph.Lucide(LucidePaths.Sofa)),
            BarChoice("someday", ChoiceKind.View),
            BarChoice("garden", ChoiceKind.List, "Garden", ListGlyph.Lucide(LucidePaths.Sprout), "teal"),
        )
        val PLACES = (FAVOURITES + BarChoice("reading", ChoiceKind.List, "Reading", ListGlyph.Lucide(LucidePaths.BookOpen), "pink")).map { BarRow(it, null, "lists", 0, true) }
        val TILES = BrowseTiles(4, 3, 1, calendars = true, next = NextEvent("Lunch", 12 * 60))
        private val PROGRESS = ListProgress(mapOf("groceries" to 0, "home" to 30, "work" to 65, "reading" to 100, "garden" to 8))

        /** A signed-in account with the Inbox, Today's and Upcoming's numbers and a few lists. */
        const val LONG_NAME = "Maximiliane Konstantinopolitanski-Hohenfels"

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

/** Browse at half height over the bar, as it opens. */
@Composable
internal fun BrowseSheetSample(state: UiState, progress: ListProgress?, tiles: BrowseTiles?, favourites: BrowseFavourites?) {
    EnsydoTheme {
        Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
            val scope = rememberCoroutineScope()
            val half = with(LocalDensity.current) { if (tiles != null) browseHalf(915.dp.toPx(), 24.dp.toPx(), density, fontScale, 50) else 560.dp.toPx() }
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
                onPlace = {},
                onNewTask = {},
                onHoldPick = {},
                browse = { BrowseCard(state, ui, cards, Place.Today, onOpenInbox = {}, onOpenList = {}, progress = progress, tiles = tiles, favourites = favourites) },
            )
        }
    }
}
