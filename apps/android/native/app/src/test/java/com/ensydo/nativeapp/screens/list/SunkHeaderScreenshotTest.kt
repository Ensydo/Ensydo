package com.ensydo.nativeapp.screens.list

import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.LayoutDirection
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.area.AreaListContent
import com.ensydo.nativeapp.screens.area.sampleAreaList
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.TodayModel
import com.ensydo.nativeapp.screens.today.sampleTodayWithRoutines
import com.ensydo.nativeapp.screens.upcoming.StripFixture
import com.ensydo.nativeapp.screens.upcoming.UpcomingContent
import com.ensydo.nativeapp.screens.upcoming.ViewSwitch
import com.ensydo.nativeapp.screens.upcoming.sampleUpcoming
import com.ensydo.nativeapp.screens.view.ViewPageContent
import com.ensydo.nativeapp.screens.view.sampleTagView
import com.ensydo.nativeapp.screens.view.viewEmpty
import com.ensydo.nativeapp.screens.view.viewHead
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.robolectric.annotation.Config

/** The owner's list header (o3HRW6TE; ui/SunkHeader.kt) at rest and scrolled, under a status bar of 32 dp. Animations off, so each is drawn at its end. */
class SunkHeaderScreenshotTest : NotesComposeTest() {
    private lateinit var view: View
    private lateinit var state: LazyListState

