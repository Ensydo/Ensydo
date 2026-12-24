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
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.sunk
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A list in each look of the switches `list-header` and `list-groups` (P8CiNqqg), light and dark; the header's D to F: SunkHeaderScreenshotTest. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ListLooksScreenshotTest {
    private fun capture(switch: String, look: String, theme: String) =
        captureRoboImage("screenshots/$switch-${look.lowercase()}-$theme.png") {
            CompositionLocalProvider(LocalDev provides DevState(on = setOf("$switch=$look"))) {
                EnsydoTheme {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        ListContent(
                            ScreenState.Ready(sampleDoneList),
                            setOf("s2"),
                            remember { Chrome() },
                            PageHead("Work", LucidePaths.List, LocalColors.current.violet500),
                            "route-list",
                            rememberLazyListState(),
                            {}, { _, _ -> }, {}, {}, {}, {}, {},
                            sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
                        )
                    }
                }
            }
        }

    private fun all(theme: String) {
        for (switch in listOf(DevSwitches.ListHeader, DevSwitches.ListGroups)) for (look in switch.options) if (switch != DevSwitches.ListHeader || !sunk(look)) capture(switch.name, look, theme)
    }

    // @feature:sections.manage
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = all("light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = all("dark")
}
