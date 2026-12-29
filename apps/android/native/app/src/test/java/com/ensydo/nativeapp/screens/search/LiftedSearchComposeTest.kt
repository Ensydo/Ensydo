package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.AnnotatedString
import androidx.test.espresso.Espresso
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FloatSearchContent
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.SearchPick
import org.junit.Assert.assertEquals
import org.junit.Test

/** The lifted search with nothing typed: the recent searches and tasks when asked for (the bar trial), else only the field. */
class LiftedSearchComposeTest : NotesComposeTest() {
    private val dentist = RecentSearch(emptyList(), "dentist")
    private val recent = SearchModel(
        query = "",
        tasks = listOf(Hit(TaskRow("a", "Water the plants", false, "inbox"), emptyList(), null, 0)),
        hiddenTasks = 0,
        lists = emptyList(),
        tags = emptyList(),
        hiddenTags = 0,
        recent = true,
    )
    private val found = recent.copy(query = "dentist", recent = false, tasks = listOf(Hit(TaskRow("d", "Dentist's number", false, "inbox"), emptyList(), null, 0)))
    private val lisbon = FilterOption(FilterKind.List, "in:trip", "Trip to Lisbon")
    private val ran = mutableListOf<RecentSearch>()
    private val typed = mutableListOf<String>()
    private var closed = 0
    private val opened = mutableListOf<String>()

    private val places = mutableListOf<String>()

    private val picked = mutableListOf<String>()
    private val browsed = mutableListOf<FilterKind?>()
    private val tagsOpened = mutableListOf<String>()

    /** What the core answers, and the filters on: a test changes them as the view model would. */
    private var model by mutableStateOf(recent)
    private var chips by mutableStateOf(emptyList<FilterOption>())

    private var dev by mutableStateOf(DevState())

    private fun show(searches: List<RecentSearch>?, recentPlaces: List<BarChoice> = emptyList(), lastOpen: String? = null) = rule.setContent {
        CompositionLocalProvider(LocalDev provides dev) { EnsydoTheme {
            FloatSearchContent(
                "",
                model,
                chips,
                SearchPick({ opened += it.id }, {}, onOpenTag = { tagsOpened += it }, onOpenPlace = { places += it.value }),
                onType = { typed += it },
                onPick = {
                    picked += it.token
                    chips = chips + it
                    ""
                },
                onUnpick = { chips = chips - it },
                onSuggest = {
                    picked += "${it.option.token} for ${it.words.size}"
                    "pack "
                },
                onBrowse = { browsed += it },
                onRemember = {},
                onClose = { closed++ },
                animate = false,
                searches = searches,
                onSearch = { ran += it },
                places = recentPlaces,
                lastOpen = lastOpen,
            )
        } }
    }

