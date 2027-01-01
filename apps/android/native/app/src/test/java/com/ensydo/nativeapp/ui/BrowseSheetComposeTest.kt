package com.ensydo.nativeapp.ui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.swipeWithVelocity
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.geometry.Offset
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assert
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import kotlinx.coroutines.CoroutineScope
import androidx.compose.ui.MotionDurationScale
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.lucide.BookOpen
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Browse's head: search, Routines, the calendar and the Reminders bell open their places, above the lists. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class BrowseSheetComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()
    private lateinit var sheet: BarCardState

    private fun app(progress: ListProgress? = null, state: UiState = BrowseSheetScreenshotTest.SAMPLE, notesView: Boolean = true, still: Boolean = false, favourites: BrowseFavourites? = null) =
        app(progress, notesView, still, favourites) { state }

    /** With a [state] that changes while Browse shows. */
    private fun app(progress: ListProgress? = null, notesView: Boolean = true, still: Boolean = false, favourites: BrowseFavourites? = null, state: () -> UiState) = rule.setContent {
        EnsydoTheme(Appearance(notesView = notesView)) {
            val scope = rememberCoroutineScope()
            val cards = remember { BarCardState(if (still) CoroutineScope(scope.coroutineContext + Still) else scope).apply { browseH = 3000f }.also { sheet = it } }
            BrowseCard(
                state(),
                remember { Chrome() },
                cards,
                Place.Inbox,
                onOpenInbox = { opened += "inbox" },
                onOpenList = { opened += "list:$it" },
                onOpenCalendar = { opened += "calendar" },
                onOpenReminders = { opened += "reminders" },
                onOpenSettings = { opened += "settings" },
                onOpenPlace = { opened += "place:$it" },
                onOpenSearch = { opened += "search" },
                progress = progress,
                favourites = favourites,
            )
        }
    }

    // The account button says the profile's name (the web's rule), at once after a rename; before it's here the address's own
    // part, and "On this device" without an account. TalkBack reads the same text.
    // @feature:account.profile
    @Test
    fun theAccountButtonShowsTheProfilesName() {
        val sample = BrowseSheetScreenshotTest.SAMPLE
        fun named(name: String?) = sample.copy(browse = sample.browse!!.copy(meName = name))
        var state by mutableStateOf(named(null))
        app { state }
        fun says(name: String) = rule.onNodeWithTag("account-open").assert(hasText(name))
        says("kai")
        state = named("Kai Berger")
        says("Kai Berger")
        state = named("Kai B.")
        says("Kai B.")
        state = named("Kai B.").copy(session = sample.session!!.copy(email = "", local = true))
        says(RuntimeEnvironment.getApplication().getString(R.string.local_this_device))
    }

    // A long name ends in an ellipsis: the bell and the cog stay where they are.
    // @feature:account.profile
    @Test
    fun aLongNameLeavesTheBellAndTheCog() {
        val sample = BrowseSheetScreenshotTest.SAMPLE
        var state by mutableStateOf(sample)
        app { state }
        fun at(tag: String) = rule.onNodeWithTag(tag).getBoundsInRoot()
        val before = listOf("browse-reminders", "browse-settings").map(::at)
        state = sample.copy(browse = sample.browse!!.copy(meName = BrowseSheetScreenshotTest.LONG_NAME))
        rule.onNodeWithTag("account-open").assert(hasText(BrowseSheetScreenshotTest.LONG_NAME))
        assertEquals(before, listOf("browse-reminders", "browse-settings").map(::at))
        assertTrue(at("account-open").right <= before[0].left)
        val layouts = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag("account-name", useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        assertEquals(1, layouts.single().lineCount)
        assertTrue(layouts.single().isLineEllipsized(0))
    }

    // An account's many lists are drawn as they come into sight (OvkL21nz): the sheet opens as fast with 200.
    // @feature:views.sidebar
    @Test
    fun manyListsAreDrawnAsTheyComeIntoSight() {
        val browse = BrowseSheetScreenshotTest.SAMPLE.browse!!
        val many = (0 until 200).map { browse.areas.first().lists.first().copy(id = "many$it", name = "List $it") }
        app(state = BrowseSheetScreenshotTest.SAMPLE.copy(browse = browse.copy(areas = listOf(browse.areas.first().copy(lists = many)))))
        rule.waitForIdle()
        val drawn = (0 until 200).count { count("list:many$it") > 0 }
        assertTrue("$drawn rows drawn", drawn in 1..60)
        rule.onNodeWithTag("browse-rows").performScrollToNode(hasTestTag("list:many199"))
        rule.onNodeWithTag("list:many199").performClick()
        rule.waitForIdle()
        assertEquals("list:many199", opened.last())
    }

    // @feature:search.search
    // @feature:habits.page
    // @feature:calendar.views
    // @feature:reminders.page
    @Test
    fun theHeadOpensSearchRoutinesTheCalendarAndReminders() {
        app()
        for ((tag, want) in listOf(
            "browse-search" to "search",
            "browse-routines" to "place:Routines",
            "browse-calendar" to "calendar",
            "browse-reminders" to "reminders",
            "browse-settings" to "settings",
        )) {
            rule.onNodeWithTag(tag).performClick()
            rule.waitForIdle()
            assertEquals(want, opened.lastOrNull())
        }
    }

    // Pulled up by its head Browse stands tall, down it's half again, then closed; TalkBack's Expand
    // and Collapse on the grip do the same (B7IuJ8sg).
    // @feature:views.browse-pull
    @Test
    fun pulledUpItStandsTallAndPulledDownItCloses() {
        app()
        rule.runOnIdle {
            sheet.halfPx = 900f
            sheet.tallPx = 2000f
            sheet.open(BarCard.Browse)
        }
        rule.waitForIdle()
        rule.onNodeWithTag("browse-head").performTouchInput { swipe(center, center - Offset(0f, 700f), 200) }
        rule.waitForIdle()
        assertTrue(sheet.tall)
        rule.onNodeWithTag("browse-grip").performSemanticsAction(SemanticsActions.Collapse)
        rule.waitForIdle()
        assertEquals(900f, sheet.browseH, 1f)
        rule.onNodeWithTag("browse-grip").performSemanticsAction(SemanticsActions.Expand)
        rule.waitForIdle()
        assertTrue(sheet.tall)
        rule.runOnIdle { sheet.stand(false) }
        rule.waitForIdle()
        rule.onNodeWithTag("browse-head").performTouchInput { swipe(center, center + Offset(0f, 700f), 200) }
        rule.waitForIdle()
        assertEquals(null, sheet.shown)
    }

    // @feature:account.menu
    @Test
    fun theCogSitsNextToTheBellInItsSizeAndSaysSettings() {
        app()
        val bell = rule.onNodeWithTag("browse-reminders").getBoundsInRoot()
        rule.onNodeWithTag("browse-settings").assertContentDescriptionEquals("Settings")
        val cog = rule.onNodeWithTag("browse-settings").getBoundsInRoot()
        assertEquals(bell.right, cog.left)
        assertEquals(bell.top to bell.bottom, cog.top to cog.bottom)
        assertEquals(bell.right - bell.left, cog.right - cog.left)
    }

    // @feature:views.sidebar
    @Test
    fun theHeadSitsAboveTheListsInTheSidebarsOrder() {
        app()
        val search = rule.onNodeWithTag("browse-search").getBoundsInRoot()
        val routines = rule.onNodeWithTag("browse-routines").getBoundsInRoot()
        val calendar = rule.onNodeWithTag("browse-calendar").getBoundsInRoot()
        val head = rule.onNodeWithTag("browse-head").getBoundsInRoot()
        val inbox = rule.onNodeWithText("Inbox").getBoundsInRoot()
        val today = rule.onNodeWithText("Today").getBoundsInRoot()
        val list = rule.onNodeWithText("Groceries").getBoundsInRoot()
        assertTrue(search.bottom <= routines.top && search.bottom <= calendar.top)
        // The two tools side by side.
        assertTrue(routines.right <= calendar.left)
        assertTrue(maxOf(routines.bottom, calendar.bottom) <= head.bottom && head.bottom <= inbox.top)
        assertTrue(inbox.bottom <= today.top && today.bottom <= list.top)
        // The Reminders tool is the head's bell, no longer a row among the lists.
        assertEquals(0, rule.onAllNodesWithText("Reminders").fetchSemanticsNodes().size)
    }

    // @feature:settings.sidebar-counts @feature:lists.progress
    @Test
    fun aListShowsHowFarItIsOnlyWhenAsked() {
        app(ListProgress.parse(JSONObject("""{"screen":"listProgress","lists":{"groceries":40}}""")))
        rule.onNodeWithContentDescription("40% done").assertExists()
        rule.onAllNodesWithTag("list-progress", useUnmergedTree = true).assertCountEquals(1)
    }

    /** A list's row counts its tasks for today after the missed ones (the web's DueCount in the sidebar). */
    // @feature:lists.progress
    @Test
    fun aListCountsItsTasksForToday() {
        app()
        rule.onNode(hasTestTag("browse-count-today") and hasText("4") and hasAnyAncestor(hasTestTag("list:work")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag("browse-count-today") and hasText("2") and hasAnyAncestor(hasTestTag("list:groceries")), useUnmergedTree = true).assertExists()
        rule.onAllNodes(hasTestTag("browse-count-today") and hasAnyAncestor(hasTestTag("list:home")), useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun withoutTheSettingNoListHasAPie() {
        app()
        rule.onAllNodesWithTag("list-progress", useUnmergedTree = true).assertCountEquals(0)
    }

    /** Browse lists the Notes view while Settings' switch is on, and leaves it out when it's off (the web's nav.svelte.ts). */
    // @feature:settings.notes-view
    @Test
    fun theNotesViewFollowsTheSetting() {
        app()
        rule.onNodeWithTag("browse-rows").performScrollToNode(hasTestTag("place:notes"))
        rule.onAllNodesWithTag("place:notes").assertCountEquals(1)
    }

    // @feature:settings.notes-view
    @Test
    fun withTheSettingOffBrowseLeavesNotesOut() {
        app(notesView = false)
        // The lazy rows have no such row to scroll to, however far down.
        assertTrue(runCatching { rule.onNodeWithTag("browse-rows").performScrollToNode(hasTestTag("place:notes")) }.isFailure)
        rule.onAllNodesWithTag("place:notes").assertCountEquals(0)
    }

    /** Animations off. */
    private object Still : MotionDurationScale {
        override val scaleFactor = 0f
    }

    private fun manyLists(still: Boolean = false, favourites: BrowseFavourites? = null) {
        val browse = BrowseSheetScreenshotTest.SAMPLE.browse!!
        val many = (0 until 200).map { browse.areas.first().lists.first().copy(id = "many$it", name = "List $it") }
        app(state = BrowseSheetScreenshotTest.SAMPLE.copy(browse = browse.copy(areas = listOf(browse.areas.first().copy(lists = many)))), still = still, favourites = favourites)
        rule.runOnIdle {
            sheet.halfPx = 1500f
            sheet.tallPx = 2300f
            sheet.open(BarCard.Browse)
        }
        rule.waitForIdle()
    }

    private fun scrolled(tag: String = "browse-rows"): Float = rule.onNodeWithTag(tag).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    // The owner: "sliding up the browse sheet should carry momentum into scroll" (MGk4MvrT).
    // @feature:views.browse-pull
    @Test
    fun aFastFlickUpGoesOnIntoTheLists() {
        manyLists()
        rule.onNodeWithTag("browse-rows").performTouchInput { swipeWithVelocity(center, center - Offset(0f, 300f), 7000f, 80) }
        rule.waitForIdle()
        assertTrue(sheet.tall)
        assertTrue("scrolled ${scrolled()}", scrolled() > 0f)
    }

    // The page of stars takes the same flick on, from its rows and from Browse's head.
    // @feature:views.browse-favourites
    @Test
    fun aFastFlickGoesOnIntoTheStars() {
        val places = (0 until 100).map { BarRow(BarChoice("many$it", ChoiceKind.List, "List $it", ListGlyph.Lucide(LucidePaths.BookOpen), "pink"), null, "lists", 0, true) }
        manyLists(favourites = BrowseFavourites(emptyList(), places))
        rule.onNodeWithTag("favourites-add").performClick()
        for (from in listOf("favourite-places", "browse-head")) {
            rule.runOnIdle { sheet.browseH = 1500f }
            rule.waitForIdle()
            val before = scrolled("favourite-places")
            rule.onNodeWithTag(from).performTouchInput { swipeWithVelocity(center, center - Offset(0f, 300f), 7000f, 80) }
            rule.waitForIdle()
            assertTrue(from, sheet.tall)
            assertTrue("$from: from $before to ${scrolled("favourite-places")}", scrolled("favourite-places") > before)
        }
    }

    // An everyday flick, whose finger alone nearly takes it there (or all the way).
    // @feature:views.browse-pull
    @Test
    fun aFlickThatEndsNearTheTopGoesOnToo() {
        for (way in listOf(650f, 780f, 830f, 900f)) {
            if (way == 650f) manyLists() else rule.runOnIdle { sheet.browseH = 1500f }
            rule.waitForIdle()
            val from = scrolled()
            rule.onNodeWithTag("browse-rows").performTouchInput { swipe(center, center - Offset(0f, way), 220) }
            rule.waitForIdle()
            assertTrue("$way", sheet.tall)
            assertTrue("$way: scrolled from $from to ${scrolled()}", scrolled() > from)
        }
    }

    // With animations off a list still scrolls on after a flick, so this does too.
    // @feature:views.browse-pull
    @Test
    fun aFastFlickGoesOnWithAnimationsOffToo() {
        manyLists(still = true)
        rule.onNodeWithTag("browse-rows").performTouchInput { swipeWithVelocity(center, center - Offset(0f, 300f), 7000f, 80) }
        rule.waitForIdle()
        assertTrue(sheet.tall)
        assertTrue("scrolled ${scrolled()}", scrolled() > 0f)
    }

    // @feature:views.browse-pull
    @Test
    fun aFastFlickOfItsHeadDoesTheSame() {
        manyLists()
        rule.onNodeWithTag("browse-head").performTouchInput { swipeWithVelocity(center, center - Offset(0f, 300f), 7000f, 80) }
        rule.waitForIdle()
        assertTrue(sheet.tall)
        assertTrue("scrolled ${scrolled()}", scrolled() > 0f)
    }

    // A slow one only takes it to its tall height, as before.
    // @feature:views.browse-pull
    @Test
    fun aSlowPullUpOnlyStandsItTall() {
        manyLists()
        rule.onNodeWithTag("browse-rows").performTouchInput { swipeWithVelocity(center, center - Offset(0f, 600f), 300f, 1500) }
        rule.waitForIdle()
        assertTrue(sheet.tall)
        assertEquals(0f, scrolled(), 0f)
    }
}
