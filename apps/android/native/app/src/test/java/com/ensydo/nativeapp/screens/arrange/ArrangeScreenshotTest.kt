package com.ensydo.nativeapp.screens.arrange

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.Movable
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Arrange's sheet at the phone's 412 dp, light and dark, against app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ArrangeScreenshotTest {
    private val browse = BrowseModel(
        null,
        listOf(
            BrowseArea(
                "home", "Home", false,
                listOf(BrowsePlace("garden", "Garden", 0, 0, color = "green"), BrowsePlace("chores", "Chores", 0, 0, color = "orange")),
                mine = true, movable = Movable(0, last = false),
            ),
            BrowseArea("work", "Work", false, listOf(BrowsePlace("plans", "Plans", 0, 0, color = "blue")), mine = true, movable = Movable(1, last = true)),
            BrowseArea(null, null, true, listOf(BrowsePlace("club", "Book club", 0, 0))),
        ),
        headings = true,
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.popover)) { ArrangeBody(browse, {}, {}) }
        }
    }

    // @feature:views.phone-arrange
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("arrange-sheet-light")

    // @feature:views.phone-arrange
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("arrange-sheet-dark")
}
