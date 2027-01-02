package com.ensydo.nativeapp.screens.filters

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SheetSurface
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The saved filter editor on the core's own sample (src/test/resources/filter-editor.json), against the recorded images in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FilterEditorScreenshotTest {
    private val sample = JSONObject(javaClass.getResource("/filter-editor.json")!!.readText())

    private fun capture(name: String, which: String) {
        // Lucide's icons read before, as an open app has them: a new filter's icon is one of them,
        // and the first picture was sometimes taken before they were there.
        runBlocking { Icons.lucide(ApplicationProvider.getApplicationContext()) }
        captureRoboImage("screenshots/$name.png") { Editor(which) }
    }

    @Composable
    private fun Editor(which: String) {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                SheetSurface {
                    FilterEditor(FilterEditorModel.parse(sample.getJSONObject(which)), {}, {})
                }
            }
        }
    }

    // @feature:views.saved-filters
    @Test
    @Config(qualifiers = "w412dp-h1100dp-xxhdpi")
    fun editLight() = capture("filter-editor-light", "edit")

    // @feature:views.saved-filters
    @Test
    @Config(qualifiers = "w412dp-h1100dp-night-xxhdpi")
    fun editDark() = capture("filter-editor-dark", "edit")

    // @feature:views.saved-filters
    @Test
    @Config(qualifiers = "de-w360dp-h700dp-xxhdpi", fontScale = 1.5f)
    fun newSmallGerman() = capture("filter-editor-small-de", "new")
}
