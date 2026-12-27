package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.screens.routines.sampleTodayRoutines
import com.ensydo.nativeapp.ui.BarShape
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.LocalBarShape
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalPageSearch
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Today with its routines as circles (the new navigation): three, seven in every state, none yet, and large text. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoutineCirclesScreenshotTest {
    /** The icons are read off the main thread: there before the first picture, not by chance. */
    @Before
    fun iconsRead() {
        runBlocking { Icons.lucide(ApplicationProvider.getApplicationContext()) }
    }

    private fun capture(name: String, model: TodayModel, none: NoneDue = NoneDue.Hidden) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalBarShape provides BarShape.Five, LocalPageSearch provides {}) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TodayContent(
                        ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> },
                        RoutineTaps(add = {}), now = 0, onAllRoutines = {}, noneDue = none,
                    )
                }
            }
        }
    }

    private val icons = mapOf("r1" to "book-open", "r2" to "stretch-horizontal", "r3" to "sprout")
    private val three = sampleToday.copy(routines = sampleTodayRoutines.map { it.copy(icon = icons[it.id]?.let { i -> "lucide:$i" }) })

    /** Partly done, shared, avoided with a slip, done with and without a colour, not begun; more than fit. */
    private val seven = three.copy(
        routines = three.routines + sampleListRoutines.filter { it.takesPart }.map { it.copy(id = "more-" + it.id) }.let { more ->
            listOf(
                more[3].copy(name = "No sweets", icon = "lucide:candy"),
                more[0].copy(name = "Morning run", color = "violet", fraction = 0.0, icon = "lucide:dumbbell"),
                more[1].copy(name = "Vitamins", color = "green"),
                more[0].copy(id = "more-water", name = "Water", icon = "lucide:cup-soda", fraction = 0.25),
            )
        },
    )

    // @feature:habits.today-strip
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("today-circles-light", three)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("today-circles-dark", three)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun manyLight() = capture("today-circles-many-light", seven)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun manyDark() = capture("today-circles-many-dark", seven)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun noneLight() = capture("today-circles-none-light", sampleToday, NoneDue.Hint)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun noneDark() = capture("today-circles-none-dark", sampleToday, NoneDue.Hint)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = capture("today-circles-large", three)

    /** Long German names: whole on two lines, the chevron after the last word; only longer ones are cut. */
    private val german = seven.copy(
        routines = seven.routines.zip(listOf("Blumen gießen", "Lesen", "Zähneputzen", "Keine Süßigkeiten", "Spanisch Vokabeln wiederholen und üben", "Wasser trinken", "Rückenübungen")) { r, n -> r.copy(name = n) },
    )

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun longGermanNames() = capture("today-circles-german-light", german)

    @Test
    @Config(qualifiers = "de-w360dp-h800dp-night-xxhdpi", fontScale = 1.5f)
    fun longGermanNamesLargeText() = capture("today-circles-german-large-dark", german)
}
