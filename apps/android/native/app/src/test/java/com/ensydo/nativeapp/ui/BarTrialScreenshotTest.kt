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
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The bar trial on Today: its bar and +, search in the header, and the +'s hold menu. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BarTrialScreenshotTest {
    private fun capture(name: String, hold: Boolean = false, shape: BarShape = BarShape.Five, current: Int = 1) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalBarShape provides shape, LocalPageSearch provides {}) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val scope = rememberCoroutineScope()
                    val ui = remember { Chrome().apply { holdMenu = hold } }
                    TodayContent(ScreenState.Ready(sampleToday), ui, rememberLazyListState(), {}, { _, _ -> }, now = 0)
                    BarLayer(
                        ui = ui,
                        cards = remember { BarCardState(scope) },
                        current = current,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = { _, _ -> },
                        onSearchAgain = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                        search = {},
                        places = BarTrial.PLACES,
                        fixed = true,
                    )
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("bar-trial-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("bar-trial-dark")

    @Test
    @Config(qualifiers = "w360dp-h740dp-xxhdpi")
    fun narrow() = capture("bar-trial-narrow")

    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun largeText() = capture("bar-trial-large-text")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun hold() = capture("bar-trial-hold", hold = true)

    /** Developer's lowest and tallest bar, with and without its labels (hSfZJSYr). */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun low() = capture("bar-trial-low", shape = BarShape(five = true, height = Bar.LOWEST))

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun lowWithoutLabels() = capture("bar-trial-low-icons-dark", shape = BarShape(five = true, height = Bar.LOWEST, labels = false))

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun tall() = capture("bar-trial-tall", shape = BarShape(five = true, height = Bar.TALLEST))

    /** Developer's smallest and widest gap round the current place (GaPaRNXq): in the usual bar at its first place, in the tallest at its last. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun noGap() = capture("bar-trial-gap-none", shape = BarShape(five = true, gap = 0.dp), current = 0)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun wideGap() = capture("bar-trial-gap-wide-dark", shape = BarShape(five = true, height = Bar.TALLEST, gap = Bar.WIDEST_GAP), current = 4)
}
