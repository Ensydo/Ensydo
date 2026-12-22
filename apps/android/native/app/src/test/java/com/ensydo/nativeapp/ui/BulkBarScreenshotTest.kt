package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.screens.selection.SelectionModel
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.sampleCard
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The selection's bar with every button, on the narrowest phone we draw for: the count fits and the bar has an edge. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BulkBarScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val lists = BrowseModel(BrowsePlace("inbox", "Inbox", 0, 0), listOf(BrowseArea(null, null, false, listOf(BrowsePlace("work", "Work", 0, 0)))), false)
            Box(Modifier.fillMaxSize().background(LocalColors.current.background), contentAlignment = Alignment.BottomCenter) {
                BulkBar(
                    SelectionModel(List(12) { "t$it" }, "work", open = 2, pinned = false, dates = WhenModel.parse(JSONObject(sampleCard))),
                    lists,
                    {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
                )
            }
        }
    }

    @Test
    @Config(qualifiers = "w360dp-h200dp-xxhdpi")
    fun light() = capture("bulk-bar-light")

    @Test
    @Config(qualifiers = "w360dp-h200dp-night-xxhdpi")
    fun dark() = capture("bulk-bar-dark")
}
