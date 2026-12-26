package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.selection.SelectionModel
import com.ensydo.nativeapp.ui.BulkBar
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.RowSelection
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list with two tasks selected for a bulk action at the phone's 412 dp, light and dark: the
 * selected rows and the bulk bar in place of the nav pill (`./gradlew :app:recordRoborazziPlayRelease`
 * records them anew after a change on purpose).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SelectionScreenshotTest {
    private val selection = SelectionModel(
        listOf("n1", "a2"),
        "work",
        open = 2,
        pinned = false,
        dates = WhenModel.parse(JSONObject("""{"row":{},"picker":{"quick":[{"kind":"today","date":"2026-12-17","on":false}]}}""")),
    )
    private val lists = BrowseModel(
        BrowsePlace("inbox", "Inbox", 0, 0),
        listOf(BrowseArea(null, null, false, listOf(BrowsePlace("work", "Work", 0, 0)))),
        false,
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val ui = remember { Chrome() }
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                CompositionLocalProvider(LocalRowSelection provides RowSelection(selection.picked) {}) {
                    ListContent(
                        ScreenState.Ready(sampleList),
                        setOf("s2"),
                        ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
                BulkBar(selection, lists, {}, {}, {}, {}, {}, {}, {}, {}, {}, null, Modifier.align(Alignment.BottomCenter))
            }
        }
    }

    // @feature:tasks.selection
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("list-selected-light")

    // @feature:tasks.selection
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("list-selected-dark")
}
