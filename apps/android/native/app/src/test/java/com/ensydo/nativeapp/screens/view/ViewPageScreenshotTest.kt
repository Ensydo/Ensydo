package com.ensydo.nativeapp.screens.view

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
 * A tag's view (and Anytime's and Someday's heads) at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziRelease` records them anew after a change on purpose).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ViewPageScreenshotTest {
    private fun capture(name: String, kind: Route.ViewKind? = null) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                ViewPageContent(
                    ScreenState.Ready(if (kind == null) sampleTagView else sampleTagView.copy(kind = kind.key)),
                    if (kind == null) tagHead("work") else viewHead(kind),
                    if (kind == null) tagEmpty("work") else viewEmpty(kind),
                    kind?.let { Route.View(it).tag } ?: "route-tag",
                    remember { Chrome() },
                    rememberLazyListState(),
                    {},
                    { _, _ -> },
                    // Anytime's and Someday's View button and Completed chip (4jaNp1Lu); a tag's view has neither.
                    onView = kind?.let { {} },
                    onCycleDone = kind?.let { {} },
                )
            }
        }
    }

    // @feature:tags.view
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("tag-view-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("tag-view-dark")

    // Anytime's head: its icon and colour, and the line under the title that says what it is.
    // @feature:views.anytime
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun anytime() = capture("anytime-view-light", Route.ViewKind.Anytime)

    // @feature:views.someday
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun someday() = capture("someday-view-dark", Route.ViewKind.Someday)

    // Assigned to me's head: the web's UserRoundCheck in violet, and what it is.
    // @feature:views.assigned-to-me
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun assigned() = capture("assigned-view-light", Route.ViewKind.Assigned)
}
