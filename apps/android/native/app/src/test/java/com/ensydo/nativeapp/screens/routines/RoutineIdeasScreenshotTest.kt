package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The Routines page without routines and its three ideas, light and dark at 412 dp. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoutineIdeasScreenshotTest {
    private fun page(name: String) {
        // Lucide's icons read before, as an open app has them.
        runBlocking { Icons.lucide(ApplicationProvider.getApplicationContext()) }
        captureRoboImage("screenshots/$name.png") {
            CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.BarTrial, true)) {
                EnsydoTheme {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        RoutinesContent(ScreenState.Ready(noRoutines), remember { Chrome() }, rememberLazyListState(), onView = {}) {}
                    }
                }
            }
        }
    }

    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = page("routine-ideas-light")

    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = page("routine-ideas-dark")
}
