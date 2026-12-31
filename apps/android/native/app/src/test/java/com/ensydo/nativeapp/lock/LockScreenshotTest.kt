package com.ensydo.nativeapp.lock

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The app's lock: its cover, and its rows in Settings › Privacy, against app/screenshots. */
// @feature:settings.app-lock
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LockScreenshotTest {
    private fun cover(name: String) = captureRoboImage("screenshots/app-lock-$name.png") { EnsydoTheme { LockCoverPage {} } }

    private fun group(name: String, s: LockState, screenshots: Boolean = true) = captureRoboImage("screenshots/app-lock-settings-$name.png") {
        EnsydoTheme {
            Box(Modifier.background(LocalColors.current.background).fillMaxWidth().padding(vertical = 16.dp)) { LockGroup(s, {}, screenshots) }
        }
    }

    private val on = LockState(LockSetting(LockAfter.FiveMinutes), secure = true)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun coverLight() = cover("light")

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun coverDarkGermanLarge() = cover("de-large-dark")

    /** The largest text on a phone on its side: the button is scrolled to. */
    @Test
    @Config(qualifiers = "de-w915dp-h412dp-land-xxhdpi", fontScale = 2f)
    fun coverSideways() = cover("de-large-side")

    @Test
    @Config(qualifiers = "w412dp-h1400dp-xxhdpi")
    fun off() = group("off-light", LockState(secure = true))

    @Test
    @Config(qualifiers = "w412dp-h1400dp-night-xxhdpi")
    fun onDark() = group("on-dark", on)

    /** Before Android 13: no screenshots while it's on. */
    @Test
    @Config(qualifiers = "de-w412dp-h2400dp-xxhdpi", fontScale = 1.5f)
    fun onGermanLarge() = group("on-de-large", on, screenshots = false)

    @Test
    @Config(qualifiers = "w412dp-h1400dp-xxhdpi")
    fun noScreenLock() = group("needs-light", LockState(secure = false))

    @Test
    @Config(qualifiers = "w412dp-h1400dp-xxhdpi")
    fun pausedAndFailed() = group("paused-light", LockState(LockSetting(), secure = false, failed = true))
}
