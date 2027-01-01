package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleToday
import com.ensydo.nativeapp.ui.lucide.Repeat
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The bar on Today: its bar and +, search in the header, and the +'s hold menu. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BarScreenshotTest {
    private fun capture(name: String, hold: Boolean = false, shape: BarShape = BarShape(), current: Int = 1, add: List<AddPick>? = null) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalBarShape provides shape, LocalPageSearch provides {}) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val scope = rememberCoroutineScope()
                    val ui = remember { Chrome().apply { holdMenu = hold; addHere = add } }
                    TodayContent(ScreenState.Ready(sampleToday), ui, rememberLazyListState(), {}, { _, _ -> }, now = 0)
                    BarLayer(
                        ui = ui,
                        cards = remember { BarCardState(scope) },
                        current = current,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                    )
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("bar-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("bar-dark")

    @Test
    @Config(qualifiers = "w360dp-h740dp-xxhdpi")
    fun narrow() = capture("bar-narrow")

    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun largeText() = capture("bar-large-text")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun hold() = capture("bar-hold", hold = true)

    /** Held on Routines: that page's own two. */
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi")
    fun holdOnRoutines() = capture(
        "bar-hold-routines-de-dark",
        hold = true,
        add = listOf(AddPick("add:routine", "Neue Routine", LucidePaths.Repeat) {}, AddPick("add:category", "Neue Kategorie", LucidePaths.Rows3) {}),
    )

    /** Developer's lowest and tallest bar, with and without its labels (hSfZJSYr). */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun low() = capture("bar-low", shape = BarShape(height = Bar.LOWEST))

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun lowWithoutLabels() = capture("bar-low-icons-dark", shape = BarShape(height = Bar.LOWEST, labels = false))

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun tall() = capture("bar-tall", shape = BarShape(height = Bar.TALLEST))

    /** Developer's smallest and widest gap round the current place (GaPaRNXq): in the usual bar at its first place, in the tallest at its last. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun noGap() = capture("bar-gap-none", shape = BarShape(gap = 0.dp), current = 0)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun wideGap() = capture("bar-gap-wide-dark", shape = BarShape(height = Bar.TALLEST, gap = Bar.WIDEST_GAP), current = 4)
}
