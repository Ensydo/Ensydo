package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SheetKind
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziRelease` records them anew after a change on purpose): sections
 * (one empty, one folded), the filter bar with the Completed chip, and the View options sheet.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ListScreenshotTest {
    private fun capture(name: String, model: ListModel = sampleList, folded: Set<String> = setOf("s2"), sheet: Boolean = false) =
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                val ui = remember { Chrome().also { if (sheet) it.sheet = SheetKind.ViewOptions } }
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(model),
                        folded,
                        ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
            }
        }

    // @feature:sections.manage @feature:views.completed-toggle
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("list-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("list-dark")

    // @feature:views.completed-toggle
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun doneSection() = capture("list-done-section-light", model = sampleDoneList, folded = emptySet())

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun viewOptions() = capture("list-view-options-light", sheet = true)
}
