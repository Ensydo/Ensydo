package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The Repeat page with "Make it a routine", light and dark at 412 dp. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MakeRoutineScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.BarTrial, true), LocalMakeRoutine provides {}) {
            EnsydoTheme {
                val c = LocalColors.current
                Box(Modifier.fillMaxSize().background(c.background), contentAlignment = Alignment.BottomCenter) {
                    WhenContent(WhenModel.parse(JSONObject(routineCard)), WhenPage.Repeat, {}, {}, Modifier.background(c.popover))
                }
            }
        }
    }

    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("when-repeat-routine-light")

    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("when-repeat-routine-dark")

    /** Larger text wraps beside the confirm button instead of running into it. */
    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = capture("when-repeat-routine-large-text-light")
}
