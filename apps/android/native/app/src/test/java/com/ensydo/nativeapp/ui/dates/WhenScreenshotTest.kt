package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The When picker's pages, light and dark at 412 dp. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WhenScreenshotTest {
    private fun capture(name: String, page: WhenPage) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            val model = WhenModel.parse(JSONObject(sampleCard))
            Box(Modifier.fillMaxSize().background(c.background), contentAlignment = Alignment.BottomCenter) {
                WhenContent(model, page, {}, {}, Modifier.background(c.popover))
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("when-light", WhenPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("when-dark", WhenPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun deadline() = capture("when-deadline-light", WhenPage.Deadline)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun time() = capture("when-time-light", WhenPage.Time)
}
