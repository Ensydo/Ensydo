package com.ensydo.nativeapp.screens.bins

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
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
 * The Archive and the Trash at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BinScreenshotTest {
    private fun capture(name: String, route: Route.Bin, model: BinModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                BinContent(route, ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), {}, {}, {})
            }
        }
    }

    // @feature:lists.archive
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun archiveLight() = capture("archive-light", Route.Archive, sampleArchive)

    // @feature:lists.archive
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun archiveDark() = capture("archive-dark", Route.Archive, sampleArchive)

    // @feature:lists.delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun trashLight() = capture("trash-light", Route.Trash, sampleTrash)

    // @feature:lists.delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun trashDark() = capture("trash-dark", Route.Trash, sampleTrash)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun emptyTrashLight() = capture("trash-empty-light", Route.Trash, BinModel(emptyList()))
}