    /** The lists' side margin (Settings › Developer, nmQasenk) is on every page of the results; the field stays. */
    @Test
    fun theSideMarginIsOnTheRecentOnesTheResultsAndTheFilters() {
        show(emptyList())
        fun left(text: String) = rule.onNodeWithText(text, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.left
        fun follows(name: String, at: () -> Float) {
            val field = rule.onNodeWithTag("search-input").fetchSemanticsNode().boundsInRoot
            val usual = at()
            rule.runOnIdle { dev = DevState().withValue(DevSwitches.ListMargin, 32) }
            rule.waitForIdle()
            assertEquals(name, usual + 16 * rule.density.density, at(), 1.5f)
            assertEquals("$name, the field", field, rule.onNodeWithTag("search-input").fetchSemanticsNode().boundsInRoot)
            rule.runOnIdle { dev = DevState() }
            rule.waitForIdle()
        }
        follows("recent") { left("Water the plants") }
        rule.onNodeWithTag("search-filter-button").performClick()
        follows("filters") { rule.onNodeWithTag("search-filter-back").fetchSemanticsNode().boundsInRoot.left }
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithTag("search-input").performTextInput("dentist")
        model = found
        rule.waitForIdle()
        follows("results") { left("Dentist's number") }
    }

    // @feature:search.recent
    @Test
    fun aRecentSearchTappedRunsAgainInTheField() {
        show(listOf(dentist))
        rule.onNodeWithText("dentist").assertDoesNotExist()
        rule.onNodeWithText("Show more").performClick()
        rule.onNodeWithText("Show more").assertDoesNotExist()
        rule.onNodeWithText("dentist").performClick()
        assertEquals(listOf(dentist), ran)
        rule.onNodeWithTag("search-input").assertTextContains("dentist")
        // The recent ones stay until its results are in.
        rule.onNodeWithTag("search-recents").assertExists()
        model = found
        rule.onNodeWithTag("search-recents").assertDoesNotExist()
        rule.onNodeWithText("Dentist's number").assertExists()
    }

    @Test
    fun aRecentTaskTappedOpens() {
        show(emptyList())
        rule.onNodeWithText("Water the plants").performClick()
        rule.waitForIdle()
        assertEquals(listOf("a"), opened)
    }

    // @feature:views.jump-to-recent
    @Test
    fun aRecentListTappedOpensAndTheTaskOpenedLastIsMarked() {
        show(emptyList(), listOf(BarChoice("trip", ChoiceKind.List, "Trip to Lisbon")), lastOpen = "a")
        rule.onNodeWithText("Last open").assertExists()
        rule.onNodeWithText("Trip to Lisbon").performClick()
        rule.waitForIdle()
        assertEquals(listOf("trip"), places)
    }

    @Test
    fun withoutRecentsOnlyTheField() {
        show(null)
        rule.onNodeWithTag("search-recents").assertDoesNotExist()
    }

    // Few of each at first; "Show more" has the rest.
    // @feature:search.recent
    @Test
    fun showMoreHasTheOtherRecentOnes() {
        model = recent.copy(tasks = (1..6).map { Hit(TaskRow("t$it", "Task $it", false, "inbox"), emptyList(), null, 0) })
        show(emptyList())
        rule.onAllNodesWithTag("search-task").assertCountEquals(3)
        rule.onNodeWithTag("search-more").performClick()
        rule.onAllNodesWithTag("search-task").assertCountEquals(6)
        rule.onNodeWithTag("search-more").assertDoesNotExist()
    }

    // A tag tapped filters by it; with only that on, its own page is the first row.
    // @feature:tags.view
    @Test
    fun aTagTappedIsAFilterAndItsPageIsOneTapAway() {
        model = recent.copy(tags = listOf("garden"))
        show(emptyList())
        rule.onNodeWithTag("search-more").assertDoesNotExist()
        rule.onNodeWithTag("search-tag").performClick()
        assertEquals(listOf("#garden"), picked)
        model = found.copy(query = "#garden ")
        rule.onNodeWithTag("search-filter-chip").assertExists()
        rule.onNodeWithText("Open #garden").performClick()
        rule.waitForIdle()
        assertEquals(listOf("garden"), tagsOpened)
    }

    // The words typed suggest filters above the field; one picked takes its words' place.
    // @feature:search.filters
    @Test
    fun aSuggestedFilterTakesTheWordsPlace() {
        show(emptyList())
        rule.onNodeWithTag("search-input").performTextInput("pack trip to")
        model = found.copy(query = "pack trip to", suggested = listOf(Suggestion(lisbon, listOf("trip", "to"))))
        rule.onNodeWithText("Only show").assertExists()
        rule.onNodeWithContentDescription("List Trip to Lisbon").performClick()
        assertEquals(listOf("in:trip for 2"), picked)
        rule.onNodeWithTag("search-input").assertTextContains("pack ")
    }

    // The filter button: the kinds, then every filter of one; Back goes a page up, picking or typing on.
    // @feature:search.filters
    @Test
    fun theFilterButtonLeadsToEveryFilter() {
        show(listOf(dentist))
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithText("Filter by").assertExists()
        rule.onNodeWithTag("search-recents").assertDoesNotExist()
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithTag("search-filter-page").assertDoesNotExist()
        rule.onNodeWithTag("search-recents").assertExists()
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithText("List").performClick()
        assertEquals(listOf<FilterKind?>(FilterKind.List), browsed)
        model = recent.copy(query = " in:", recent = false, tasks = emptyList(), typing = FilterKind.List, options = listOf(lisbon))
        rule.onNodeWithText("Trip to Lisbon").assertExists()
        // The system's Back and the page's: a page up each, the search open.
        Espresso.pressBack()
        rule.onNodeWithText("Filter by").assertExists()
        rule.onNodeWithContentDescription("Back").performClick()
        // (The core's answer to the page isn't taken for what was found.)
        rule.onNodeWithTag("search-recents").assertExists()
        assertEquals(0, closed)
        assertEquals(listOf(FilterKind.List, null), browsed)
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithText("List").performClick()
        rule.onNodeWithText("Trip to Lisbon").performClick()
        assertEquals(listOf("in:trip"), picked)
        rule.onNodeWithTag("search-filter-page").assertDoesNotExist()
        rule.onNodeWithTag("search-filter-chip").assertExists()
        // Typing, and the keyboard's Search, go on with the search.
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithTag("search-input").performTextInput("x")
        rule.onNodeWithTag("search-filter-page").assertDoesNotExist()
        rule.onNodeWithTag("search-filter-button").performClick()
        rule.onNodeWithTag("search-input").performImeAction()
        rule.onNodeWithTag("search-filter-page").assertDoesNotExist()
    }

    // The X takes the filters away with the words, and only then closes the search.
    // @feature:search.filters
    @Test
    fun theXTakesTheFiltersAwayToo() {
        chips = listOf(lisbon)
        model = found
        show(emptyList())
        rule.onNodeWithTag("search-clear").performClick()
        assertEquals(emptyList<FilterOption>(), chips)
        assertEquals(0, closed)
        rule.onNodeWithTag("search-close").assertExists()
    }

    // The X empties the field and keeps the search open; with nothing typed it closes it.
    // @feature:search.search
    @Test
    fun theXClearsWhatsTypedThenCloses() {
        show(emptyList())
        rule.onNodeWithTag("search-input").performTextInput("milk")
        rule.onNodeWithContentDescription("Clear").performClick()
        // The field's own text: the placeholder it shows now is a text of its node too.
        rule.onNodeWithTag("search-input").assert(SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString(""))).assertIsFocused()
        assertEquals(listOf("milk", ""), typed)
        assertEquals(0, closed)
        rule.onNodeWithContentDescription("Close search").performClick()
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    // TalkBack: a done task says so (only its look does otherwise), and the backdrop is no nameless button (the X and Back close it).
    // @feature:search.recent
    @Test
    fun talkBackHearsWhatIsDoneAndNoNamelessBackdrop() {
        val done = recent.copy(query = "water", recent = false, tasks = listOf(Hit(TaskRow("a", "Water the plants", true, "inbox"), emptyList(), null, 0)))
        rule.setContent {
            EnsydoTheme {
                FloatSearchContent("water", done, emptyList(), SearchPick({}, {}), onType = {}, onPick = { "" }, onUnpick = {}, onRemember = {}, onClose = {}, animate = false, searches = emptyList())
            }
        }
        rule.onNodeWithTag("search-task").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Done"))
        rule.onNodeWithText("Last open").assertDoesNotExist()
        val nameless = SemanticsMatcher("a button that says nothing") {
            it.config.contains(SemanticsActions.OnClick) && !it.config.contains(SemanticsProperties.HideFromAccessibility) &&
                it.config.getOrNull(SemanticsProperties.Text).isNullOrEmpty() && it.config.getOrNull(SemanticsProperties.ContentDescription).isNullOrEmpty() &&
                !it.config.contains(SemanticsProperties.EditableText)
        }
        rule.onAllNodes(nameless).assertCountEquals(0)
    }
}
