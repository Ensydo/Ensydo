package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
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
 * (`./gradlew :app:recordRoborazziPlayRelease` records them anew after a change on purpose).
 */
// @feature:areas.page
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AreaScreenshotTest {
    private fun capture(name: String, model: ListModel = sampleAreaList) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                AreaListContent(model, remember { Chrome() }, rememberLazyListState())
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

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun grouped() = capture("area-grouped-light", sampleAreaGrouped)
}

private val sampleAreaDone = sampleAreaList.copy(
    options = sampleAreaList.options.copy(doneMode = DoneMode.Section),
    parts = sampleAreaList.parts.map { p ->
        if (p.key == "list:chores") p.copy(rows = p.rows + PartRow(TaskRow("c4", "Buy bin bags", true, "chores"), 1)) else p
    } + ListPart("done", PartHead.Completed, listOf(PartRow(TaskRow("d1", "Sort the shed", true, "home"), 0)), 0),
    doneCount = 2,
)

/** Its own tasks grouped by priority (View options' Group), its lists after them. */
private val sampleAreaGrouped = sampleAreaList.copy(
    options = sampleAreaList.options.copy(group = "priority"),
    parts = listOf(
        ListPart("prio:3", PartHead.Group("priority", null, 0, 3, null, null), listOf(PartRow(TaskRow("h1", "Call the plumber", false, "home", priority = 3), 0)), 1),
        ListPart("prio:0", PartHead.Group("priority", null, 0, 0, null, null), listOf(PartRow(TaskRow("h2", "Renew the home insurance", false, "home"), 0)), 1),
    ) + sampleAreaList.parts.drop(1),
)
