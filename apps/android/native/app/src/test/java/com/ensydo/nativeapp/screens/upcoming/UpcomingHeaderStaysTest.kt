package com.ensydo.nativeapp.screens.upcoming

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.CalendarRangeStore
import com.ensydo.nativeapp.screens.calendar.CalendarViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalPageSearch
import java.util.concurrent.CountDownLatch
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * Upcoming's header while its view changes (MILDK3Fo): the title and the buttons are there in every
 * frame, also those before the core has the next view's days. Each changes once at most, from the one
 * view's to the next's, with nothing in between.
 */
class UpcomingHeaderStaysTest : NotesComposeTest() {
    /** The core, which takes as long for the calendar's days as [slow] is closed. */
    private class SlowCore : ScreenSource {
        private val upcoming = javaClass.getResource("/upcoming-events.json")!!.readText()
        private val month = javaClass.getResource("/calendar-month.json")!!.readText()
        private val days = javaClass.getResource("/calendar-days.json")!!.readText()

        private val board = JSONObject(javaClass.getResource("/smart-board-today.json")!!.readText())
            .put("today", JSONObject(days).getString("today")).toString()

        /** Upcoming is a board: its list was never read. */
        @Volatile
        var asBoard = false

        @Volatile
        var slow = CountDownLatch(0)

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? {
            if (key == Route.Upcoming.coreKey) return upcoming.takeIf { !asBoard }
            val asked = JSONObject(key)
            if (asked.getString("screen") == "smartBoard") return board
            slow.await()
            return when (asked.getString("screen")) {
                "calendar" -> month
                // (This run of days alone: another's would be named as it is.)
                "calendarDays" -> days.takeIf { asked.isNull("from") }
                else -> null
            }
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    /** One of the header's parts in a frame: where it is, what it says, and its pixels (one that's there but see-through differs). */
    private data class Part(val at: Rect, val text: String, val picture: Int)

    private val core = SlowCore()
    private val ui = Chrome()
    private lateinit var root: View

    /** What a frame is drawn into, one for the whole test: 12 MB outside the heap, and a test has hundreds of frames. */
    private val picture = lazy { Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888) }

    @After
    fun freesThePicture() {
        if (picture.isInitialized()) picture.value.recycle()
    }

    private val prefs = ApplicationProvider.getApplicationContext<Application>().getSharedPreferences("upcoming-header-test", Context.MODE_PRIVATE)

    private fun place(look: String, board: Boolean = false) {
        core.asBoard = board
        val vm = UpcomingViewModel(core)
        if (board) vm.setLayout("board")
        val calendar = CalendarViewModel(core, object : CalendarRangeStore {
            override fun range() = CalendarRange.Month
            override fun save(range: CalendarRange) = Unit
        })
        val dev = DevState().with(DevSwitches.ListGroups, false).with(DevSwitches.ListHeader, look)
        rule.setContent {
            root = LocalView.current
            CompositionLocalProvider(LocalDev provides dev, LocalPageSearch provides {}) {
                EnsydoTheme { UpcomingPlace(UpcomingPartStore { prefs }, vm, calendar, ui, {}, { _, _ -> }, onRoutine = { _, _, _ -> }) }
            }
        }
        await { if (board) count("board") == 1 && vm.today != null else count("upcoming-part-list") == 1 && count("section-schedule") + count("tasks") > 0 }
        rule.waitForIdle()
    }

    /** The header's parts by their tags, those that are there. */
    private fun shown(): Map<String, Part> {
        val all = picture.value
        assertEquals("the screen's size", root.width to root.height, all.width to all.height)
        all.eraseColor(Color.TRANSPARENT)
        rule.runOnUiThread { root.draw(Canvas(all)) }
        fun part(at: Rect, text: String = ""): Part {
            val pixels = IntArray(at.width.toInt() * at.height.toInt())
            if (pixels.isNotEmpty()) all.getPixels(pixels, 0, at.width.toInt(), at.left.toInt(), at.top.toInt(), at.width.toInt(), at.height.toInt())
            return Part(at, text, pixels.contentHashCode())
        }
        val parts = TAGS.flatMap { (tag, name) -> rule.onAllNodesWithTag(tag).fetchSemanticsNodes().map { name to it } }.associate { (name, node) ->
            name to part(node.boundsInRoot, node.config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text }.orEmpty())
        }
        // The icon has no tag: it's what is left of the title.
        val title = parts[TITLE]?.at?.takeIf { !it.isEmpty } ?: return parts
        return parts + (ICON to part(Rect(0f, title.top, title.left, title.bottom)))
    }

