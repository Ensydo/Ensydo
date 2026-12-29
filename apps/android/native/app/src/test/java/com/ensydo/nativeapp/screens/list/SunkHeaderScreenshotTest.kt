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
import com.ensydo.nativeapp.ui.SUNK_PILL
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The owner's list header (o3HRW6TE; ui/SunkHeader.kt) at rest and scrolled, in its three ways to
 * scroll, under a status bar of 32 dp. Animations off, so each is drawn at its end; the one that
 * turns into the island ([SUNK_PILL]) goes by the scroll alone, and is pictured on its way.
 */
class SunkHeaderScreenshotTest : NotesComposeTest() {
    private lateinit var view: View
    private lateinit var state: LazyListState

    /** [content] under the header [look], pictured at rest and at each of [scrolls] (dp) as `sunk-<name>[-<scroll's name>]`. */
    private fun shots(name: String, look: String, vararg scrolls: Pair<String, Int>, groups: String? = null, dev: Set<String> = emptySet(), content: @Composable (LazyListState) -> Unit) {
        val motion = Motion(reduced = look != SUNK_PILL)
        rule.setContent {
            view = LocalView.current
            state = rememberLazyListState()
            CompositionLocalProvider(
                LocalDev provides DevState(on = setOfNotNull("list-header=$look", groups?.let { "list-groups=$it" }) + dev),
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
    fun tinted() = shots("tinted", "D", "half" to 45, dev = setOf("list-header-dark-light=12", "list-header-tint=25")) { Work(it) }

    /** An area's icon is on its square, as in the list tree. */
    @Test
    @Config(qualifiers = PHONE)
    fun area() = shots("area", "D", "half" to 45, SCROLLED) { AreaListContent(sampleAreaList, remember { Chrome() }, it) }

    @Test
    @Config(qualifiers = "w360dp-h560dp-xxhdpi", fontScale = 2f)
    fun largeText() = shots("large", "D", "half" to 60, SCROLLED) { Work(it, LONG) }

    @Composable
    private fun Work(state: LazyListState, title: String = "Work", sections: String? = null) = ListContent(
        ScreenState.Ready(sampleDoneList.copy(name = title, parts = sampleDoneList.parts.map { p -> (p.head as? PartHead.Section)?.let { h -> sections?.let { p.copy(head = h.copy(name = it)) } } ?: p })), setOf("s2"), remember { Chrome() }, PageHead(title, LucidePaths.List, LocalColors.current.violet500), "route-list", state,
        {}, { _, _ -> }, {}, {}, {}, {}, {},
        sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
    )

    // @feature:views.options
    @Test
    @Config(qualifiers = PHONE)
    fun islandLight() = shots("d-light", "D", "a" to 15, "b" to 30, "c" to 45, "d" to 60, "e" to 75, SCROLLED) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun islandDark() = shots("d-dark", "D", "b" to 30, "d" to 60, SCROLLED) { Work(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun awayLight() = shots("e-light", "E", "going" to 60, SCROLLED) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun awayDark() = shots("e-dark", "E", SCROLLED) { Work(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun staysLight() = shots("f-light", "F", SCROLLED) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun staysDark() = shots("f-dark", "F", SCROLLED) { Work(it) }

    // The titles that stay under it (ui/StuckHead.kt) -----------------------------------------------

    /** This week's title stays, then Later pushes it out: in the look whose groups are one surface with their title. */
    @Test
    @Config(qualifiers = "$SHORT-xxhdpi")
    fun titleStaysLight() = shots("title-stays-light", "F", "stays" to 330, "pushed" to 412, groups = "C") { Work(it) }

    /** On its own band, and what shows behind the header is blurred. */
    @Test
    @Config(qualifiers = "$SHORT-night-xxhdpi")
    fun titleStaysDark() = shots("title-stays-dark", "F", "stays" to 330, "pushed" to 425, groups = "B", dev = setOf("list-header-through=C")) { Work(it) }

    /** A long name in large text takes one line, its ⋯ beside it. */
    @Test
    @Config(qualifiers = "de-$SHORT-xxhdpi", fontScale = 1.5f)
    fun titleStaysLargeText() = shots("title-stays-large", "F", "stays" to 460, groups = "D") { Work(it, sections = LONG) }

    @Test
    @Config(qualifiers = "$SHORT-xxhdpi")
    fun titleStaysRightToLeft() = shots("title-stays-rtl", "F", "stays" to 330, groups = "A") { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Work(it) } }

    @Test
    @Config(qualifiers = "$SHORT-xxhdpi")
    fun titleStaysToday() = shots("title-stays-today", "F", "routines" to 100, "pinned" to 330, groups = "D") {
        TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, it, {}, { _, _ -> }, now = 0, onView = {})
    }

    @Test
    @Config(qualifiers = "de-$SHORT-night-xxhdpi")
    fun titleStaysUpcoming() = shots("title-stays-upcoming", "F", "day" to 330, dev = setOf(STRAIGHT)) { UpcomingContent(ScreenState.Ready(sampleUpcoming), remember { Chrome() }, it, {}, { _, _ -> }) }

    /** On the neutral groups' page, which is grey already. */
    @Test
    @Config(qualifiers = PHONE)
    fun groupsLight() = shots("groups-light", "D", SCROLLED, groups = "D") { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun groupsDark() = shots("groups-dark", "D", SCROLLED, groups = "D") { Work(it) }

    /** A long name: two lines in the header, one in the pill. */
    @Test
    @Config(qualifiers = PHONE)
    fun longName() = shots("long", "D", "half" to 50, SCROLLED) { Work(it, LONG) }

    @Test
    @Config(qualifiers = "w360dp-h560dp-xxhdpi", fontScale = 1.5f)
    fun longNameStaysLargeText() = shots("long-stays", "F") { Work(it, LONG) }

    @Test
    @Config(qualifiers = PHONE)
    fun today() = shots("today", "D", SCROLLED) { TodayContent(ScreenState.Ready(sampleTodayWithRoutines), remember { Chrome() }, it, {}, { _, _ -> }, now = 0, onView = {}) }

    @Composable
    private fun TodayWithEvents(state: LazyListState) {
        val events = remember { TodayModel.parse(JSONObject(javaClass.getResource("/today-events.json")!!.readText())).events }
        TodayContent(ScreenState.Ready(sampleTodayWithRoutines.copy(events = events, routines = emptyList())), remember { Chrome() }, state, {}, { _, _ -> }, now = 0, onView = {})
    }

    /** Today's day is under the title that stays, and right after it comes a heading with a ground of its own: the round corners run out to the edge over it. */
    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun todayStays() = shots("today-stays", "F", "half" to 20, SCROLLED, groups = "D") { TodayWithEvents(it) }

    /** Its lower edge straight across the screen. */
    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun straightDark() = shots("straight-dark", "F", "half" to 20, SCROLLED, groups = "D", dev = setOf(STRAIGHT)) { TodayWithEvents(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun straightLight() = shots("straight-light", "F", SCROLLED, dev = setOf(STRAIGHT)) { Work(it) }

    /** The buttons' ground: none, half, and as strong as it goes. */
    @Test
    @Config(qualifiers = PHONE)
    fun bareButtonsLight() = shots("buttons-none-light", "D", "half" to 45, dev = setOf("list-header-button-light=0")) { Work(it) }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun bareButtonsDark() = shots("buttons-none-dark", "F", dev = setOf("list-header-button-dark=0")) { Work(it) }

    @Test
    @Config(qualifiers = "de-$PHONE")
    fun halfButtonsLight() = shots("buttons-half-light", "F", groups = "D", dev = setOf("list-header-button-light=50")) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun strongButtonsDark() = shots("buttons-strong-dark", "F", dev = setOf("list-header-button-dark=200")) { Work(it) }

    /** On a header as light as the page the buttons still show (the owner), and with what's behind it showing through. */
    @Test
    @Config(qualifiers = PHONE)
    fun buttonsOneSurfaceLight() = shots("buttons-one-light", "F", SCROLLED, groups = "D", dev = ONE + "list-header-through=C") { Work(it) }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun buttonsOneSurfaceDark() = shots("buttons-one-dark", "F", SCROLLED, groups = "D", dev = ONE + "list-header-through=B") { TodayWithEvents(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun buttonsWhiteHeader() = shots("buttons-white-header", "D", "half" to 45, dev = ONE) { Work(it) }

    /** The same without the buttons' shadow, and the rows further in (nmQasenk); as the island, and at the top. */
    @Test
    @Config(qualifiers = PHONE)
    fun noButtonShadow() = shots("no-button-shadow", "D", SCROLLED, dev = ONE + "list-header-button-shadow=off") { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun sideMargin() = shots("side-margin", "F", SCROLLED, groups = "D", dev = setOf("list-margin=28")) { Work(it) }

    /** Nothing but how dark it is set (XZb9lxV5): the header lighter, its buttons as they were. */
    @Test
    @Config(qualifiers = PHONE)
    fun lighterLight() = shots("lighter-light", "F", dev = setOf("list-header-dark-light=0")) { Work(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun halfLighterLight() = shots("lighter-half-light", "F", dev = setOf("list-header-dark-light=2")) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun lighterDark() = shots("lighter-dark", "F", dev = setOf("list-header-dark-dark=0")) { Work(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun halfLighterDark() = shots("lighter-half-dark", "F", dev = setOf("list-header-dark-dark=10")) { Work(it) }

    /** The title's size: its icon, the header's height and the way into the island go with it. */
    @Test
    @Config(qualifiers = PHONE)
    fun titleSmallest() = shots("title-18", "D", "half" to 45, SCROLLED, dev = setOf("list-header-title=18")) { Work(it, LONG) }

    @Test
    @Config(qualifiers = PHONE)
    fun titleLargest() = shots("title-40", "D", "half" to 45, SCROLLED, dev = setOf("list-header-title=40")) { Work(it) }

    @Test
    @Config(qualifiers = "de-$NIGHT")
    fun titleLargestStays() = shots("title-40-stays", "F", SCROLLED, groups = "D", dev = setOf("list-header-title=40")) { TodayWithEvents(it) }

    @Test
    @Config(qualifiers = "de-$PHONE", fontScale = 1.3f)
    fun titleLargestLargeText() = shots("title-40-large", "F", SCROLLED, dev = setOf("list-header-title=40")) { Work(it, "Umzug in die neue Wohnung") }

    @Test
    @Config(qualifiers = "de-$PHONE", fontScale = 1.3f)
    fun titleLargestLargeTextPill() = shots("title-40-large-d", "D", "half" to 45, SCROLLED, dev = setOf("list-header-title=40")) { Work(it, "Umzug in die neue Wohnung") }

    @Composable
    private fun Anytime(state: LazyListState) {
        val kind = Route.ViewKind.Anytime
        ViewPageContent(ScreenState.Ready(sampleTagView.copy(kind = kind.key)), viewHead(kind), viewEmpty(kind), Route.View(kind).tag, remember { Chrome() }, state, {}, { _, _ -> }, onView = {})
    }

    /** A view, with the line that says what it is. */
    @Test
    @Config(qualifiers = PHONE)
    fun view() = shots("view", "D", SCROLLED) { Anytime(it) }

    @Test
    @Config(qualifiers = PHONE)
    fun viewStays() = shots("view-stays", "F") { Anytime(it) }

    /** A white header, its buttons set to none: what's chosen on it, a view, still has its ground (XZb9lxV5). */
    // @feature:calendar.views
    @Test
    @Config(qualifiers = PHONE)
    fun switchWhiteHeader() = shots("switch-white-header", "F", dev = ONE + "list-header-button-light=0") {
        UpcomingContent(ScreenState.Ready(StripFixture.upcoming), remember { Chrome() }, it, {}, { _, _ -> }, onView = {}, switcher = { ViewSwitch(null) {} }, strip = remember { StripFixture.source() })
    }

    /** As there, chosen filters. */
    // @feature:tags.filter
    @Test
    @Config(qualifiers = PHONE)
    fun chipsWhiteHeader() = shots("chips-white-header", "F", dev = ONE + "list-header-button-light=0") { Filtered(it) }

    @Test
    @Config(qualifiers = NIGHT)
    fun chipsDark() = shots("chips-dark", "F") { Filtered(it) }

    @Composable
    private fun Filtered(state: LazyListState) = ListContent(
        ScreenState.Ready(sampleFilteredList), emptySet(), remember { Chrome() }, PageHead("Work", LucidePaths.List, LocalColors.current.violet500), "route-list", state,
        {}, { _, _ -> }, {}, {}, {}, {}, {},
    )

    /** Upcoming with the new bar: the switch, the week and the filters are in its header, at the top only. */
    @Test
    @Config(qualifiers = PHONE)
    fun upcoming() = shots("upcoming", "D", "scrolled" to 60) {
        UpcomingContent(ScreenState.Ready(StripFixture.upcoming), remember { Chrome() }, it, {}, { _, _ -> }, onView = {}, switcher = { ViewSwitch(null) {} }, strip = remember { StripFixture.source() })
    }

    private companion object {
        const val PHONE = "w412dp-h700dp-xxhdpi"
        const val SHORT = "w412dp-h440dp"
        const val NIGHT = "w412dp-h700dp-night-xxhdpi"
        const val LONG = "Everything for the new flat before we move"
        val ONE = setOf("list-header-dark-light=0", "list-header-dark-dark=0")
        const val STRAIGHT = "list-header-through=E"
        val SCROLLED = "scrolled" to 260
    }
}
