package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.PartRow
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
 * An area's page at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziRelease` records them anew after a change on purpose).
 */
// @feature:areas.page
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AreaScreenshotTest {
    private fun capture(name: String, model: AreaModel = sampleArea) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                AreaContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, {}, { _, _ -> })
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("area-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("area-dark")

    // The Completed chip on: a completed subtask under its task, the area's own in a Completed section.
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun completed() = capture("area-completed-light", sampleAreaDone)
}

private val sampleAreaDone = sampleArea.copy(
    lists = sampleArea.lists.mapIndexed { i, p ->
        if (i == 0) p.copy(rows = p.rows + PartRow(TaskRow("c4", "Buy bin bags", true, "chores"), 1)) else p
    },
    doneMode = DoneMode.Section,
    doneTotal = 2,
    done = AreaPart(AreaModel.DONE, "", null, null, 0, listOf(PartRow(TaskRow("d1", "Sort the shed", true, "home"), 0))),
)