    /** [content] under the header, pictured at rest and at each of [scrolls] (dp) as `sunk-<name>[-<scroll's name>]`. */
    private fun shots(name: String, vararg scrolls: Pair<String, Int>, dev: Set<String> = emptySet(), content: @Composable (LazyListState) -> Unit) {
        val motion = Motion(reduced = true)
        rule.setContent {
            view = LocalView.current
            state = rememberLazyListState()
            CompositionLocalProvider(
                LocalDev provides DevState(on = dev),
                LocalMotion provides motion,
                LocalPageSearch provides {},
            ) {
                EnsydoTheme { CompositionLocalProvider(LocalMotion provides motion) { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content(state) } } }
            }
        }
        rule.runOnIdle {
            val bar = Insets.of(0, with(rule.density) { 32 * density }.toInt(), 0, 0)
            ViewCompat.dispatchApplyWindowInsets(view, WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.statusBars(), bar).build())
        }
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/sunk-$name.png")
        var at = 0
        for ((step, to) in scrolls) {
            rule.runOnIdle { state.dispatchRawDelta((to - at) * rule.density.density) }
            at = to
            rule.waitForIdle()
            rule.onRoot().captureRoboImage("screenshots/sunk-$name-$step.png")
        }
    }

    /** Set darker, with some of the list's colour. */
    @Test
    @Config(qualifiers = PHONE)
    fun tinted() = shots("tinted", dev = setOf("list-header-dark-light=12", "list-header-tint=25")) { Work(it) }

    /** An area's icon is on its square, as in the list tree. */
    @Test
    @Config(qualifiers = PHONE)
    fun area() = shots("area", SCROLLED) { AreaListContent(sampleAreaList, remember { Chrome() }, it) }

    @Test
    @Config(qualifiers = "w360dp-h560dp-xxhdpi", fontScale = 2f)
    fun largeText() = shots("large", SCROLLED) { Work(it, LONG) }

    @Composable
    private fun Work(state: LazyListState, title: String = "Work", sections: String? = null) = ListContent(
        ScreenState.Ready(sampleDoneList.copy(name = title, parts = sampleDoneList.parts.map { p -> (p.head as? PartHead.Section)?.let { h -> sections?.let { p.copy(head = h.copy(name = it)) } } ?: p })), setOf("s2"), remember { Chrome() }, PageHead(title, LucidePaths.List, LocalColors.current.violet500), "route-list", state,
        {}, { _, _ -> }, {}, {}, {}, {}, {},
        sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
    )

    @Test
    @Config(qualifiers = PHONE)
    fun staysLight() = shots("f-light", SCROLLED) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun staysDark() = shots("f-dark", SCROLLED) { Work(it) }

    // The titles that stay under it (ui/StuckHead.kt) -----------------------------------------------

    /** This week's title stays, then Later pushes it out. */
    @Test
    @Config(qualifiers = "$SHORT-xxhdpi")
    fun titleStaysLight() = shots("title-stays-light", "stays" to 330, "pushed" to 412) { Work(it) }

    @Test
    @Config(qualifiers = "$SHORT-night-xxhdpi")
    fun titleStaysDark() = shots("title-stays-dark", "stays" to 330, "pushed" to 425) { Work(it) }

    /** A long name in large text takes one line, its ⋯ beside it. */
    @Test
    @Config(qualifiers = "de-$SHORT-xxhdpi", fontScale = 1.5f)
    fun titleStaysLargeText() = shots("title-stays-large", "stays" to 460) { Work(it, sections = LONG) }

    @Test
    @Config(qualifiers = "$SHORT-xxhdpi")
    fun titleStaysRightToLeft() = shots("title-stays-rtl", "stays" to 330) { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Work(it) } }

    @Test
    @Config(qualifiers = "$SHORT-xxhdpi")
    fun titleStaysToday() = shots("title-stays-today", "routines" to 100, "pinned" to 330) {
        TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, it, {}, { _, _ -> }, now = 0, onView = {})
    }

    @Test
    @Config(qualifiers = "de-$SHORT-night-xxhdpi")
    fun titleStaysUpcoming() = shots("title-stays-upcoming", "day" to 330) { UpcomingContent(ScreenState.Ready(sampleUpcoming), remember { Chrome() }, it, {}, { _, _ -> }) }

    /** A long name. */
    @Test
    @Config(qualifiers = PHONE)
    fun longName() = shots("long", SCROLLED) { Work(it, LONG) }

    @Test
    @Config(qualifiers = "w360dp-h560dp-xxhdpi", fontScale = 1.5f)
    fun longNameStaysLargeText() = shots("long-stays") { Work(it, LONG) }

    @Test
    @Config(qualifiers = PHONE)
    fun today() = shots("today", SCROLLED) { TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, it, {}, { _, _ -> }, now = 0, onView = {}) }

    @Composable
    private fun TodayWithEvents(state: LazyListState) {
        val events = remember { TodayModel.parse(JSONObject(javaClass.getResource("/today-events.json")!!.readText())).events }
        TodayContent(ScreenState.Ready(sampleTodayWithRoutines.copy(events = events, routines = emptyList())), remember { Chrome() }, state, {}, { _, _ -> }, now = 0, onView = {})
    }

    /** Today's day is under the title that stays, and right after it comes the next heading. */
    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun todayStays() = shots("today-stays", "half" to 20, SCROLLED) { TodayWithEvents(it) }

    /** The buttons' ground: none, half, and as strong as it goes. */
    @Test
    @Config(qualifiers = PHONE)
    fun bareButtonsLight() = shots("buttons-none-light", dev = setOf("list-header-button-light=0")) { Work(it) }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun bareButtonsDark() = shots("buttons-none-dark", dev = setOf("list-header-button-dark=0")) { Work(it) }

    @Test
    @Config(qualifiers = "de-$PHONE")
    fun halfButtonsLight() = shots("buttons-half-light", dev = setOf("list-header-button-light=50")) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun strongButtonsDark() = shots("buttons-strong-dark", dev = setOf("list-header-button-dark=200")) { Work(it) }

    /** On a header as light as the page the buttons still show (the owner). */
    @Test
    @Config(qualifiers = PHONE)
    fun buttonsOneSurfaceLight() = shots("buttons-one-light", SCROLLED, dev = ONE) { Work(it) }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun buttonsOneSurfaceDark() = shots("buttons-one-dark", SCROLLED, dev = ONE) { TodayWithEvents(it) }

    /** The same without the buttons' shadow, and the rows further in (nmQasenk). */
    @Test
    @Config(qualifiers = PHONE)
    fun noButtonShadow() = shots("no-button-shadow", SCROLLED, dev = ONE + "list-header-button-shadow=off") { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun sideMargin() = shots("side-margin", SCROLLED, dev = setOf("list-margin=28")) { Work(it) }

    /** Nothing but how dark it is set (XZb9lxV5): the header lighter, its buttons as they were. */
    @Test
    @Config(qualifiers = PHONE)
    fun lighterLight() = shots("lighter-light", dev = setOf("list-header-dark-light=0")) { Work(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun halfLighterLight() = shots("lighter-half-light", dev = setOf("list-header-dark-light=2")) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun lighterDark() = shots("lighter-dark", dev = setOf("list-header-dark-dark=0")) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun halfLighterDark() = shots("lighter-half-dark", dev = setOf("list-header-dark-dark=10")) { Work(it) }

    /** The title's size: its icon and the header's height go with it. */
    @Test
    @Config(qualifiers = PHONE)
    fun titleSmallest() = shots("title-18", SCROLLED, dev = setOf("list-header-title=18")) { Work(it, LONG) }

    @Test
    @Config(qualifiers = PHONE)
    fun titleLargest() = shots("title-40", SCROLLED, dev = setOf("list-header-title=40")) { Work(it) }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun titleLargestStays() = shots("title-40-stays", SCROLLED, dev = setOf("list-header-title=40")) { TodayWithEvents(it) }

    @Test
    @Config(qualifiers = "de-$PHONE", fontScale = 1.3f)
    fun titleLargestLargeText() = shots("title-40-large", SCROLLED, dev = setOf("list-header-title=40")) { Work(it, "Umzug in die neue Wohnung") }

    @Composable
    private fun Anytime(state: LazyListState) {
        val kind = Route.ViewKind.Anytime
        ViewPageContent(ScreenState.Ready(sampleTagView.copy(kind = kind.key)), viewHead(kind), viewEmpty(kind), Route.View(kind).tag, remember { Chrome() }, state, {}, { _, _ -> }, onView = {})
    }

    /** A view, with the line that says what it is. */
    @Test
    @Config(qualifiers = PHONE)
    fun viewStays() = shots("view-stays", SCROLLED) { Anytime(it) }

    /** A white header, its buttons set to none: what's chosen on it, a view, still has its ground (XZb9lxV5). */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = PHONE)
    fun switchWhiteHeader() = shots("switch-white-header", dev = ONE + "list-header-button-light=0") {
        UpcomingContent(ScreenState.Ready(StripFixture.upcoming), remember { Chrome() }, it, {}, { _, _ -> }, onView = {}, switcher = { ViewSwitch(null) {} }, strip = remember { StripFixture.source() })
    }

    /** As there, chosen filters. */
    // @feature:tags.filter
    @Test
    @Config(qualifiers = PHONE)
    fun chipsWhiteHeader() = shots("chips-white-header", dev = ONE + "list-header-button-light=0") { Filtered(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun chipsDark() = shots("chips-dark") { Filtered(it) }

    @Composable
    private fun Filtered(state: LazyListState) = ListContent(
        ScreenState.Ready(sampleFilteredList), emptySet(), remember { Chrome() }, PageHead("Work", LucidePaths.List, LocalColors.current.violet500), "route-list", state,
        {}, { _, _ -> }, {}, {}, {}, {}, {},
    )

    // @feature:views.options
    /** Upcoming with the new bar: the switch, the week and the filters are in its header, at the top only. */
    @Test
    @Config(qualifiers = PHONE)
    fun upcoming() = shots("upcoming", "scrolled" to 60) {
        UpcomingContent(ScreenState.Ready(StripFixture.upcoming), remember { Chrome() }, it, {}, { _, _ -> }, onView = {}, switcher = { ViewSwitch(null) {} }, strip = remember { StripFixture.source() })
    }

    private companion object {
        const val PHONE = "w412dp-h700dp-xxhdpi"
        const val SHORT = "w412dp-h440dp"
        const val NIGHT = "w412dp-h700dp-night-xxhdpi"
        const val LONG = "Everything for the new flat before we move"
        val ONE = setOf("list-header-dark-light=0", "list-header-dark-dark=0")
        val SCROLLED = "scrolled" to 260
    }
}
