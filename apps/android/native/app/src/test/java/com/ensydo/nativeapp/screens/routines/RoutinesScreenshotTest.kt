package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.R
import androidx.compose.ui.res.stringResource
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The Routines page, a routine's details and a day's sheets at the phone's 412 dp, light and dark, against the
 * recorded images in app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoutinesScreenshotTest {
    private fun page(name: String, model: RoutinesModel = sampleRoutines) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                // With the category headings' ⋯ and Add category, as the app has them.
                RoutinesContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), onView = {}, views = { RoutinesViewTabs(model.view) {} }, onLayers = {}, categories = remember { CategoryMenus {} }) {}
            }
        }
    }

    /** The page in [view]. */
    private fun view(name: String, view: RoutinesView) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                RoutinesContent(ScreenState.Ready(sampleRoutines(view)), remember { Chrome() }, rememberLazyListState(), onView = {}, views = { RoutinesViewTabs(view) {} }) {}
            }
        }
    }

    /** The details as the sheet holds them: the popover's colour, its top corners, at the bottom. */
    private fun details(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    RoutineDetails(ScreenState.Ready(sampleDetails), onMenu = {})
                }
            }
        }
    }

    /** A day's sheet, as [details]. */
    private fun day(name: String, sheet: DaySheet, model: RoutineDayModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    RoutineDaySheet(sheet, ScreenState.Ready(model), {}, {})
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun addLight() = day("routine-add-light", DaySheet.Add, sampleDay)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun addDark() = day("routine-add-dark", DaySheet.Add, sampleDay)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun whoLight() = day("routine-who-light", DaySheet.Who, sampleWho)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = page("routines-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = page("routines-dark")

    /** The table with Read's 12th and Morning run's 14th skipped: the skip icon in their marks, each row washed in its colour (6zRmgfRH). */
    // @feature:habits.skip
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun skippedLight() = page("routines-skipped-light", withSkips)

    // @feature:habits.skip
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun skippedDark() = page("routines-skipped-dark", withSkips)

    // @feature:habits.skip
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun skippedGermanLight() = page("routines-skipped-de-light", withSkips)

    // @feature:habits.skip
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun skippedGermanDark() = page("routines-skipped-de-dark", withSkips)

    /** The details' people (Together, then Each of us), from the core's sample, on the sheet's colour. */
    private fun people(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Column(Modifier.fillMaxSize().background(c.popover).padding(16.dp), verticalArrangement = Arrangement.spacedBy(32.dp)) {
                for (key in listOf("together", "each")) {
                    val d = peopleSample(key)
                    RoutinePeopleBlock(d.people!!, c.routineInk(d.routine.color)) {}
                }
            }
        }
    }

    // @feature:habits.details
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun peopleLight() = people("routine-people-light")

    // @feature:habits.details
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun peopleDark() = people("routine-people-dark")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun detailsLight() = details("routine-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun detailsDark() = details("routine-dark")

    /** The details' month alone, on the sheet's colour (the details scroll it out of the screen). */
    private fun month(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Column(Modifier.fillMaxWidth().background(c.popover).padding(16.dp)) {
                RoutineMonth(ScreenState.Ready(sampleMonth), "Read", c.routineInk(null), {}, { _, _ -> })
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun monthLight() = month("routine-month-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun monthDark() = month("routine-month-dark")

    /** The Layers sheet on the core's sample (Home hidden, Avoid off), as [details]. */
    // @feature:habits.sidebar
    private fun layers(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp, bottom = 24.dp)) {
                    RoutineLayers(sampleLayers, {}, {}, onFold = {})
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun layersLight() = layers("routine-layers-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun layersDark() = layers("routine-layers-dark")

    /** A tablet: the Layers beside the page ([RoutinesPanel]), the page at its side. */
    // @feature:habits.sidebar
    private fun tablet(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Row(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                RoutinesPanel(sampleLayers, emptySet(), {}, {}, {}, {}, {})
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    RoutinesContent(ScreenState.Ready(sampleRoutines), remember { Chrome() }, rememberLazyListState(), onView = {}, categories = remember { CategoryMenus {} }) {}
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w900dp-h700dp-xhdpi")
    fun tabletLight() = tablet("routines-tablet-light")

    @Test
    @Config(qualifiers = "w900dp-h700dp-night-xhdpi")
    fun tabletDark() = tablet("routines-tablet-dark")

    /** What the marks mean, as its sheet holds it ([details]). */
    // @feature:habits.sidebar
    private fun legend(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp, bottom = 24.dp)) {
                    SheetTitle(stringResource(R.string.routines_legend))
                    RoutinesLegend(Modifier.padding(horizontal = 20.dp))
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun legendLight() = legend("routines-legend-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun legendDark() = legend("routines-legend-dark")

    /** The ⋯ menu's sheet, as [details]. */
    private fun menu(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    RoutineMenu(sampleDetails.routine.name, archived = false, watching = false, onEdit = {}, onMove = {}) {}
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun menuLight() = menu("routine-menu-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun menuDark() = menu("routine-menu-dark")

    /** The Move sheet on the core's sample (a shared routine in Home: Only me offered), as [details]. */
    private fun move(name: String) = captureRoboImage("screenshots/$name.png") {
        val sheet = org.json.JSONObject(javaClass.getResource("/routine-move.json")!!.readText()).getJSONArray("sheets").getJSONObject(2)
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    RoutineMove(RoutineMoveModel.parse(sheet), {}) {}
                }
            }
        }
    }

    // @feature:habits.move
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun moveLight() = move("routine-move-light")

    // @feature:habits.move
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun moveDark() = move("routine-move-dark")

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun weekViewLight() = view("routines-week-light", RoutinesView.Week)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun weekViewDark() = view("routines-week-dark", RoutinesView.Week)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun monthViewLight() = view("routines-month-light", RoutinesView.Month)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun monthViewDark() = view("routines-month-dark", RoutinesView.Month)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun yearViewLight() = view("routines-year-light", RoutinesView.Year)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun yearViewDark() = view("routines-year-dark", RoutinesView.Year)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun compactViewLight() = view("routines-compact-light", RoutinesView.Compact)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun compactViewDark() = view("routines-compact-dark", RoutinesView.Compact)

    // @feature:habits.slips
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun slipLight() = day("routine-slip-light", DaySheet.Slip, sampleDay.copy(kind = "avoid", slipEnds = 9.0))

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = page("routines-large")
}

/** [sampleRoutines] with a skipped day for Read (the 12th) and Morning run (the 14th). */
internal val withSkips: RoutinesModel = sampleRoutines.copy(
    groups = sampleRoutines.groups.map { g ->
        g.copy(routines = g.routines.map { r ->
            val skip = when (r.id) { "r" -> "2026-12-12"; "m" -> "2026-12-14"; else -> null }
            r.copy(recent = r.recent.map { d -> if (d.date == skip) d.copy(state = "skipped") else d })
        })
    },
)
