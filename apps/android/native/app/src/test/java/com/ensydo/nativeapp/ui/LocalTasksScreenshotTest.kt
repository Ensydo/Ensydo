package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalTasksAsk
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The question after a log-in while a profile's tasks wait on this phone
 * (`sync.local-tasks-choice`): light, dark in German with a bigger font, after a failed Add, and
 * the delete dialog, against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LocalTasksScreenshotTest {
    private val counts = LocalCounts(12, listOf("Groceries", "Garden"), 0, 0)
    private val none = LocalTasksActions({}, {}, {})

    private fun capture(name: String, ask: LocalTasksAsk) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { LocalTasksScreen(ask, "ada@example.com", none) }
    }

    // @feature:sync.local-tasks-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("local-tasks-light", LocalTasksAsk(counts))

    // @feature:sync.local-tasks-choice
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun darkGermanLarge() = capture("local-tasks-de-large-dark", LocalTasksAsk(counts))

    /** Start syncing packs the profile and clears its store (sync.start, round 4 M-c). */
    // @feature:sync.start
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun movingLight() = captureRoboImage("screenshots/local-moving-light.png") { EnsydoTheme { Still { LocalMovingScreen() } } }

    // @feature:sync.start
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun movingDarkGermanLarge() = captureRoboImage("screenshots/local-moving-de-large-dark.png") { EnsydoTheme { Still { LocalMovingScreen() } } }

    /** Its spinner stands still, as with animations off: an endless one never lets the capture settle. */
    @androidx.compose.runtime.Composable
    private fun Still(content: @androidx.compose.runtime.Composable () -> Unit) =
        androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides Motion(reduced = true), content = content)

    // @feature:sync.local-tasks-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun failed() = capture("local-tasks-retry-light", LocalTasksAsk(LocalCounts(1, emptyList(), 0, 0), error = "unreachable", retry = true))
}
