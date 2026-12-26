package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The bottom pill at rest on Inbox (MobileNav at phone width), to compare with the web's. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NavPillScreenshotTest {
    private fun capture(name: String, syncDot: Boolean = false) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                val scope = rememberCoroutineScope()
                BarLayer(
                    ui = remember { Chrome() },
                    cards = remember { BarCardState(scope) },
                    current = 0,
                    barAlpha = 1f,
                    barSink = 0f,
                    onPlace = { _, _ -> },
                    onSearchAgain = {},
                    onNewTask = {},
                    onHoldPick = {},
                    browse = {},
                    search = {},
                    syncDot = syncDot,
                )
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("nav-pill-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("nav-pill-dark")

    // Sync failed: Browse's dot (the web's browse-sync-dot).
    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun syncDot() = capture("nav-pill-sync-dot", syncDot = true)

    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun syncDotDark() = capture("nav-pill-sync-dot-dark", syncDot = true)
}
