package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * An area's board: a phone's first column (one a page), light and dark, and a tablet's columns
 * side by side, against the recorded images in app/screenshots.
 */
// @feature:areas.board
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AreaBoardScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                AreaBoard(sampleAreaBoard, remember { Chrome() }, {}, {}, { _, _ -> }, Modifier.fillMaxSize())
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("area-board-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("area-board-dark")

    @Test
    @Config(qualifiers = "w840dp-h900dp-xhdpi")
    fun tablet() = capture("area-board-tablet")
}
