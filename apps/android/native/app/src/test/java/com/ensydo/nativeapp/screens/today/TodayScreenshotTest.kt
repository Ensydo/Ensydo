package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.rememberPageFilter
import com.ensydo.nativeapp.screens.list.sampleFilteredList
import com.ensydo.nativeapp.screens.smart.SmartViewCard
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Today at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziPlayRelease` records them anew after a change on purpose).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TodayScreenshotTest {
    private fun capture(name: String, model: TodayModel = sampleToday, now: Long = 0, card: Boolean = false, typed: String? = null, reschedule: ((String) -> Unit)? = null, circles: Boolean = false) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val ui = remember { Chrome().apply { if (card) headerMenu = HeaderMenu.View } }
            // What the look holds opens the page filter's field with it.
            val filter = typed?.let { rememberPageFilter(ui, it, {}) }
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TodayContent(ScreenState.Ready(model), ui, rememberLazyListState(), {}, { _, _ -> }, now = now, onView = {}, pageFilter = filter, onReschedule = reschedule, onAllRoutines = if (circles) ({}) else null)
                SmartViewCard(ui, model.options, {}, overdue = true)
            }
        }
    }

    /** The core's events of the day at noon (today-events.json, written by the core's test) above the sample's tasks. */
    private val withEvents = sampleToday.copy(
        events = TodayModel.parse(JSONObject(javaClass.getResource("/today-events.json")!!.readText())).events,
    )

    /** 2026-12-15 12:00 in Berlin: the sample's "now". */
    private val noon = 1_797_332_400_000L

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("today-light")

    // The filter chips: Reset, Completed, Assigned to and Tags with a tag chosen (78NKy952).
    // @feature:tags.filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun chipsLight() = capture("today-chips-light", withChips)

    // @feature:tags.filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun chipsDark() = capture("today-chips-dark", withChips)

    private val withChips = sampleToday.copy(filters = sampleFilteredList.filters.copy(kinds = emptyList(), kindsChip = null))

    // The page filter's field open under the title, what's typed matching one task (6mdGTUh4).
    // @feature:views.page-filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun pageFilterLight() = capture("today-page-filter-light", samplePageFiltered, typed = "dent")

    // @feature:views.page-filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun pageFilterDark() = capture("today-page-filter-dark", samplePageFiltered, typed = "dent")

    /** [sampleToday] as the core lays it out for "dent": the Inbox's Call the dentist alone. */
    private val samplePageFiltered = sampleToday.copy(
        groups = sampleToday.groups.filter { it.key == "list:inbox" }.map { g -> g.copy(rows = g.rows.take(1)) },
        doneCount = 0,
    )

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("today-dark")

    // Overdue's heading with its Reschedule.
    // @feature:tasks.reschedule
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun rescheduleLight() = capture("today-reschedule-light", sampleToday.copy(reschedule = 1), reschedule = {})

    // @feature:tasks.reschedule
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun rescheduleDark() = capture("today-reschedule-dark", sampleToday.copy(reschedule = 1), reschedule = {})

    // The routines due today above Today's tasks, each with its list's name.
    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun routinesLight() = capture("today-routines-light", sampleTodayWithRoutines)

    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun routinesDark() = capture("today-routines-dark", sampleTodayWithRoutines)

    // @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun eventsLight() = capture("today-events-light", withEvents, noon)

    // @feature:calendars.events-in-today
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun eventsDark() = capture("today-events-dark", withEvents, noon)

    // Every heading Today has, each with its icon and the same room above it (I5wEEUt3).
    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h1100dp-xxhdpi")
    fun headingsLight() = capture("today-headings-light", everyHeading, noon, reschedule = {}, circles = true)

    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h1100dp-night-xxhdpi")
    fun headingsDark() = capture("today-headings-dark", everyHeading, noon, reschedule = {}, circles = true)

    private val everyHeading = sampleTodayByDay.copy(events = withEvents.events, routines = sampleTodayWithRoutines.routines, reschedule = 1)

    // Grouped by priority, Overdue at the bottom (View options, 4jaNp1Lu): the groups headed as a view's.
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun byPriorityLight() = capture("today-by-priority-light", sampleTodayByPriority)

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun byPriorityDark() = capture("today-by-priority-dark", sampleTodayByPriority)

    // Today's View options card: Sort, Group, the Overdue place, no defaults line (as the web's).
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun viewOptionsLight() = capture("today-view-options-light", sampleTodayByPriority, card = true)

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun viewOptionsDark() = capture("today-view-options-dark", sampleTodayByPriority, card = true)
}