    /**
     * [go]es to another view with a slow core: in every frame each part is as before or as after, and
     * changes once at most. [moves]: the header itself comes back from a scroll, so its parts only
     * have to be there, with a title that's one of the two.
     */
    private fun watch(name: String, moves: Boolean = false, go: () -> Unit) {
        val before = shown()
        core.slow = CountDownLatch(1)
        rule.mainClock.autoAdvance = false
        val frames = mutableListOf<Map<String, Part>>()
        fun frame() {
            rule.runOnUiThread { Snapshot.sendApplyNotifications() }
            rule.mainClock.advanceTimeByFrame()
            frames += shown()
        }
        fun answered() = frames.last()[TITLE]?.text.let { !it.isNullOrEmpty() && it != before[TITLE]?.text }
        try {
            go()
            repeat(12) { frame() }
        } finally {
            core.slow.countDown()
        }
        // The core answers on its own thread, when it gets to it; then the frames of what moves.
        val until = System.nanoTime() + 20_000_000_000
        while (!answered() && System.nanoTime() < until) {
            Thread.sleep(5)
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            frame()
        }
        repeat(30) { frame() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        val after = shown()
        assertTrue("$name: a title", after[TITLE]?.text.orEmpty().isNotEmpty())
        assertNotEquals("$name: another view", before[TITLE]?.text, after[TITLE]?.text)
        if (moves) {
            val titles = setOf(before[TITLE]?.text, after[TITLE]?.text)
            val gone = frames.withIndex().filter { (_, f) -> f[TITLE]?.text !in titles || (before.keys intersect after.keys).any { f[it]?.at?.isEmpty != false } }
            assertTrue("$name: parts missing\n" + gone.joinToString("\n"), gone.isEmpty())
            return
        }
        val wrong = (before.keys + after.keys).mapNotNull { tag ->
            val steps = (listOf(before) + frames + after).map { it[tag] }.fold(emptyList<Part?>()) { all, s -> if (all.isNotEmpty() && all.last() == s) all else all + s }
            "$tag: $steps".takeIf { steps != listOf(before[tag], after[tag]).distinct() }
        }
        assertTrue("$name:\n" + wrong.joinToString("\n"), wrong.isEmpty())
        assertEquals("$name: the title's place", before[TITLE]?.at?.topLeft, after[TITLE]?.at?.topLeft)
        for (part in listOf(ICON, "page-search", MENU)) assertEquals("$name: $part stays", before[part]?.at, after[part]?.at)
        assertEquals("$name: the same icon", before[ICON], after[ICON])
        assertTrue("$name: the icon, search and the menu are there", after.keys.containsAll(listOf(ICON, "page-search", MENU)))
    }

    private fun tapAgain() = rule.runOnUiThread { ui.placeAgain!!.tap() }

    private fun goesRound(look: String) {
        place(look)
        // By the bar's Upcoming, through them all and back.
        for (view in listOf("3day", "week", "month", "list")) watch("$look, tapped again to $view") { tapAgain() }
        // By the switch.
        for (view in listOf("month", "3day", "month", "week", "list", "week", "3day", "list")) {
            watch("$look, the switch to $view") { rule.onNodeWithTag("upcoming-part-$view").performClick() }
        }
    }

    // @feature:views.upcoming
    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun the_header_that_stays_keeps_its_title_and_buttons_while_the_view_changes() = goesRound("F")

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h800dp-night-xxhdpi")
    fun and_in_the_dark_theme() = goesRound("F")

    /** The one that turns into the island as the page scrolls. */
    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun the_header_that_becomes_the_island_keeps_them_too() = goesRound("D")

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun the_header_that_scrolls_away_keeps_them_too() = goesRound("E")

    /** Upcoming as a board, whose list was never read: Today's day is the board's. */
    // @feature:views.smart-board
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun a_board_keeps_them_too() {
        place("F", board = true)
        // (The board has no switch: by the bar's Upcoming, through them all and back.)
        for (view in listOf("3day", "week", "month", "list", "3day")) watch("board, tapped again to $view") { tapAgain() }
    }

    /** The list scrolled a little first (further, the switch is out of sight and the bar's tap goes to the top), then the calendar turned to another page. */
    private fun scrolled(look: String) {
        place(look)
        for (view in listOf("3day", "month")) {
            rule.onNodeWithTag("tasks").performTouchInput { swipeUp(centerY, centerY - 23.dp.toPx(), 600) }
            rule.waitForIdle()
            assertTrue("$look: scrolled", ui.placeAgain!!.away())
            watch("$look, scrolled, to $view", moves = true) { rule.onNodeWithTag("upcoming-part-$view").performClick() }
            rule.onNodeWithTag(Route.Calendar.tag).performTouchInput { swipeLeft() }
            rule.waitForIdle()
            watch("$look, turned, to week", moves = true) { rule.onNodeWithTag("upcoming-part-week").performClick() }
            // (Which is still where it was scrolled to.)
            watch("$look, to the list", moves = true) { rule.onNodeWithTag("upcoming-part-list").performClick() }
        }
    }

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun after_scrolling_it_keeps_them_where_the_header_stays() = scrolled("F")

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h800dp-xxhdpi")
    fun and_where_it_became_the_island() = scrolled("D")

    private companion object {
        const val TITLE = "title"
        const val ICON = "icon"
        const val MENU = "menu"

        /** The header's parts by their tags; the ⋮ is the list's or the calendar's. */
        val TAGS = listOf("list-title" to TITLE, "page-search" to "page-search", "view-options" to "view-options", "calendar-today" to "calendar-today", "more" to MENU, "calendar-view" to MENU)
    }
}
