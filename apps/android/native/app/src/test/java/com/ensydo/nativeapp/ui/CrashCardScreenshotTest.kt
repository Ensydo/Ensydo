package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The crash card at the top of a phone's screen, 412 dp, light and dark (CrashCard.svelte on phones). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CrashCardScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    CrashCard(onClose = {}, modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 32.dp))
                }
            }
        }
    }

    // @feature:updates.card-swipe-away
    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun crashCardLight() = capture("crash-card-light")

    // @feature:updates.card-swipe-away
    @Test
    @Config(qualifiers = "w412dp-h400dp-night-xxhdpi")
    fun crashCardDark() = capture("crash-card-dark")
}
