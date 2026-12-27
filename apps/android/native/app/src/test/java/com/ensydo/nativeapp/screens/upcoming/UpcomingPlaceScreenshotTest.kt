package com.ensydo.nativeapp.screens.upcoming

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarContent
import com.ensydo.nativeapp.screens.calendar.CalendarModel
import com.ensydo.nativeapp.screens.calendar.CalendarRange
import com.ensydo.nativeapp.screens.calendar.ViewSwitcher
import com.ensydo.nativeapp.screens.calendar.ViewsFold
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Upcoming with the new bottom bar: its list under the week, and the calendar in its place, light and dark. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UpcomingPlaceScreenshotTest {
    private val month = CalendarModel.parse(JSONObject(javaClass.getResource("/calendar-month.json")!!.readText()))

    private fun capture(name: String, hidden: Boolean = false) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { CompositionLocalProvider(LocalPageSearch provides {}) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                CalendarContent(
                    rememberPagerState(initialPage = STRIP_CENTRE) { STRIP_PAGES },
                    monthOf = { if (it == null) ScreenState.Ready(month) else ScreenState.Loading },
                    switcher = ViewSwitcher(listOf(CalendarRange.Month), ViewsFold({ hidden }, {})) { shown, _ -> ViewSwitch(shown) {} },
                )
            }
        } }
    }

    private fun list(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { CompositionLocalProvider(LocalPageSearch provides {}) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                UpcomingContent(
                    ScreenState.Ready(StripFixture.upcoming),
                    remember { Chrome() },
                    rememberLazyListState(),
                    {},
                    { _, _ -> },
                    onView = {},
                    switcher = { ViewSwitch(null) {} },
                    strip = remember { StripFixture.source() },
                )
            }
        } }
    }

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun weekLight() = list("upcoming-week-light")

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun weekDark() = list("upcoming-week-dark")

    /** The strip pulled down to its month, alone. */
    private fun month(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxWidth().background(LocalColors.current.background)) {
                WeekStrip(remember { StripFixture.source() }, "2026-12-15", "2026-12-15", {}, pull = remember { StripPull(open = true) })
            }
        }
    }

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun monthLight() = month("upcoming-month-light")

    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun monthDark() = month("upcoming-month-dark")

    // A small phone with large text: the switch and the days grow.
    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "w360dp-h740dp-xxhdpi", fontScale = 1.5f)
    fun weekLargeText() = list("upcoming-week-large-text")

    // A narrow phone in German: the title, the buttons and the switch all fit.
    // @feature:views.upcoming
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi")
    fun weekNarrowGerman() = list("upcoming-week-narrow-german")

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("upcoming-calendar-light")

    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("upcoming-calendar-dark")

    /** The switch put away: the month is taller by its row. */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun hiddenLight() = capture("upcoming-calendar-hidden-light", hidden = true)
}
