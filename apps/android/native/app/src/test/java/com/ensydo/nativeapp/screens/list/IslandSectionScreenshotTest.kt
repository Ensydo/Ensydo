package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Motion
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list scrolled into its "This week" section at 412 × 560 dp (short, so it scrolls), light and dark: the pill grown
 * with the section's row (C3b, 3KkysFsI), the heading under it not stuck. Animations off, so the
 * pill is drawn at its end.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IslandSectionScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true), LocalDev provides DevState().with(DevSwitches.ListHeader, false)) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val start = remember { partStarts(sampleList, emptySet()).first { it.second == "sec:s1" }.first }
                    ListContent(
                        ScreenState.Ready(sampleList),
                        emptySet(),
                        remember { Chrome() },
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(start),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
            }
        }
    }

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h560dp-xxhdpi")
    fun light() = capture("list-island-section-light")

    // @feature:views.jump-menu
    @Test
    @Config(qualifiers = "w412dp-h560dp-night-xxhdpi")
    fun dark() = capture("list-island-section-dark")
}
