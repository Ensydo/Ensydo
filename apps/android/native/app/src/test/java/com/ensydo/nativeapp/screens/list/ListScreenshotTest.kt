package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.SheetKind
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.screens.TitleLink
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

    // Links in titles: a link to a task is a chip with its title, a Markdown link its text.
    // @feature:tasks.task-links
    @Test
    fun titleLinks() {
        val chip = "https://app.ensydo.com/t/Tr1pPl4n"
        val title = "Book after $chip and read [the guide](https://x.org)"
        val links = listOf(
            TitleLink(11, 11 + chip.length, chip, "Tr1pPl4n", true, LinkedTask("Tr1pPl4n", "t", "Plan the route", false)),
            TitleLink(title.indexOf("[the"), title.length, "the guide"),
        )
        val done = "Pack, see https://app.ensydo.com/t/D0neT4sk"
        val doneLinks = listOf(TitleLink(10, done.length, done.substring(10), "D0neT4sk", true, LinkedTask("D0neT4sk", "d", "Buy the tickets", true)))
        val first = sampleList.parts[0]
        val rows = listOf(
            PartRow(TaskRow("l1", title, false, "work", links = links), 0),
            PartRow(TaskRow("l2", done, false, "work", links = doneLinks), 0),
        )
        capture("list-title-links-light", model = sampleList.copy(parts = listOf(first.copy(rows = rows, open = 2)) + sampleList.parts.drop(1)))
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
