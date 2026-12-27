package com.ensydo.nativeapp.screens.search

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FilterPage
import com.ensydo.nativeapp.ui.FilterPages
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucideGlyph
import com.ensydo.nativeapp.ui.SearchCardContent
import com.ensydo.nativeapp.ui.SearchPick
import com.github.takahirom.roborazzi.captureRoboImage
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.ui.Icons
import kotlinx.coroutines.runBlocking
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Search at the phone's 412 dp, light and dark: the bar's card with nothing typed, and the lifted
 * field with what a search found (against the recorded images in app/screenshots).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SearchScreenshotTest {
    // A list's icon is drawn once the icons are read.
    @Before
    fun icons() {
        runBlocking { Icons.lucide(ApplicationProvider.getApplicationContext()) }
    }

    private val pick = SearchPick({}, {})

    private fun task(id: String, title: String, done: Boolean = false) = TaskRow(id, title, done, "inbox", "Household")

    private val recent = SearchModel(
        query = "",
        tasks = listOf(
            Hit(task("a", "Water the plants").copy(kind = "note"), emptyList(), null, 0),
            Hit(task("b", "Call the dentist").copy(priority = 3), emptyList(), null, 0),
            Hit(task("c", "Send the invoice", done = true), emptyList(), null, 0),
        ),
        hiddenTasks = 4,
        lists = emptyList(),
        tags = listOf("garden", "home", "errands", "work"),
        hiddenTags = 0,
        recent = true,
        tagColors = mapOf("garden" to "green", "home" to "teal", "errands" to "orange", "work" to "purple"),
    )

    private val found = SearchModel(
        query = "water",
        tasks = listOf(
            Hit(task("a", "Water the plants"), listOf(Mark(0, 5)), null, 0),
            Hit(task("b", "Garden"), emptyList(), Context(Source.Body, "Bring water and the hose", listOf(Mark(6, 11))), 2),
            Hit(task("c", "Pack for the trip"), emptyList(), Context(Source.Checklist(true), "water bottle", listOf(Mark(0, 5))), 0),
            Hit(
                task("e", "Ask about the hose"),
                emptyList(),
                Context(Source.Comment("u2", "", "Bob Builder", ago = Ago(2, Ago.Unit.Day), face = CardAssignee("u2", "Bob Builder", false, "teal", "BB")), "The water tap leaks", listOf(Mark(4, 9))),
                0,
            ),
            Hit(task("d", "Bills", done = true), emptyList(), Context(Source.File("water-bill.pdf"), "water-bill.pdf", listOf(Mark(0, 5))), 0),
            Hit(task("f", "Fill the barrel"), emptyList(), Context(Source.Tag("teal"), "#water", listOf(Mark(1, 6))), 0),
        ),
        hiddenTasks = 0,
        lists = listOf(ListHit("l1", "Garden", "Watering", HitMark(lucideGlyph("sprout"), "green", inbox = false))),
        tags = listOf("water"),
        hiddenTags = 0,
        recent = false,
        tagColors = mapOf("water" to "teal"),
    )

    /** The places opened last here. */
    private val places = listOf(
        BarChoice("trip", ChoiceKind.List, "Trip to Lisbon", ListGlyph.Lucide(LucidePaths.ListChecks), "teal"),
        BarChoice("today", ChoiceKind.View),
        BarChoice("inbox", ChoiceKind.Inbox),
    )

    private fun card(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.popover).padding(horizontal = 12.dp)) {
                SearchCardContent(recent, searches, pick, onLift = {}, onSearch = {}, onTag = {}, places = places, lastOpen = "b")
            }
        }
    }

    private fun results(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                FloatSearchContent("water", found, emptyList(), pick, onType = {}, onPick = { "" }, onUnpick = {}, onRemember = {}, onClose = {}, animate = false)
            }
        }
    }

    /** Searches run before on this device. */
    private val searches = listOf(
        RecentSearch(listOf(FilterOption(FilterKind.Tag, "#travel", "travel")), "passport"),
        RecentSearch(emptyList(), "dentist"),
        RecentSearch(listOf(FilterOption(FilterKind.Status, "is:done", "done")), ""),
    )

    /** A tag on as a chip, a list filter being typed: the lists it can be. */
    private val filtering = SearchModel(
        query = "#travel in:tr",
        tasks = emptyList(),
        hiddenTasks = 0,
        lists = emptyList(),
        tags = emptyList(),
        hiddenTags = 0,
        recent = false,
        filters = listOf(FilterOption(FilterKind.Tag, "#travel", "travel")),
        typing = FilterKind.List,
        options = listOf(
            FilterOption(FilterKind.List, "in:l1", "Trip to Lisbon", mark = HitMark(lucideGlyph("plane"), "blue", inbox = false)),
            FilterOption(FilterKind.List, "in:l2", "Travel gear", mark = HitMark(lucideGlyph("list"), null, inbox = false)),
        ),
    )

    private fun filters(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                FloatSearchContent(
                    "in:tr",
                    filtering,
                    filtering.filters,
                    pick,
                    onType = {},
                    onPick = { "" },
                    onUnpick = {},
                    onRemember = {},
                    onClose = {},
                    animate = false,
                )
            }
        }
    }

    private fun lifted(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                FloatSearchContent(
                    "",
                    recent,
                    emptyList(),
                    pick,
                    onType = {},
                    onPick = { "" },
                    onUnpick = {},
                    onRemember = {},
                    onClose = {},
                    animate = false,
                    searches = searches,
                    places = places,
                    lastOpen = "b",
                )
            }
        }
    }

    /** Words typed: a list and tasks found, and the filters they could mean. */
    private val suggesting = found.copy(
        query = "tr",
        tasks = listOf(
            Hit(task("a", "Train tickets"), listOf(Mark(0, 2)), null, 0),
            Hit(task("b", "Try the new bakery"), listOf(Mark(0, 2)), null, 0),
        ),
        lists = listOf(ListHit("l1", "Trip to Lisbon", null, HitMark(lucideGlyph("plane"), "blue", inbox = false))),
        suggested = listOf(
            Suggestion(FilterOption(FilterKind.Tag, "#travel", "travel"), listOf("tr")),
            Suggestion(FilterOption(FilterKind.List, "in:l1", "Trip to Lisbon", mark = HitMark(lucideGlyph("plane"), "blue", inbox = false)), listOf("tr")),
            Suggestion(FilterOption(FilterKind.Person, "@u2", "Tracy", face = CardAssignee("u2", "Tracy", false, "teal", "T")), listOf("tr")),
        ),
    )

    private fun suggested(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                FloatSearchContent("tr", suggesting, listOf(FilterOption(FilterKind.Status, "is:open", "open")), pick, onType = {}, onPick = { "" }, onUnpick = {}, onRemember = {}, onClose = {}, animate = false)
            }
        }
    }

    private fun page(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Column(Modifier.background(LocalColors.current.background).padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                FilterPages(FilterPage(null), null, onTurn = {}, onPick = {}, Modifier.background(LocalColors.current.popover))
                FilterPages(FilterPage(FilterKind.List), filtering.options, onTurn = {}, onPick = {}, Modifier.background(LocalColors.current.popover))
            }
        }
    }

    // @feature:search.filters
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun filterPagesLight() = page("search-filter-pages-light")

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun filterPagesDark() = page("search-filter-pages-dark")

    // @feature:search.filters
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun suggestedLight() = suggested("search-suggested-light")

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun suggestedDarkLargeText() = suggested("search-suggested-dark-large")

    // The bar trial: no Search place, so the lifted field shows the recent ones.
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun liftedRecentLight() = lifted("search-lifted-recent-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun liftedRecentDark() = lifted("search-lifted-recent-dark")

    // @feature:search.recent
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun recentLight() = card("search-recent-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun recentDark() = card("search-recent-dark")

    // @feature:search.search
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun resultsLight() = results("search-results-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun resultsDark() = results("search-results-dark")

    // @feature:search.filters
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun filtersLight() = filters("search-filters-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun filtersDark() = filters("search-filters-dark")
}
